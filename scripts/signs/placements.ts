/**
 * placements.ts
 *
 * Sign placement overrides. `src/signs/placements.json` lists signs that were
 * moved from their stock IPL position, reset, or added. `applyPlacements` edits
 * the `inst` section of one IPL text so the moves survive builder reruns.
 *
 * A line is found by its model id and a position within 1 m of the item's
 * current `pos`, its stock `from`, or any earlier applied position in `history`.
 * The mapper pushes each old `pos` onto `history`, so a build that already
 * wrote a move still finds that line and moves it again instead of adding one.
 *
 * Browser-safe: no Deno.* calls. Does file I/O in scripts/build-signs.ts.
 */

export type Vec3 = [number, number, number];
export type Quat4 = [number, number, number, number];

/** A moved, reset, added or removed sign. Positions are game units (1 unit = 1 m). */
export interface Placement {
  modelId: number;
  model: string;
  /** Repo-relative IPL, such as "industnw/industNW.ipl". */
  ipl: string;
  /** Stock position; null for a new sign. */
  from: Vec3 | null;
  pos: Vec3;
  /** Degrees CCW; 0 = face points south (-Y). */
  heading: number;
  /** Earlier applied positions, oldest first. A line within 1 m of any matches. */
  history?: Vec3[];
  /**
   * The stock IPL quaternion. It is written exactly while `heading` equals the
   * stock heading, so a moved sign keeps any tilt. Absent for a new sign.
   */
  fromQuat?: Quat4;
  /** A deleted new sign: the next build removes its line. Only with from null. */
  removed?: boolean;
}

export interface PlacementFile {
  version: 1;
  items: Placement[];
}

/** A line matches when it is within this distance (3D, metres) of a position. */
const MATCH_RADIUS_M = 1;

/** Headings closer than this (degrees) count as the same heading. */
const HEADING_EPS_DEG = 1e-6;

/** IPL quaternion `[qx, qy, qz, qw]` for a heading about Z. */
export function headingToIplQuat(deg: number): Quat4 {
  const half = (deg * Math.PI) / 360;
  return [0, 0, -Math.sin(half), Math.cos(half)];
}

/** Heading in degrees (0..360) of an IPL quaternion, as headingToIplQuat writes it. */
export function headingFromQuat(q: readonly number[]): number {
  const phi = 2 * Math.atan2(q[2], q[3]);
  const deg = (-phi * 180) / Math.PI;
  const h = ((deg % 360) + 360) % 360;
  return h === 0 ? 0 : h;
}

/**
 * The IPL quaternion a placement writes: its stock quaternion while the heading
 * is still the stock heading (keeps tilt), else the quaternion for its heading.
 */
export function placementQuat(
  p: Pick<Placement, "heading" | "fromQuat">,
): Quat4 {
  if (p.fromQuat !== undefined) {
    const stock = headingFromQuat(p.fromQuat);
    const d = Math.abs((((p.heading - stock) % 360) + 540) % 360 - 180);
    if (d < HEADING_EPS_DEG) return [...p.fromQuat];
  }
  return headingToIplQuat(p.heading);
}

/** Applies every placement to the `inst` section of an IPL text. */
export function applyPlacements(iplText: string, items: Placement[]): string {
  if (items.length === 0) return iplText;
  const nl = iplText.includes("\r\n") ? "\r\n" : "\n";
  const lines = iplText.split(/\r?\n/);

  // Removals run first. Then a live sign that shares a spot with a deleted one
  // finds its own line (or appends it) and is not deleted by mistake.
  const ordered = [
    ...items.filter((p) => p.removed === true),
    ...items.filter((p) => p.removed !== true),
  ];
  for (const item of ordered) {
    const body = instBody(lines);
    const idx = findItemLine(lines, body, item);
    if (item.removed === true) {
      if (idx >= 0) lines.splice(idx, 1);
      continue;
    }
    if (idx >= 0) {
      const existing = lines[idx].split(",").map((s) => s.trim());
      lines[idx] = formatLine(item, existing.slice(5, 8));
    } else if (item.from === null) {
      lines.splice(body.end, 0, formatLine(item, null));
    } else {
      throw new Error(
        `${item.model} (${item.modelId}) in ${item.ipl}: no inst line at ` +
          `${item.from.join(", ")}`,
      );
    }
  }
  return lines.join(nl);
}

/** Checks a parsed placements.json and returns it typed. Throws naming the field. */
export function parsePlacementFile(json: unknown): PlacementFile {
  if (!isRecord(json)) throw new Error("placements: expected an object");
  if (json.version !== 1) throw new Error("placements: version must be 1");
  if (!Array.isArray(json.items)) {
    throw new Error("placements: items must be an array");
  }
  return {
    version: 1,
    items: json.items.map((item, i) => parsePlacement(item, i)),
  };
}

// ---------------------------------------------------------------------------

interface Body {
  /** First line after the `inst` header. */
  start: number;
  /** Index of the `end` line; lines [start, end) are the body. */
  end: number;
}

function instBody(lines: string[]): Body {
  const header = lines.findIndex((ln) => ln.trim().toLowerCase() === "inst");
  if (header < 0) throw new Error("IPL has no inst section");
  const end = lines.findIndex(
    (ln, i) => i > header && ln.trim().toLowerCase() === "end",
  );
  if (end < 0) throw new Error("IPL inst section has no end");
  return { start: header + 1, end };
}

/**
 * Index of the inst line for an item: the first line of its model within the
 * match radius of its pos, then its from, then its history (newest first).
 */
function findItemLine(lines: string[], body: Body, item: Placement): number {
  const candidates: Vec3[] = [item.pos];
  if (item.from !== null) candidates.push(item.from);
  candidates.push(...[...(item.history ?? [])].reverse());
  for (const at of candidates) {
    const idx = findLine(lines, body, item.modelId, at);
    if (idx >= 0) return idx;
  }
  return -1;
}

/** Index of the first inst line with this id within the match radius of `at`. */
function findLine(
  lines: string[],
  body: Body,
  id: number,
  at: readonly [number, number, number],
): number {
  for (let i = body.start; i < body.end; i++) {
    const f = lines[i].split(",").map((s) => s.trim());
    if (f.length < 5 || Number(f[0]) !== id) continue;
    const p = [Number(f[2]), Number(f[3]), Number(f[4])];
    if (!p.every(Number.isFinite)) continue;
    const d = Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]);
    if (d <= MATCH_RADIUS_M) return i;
  }
  return -1;
}

/** One inst line. Scale tokens are kept from `scale` when given, else 1. */
function formatLine(item: Placement, scale: string[] | null): string {
  const s = scale !== null && scale.length === 3 && scale.every((t) => t !== "")
    ? scale
    : ["1", "1", "1"];
  const q = placementQuat(item).map((v) => fmt(v, 6));
  return [
    String(item.modelId),
    item.model,
    ...item.pos.map((v) => fmt(v, 3)),
    ...s,
    ...q,
  ].join(", ");
}

/** Fixed-point text; normalizes -0 so output is stable. */
function fmt(v: number, digits: number): string {
  const r = Number(v.toFixed(digits));
  return (Object.is(r, -0) ? 0 : r).toFixed(digits);
}

function parsePlacement(item: unknown, i: number): Placement {
  const at = `placements[${i}]`;
  if (!isRecord(item)) throw new Error(`${at}: expected an object`);
  if (!Number.isInteger(item.modelId)) {
    throw new Error(`${at}.modelId must be an integer`);
  }
  if (typeof item.model !== "string" || item.model === "") {
    throw new Error(`${at}.model must be a non-empty string`);
  }
  if (
    typeof item.ipl !== "string" || !/^[\w-]+\/[\w-]+\.ipl$/i.test(item.ipl)
  ) {
    throw new Error(`${at}.ipl must look like "dir/name.ipl"`);
  }
  const from = item.from === null ? null : vec3(item.from);
  if (from === undefined) {
    throw new Error(`${at}.from must be null or three finite numbers`);
  }
  const pos = vec3(item.pos);
  if (pos === undefined) {
    throw new Error(`${at}.pos must be three finite numbers`);
  }
  if (!isFiniteNumber(item.heading)) {
    throw new Error(`${at}.heading must be a finite number`);
  }
  const out: Placement = {
    modelId: item.modelId as number,
    model: item.model,
    ipl: item.ipl,
    from,
    pos,
    heading: item.heading as number,
  };
  if (item.history !== undefined) {
    if (!Array.isArray(item.history)) {
      throw new Error(`${at}.history must be an array of positions`);
    }
    out.history = item.history.map((h, k) => {
      const v = vec3(h);
      if (v === undefined) {
        throw new Error(`${at}.history[${k}] must be three finite numbers`);
      }
      return v;
    });
  }
  if (item.fromQuat !== undefined) {
    const q = quat4(item.fromQuat);
    if (q === undefined) {
      throw new Error(`${at}.fromQuat must be four finite numbers`);
    }
    out.fromQuat = q;
  }
  if (item.removed !== undefined) {
    if (typeof item.removed !== "boolean") {
      throw new Error(`${at}.removed must be true or false`);
    }
    if (item.removed && from !== null) {
      throw new Error(`${at}.removed is only for a new sign (from null)`);
    }
    out.removed = item.removed;
  }
  return out;
}

function vec3(v: unknown): Vec3 | undefined {
  if (!Array.isArray(v) || v.length !== 3) return undefined;
  if (!v.every((n) => typeof n === "number" && Number.isFinite(n))) {
    return undefined;
  }
  return [v[0], v[1], v[2]];
}

function quat4(v: unknown): Quat4 | undefined {
  if (!Array.isArray(v) || v.length !== 4) return undefined;
  if (!v.every((n) => typeof n === "number" && Number.isFinite(n))) {
    return undefined;
  }
  return [v[0], v[1], v[2], v[3]];
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
