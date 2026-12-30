/**
 * rotation.ts
 *
 * IPL quaternions are stored as written in the IPL. GTA III's
 * CFileLoader::LoadObjectInstance inverts them before it builds the entity
 * matrix, so the world rotation is the conjugate. Every mapper site that turns
 * an IPL rot into a transform must go through iplToWorldQuat. Stored values
 * (the IPL, placements.json, the world payload) stay as written.
 *
 * Pure: no Deno.* and no THREE, so the browser and tests share it.
 */

export type Quat4 = [number, number, number, number];
export type Vec3 = [number, number, number];

/** World rotation for an IPL quaternion `[qx, qy, qz, qw]`: its conjugate. */
export function iplToWorldQuat(rot: readonly number[]): Quat4 {
  return [-rot[0], -rot[1], -rot[2], rot[3]];
}

/** Rotates a vector by a unit quaternion `[qx, qy, qz, qw]`. */
export function rotateQuat(q: readonly number[], v: readonly number[]): Vec3 {
  const [qx, qy, qz, qw] = q;
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  return [
    v[0] + qw * tx + (qy * tz - qz * ty),
    v[1] + qw * ty + (qz * tx - qx * tz),
    v[2] + qw * tz + (qx * ty - qy * tx),
  ];
}

/**
 * A local point (a COL vertex, say) in world space for an instance at `pos`
 * with the IPL quaternion `iplRot`.
 */
export function placeLocal(
  v: readonly number[],
  pos: readonly number[],
  iplRot: readonly number[],
): Vec3 {
  const r = rotateQuat(iplToWorldQuat(iplRot), v);
  return [pos[0] + r[0], pos[1] + r[1], pos[2] + r[2]];
}

/**
 * The 12 edges of an axis-aligned COL box (local `min` and `max`) in world
 * space, for an instance at `pos` with IPL quaternion `iplRot`.
 */
export function boxEdges(
  min: readonly number[],
  max: readonly number[],
  pos: readonly number[],
  iplRot: readonly number[],
): [Vec3, Vec3][] {
  const corner = (i: number): Vec3 => [
    i & 1 ? max[0] : min[0],
    i & 2 ? max[1] : min[1],
    i & 4 ? max[2] : min[2],
  ];
  const edges: [Vec3, Vec3][] = [];
  for (let a = 0; a < 8; a++) {
    for (const bit of [1, 2, 4]) {
      if (a & bit) continue;
      const b = a | bit;
      edges.push([
        placeLocal(corner(a), pos, iplRot),
        placeLocal(corner(b), pos, iplRot),
      ]);
    }
  }
  return edges;
}

/**
 * World-space copy of a flat xyz vertex list for an instance at `pos` with IPL
 * quaternion `iplRot`. Used for COL meshes, so their geometry is already placed.
 */
export function placeVerts(
  verts: ArrayLike<number>,
  pos: readonly number[],
  iplRot: readonly number[],
): Float64Array {
  const out = new Float64Array(verts.length);
  for (let i = 0; i + 2 < verts.length; i += 3) {
    const p = placeLocal([verts[i], verts[i + 1], verts[i + 2]], pos, iplRot);
    out[i] = p[0];
    out[i + 1] = p[1];
    out[i + 2] = p[2];
  }
  return out;
}
