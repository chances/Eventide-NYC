/**
 * faces.ts
 *
 * Reads the flat sign pieces of a stock sign model and decides whether a
 * sign face layout fits the stock outline. Pure TypeScript: no Deno.* calls,
 * so the browser sign editor can import it too.
 *
 * A "piece" is one connected group of triangles that uses a sign texture.
 * Each piece gets an affine map from texture space (u, v in 0..1, integer
 * UV offsets removed) to model space (meters). The map is fitted from the
 * stock vertices and must reproduce every vertex within 0.01 m.
 */

import type { DffMesh } from "../../tools/mapper/lib/types.ts";
import type { Panel, SignFace } from "./spec.ts";

type Vec3 = [number, number, number];
export type UvRect = [number, number, number, number];

/** UV values within this distance of an integer snap to it. */
const UV_SNAP = 0.01;
/** Largest miss of the affine map a stock piece may have, meters. */
export const AFFINE_TOLERANCE_M = 0.01;
/** Slack when testing whether a UV rectangle lies inside a piece. */
const COVER_EPS = 1e-3;

export interface FaceQuadSet {
  texture: string;
  widthM: number;
  heightM: number;
  uvBounds: UvRect; // integer offset removed, snapped to integers near them
  toModel(u: number, v: number): Vec3; // affine, from the stock vertices
  covers(uv: UvRect): boolean;
}

export interface PieceFit {
  texture: string;
  triangles: number[]; // indices into the mesh's triangle list
  set?: FaceQuadSet; // absent when the fit failed
  error?: string;
  residualM: number;
  normal: Vec3; // unit normal of the piece's first triangle, in winding order
  lo: Vec3; // model-space bounds of the piece's vertices
  hi: Vec3;
  point: Vec3; // first vertex, a point on the piece's plane
  area: number; // stock triangle area, square metres
}

/** A group of touching, coplanar pieces that face the same way. */
export interface FaceCluster {
  rep: PieceFit; // the largest-area piece; its map is used for every panel
  area: number; // sum of the pieces' stock triangle areas
  pieces: PieceFit[];
  coverage: UvRect[]; // uvBounds of each piece
}

function snapUv(x: number): number {
  const r = Math.round(x);
  return Math.abs(x - r) < UV_SNAP ? r : x;
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function length(a: Vec3): number {
  return Math.hypot(a[0], a[1], a[2]);
}

function det3(m: number[][]): number {
  return (
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
  );
}

/** Solves the 3x3 system m x = rhs by Cramer's rule. */
function solve3(m: number[][], rhs: number[]): number[] {
  const d = det3(m);
  const out: number[] = [];
  for (let col = 0; col < 3; col++) {
    const mc = m.map((row, r) => row.map((x, c) => (c === col ? rhs[r] : x)));
    out.push(det3(mc) / d);
  }
  return out;
}

type FitCore = Omit<PieceFit, "lo" | "hi" | "point" | "area">;

function fitPiece(
  mesh: DffMesh,
  texture: string,
  triangles: number[],
): FitCore {
  const idx = (t: number, k: number) => mesh.indices[t * 3 + k];
  const pos = (vi: number): Vec3 => [
    mesh.verts[vi * 3],
    mesh.verts[vi * 3 + 1],
    mesh.verts[vi * 3 + 2],
  ];

  const verts = [
    ...new Set(triangles.flatMap((t) => [idx(t, 0), idx(t, 1), idx(t, 2)])),
  ];

  // Stock UVs sit on integer offsets (u ~ 1..2 for a second copy of the
  // texture) and carry rounding noise. Remove the integer part of the minimum.
  let minU = Infinity;
  let minV = Infinity;
  for (const vi of verts) {
    minU = Math.min(minU, mesh.uvs[vi * 2]);
    minV = Math.min(minV, mesh.uvs[vi * 2 + 1]);
  }
  const offU = Math.floor(minU + UV_SNAP);
  const offV = Math.floor(minV + UV_SNAP);
  const uv = verts.map((vi): [number, number] => [
    mesh.uvs[vi * 2] - offU,
    mesh.uvs[vi * 2 + 1] - offV,
  ]);
  const p = verts.map(pos);

  // Normal from the first non-degenerate triangle, in winding order.
  let normal: Vec3 = [0, 0, 0];
  for (const t of triangles) {
    const n = cross(
      sub(pos(idx(t, 1)), pos(idx(t, 0))),
      sub(pos(idx(t, 2)), pos(idx(t, 0))),
    );
    const len = length(n);
    if (len > 1e-6) {
      normal = [n[0] / len, n[1] / len, n[2] / len];
      break;
    }
  }

  // Three non-collinear vertices in UV space give the exact affine map.
  const a = 0;
  let b = a;
  for (let i = 0; i < verts.length; i++) {
    const d = Math.hypot(uv[i][0] - uv[a][0], uv[i][1] - uv[a][1]);
    if (d > Math.hypot(uv[b][0] - uv[a][0], uv[b][1] - uv[a][1])) b = i;
  }
  let c = a;
  let bestArea = 0;
  for (let i = 0; i < verts.length; i++) {
    const area = Math.abs(
      (uv[b][0] - uv[a][0]) * (uv[i][1] - uv[a][1]) -
        (uv[b][1] - uv[a][1]) * (uv[i][0] - uv[a][0]),
    );
    if (area > bestArea) {
      bestArea = area;
      c = i;
    }
  }
  if (bestArea < 1e-6) {
    return {
      texture,
      triangles,
      error: `piece of ${verts.length} vertices has no UV area`,
      residualM: Infinity,
      normal,
    };
  }

  const m = [
    [1, uv[a][0], uv[a][1]],
    [1, uv[b][0], uv[b][1]],
    [1, uv[c][0], uv[c][1]],
  ];
  const origin: Vec3 = [0, 0, 0];
  const du: Vec3 = [0, 0, 0];
  const dv: Vec3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const x = solve3(m, [p[a][k], p[b][k], p[c][k]]);
    origin[k] = x[0];
    du[k] = x[1];
    dv[k] = x[2];
  }

  let residualM = 0;
  for (let i = 0; i < verts.length; i++) {
    const pred: Vec3 = [
      origin[0] + uv[i][0] * du[0] + uv[i][1] * dv[0],
      origin[1] + uv[i][0] * du[1] + uv[i][1] * dv[1],
      origin[2] + uv[i][0] * du[2] + uv[i][1] * dv[2],
    ];
    residualM = Math.max(residualM, length(sub(pred, p[i])));
  }
  if (residualM > AFFINE_TOLERANCE_M) {
    return {
      texture,
      triangles,
      error: `piece of ${verts.length} vertices misses the affine map by ${
        residualM.toFixed(4)
      } m (limit ${AFFINE_TOLERANCE_M} m)`,
      residualM,
      normal,
    };
  }

  const minUs = snapUv(Math.min(...uv.map((q) => q[0])));
  const maxUs = snapUv(Math.max(...uv.map((q) => q[0])));
  const minVs = snapUv(Math.min(...uv.map((q) => q[1])));
  const maxVs = snapUv(Math.max(...uv.map((q) => q[1])));
  const uvBounds: UvRect = [minUs, minVs, maxUs, maxVs];

  const set: FaceQuadSet = {
    texture,
    widthM: length(du) * (maxUs - minUs),
    heightM: length(dv) * (maxVs - minVs),
    uvBounds,
    toModel(u, v) {
      return [
        origin[0] + u * du[0] + v * dv[0],
        origin[1] + u * du[1] + v * dv[1],
        origin[2] + u * du[2] + v * dv[2],
      ];
    },
    covers(r) {
      return (
        r[0] >= uvBounds[0] - COVER_EPS &&
        r[1] >= uvBounds[1] - COVER_EPS &&
        r[2] <= uvBounds[2] + COVER_EPS &&
        r[3] <= uvBounds[3] + COVER_EPS
      );
    },
  };
  return { texture, triangles, set, residualM, normal };
}

/**
 * Groups the triangles that use one of `textures` into connected pieces and
 * fits each piece. Failed fits are reported, not thrown, so a caller can list
 * every bad piece of a model.
 */
export function fitPieces(mesh: DffMesh, textures: string[]): PieceFit[] {
  const wanted = new Set(textures.map((t) => t.toLowerCase()));
  const triCount = Math.floor(mesh.indices.length / 3);

  const parent = new Map<number, number>();
  const root = (x: number): number => {
    let r = x;
    while ((parent.get(r) ?? r) !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  const union = (a: number, b: number) => {
    if (!parent.has(a)) parent.set(a, a);
    if (!parent.has(b)) parent.set(b, b);
    const ra = root(a);
    const rb = root(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  const tris: number[] = [];
  for (let t = 0; t < triCount; t++) {
    const mat = mesh.materials[mesh.triMats[t]];
    if (!mat || !wanted.has(mat.name.toLowerCase())) continue;
    tris.push(t);
    const a = mesh.indices[t * 3];
    const b = mesh.indices[t * 3 + 1];
    const c = mesh.indices[t * 3 + 2];
    union(a, b);
    union(a, c);
  }

  const groups = new Map<number, number[]>();
  for (const t of tris) {
    const key = root(mesh.indices[t * 3]);
    const list = groups.get(key) ?? [];
    list.push(t);
    groups.set(key, list);
  }

  return [...groups.values()].map((group): PieceFit => {
    const mat = mesh.materials[mesh.triMats[group[0]]];
    const fit = fitPiece(mesh, mat.name, group);
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const t of group) {
      for (let k = 0; k < 3; k++) {
        const vi = mesh.indices[t * 3 + k];
        for (let axis = 0; axis < 3; axis++) {
          const c = mesh.verts[vi * 3 + axis];
          lo[axis] = Math.min(lo[axis], c);
          hi[axis] = Math.max(hi[axis], c);
        }
      }
    }
    const vi0 = mesh.indices[group[0] * 3];
    const point: Vec3 = [
      mesh.verts[vi0 * 3],
      mesh.verts[vi0 * 3 + 1],
      mesh.verts[vi0 * 3 + 2],
    ];
    let area = 0;
    for (const t of group) {
      const a = mesh.indices[t * 3];
      const b = mesh.indices[t * 3 + 1];
      const c = mesh.indices[t * 3 + 2];
      const e1 = [0, 1, 2].map((k) =>
        mesh.verts[b * 3 + k] - mesh.verts[a * 3 + k]
      );
      const e2 = [0, 1, 2].map((k) =>
        mesh.verts[c * 3 + k] - mesh.verts[a * 3 + k]
      );
      const cx = e1[1] * e2[2] - e1[2] * e2[1];
      const cy = e1[2] * e2[0] - e1[0] * e2[2];
      const cz = e1[0] * e2[1] - e1[1] * e2[0];
      area += 0.5 * Math.hypot(cx, cy, cz);
    }
    return { ...fit, lo, hi, point, area };
  });
}

/**
 * Clusters fitted pieces. Two pieces join a cluster when they lie on one
 * plane (0.05 m), face the same way (normals within 0.9 dot), and their
 * bounds touch or overlap within 0.15 m on every axis. Clusters are
 * transitive. Each cluster's map is that of its largest-area piece.
 * Pieces that fail the fit are skipped.
 */
export function clusterFits(
  fits: PieceFit[],
  planeTolM = 0.05,
  gapM = 0.15,
): FaceCluster[] {
  const ok = fits.filter((f) => f.set !== undefined);
  const parent = ok.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const joins = (a: PieceFit, b: PieceFit): boolean => {
    if (dot3(a.normal, b.normal) <= 0.9) return false;
    const offA = dot3(sub3(b.point, a.point), a.normal);
    const offB = dot3(sub3(a.point, b.point), b.normal);
    if (Math.abs(offA) > planeTolM || Math.abs(offB) > planeTolM) return false;
    for (let k = 0; k < 3; k++) {
      const gap = Math.max(0, b.lo[k] - a.hi[k], a.lo[k] - b.hi[k]);
      if (gap > gapM) return false;
    }
    return true;
  };
  for (let i = 0; i < ok.length; i++) {
    for (let j = i + 1; j < ok.length; j++) {
      if (joins(ok[i], ok[j])) parent[find(i)] = find(j);
    }
  }
  const byRoot = new Map<number, PieceFit[]>();
  ok.forEach((f, i) => {
    const r = find(i);
    byRoot.set(r, [...(byRoot.get(r) ?? []), f]);
  });
  return [...byRoot.values()].map((pieces) => {
    const area = (f: PieceFit) => f.set!.widthM * f.set!.heightM;
    const rep = pieces.reduce((best, f) => (area(f) > area(best) ? f : best));
    return {
      rep,
      pieces,
      area: pieces.reduce((sum, f) => sum + f.area, 0),
      coverage: pieces.map((f) => f.set!.uvBounds),
    };
  });
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * Returns one FaceQuadSet per connected flat piece that uses one of
 * `textures`. Throws, naming each piece, if any piece misses its affine map
 * by more than 0.01 m.
 */
export function analyzeFaces(mesh: DffMesh, textures: string[]): FaceQuadSet[] {
  const fits = fitPieces(mesh, textures);
  const bad = fits.filter((f) => f.error !== undefined);
  if (bad.length > 0) {
    throw new Error(bad.map((f) => `${f.texture}: ${f.error}`).join("; "));
  }
  return fits.map((f) => f.set!);
}

/**
 * Opaque window of greenback_128 in uv (pixels 3..124 x 19..107 of 128, the
 * largest fully opaque rectangle). The texture is a cut-out of the old sign
 * outline, so back quads map their panel into this window to keep all corners.
 */
export const GREENBACK_WINDOW: UvRect = [
  3 / 128,
  19 / 128,
  125 / 128,
  108 / 128,
];

/** The uv window a back material's quads map into, or null to map the panel as-is. */
export function backWindowFor(material: string): UvRect | null {
  return material.toLowerCase() === "greenback_128" ? GREENBACK_WINDOW : null;
}

/** Back material for a sign face: blue panels get the blue back, all others green. */
export function backMaterialFor(face: SignFace): string {
  return face.panels[0]?.background === "blue"
    ? "backblue_64"
    : "greenback_128";
}

/**
 * True when the face's panels cover a different area than the stock pieces of
 * its texture. Faces with keepOutline never need a rebuild. A face whose
 * texture is absent from `sets` needs one (and will fail in refaceDff).
 */
export function needsReface(face: SignFace, sets: FaceQuadSet[]): boolean {
  if (face.keepOutline) return false;
  const want = face.texture.toLowerCase();
  const stock = sets
    .filter((s) => s.texture.toLowerCase() === want)
    .map((s) => s.uvBounds);
  if (stock.length === 0) return true;
  const panels: UvRect[] = face.panels.map((p: Panel) => p.uv);

  // Compare the two unions cell by cell on the grid of all rectangle edges.
  const xs = [...new Set([...stock, ...panels].flatMap((r) => [r[0], r[2]]))]
    .sort((a, b) => a - b);
  const ys = [...new Set([...stock, ...panels].flatMap((r) => [r[1], r[3]]))]
    .sort((a, b) => a - b);
  const inside = (rects: UvRect[], x: number, y: number) =>
    rects.some((r) => x > r[0] && x < r[2] && y > r[1] && y < r[3]);
  for (let i = 0; i + 1 < xs.length; i++) {
    for (let j = 0; j + 1 < ys.length; j++) {
      const cx = (xs[i] + xs[i + 1]) / 2;
      const cy = (ys[j] + ys[j + 1]) / 2;
      if (inside(stock, cx, cy) !== inside(panels, cx, cy)) return true;
    }
  }
  return false;
}
