/**
 * placement.ts
 *
 * Sign placement helpers for the mapper: builds placements from edits, overlays
 * saved placements on loaded instances, validates PUT bodies and maps keys to
 * nudges. Pure: no Deno.* calls, so the browser and the server share it.
 */

import {
  headingFromQuat,
  headingToIplQuat,
  parsePlacementFile,
  type Placement,
  type PlacementFile,
  placementQuat,
} from "../../../scripts/signs/placements.ts";
import { iplToWorldQuat } from "./rotation.ts";
import type { IplInstance, Vec3 } from "./types.ts";

export type { Placement, PlacementFile };
export { headingFromQuat };

/** Nudge step in metres and degrees. */
export const NUDGE_M = 0.25;
export const NUDGE_DEG = 5;

/** Same radius as the IPL writer in scripts/signs/placements.ts. */
const MATCH_RADIUS_M = 1;

/**
 * A built line sits at its position to the millimetre: the builder writes
 * three decimals. Only a built position may enter a placement's history.
 */
const BUILT_EPS_M = 0.001;

/** A sign model the mapper can place: the IDE entry for a name in signs.json. */
export interface SignModel {
  id: number;
  name: string;
  txd: string;
  drawDist: number;
  flags: number;
  /** Lowest Z of the model's COL, relative to its origin (negative: below it). */
  minZ: number;
}

/** Ground lookup under a world (x, y): the highest COL surface, or null. */
export type GroundProbe = (x: number, y: number) => number | null;

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/** Heading in degrees, wrapped into 0..360 (-0 becomes 0). */
export function normaliseHeading(deg: number): number {
  const h = ((deg % 360) + 360) % 360;
  return h === 0 ? 0 : h;
}

/**
 * The placement after one edit of an instance. A first move records the stock
 * position and rotation. A later move keeps them, and pushes the old position
 * onto `history` when a build wrote it (`built`: the instances of the repo
 * IPLs). An unbuilt drag position never enters history, so it cannot claim the
 * line of a neighbouring sign. A new sign passes `existing` with `from: null`.
 */
export function toPlacement(
  inst: IplInstance,
  pos: Vec3,
  heading: number,
  existing: Placement | null,
  built: readonly IplInstance[],
): Placement {
  const next: Vec3 = [pos[0], pos[1], pos[2]];
  const h = normaliseHeading(heading);
  if (existing === null) {
    const from: Vec3 = [inst.pos[0], inst.pos[1], inst.pos[2]];
    const fromQuat: [number, number, number, number] = [
      inst.rot[0],
      inst.rot[1],
      inst.rot[2],
      inst.rot[3],
    ];
    return {
      modelId: inst.id,
      model: inst.name,
      ipl: inst.sourceFile,
      from,
      pos: next,
      heading: h,
      history: [],
      fromQuat,
    };
  }
  return {
    ...existing,
    pos: next,
    heading: h,
    history: withApplied(existing, existing.pos, next, inst.id, built),
  };
}

/** Index of the placement that belongs to an instance, or -1. Removed signs are skipped. */
export function findPlacement(inst: IplInstance, items: Placement[]): number {
  return items.findIndex((p) => p.removed !== true && matches(inst, p));
}

/**
 * Undoes edits to one sign. A stock sign keeps its item, back at its stock
 * position and rotation, so the next build moves its line back. A new sign is
 * marked `removed`, so the next build deletes its line. Returns a new array.
 */
export function resetPlacement(
  items: Placement[],
  inst: IplInstance,
  built: readonly IplInstance[],
): Placement[] {
  const idx = findPlacement(inst, items);
  if (idx < 0) return items;
  const item = items[idx];
  const next = items.slice();
  if (item.from === null) {
    next[idx] = { ...item, removed: true };
    return next;
  }
  const stockHeading = item.fromQuat !== undefined
    ? headingFromQuat(item.fromQuat)
    : item.heading;
  next[idx] = {
    ...item,
    pos: [item.from[0], item.from[1], item.from[2]],
    heading: stockHeading,
    history: withApplied(item, item.pos, item.from, inst.id, built),
  };
  return next;
}

/**
 * Shows saved placements on loaded instances. A moved sign takes its saved
 * position and rotation and keeps its key. A new sign (`from: null`) that is not
 * yet in the IPL becomes a synthetic instance keyed `placement:<index>`. A
 * removed sign hides the instance its line makes until the next build.
 */
export function overlayPlacements(
  instances: IplInstance[],
  items: Placement[],
  models: readonly SignModel[],
): IplInstance[] {
  let out = instances.slice();
  items.forEach((p, k) => {
    if (p.removed === true) {
      out = out.filter((i) => !matches(i, p));
      return;
    }
    const idx = out.findIndex((i) => matches(i, p));
    if (idx >= 0) {
      const inst = out[idx];
      out[idx] = {
        ...inst,
        pos: [p.pos[0], p.pos[1], p.pos[2]],
        rot: placementQuat(p),
        placedFrom: p.from !== null
          ? [p.from[0], p.from[1], p.from[2]]
          : inst.placedFrom,
      };
      return;
    }
    if (p.from !== null) return;
    const model = models.find((m) => m.id === p.modelId);
    if (!model) return;
    out.push({
      key: `placement:${k}`,
      id: p.modelId,
      name: p.model,
      pos: [p.pos[0], p.pos[1], p.pos[2]],
      scale: [1, 1, 1],
      rot: placementQuat(p),
      sourceFile: p.ipl,
      district: p.ipl.split("/")[0] ?? "",
      txd: model.txd,
      drawDist: model.drawDist,
      flags: model.flags,
      hasIde: true,
      hasDff: true,
      hasCol: false,
      hasTxd: model.txd !== "",
      colBodyBytes: null,
      colFile: null,
      isLod: false,
      lodTarget: null,
    });
  });
  return out;
}

/**
 * Checks a PUT body against the IDE ids and the sign list. `ide` maps each IDE
 * id to its model name. Throws an Error naming the first bad field.
 */
export function checkPlacementFile(
  json: unknown,
  ide: ReadonlyMap<number, string>,
  signNames: ReadonlySet<string>,
): PlacementFile {
  const file = parsePlacementFile(json);
  file.items.forEach((p, i) => {
    const at = `placements[${i}]`;
    const name = ide.get(p.modelId);
    if (name === undefined) {
      throw new Error(`${at}.modelId ${p.modelId} is not in the IDE files`);
    }
    if (name.toLowerCase() !== p.model.toLowerCase()) {
      throw new Error(
        `${at}.model "${p.model}" does not match IDE id ${p.modelId} ("${name}")`,
      );
    }
    if (!signNames.has(p.model.toLowerCase())) {
      throw new Error(`${at}.model "${p.model}" is not a sign model`);
    }
  });
  return {
    version: 1,
    items: file.items.map((p) => ({
      ...p,
      heading: normaliseHeading(p.heading),
    })),
  };
}

/** Lowercase model names used by the faces in signs.json: sorted, no repeats. */
export function signModelNames(signsJson: unknown): string[] {
  const names = new Set<string>();
  const faces = (signsJson as { faces?: unknown } | null)?.faces;
  if (!Array.isArray(faces)) return [];
  for (const face of faces) {
    const models = (face as { models?: unknown })?.models;
    if (!Array.isArray(models)) continue;
    for (const m of models) {
      if (typeof m === "string" && m.trim() !== "") {
        names.add(m.trim().toLowerCase());
      }
    }
  }
  return [...names].sort();
}

/**
 * Lowest Z of a COL body: its vertices (flat xyz) and its box floors, relative
 * to the model origin. Null when the body has neither.
 */
export function colMinZ(
  verts: ArrayLike<number>,
  boxes: readonly { min: readonly number[] }[],
): number | null {
  let low: number | null = null;
  for (let i = 2; i < verts.length; i += 3) {
    if (low === null || verts[i] < low) low = verts[i];
  }
  for (const box of boxes) {
    if (low === null || box.min[2] < low) low = box.min[2];
  }
  return low;
}

/**
 * Origin Z that puts a model's lowest point on the ground at `groundZ`. The
 * origin of a sign is above its post's foot, so the origin sits `-minZ` higher.
 */
export function seatZ(groundZ: number, minZ: number): number {
  return groundZ - minZ;
}

export interface Nudge {
  dx: number;
  dy: number;
  dz: number;
  dh: number;
}

/** The nudge for a key: arrows move X and Y, PageUp/PageDown move Z, [ and ] turn. */
export function nudgeForKey(key: string): Nudge | null {
  switch (key) {
    case "ArrowLeft":
      return { dx: -NUDGE_M, dy: 0, dz: 0, dh: 0 };
    case "ArrowRight":
      return { dx: NUDGE_M, dy: 0, dz: 0, dh: 0 };
    case "ArrowDown":
      return { dx: 0, dy: -NUDGE_M, dz: 0, dh: 0 };
    case "ArrowUp":
      return { dx: 0, dy: NUDGE_M, dz: 0, dh: 0 };
    case "PageDown":
      return { dx: 0, dy: 0, dz: -NUDGE_M, dh: 0 };
    case "PageUp":
      return { dx: 0, dy: 0, dz: NUDGE_M, dh: 0 };
    case "[":
      return { dx: 0, dy: 0, dz: 0, dh: -NUDGE_DEG };
    case "]":
      return { dx: 0, dy: 0, dz: 0, dh: NUDGE_DEG };
    default:
      return null;
  }
}

export function applyNudge(
  pos: Vec3,
  heading: number,
  n: Nudge,
): { pos: Vec3; heading: number } {
  return {
    pos: [pos[0] + n.dx, pos[1] + n.dy, pos[2] + n.dz],
    heading: normaliseHeading(heading + n.dh),
  };
}

/** Compass label for a heading, from the direction its face points. */
export function facingLabel(heading: number): string {
  const b = facingBearing(heading);
  return COMPASS[Math.round(b / 45) % 8];
}

/**
 * Compass bearing (degrees clockwise from north) of the direction a sign's
 * face points. The face is local -Y, turned by the world rotation (the
 * conjugate of the IPL quaternion the line gets).
 */
export function facingBearing(heading: number): number {
  const [qx, qy, qz, qw] = iplToWorldQuat(headingToIplQuat(heading));
  // Apply q to (0, -1, 0): v' = v + 2w(q×v) + 2q×(q×v)
  const vx = 0, vy = -1, vz = 0;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  const fx = vx + qw * tx + (qy * tz - qz * ty);
  const fy = vy + qw * ty + (qz * tx - qx * tz);
  return normaliseHeading((Math.atan2(fx, fy) * 180) / Math.PI);
}

/**
 * Height of the highest triangle under (x, y). `positions` holds xyz triples
 * (non-indexed), and `offset` moves them into world space.
 */
export function groundZFromTriangles(
  positions: ArrayLike<number>,
  offset: Vec3,
  x: number,
  y: number,
): number | null {
  let best: number | null = null;
  for (let t = 0; t + 8 < positions.length; t += 9) {
    const ax = positions[t] + offset[0];
    const ay = positions[t + 1] + offset[1];
    const az = positions[t + 2] + offset[2];
    const bx = positions[t + 3] + offset[0];
    const by = positions[t + 4] + offset[1];
    const bz = positions[t + 5] + offset[2];
    const cx = positions[t + 6] + offset[0];
    const cy = positions[t + 7] + offset[1];
    const cz = positions[t + 8] + offset[2];
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-12) continue;
    const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
    const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
    const l3 = 1 - l1 - l2;
    const eps = 1e-9;
    if (l1 < -eps || l2 < -eps || l3 < -eps) continue;
    const z = l1 * az + l2 * bz + l3 * cz;
    if (best === null || z > best) best = z;
  }
  return best;
}

// ---------------------------------------------------------------------------

/**
 * `history` with the old position added when a build wrote it. Not added when
 * it is the stock position, is already the last entry, did not change, or is
 * not a built line of this model in this IPL.
 */
function withApplied(
  item: Placement,
  old: readonly number[],
  next: readonly number[],
  id: number,
  built: readonly IplInstance[],
): Vec3[] {
  const hist: Vec3[] = [...(item.history ?? [])];
  if (same(old, next)) return hist;
  if (item.from !== null && same(old, item.from)) return hist;
  const last = hist[hist.length - 1];
  if (last !== undefined && same(old, last)) return hist;
  const wasBuilt = built.some((b) =>
    b.id === id &&
    b.sourceFile.toLowerCase() === item.ipl.toLowerCase() &&
    Math.hypot(b.pos[0] - old[0], b.pos[1] - old[1], b.pos[2] - old[2]) <=
      BUILT_EPS_M
  );
  if (!wasBuilt) return hist;
  hist.push([old[0], old[1], old[2]]);
  return hist;
}

function same(a: readonly number[], b: readonly number[]): boolean {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-9;
}

/** True when an instance is where this placement put it, or where it started. */
function matches(inst: IplInstance, p: Placement): boolean {
  if (inst.id !== p.modelId) return false;
  if (inst.sourceFile.toLowerCase() !== p.ipl.toLowerCase()) return false;
  if (near(inst.pos, p.pos)) return true;
  if (p.from !== null && near(inst.pos, p.from)) return true;
  return (p.history ?? []).some((h) => near(inst.pos, h));
}

function near(a: Vec3, b: readonly number[]): boolean {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= MATCH_RADIUS_M;
}
