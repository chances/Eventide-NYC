// Car path transform and nearest-segment lookup. Pure: no I/O.

import { quatRotateVec, toGameRot } from "./pose-math.ts";
import type { AnnotationCarPath, CarPathGroup, Quat4, Vec3 } from "./types.ts";

/**
 * @remarks Annotations link to game car paths from IDE path sections only.
 * Roads with no car nodes, including new roads that ship none, get no link.
 */

/** Beyond this distance (metres) an annotation gets no car path link. */
export const CAR_PATH_CUTOFF_M = 30;

export interface PlacedInstance {
  key: string;
  id: number;
  name: string;
  pos: Vec3;
  rot: Quat4;
  scale: Vec3;
}

/**
 * World positions of a group's nodes for one placed instance. GTA III applies
 * the conjugate of the stored IPL quaternion (docs/shoreside_map_reference.md),
 * so the node transform uses toGameRot. Scale is applied per axis before rotation.
 */
export function placeCarPathNodes(
  group: CarPathGroup,
  inst: Pick<PlacedInstance, "pos" | "rot" | "scale">,
): (Vec3 | null)[] {
  const gameRot = toGameRot(inst.rot);
  return group.nodes.map((node) => {
    if (node.type === 0) return null;
    const local: Vec3 = [
      node.pos[0] * inst.scale[0],
      node.pos[1] * inst.scale[1],
      node.pos[2] * inst.scale[2],
    ];
    const r = quatRotateVec(gameRot, local);
    return [inst.pos[0] + r[0], inst.pos[1] + r[1], inst.pos[2] + r[2]];
  });
}

/** Directed link segments (node i -> node next) inside one group, in world space. */
export function carPathSegments(
  group: CarPathGroup,
  inst: Pick<PlacedInstance, "pos" | "rot" | "scale">,
): [Vec3, Vec3][] {
  const world = placeCarPathNodes(group, inst);
  const out: [Vec3, Vec3][] = [];
  group.nodes.forEach((node, i) => {
    const a = world[i];
    if (!a || node.next < 0 || node.next === i) return;
    const b = world[node.next];
    if (!b) return;
    out.push([a, b]);
  });
  return out;
}

/** Closest point on segment ab to p, and the distance to it. */
export function closestPointOnSegment(
  p: Vec3,
  a: Vec3,
  b: Vec3,
): { point: Vec3; distance: number } {
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ap: Vec3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const len2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  let t = len2 > 0 ? (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2 : 0;
  t = Math.min(1, Math.max(0, t));
  const point: Vec3 = [
    a[0] + ab[0] * t,
    a[1] + ab[1] * t,
    a[2] + ab[2] * t,
  ];
  return {
    point,
    distance: Math.hypot(
      p[0] - point[0],
      p[1] - point[1],
      p[2] - point[2],
    ),
  };
}

function maxScale(scale: Vec3): number {
  return Math.max(Math.abs(scale[0]), Math.abs(scale[1]), Math.abs(scale[2]));
}

function groupReach(group: CarPathGroup): number {
  let reach = 0;
  for (const n of group.nodes) {
    reach = Math.max(
      reach,
      Math.hypot(n.pos[0], n.pos[1], n.pos[2]),
    );
  }
  return reach;
}

/**
 * Closest car path link segment to a point, across all placed instances whose
 * object has a car group. Returns undefined when nothing lies within cutoff.
 */
export function nearestCarPathSegment(
  point: Vec3,
  instances: Iterable<PlacedInstance>,
  groupsById: ReadonlyMap<number, CarPathGroup>,
  cutoff = CAR_PATH_CUTOFF_M,
): AnnotationCarPath | undefined {
  let best: AnnotationCarPath | undefined;
  for (const inst of instances) {
    const group = groupsById.get(inst.id);
    if (!group) continue;
    const centreDist = Math.hypot(
      inst.pos[0] - point[0],
      inst.pos[1] - point[1],
      inst.pos[2] - point[2],
    );
    // Skip instances whose nodes cannot reach the cutoff
    // Nodes move with the instance scale, so reach scales with it too
    const reach = groupReach(group) * maxScale(inst.scale);
    if (centreDist - reach > cutoff) continue;
    for (const [a, b] of carPathSegments(group, inst)) {
      const hit = closestPointOnSegment(point, a, b);
      if (hit.distance > cutoff) continue;
      if (!best || hit.distance < best.distance) {
        best = {
          objectName: inst.name,
          instanceKey: inst.key,
          distance: hit.distance,
          point: hit.point,
        };
      }
    }
  }
  return best;
}
