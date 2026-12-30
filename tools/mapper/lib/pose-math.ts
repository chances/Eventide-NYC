// Pure pose math for mapper gestures. Quaternions are [x, y, z, w].
//
// Two frames exist. Saved and IPL-encoded rotations (IplInstance.rot, Pose.rot
// in annotation data) are stored inverted: GTA III applies the conjugate
// (docs/shoreside_map_reference.md). The game frame is the conjugate, and every
// heading function here works in the game frame, where headings are degrees,
// counter-clockwise about +Z. Convert at the boundary with toGameRot/toIplRot.
// rotatePoseAbout takes and returns IPL-encoded poses.

import type { Quat4, Vec3 } from "./types.ts";

export interface Pose {
  pos: Vec3;
  rot: Quat4;
}

const DEG = Math.PI / 180;

export function quatMul(a: Quat4, b: Quat4): Quat4 {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatConj(q: Quat4): Quat4 {
  return [-q[0], -q[1], -q[2], q[3]];
}

export function quatNormalize(q: Quat4): Quat4 {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

/** Rotates vector v by unit quaternion q. */
export function quatRotateVec(q: Quat4, v: Vec3): Vec3 {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  // t = 2 * cross(q.xyz, v); v' = v + qw * t + cross(q.xyz, t)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

/** IPL-encoded (stored) rotation to the game-frame rotation. The conjugate is its own inverse. */
export function toGameRot(ipl: Quat4): Quat4 {
  return quatConj(ipl);
}

/** Game-frame rotation to the IPL-encoded (stored) form. */
export function toIplRot(game: Quat4): Quat4 {
  return quatConj(game);
}

export function quatFromHeading(deg: number): Quat4 {
  const half = (deg * DEG) / 2;
  return [0, 0, Math.sin(half), Math.cos(half)];
}

export function normalizeHeading(deg: number): number {
  let d = ((deg % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

/**
 * Game heading of a game-frame rotation: counter-clockwise from +X seen from above,
 * so heading 0 is North (+Y) and 90 is West (-X). Pass toGameRot(ipl), not the stored quaternion.
 */
export function headingOf(rot: Quat4): number {
  return normalizeHeading(2 * Math.atan2(rot[2], rot[3]) / DEG);
}

/** Turns a game-frame rotation counter-clockwise about +Z by deg (world frame). */
export function turnRotation(rot: Quat4, deg: number): Quat4 {
  return quatNormalize(quatMul(quatFromHeading(deg), rot));
}

/**
 * Smallest counter-clockwise game-heading change that takes `from` to `to`
 * (both game-frame). Only meaningful when they differ by a pure Z turn.
 */
export function headingDeltaBetween(from: Quat4, to: Quat4): number {
  const rel = quatNormalize(quatMul(to, quatConj(from)));
  return normalizeHeading(2 * Math.atan2(rel[2], rel[3]) / DEG);
}

/** Moves a pose by a world-space delta. */
export function translatePose(p: Pose, delta: Vec3): Pose {
  return {
    pos: [p.pos[0] + delta[0], p.pos[1] + delta[1], p.pos[2] + delta[2]],
    rot: p.rot,
  };
}

/**
 * Rotates an IPL-encoded pose by deg counter-clockwise (game frame) about +Z
 * around a centre point. The result is IPL-encoded too.
 */
export function rotatePoseAbout(p: Pose, centre: Vec3, deg: number): Pose {
  const rel: Vec3 = [
    p.pos[0] - centre[0],
    p.pos[1] - centre[1],
    p.pos[2] - centre[2],
  ];
  const q = quatFromHeading(deg);
  const turned = quatRotateVec(q, rel);
  return {
    pos: [
      centre[0] + turned[0],
      centre[1] + turned[1],
      centre[2] + turned[2],
    ],
    rot: toIplRot(turnRotation(toGameRot(p.rot), deg)),
  };
}

/** Centre of a set of poses (mean of origins). */
export function centroid(poses: Pose[]): Vec3 {
  if (poses.length === 0) return [0, 0, 0];
  const sum: Vec3 = [0, 0, 0];
  for (const p of poses) {
    sum[0] += p.pos[0];
    sum[1] += p.pos[1];
    sum[2] += p.pos[2];
  }
  return [sum[0] / poses.length, sum[1] / poses.length, sum[2] / poses.length];
}

/** Rotates a group about its centroid. */
export function rotateGroupAbout(poses: Pose[], deg: number): Pose[] {
  const centre = centroid(poses);
  return poses.map((p) => rotatePoseAbout(p, centre, deg));
}

export interface ScreenPoint {
  key: string;
  x: number;
  y: number;
}

export interface ScreenRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Keys of points inside a rectangle (corners may be given in any order). */
export function pointsInRect(
  points: ScreenPoint[],
  rect: ScreenRect,
): string[] {
  const minX = Math.min(rect.x0, rect.x1);
  const maxX = Math.max(rect.x0, rect.x1);
  const minY = Math.min(rect.y0, rect.y1);
  const maxY = Math.max(rect.y0, rect.y1);
  const out: string[] = [];
  for (const p of points) {
    if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) {
      out.push(p.key);
    }
  }
  return out;
}
