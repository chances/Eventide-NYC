/**
 * dff.ts
 *
 * RenderWare chunk and mesh builders shared by the sign model code:
 * build-speed-signs.ts (speed limit posts) and the sign face rebuild in
 * faces.ts / this file. Pure TypeScript: no Deno.* calls, so the browser
 * sign editor can import it too.
 */

import { parseDff } from "../../tools/mapper/lib/parsers/dff.ts";
import type { DffMesh } from "../../tools/mapper/lib/types.ts";
import type { SignFace } from "./spec.ts";
import {
  backMaterialFor,
  backWindowFor,
  clusterFits,
  fitPieces,
  type PieceFit,
  type UvRect,
} from "./faces.ts";

export const RW_VER = 0x0800ffff;
const enc = new TextEncoder();
const dec = new TextDecoder();

export function u32(val: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, val >>> 0, true);
  return b;
}

export function f32s(vals: number[]): Uint8Array {
  const b = new Uint8Array(vals.length * 4);
  const dv = new DataView(b.buffer);
  for (let i = 0; i < vals.length; i++) dv.setFloat32(i * 4, vals[i], true);
  return b;
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

export function rwChunk(
  type: number,
  payload: Uint8Array,
  ver = RW_VER,
): Uint8Array {
  const hdr = new Uint8Array(12);
  const dv = new DataView(hdr.buffer);
  dv.setUint32(0, type >>> 0, true);
  dv.setUint32(4, payload.length >>> 0, true);
  dv.setUint32(8, ver >>> 0, true);
  return concat([hdr, payload]);
}

export function rwString(str: string): Uint8Array {
  const raw = enc.encode(str);
  const paddedLen = Math.max(4, Math.ceil((raw.length + 1) / 4) * 4);
  const buf = new Uint8Array(paddedLen);
  buf.set(raw);
  return rwChunk(0x02, buf);
}

export interface MeshBuilder {
  verts: [number, number, number][];
  uvs: [number, number][];
  prelit: number[];
  tris: { a: number; b: number; c: number; mat: number }[];
}

export function addQuad(
  m: MeshBuilder,
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  uv0: [number, number],
  uv1: [number, number],
  uv2: [number, number],
  uv3: [number, number],
  mat: number,
  color: number,
) {
  const base = m.verts.length;
  m.verts.push(p0, p1, p2, p3);
  m.uvs.push(uv0, uv1, uv2, uv3);
  m.prelit.push(color, color, color, color);
  // Winding (p0 -> p1 -> p2) produces outward normal (p1 - p0) x (p2 - p0)
  m.tris.push({ a: base + 0, b: base + 1, c: base + 2, mat });
  m.tris.push({ a: base + 0, b: base + 2, c: base + 3, mat });
}

export function addBox(
  m: MeshBuilder,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  frontMat: number,
  otherMat: number,
  frontColor: number,
  otherColor: number,
  topMat: number = otherMat,
) {
  // -Y face (front)
  addQuad(
    m,
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y0, z1],
    [x0, y0, z1],
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
    frontMat,
    frontColor,
  );
  // +Y face (back)
  addQuad(
    m,
    [x1, y1, z0],
    [x0, y1, z0],
    [x0, y1, z1],
    [x1, y1, z1],
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
    otherMat,
    otherColor,
  );
  // -X face (left)
  addQuad(
    m,
    [x0, y1, z0],
    [x0, y0, z0],
    [x0, y0, z1],
    [x0, y1, z1],
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
    otherMat,
    otherColor,
  );
  // +X face (right)
  addQuad(
    m,
    [x1, y0, z0],
    [x1, y1, z0],
    [x1, y1, z1],
    [x1, y0, z1],
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
    otherMat,
    otherColor,
  );
  // +Z face (top)
  addQuad(
    m,
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
    topMat,
    otherColor,
  );
  // -Z face (bottom)
  addQuad(
    m,
    [x0, y1, z0],
    [x1, y1, z0],
    [x1, y0, z0],
    [x0, y0, z0],
    [0, 1],
    [1, 1],
    [1, 0],
    [0, 0],
    otherMat,
    otherColor,
  );
}

export function buildMaterialChunk(texName: string): Uint8Array {
  const matStruct = new Uint8Array(28);
  const mdv = new DataView(matStruct.buffer);
  mdv.setUint32(0, 0, true); // flags
  mdv.setUint32(4, 0xffffffff, true); // color RGBA
  mdv.setUint32(8, 0, true); // unused
  mdv.setUint32(12, 1, true); // isTextured
  mdv.setFloat32(16, 1.0, true); // ambient
  mdv.setFloat32(20, 0.05, true); // specular
  mdv.setFloat32(24, 1.0, true); // diffuse

  const texStruct = u32(0x1102); // filter=LINEAR, uAddressing=WRAP, vAddressing=WRAP
  const texChunk = rwChunk(
    0x06,
    concat([
      rwChunk(0x01, texStruct),
      rwString(texName),
      rwString(""),
      rwChunk(0x03, new Uint8Array(0)),
    ]),
  );

  return rwChunk(
    0x07,
    concat([
      rwChunk(0x01, matStruct),
      texChunk,
      rwChunk(0x03, new Uint8Array(0)),
    ]),
  );
}

// ============================================================================
// Geometry encoding, shared by buildNewSignDff and refaceDff
// ============================================================================

type Vec3 = [number, number, number];

export interface GeometryVersions {
  geometry: number;
  struct: number;
  matList: number;
  ext: number;
  binMesh: number;
}

/** One RW geometry. `normals` is null when the geometry has none. */
export interface GeometryData extends MeshBuilder {
  flags: number;
  surface: Uint8Array; // 12 bytes: ambient, specular, diffuse
  normals: Vec3[] | null;
  matChunks: Uint8Array[]; // full 0x07 material chunks, in index order
  matListStruct: Uint8Array; // 0x01 payload of the material list
  ext: Uint8Array[]; // full extension children, except BinMeshPLG
  vers: GeometryVersions;
}

function encodeBinMeshPlg(
  tris: MeshBuilder["tris"],
  ver: number,
): Uint8Array {
  const byMat = new Map<number, number[]>();
  for (const t of tris) {
    const list = byMat.get(t.mat) ?? [];
    list.push(t.a, t.b, t.c);
    byMat.set(t.mat, list);
  }
  const mats = [...byMat.keys()].sort((x, y) => x - y);
  const total = tris.length * 3;
  const body = new Uint8Array(12 + mats.length * 8 + total * 4);
  const dv = new DataView(body.buffer);
  dv.setUint32(0, 0, true); // triangle list
  dv.setUint32(4, mats.length, true);
  dv.setUint32(8, total, true);
  let o = 12;
  for (const mat of mats) {
    const indices = byMat.get(mat)!;
    dv.setUint32(o, indices.length, true);
    dv.setUint32(o + 4, mat, true);
    o += 8;
    for (const idx of indices) {
      dv.setUint32(o, idx, true);
      o += 4;
    }
  }
  return rwChunk(0x50e, body, ver);
}

/** Encodes one 0x0F geometry chunk. The bounding sphere comes from the vertices. */
export function encodeGeometry(g: GeometryData): Uint8Array {
  const n = g.verts.length;
  const nTri = g.tris.length;
  const hasPrelit = (g.flags & 0x08) !== 0;
  const hasUv = (g.flags & 0x04) !== 0;
  const hasNormals = g.normals !== null;
  const size = 28 + (hasPrelit ? n * 4 : 0) + (hasUv ? n * 8 : 0) + nTri * 8 +
    16 + 8 + n * 12 + (hasNormals ? n * 12 : 0);
  const body = new Uint8Array(size);
  const dv = new DataView(body.buffer);
  dv.setUint32(0, g.flags >>> 0, true);
  dv.setUint32(4, nTri, true);
  dv.setUint32(8, n, true);
  dv.setUint32(12, 1, true); // one morph target
  body.set(g.surface, 16);

  let q = 28;
  if (hasPrelit) {
    for (let i = 0; i < n; i++) {
      dv.setUint32(q, g.prelit[i] >>> 0, true);
      q += 4;
    }
  }
  if (hasUv) {
    for (let i = 0; i < n; i++) {
      dv.setFloat32(q, g.uvs[i][0], true);
      dv.setFloat32(q + 4, g.uvs[i][1], true);
      q += 8;
    }
  }
  for (const t of g.tris) {
    dv.setUint16(q, t.b, true);
    dv.setUint16(q + 2, t.a, true);
    dv.setUint16(q + 4, t.mat, true);
    dv.setUint16(q + 6, t.c, true);
    q += 8;
  }

  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const v of g.verts) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], v[k]);
      hi[k] = Math.max(hi[k], v[k]);
    }
  }
  const center: Vec3 = [0, 1, 2].map((k) => (lo[k] + hi[k]) / 2) as Vec3;
  let radius = 0;
  for (const v of g.verts) {
    radius = Math.max(
      radius,
      Math.hypot(v[0] - center[0], v[1] - center[1], v[2] - center[2]),
    );
  }
  dv.setFloat32(q, center[0], true);
  dv.setFloat32(q + 4, center[1], true);
  dv.setFloat32(q + 8, center[2], true);
  dv.setFloat32(q + 12, radius, true);
  dv.setUint32(q + 16, 1, true); // hasPositions
  dv.setUint32(q + 20, hasNormals ? 1 : 0, true);
  q += 24;
  for (const v of g.verts) {
    dv.setFloat32(q, v[0], true);
    dv.setFloat32(q + 4, v[1], true);
    dv.setFloat32(q + 8, v[2], true);
    q += 12;
  }
  if (g.normals) {
    for (const v of g.normals) {
      dv.setFloat32(q, v[0], true);
      dv.setFloat32(q + 4, v[1], true);
      dv.setFloat32(q + 8, v[2], true);
      q += 12;
    }
  }

  const matList = rwChunk(
    0x08,
    concat([rwChunk(0x01, g.matListStruct, g.vers.matList), ...g.matChunks]),
    g.vers.matList,
  );
  const ext = rwChunk(
    0x03,
    concat([encodeBinMeshPlg(g.tris, g.vers.binMesh), ...g.ext]),
    g.vers.ext,
  );
  return rwChunk(
    0x0f,
    concat([rwChunk(0x01, body, g.vers.struct), matList, ext]),
    g.vers.geometry,
  );
}

// ============================================================================
// Sign face quads
// ============================================================================

interface Corner {
  p: Vec3;
  uv: [number, number];
}

/**
 * Adds a quad whose outward normal is `normal`. The corners are given in
 * order around the quad; the quad is reversed when its winding faces away.
 */
function pushQuad(
  m: GeometryData,
  corners: Corner[],
  normal: Vec3,
  mat: number,
  color = 0xffffffff,
) {
  const sub = (
    a: Vec3,
    b: Vec3,
  ): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cr = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const c0 = corners[0].p;
  const w = cr(sub(corners[1].p, c0), sub(corners[2].p, c0));
  const o = w[0] * normal[0] + w[1] * normal[1] + w[2] * normal[2] < 0
    ? [corners[0], corners[3], corners[2], corners[1]]
    : corners;
  addQuad(
    m,
    o[0].p,
    o[1].p,
    o[2].p,
    o[3].p,
    o[0].uv,
    o[1].uv,
    o[2].uv,
    o[3].uv,
    mat,
    color,
  );
  if (m.normals) {
    for (let i = 0; i < 4; i++) m.normals.push(normal);
  }
}

/** Front corners of a texture rectangle, v = 0 at the top, u = 0 at the left. */
function frontCorners(
  toModel: (u: number, v: number) => Vec3,
  r: [number, number, number, number],
): Corner[] {
  const [u0, v0, u1, v1] = r;
  return [
    { p: toModel(u0, v0), uv: [u0, v0] },
    { p: toModel(u1, v0), uv: [u1, v0] },
    { p: toModel(u1, v1), uv: [u1, v1] },
    { p: toModel(u0, v1), uv: [u0, v1] },
  ];
}

/**
 * Back corners of the same rectangle: same positions, u mirrored so the text
 * reads from behind. With a `window`, the rectangle's uv is mapped linearly
 * into that window of the texture (see backWindowFor); otherwise uv is kept.
 */
function backCorners(
  toModel: (u: number, v: number) => Vec3,
  r: [number, number, number, number],
  window: UvRect | null = null,
): Corner[] {
  const [u0, v0, u1, v1] = r;
  const uv = (u: number, v: number): [number, number] => {
    if (window === null) return [u, v];
    const s = (u - u0) / (u1 - u0);
    const t = (v - v0) / (v1 - v0);
    return [
      window[0] + s * (window[2] - window[0]),
      window[1] + t * (window[3] - window[1]),
    ];
  };
  return [
    { p: toModel(u0, v0), uv: uv(u1, v0) },
    { p: toModel(u1, v0), uv: uv(u0, v0) },
    { p: toModel(u1, v1), uv: uv(u0, v1) },
    { p: toModel(u0, v1), uv: uv(u1, v1) },
  ];
}

function checkPanelUv(face: SignFace, uv: [number, number, number, number]) {
  if (!(uv[2] > uv[0] && uv[3] > uv[1])) {
    throw new Error(`${face.id}: panel uv [${uv.join(", ")}] has no area`);
  }
}

// ============================================================================
// New sign model
// ============================================================================

/** Physical size of the texture: the largest meters-per-uv-unit over the panels. */
export function plateSize(face: SignFace): { w: number; h: number } {
  let w = 0;
  let h = 0;
  for (const p of face.panels) {
    checkPanelUv(face, p.uv);
    w = Math.max(w, p.widthM / (p.uv[2] - p.uv[0]));
    h = Math.max(h, p.heightM / (p.uv[3] - p.uv[1]));
  }
  return { w, h };
}

/** Wraps one geometry in the frame, atomic and clump chunks of a one-piece model. */
function clumpOf(geometry: Uint8Array, frameName: string): Uint8Array {
  const frameStruct = concat([
    u32(1),
    f32s([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
    u32(0xffffffff),
    u32(0),
  ]);
  const frameExt = rwChunk(0x03, rwChunk(0x0253f2fe, enc.encode(frameName)));
  const frameList = rwChunk(
    0x0e,
    concat([rwChunk(0x01, frameStruct), frameExt]),
  );
  const geomList = rwChunk(0x1a, concat([rwChunk(0x01, u32(1)), geometry]));
  const atomicStruct = concat([u32(0), u32(0), u32(5), u32(0)]);
  const atomicExt = rwChunk(0x03, rwChunk(0x120, u32(0)));
  const atomic = rwChunk(
    0x14,
    concat([rwChunk(0x01, atomicStruct), atomicExt]),
  );
  return rwChunk(
    0x10,
    concat([
      rwChunk(0x01, u32(1)),
      frameList,
      geomList,
      atomic,
      rwChunk(0x03, new Uint8Array(0)),
    ]),
  );
}

/**
 * A new sign model: a plate in the XZ plane at y = -0.03 with its top edge at
 * z = H and its bottom edge at z = 0, one front quad per panel, a mirrored back
 * quad per panel, and a post from z = -postHeightM up to the plate top.
 */
export function buildNewSignDff(face: SignFace): Uint8Array {
  const { w, h } = plateSize(face);
  const y = -0.03;
  const toModel = (
    u: number,
    v: number,
  ): Vec3 => [-w / 2 + u * w, y, h - v * h];
  const frontN: Vec3 = [0, -1, 0];
  const backN: Vec3 = [0, 1, 0];
  const back = backMaterialFor(face);
  const MAT = { front: 0, back: 1, post: 2, metal: 3 };

  const m: GeometryData = {
    verts: [],
    uvs: [],
    prelit: [],
    tris: [],
    normals: null,
    flags: 0x0001002c,
    surface: f32s([1, 1, 1]),
    matChunks: [face.texture, back, "sign_post", "signmetal"].map(
      buildMaterialChunk,
    ),
    matListStruct: concat([
      u32(4),
      u32(0xffffffff),
      u32(0xffffffff),
      u32(0xffffffff),
      u32(0xffffffff),
    ]),
    ext: [rwChunk(0x105, u32(0))],
    vers: {
      geometry: RW_VER,
      struct: RW_VER,
      matList: RW_VER,
      ext: RW_VER,
      binMesh: RW_VER,
    },
  };

  for (const p of face.panels) {
    pushQuad(m, frontCorners(toModel, p.uv), frontN, MAT.front);
    pushQuad(
      m,
      backCorners(toModel, p.uv, backWindowFor(back)),
      backN,
      MAT.back,
    );
  }

  // Post: a box behind the plate, sign_post on the sides and signmetal on the cap.
  addBox(
    m,
    -0.025,
    -0.025,
    -(face.newModel?.postHeightM ?? 1.56),
    0.025,
    0.03,
    h,
    MAT.post,
    MAT.post,
    0xff9e9e9e,
    0xff8a8a8a,
    MAT.metal,
  );

  return clumpOf(encodeGeometry(m), face.models[0] ?? face.id);
}

// ============================================================================
// Stock model reface
// ============================================================================

interface Hdr {
  type: number;
  ver: number;
  start: number; // payload start; the chunk header is 12 bytes before it
  end: number; // payload end, exclusive
}

function hdrAt(bytes: Uint8Array, off: number): Hdr {
  if (off + 12 > bytes.length) {
    throw new Error("dff: chunk header runs past the end of the file");
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = off + 12 + dv.getUint32(off + 4, true);
  if (end > bytes.length) {
    throw new Error("dff: chunk runs past the end of the file");
  }
  return {
    type: dv.getUint32(off, true),
    ver: dv.getUint32(off + 8, true),
    start: off + 12,
    end,
  };
}

function childrenOf(bytes: Uint8Array, h: Hdr): Hdr[] {
  const out: Hdr[] = [];
  let off = h.start;
  while (off < h.end) {
    const c = hdrAt(bytes, off);
    if (c.end > h.end) throw new Error("dff: child chunk runs past its parent");
    out.push(c);
    off = c.end;
  }
  return out;
}

function firstOf(kids: Hdr[], type: number): Hdr | undefined {
  return kids.find((k) => k.type === type);
}

/** The whole chunk, header included, as a copy. */
function rawOf(bytes: Uint8Array, h: Hdr): Uint8Array {
  return bytes.slice(h.start - 12, h.end);
}

function materialName(bytes: Uint8Array, mat: Hdr): string {
  const tex = firstOf(childrenOf(bytes, mat), 0x06);
  const str = tex && firstOf(childrenOf(bytes, tex), 0x02);
  return str
    ? dec.decode(bytes.subarray(str.start, str.end)).split("\0")[0]
    : "";
}

/** Reads one 0x0F geometry into editable arrays, keeping its raw extras. */
function readGeometry(
  bytes: Uint8Array,
  h: Hdr,
): { hdr: Hdr; data: GeometryData; names: string[] } {
  const kids = childrenOf(bytes, h);
  const st = firstOf(kids, 0x01);
  const ml = firstOf(kids, 0x08);
  const ext = firstOf(kids, 0x03);
  if (!st || !ml) {
    throw new Error("dff: geometry without a struct or material list");
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = dv.getUint32(st.start, true);
  const nTri = dv.getUint32(st.start + 4, true);
  const nVert = dv.getUint32(st.start + 8, true);
  const nMorph = dv.getUint32(st.start + 12, true);
  if (nMorph !== 1) {
    throw new Error(`dff: ${nMorph} morph targets is not supported`);
  }
  if (flags & 0x80) throw new Error("dff: a second UV set is not supported");

  let p = st.start + 16;
  const surface = bytes.slice(p, p + 12);
  p += 12;
  const prelit: number[] = [];
  if (flags & 0x08) {
    for (let i = 0; i < nVert; i++, p += 4) prelit.push(dv.getUint32(p, true));
  }
  const uvs: [number, number][] = [];
  if (flags & 0x04) {
    for (let i = 0; i < nVert; i++, p += 8) {
      uvs.push([dv.getFloat32(p, true), dv.getFloat32(p + 4, true)]);
    }
  }
  const tris: MeshBuilder["tris"] = [];
  for (let t = 0; t < nTri; t++, p += 8) {
    tris.push({
      a: dv.getUint16(p + 2, true),
      b: dv.getUint16(p, true),
      c: dv.getUint16(p + 6, true),
      mat: dv.getUint16(p + 4, true),
    });
  }
  p += 16; // bounding sphere, rebuilt on write
  const flagVerts = dv.getUint32(p, true);
  const flagNorms = dv.getUint32(p + 4, true);
  p += 8;
  if (!flagVerts) throw new Error("dff: geometry without positions");
  const verts: Vec3[] = [];
  for (let i = 0; i < nVert; i++, p += 12) {
    verts.push([
      dv.getFloat32(p, true),
      dv.getFloat32(p + 4, true),
      dv.getFloat32(p + 8, true),
    ]);
  }
  let normals: Vec3[] | null = null;
  if ((flags & 0x10) || flagNorms) {
    normals = [];
    for (let i = 0; i < nVert; i++, p += 12) {
      normals.push([
        dv.getFloat32(p, true),
        dv.getFloat32(p + 4, true),
        dv.getFloat32(p + 8, true),
      ]);
    }
  }

  const matHdrs = childrenOf(bytes, ml).filter((c) => c.type === 0x07);
  const mlStruct = firstOf(childrenOf(bytes, ml), 0x01);
  const extKids = ext ? childrenOf(bytes, ext) : [];
  const binHdr = firstOf(extKids, 0x50e);
  const data: GeometryData = {
    verts,
    uvs,
    prelit,
    tris,
    normals,
    flags,
    surface,
    matChunks: matHdrs.map((m) => rawOf(bytes, m)),
    matListStruct: mlStruct
      ? bytes.slice(mlStruct.start, mlStruct.end)
      : u32(0),
    ext: extKids.filter((k) => k.type !== 0x50e).map((k) => rawOf(bytes, k)),
    vers: {
      geometry: h.ver,
      struct: st.ver,
      matList: ml.ver,
      ext: ext?.ver ?? RW_VER,
      binMesh: binHdr?.ver ?? RW_VER,
    },
  };
  return { hdr: h, data, names: matHdrs.map((m) => materialName(bytes, m)) };
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

/**
 * A piece's own in-plane frame: `axisS` runs along the plane (horizontal for a
 * sign), `axisT` up it, and `lo`/`hi` bound the piece's vertices in that frame.
 * World-axis bounds would wrongly reject a sign turned off the axes.
 */
interface PieceFrame {
  origin: Vec3;
  axisS: Vec3;
  axisT: Vec3;
  lo: [number, number];
  hi: [number, number];
}

function pieceFrame(mesh: DffMesh, f: PieceFit): PieceFrame {
  const n = f.normal;
  let axisS = cross3([0, 0, 1], n);
  if (Math.hypot(axisS[0], axisS[1], axisS[2]) < 1e-6) axisS = [1, 0, 0];
  axisS = normalize3(axisS);
  const axisT = normalize3(cross3(n, axisS));
  const lo: [number, number] = [Infinity, Infinity];
  const hi: [number, number] = [-Infinity, -Infinity];
  for (const t of f.triangles) {
    for (let k = 0; k < 3; k++) {
      const vi = mesh.indices[t * 3 + k];
      const p: Vec3 = [
        mesh.verts[vi * 3],
        mesh.verts[vi * 3 + 1],
        mesh.verts[vi * 3 + 2],
      ];
      const s = dot3(sub3(p, f.point), axisS);
      const u = dot3(sub3(p, f.point), axisT);
      lo[0] = Math.min(lo[0], s);
      lo[1] = Math.min(lo[1], u);
      hi[0] = Math.max(hi[0], s);
      hi[1] = Math.max(hi[1], u);
    }
  }
  return { origin: f.point, axisS, axisT, lo, hi };
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize3(a: Vec3): Vec3 {
  const len = Math.hypot(a[0], a[1], a[2]);
  return len > 1e-12 ? [a[0] / len, a[1] / len, a[2] / len] : [0, 0, 0];
}

function triNormal(p: Vec3[]): Vec3 {
  const e1 = sub3(p[1], p[0]);
  const e2 = sub3(p[2], p[0]);
  const n: Vec3 = [
    e1[1] * e2[2] - e1[2] * e2[1],
    e1[2] * e2[0] - e1[0] * e2[2],
    e1[0] * e2[1] - e1[1] * e2[0],
  ];
  const len = Math.hypot(n[0], n[1], n[2]);
  return len > 1e-9 ? [n[0] / len, n[1] / len, n[2] / len] : [0, 0, 0];
}

/**
 * Rebuilds one face of a stock model. Stock pieces of the face texture form
 * clusters (touching, coplanar, facing the same way). A cluster gets the
 * panels only when its stock area is at least half the largest cluster's;
 * smaller clusters (plaques, tabs) are removed and get nothing. A cluster gets
 * a mirrored back quad only when it had stock back triangles, in that same
 * material; the back keeps the stock back's depth and the quads take the
 * stock front's average prelit colour. With `retire`, the face's triangles
 * and their backs are deleted and no panels are drawn. Other geometry and
 * chunks are copied.
 */
/** How far behind a stock front a front triangle may sit, in metres. */
const MAX_FRONT_BEHIND_M = 0.2;
/**
 * How far behind a stock front a back triangle may sit, in metres. Deeper
 * stock backs (sign2sub, subsign1, suburbansigns) reach 0.62 m. Only triangles
 * that lie inside the sign's outline count, so walls, posts and gantries do not.
 */
const MAX_BACK_BEHIND_M = 0.7;

function refaceOne(
  bytes: Uint8Array,
  face: SignFace,
  retire: boolean,
): Uint8Array {
  const mesh: DffMesh | null = parseDff(bytes, face.id, face.id);
  if (!mesh) throw new Error(`${face.id}: not a DFF clump`);
  const fits = fitPieces(mesh, [face.texture]);
  const bad = fits.find((f) => f.error !== undefined);
  if (bad) throw new Error(`${face.id}: ${bad.error}`);
  if (fits.length === 0) {
    throw new Error(`${face.id}: no ${face.texture} triangles in the model`);
  }
  for (const f of fits) {
    if (Math.hypot(f.normal[0], f.normal[1], f.normal[2]) < 0.5) {
      throw new Error(`${face.id}: ${face.texture} piece has no usable normal`);
    }
  }

  const clusters = clusterFits(fits);
  const maxArea = Math.max(...clusters.map((c) => c.area));

  const root = hdrAt(bytes, 0);
  if (root.type !== 0x10) throw new Error(`${face.id}: not a DFF clump`);
  const rootKids = childrenOf(bytes, root);
  const listHdr = firstOf(rootKids, 0x1a);
  if (!listHdr) throw new Error(`${face.id}: no geometry list`);
  const listKids = childrenOf(bytes, listHdr);
  const geoms = listKids
    .filter((k) => k.type === 0x0f)
    .map((h) => readGeometry(bytes, h));

  const tex = face.texture.toLowerCase();
  // A point lies on a piece when it is between 0.05 m in front of it and
  // `behind` metres behind it, and within the piece's outline in its own plane
  // (see pieceFrame; the normal axis is the depth test, not a bound).
  const frames = new Map<PieceFit, PieceFrame>();
  const nearFit = (p: Vec3, f: PieceFit, behind: number) => {
    const depth = dot3(sub3(p, f.point), f.normal);
    if (!(depth > -behind && depth < 0.05)) return false;
    let fr = frames.get(f);
    if (!fr) {
      fr = pieceFrame(mesh, f);
      frames.set(f, fr);
    }
    const d = sub3(p, fr.origin);
    const s = dot3(d, fr.axisS);
    const t = dot3(d, fr.axisT);
    return s >= fr.lo[0] - 0.05 && s <= fr.hi[0] + 0.05 &&
      t >= fr.lo[1] - 0.05 && t <= fr.hi[1] + 0.05;
  };

  // Removal: every triangle of the face texture is a front triangle. Any other
  // triangle that faces against a cluster normal and lies on that cluster's
  // pieces is that cluster's stock back. The first such material per cluster
  // is kept as the back material, with its depth behind the front. Front
  // vertex colours are summed per cluster for the prelit average.
  const backOf = new Map<
    number,
    { name: string; gi: number; mat: number; depth: number }
  >();
  const frontSum = new Map<number, number[]>();
  const frontCount = new Map<number, number>();
  let host = -1;
  const removed = geoms.map(({ data, names }, gi) =>
    data.tris.map((t) => {
      const name = names[t.mat] ?? "";
      const pts = [t.a, t.b, t.c].map((vi) => data.verts[vi]);
      const n = triNormal(pts);
      if (name.toLowerCase() === tex) {
        if (host < 0) host = gi;
        const ci = clusters.findIndex((c) =>
          dot3(n, c.rep.normal) > 0.9 &&
          pts.every((p) =>
            c.pieces.some((f) => nearFit(p, f, MAX_FRONT_BEHIND_M))
          )
        );
        if (ci >= 0) {
          const sum = frontSum.get(ci) ?? [0, 0, 0, 0];
          for (const vi of [t.a, t.b, t.c]) {
            const col = data.prelit[vi] ?? 0xffffffff;
            for (let k = 0; k < 4; k++) sum[k] += (col >>> (8 * k)) & 0xff;
          }
          frontSum.set(ci, sum);
          frontCount.set(ci, (frontCount.get(ci) ?? 0) + 3);
        }
        return true;
      }
      const ci = clusters.findIndex((c) =>
        dot3(n, c.rep.normal) < -0.9 &&
        pts.every((p) => c.pieces.some((f) => nearFit(p, f, MAX_BACK_BEHIND_M)))
      );
      if (ci < 0) return false;
      if (!backOf.has(ci)) {
        const rep = clusters[ci].rep;
        const depth = pts.reduce(
          (s, p) => s + dot3(sub3(p, rep.point), rep.normal),
          0,
        ) / 3;
        backOf.set(ci, { name, gi, mat: t.mat, depth });
      }
      return true;
    })
  );
  if (host < 0) {
    throw new Error(`${face.id}: no ${face.texture} triangles in the model`);
  }
  /** Average stock prelit of a cluster's front, per RGBA byte; white when none. */
  const avgPrelit = (ci: number): number => {
    const sum = frontSum.get(ci);
    const count = frontCount.get(ci) ?? 0;
    if (!sum || count === 0) return 0xffffffff;
    let out = 0;
    for (let k = 0; k < 4; k++) {
      out += Math.round(sum[k] / count) * 2 ** (8 * k);
    }
    return out >>> 0;
  };

  const geomBytes = geoms.map(({ hdr, data, names }, gi) => {
    if (gi !== host && !removed[gi].some(Boolean)) return rawOf(bytes, hdr);

    const remap = new Map<number, number>();
    const verts: Vec3[] = [];
    const uvs: [number, number][] = [];
    const prelit: number[] = [];
    const normals: Vec3[] | null = data.normals ? [] : null;
    const addVert = (vi: number): number => {
      let out = remap.get(vi);
      if (out === undefined) {
        out = verts.length;
        remap.set(vi, out);
        verts.push(data.verts[vi]);
        uvs.push(data.uvs[vi] ?? [0, 0]);
        prelit.push(data.prelit[vi] ?? 0xffffffff);
        normals?.push(data.normals![vi]);
      }
      return out;
    };
    const tris: MeshBuilder["tris"] = [];
    data.tris.forEach((t, i) => {
      if (removed[gi][i]) return;
      tris.push({
        a: addVert(t.a),
        b: addVert(t.b),
        c: addVert(t.c),
        mat: t.mat,
      });
    });

    const m: GeometryData = {
      ...data,
      verts,
      uvs,
      prelit,
      tris,
      normals,
      matChunks: [...data.matChunks],
      matListStruct: data.matListStruct,
    };
    if (gi === host) {
      const frontIdx = names.findIndex((n) => n.toLowerCase() === tex);
      const hostNames = [...names];
      let added = 0;
      // Index of a material in the host, copying its chunk in when absent.
      const materialIndex = (name: string, chunkSource: Uint8Array): number => {
        const found = hostNames.findIndex((n) =>
          n.toLowerCase() === name.toLowerCase()
        );
        if (found >= 0) return found;
        hostNames.push(name);
        m.matChunks.push(chunkSource);
        added++;
        return hostNames.length - 1;
      };

      const plan: {
        c: (typeof clusters)[number];
        ci: number;
        backIdx: number;
        backWin: UvRect | null;
        depth: number;
      }[] = [];
      clusters.forEach((c, ci) => {
        if (retire || c.area < 0.5 * maxArea) return;
        const back = backOf.get(ci);
        const backIdx = back
          ? materialIndex(back.name, geoms[back.gi].data.matChunks[back.mat])
          : -1;
        plan.push({
          c,
          ci,
          backIdx,
          backWin: back ? backWindowFor(back.name) : null,
          depth: back?.depth ?? 0,
        });
      });

      if (added > 0) {
        const count = new DataView(
          data.matListStruct.buffer,
          data.matListStruct.byteOffset,
          data.matListStruct.byteLength,
        ).getUint32(0, true);
        if (data.matListStruct.length !== 4 + 4 * count) {
          throw new Error(`${face.id}: unsupported material list`);
        }
        const extra: Uint8Array[] = [];
        for (let i = 0; i < added; i++) extra.push(u32(0xffffffff));
        m.matListStruct = concat([
          u32(count + added),
          data.matListStruct.subarray(4),
          ...extra,
        ]);
      }

      for (const { c, ci, backIdx, backWin, depth } of plan) {
        const toModel = c.rep.set!.toModel;
        const n = c.rep.normal;
        const backN: Vec3 = [-n[0], -n[1], -n[2]];
        // The stock back sits `depth` (negative) behind the front plane.
        const toBack = (u: number, v: number): Vec3 => {
          const p = toModel(u, v);
          return [
            p[0] + depth * n[0],
            p[1] + depth * n[1],
            p[2] + depth * n[2],
          ];
        };
        const prelit = avgPrelit(ci);
        for (const panel of face.panels) {
          checkPanelUv(face, panel.uv);
          pushQuad(m, frontCorners(toModel, panel.uv), n, frontIdx, prelit);
          if (backIdx >= 0) {
            pushQuad(
              m,
              backCorners(toBack, panel.uv, backWin),
              backN,
              backIdx,
              prelit,
            );
          }
        }
      }
    }
    return encodeGeometry(m);
  });

  let gi = 0;
  const listParts = listKids.map((c) =>
    c.type === 0x0f ? geomBytes[gi++] : rawOf(bytes, c)
  );
  const newList = rwChunk(0x1a, concat(listParts), listHdr.ver);
  const rootParts = rootKids.map((c) =>
    c.type === 0x1a ? newList : rawOf(bytes, c)
  );
  return rwChunk(0x10, concat(rootParts), root.ver);
}

/**
 * Returns a copy of a stock sign model with each face's triangles rebuilt
 * from its panels: each face group (pieces with one map) gets each panel once,
 * plus one mirrored back quad per panel.
 * Non-sign geometry, prelit colours and other chunks are kept. Throws for a
 * keepOutline face in `faces`, because world meshes are never rebuilt.
 * `retired` faces (a model's `retireFrom` entries) only lose their stock
 * triangles and backs; they may be keepOutline, since the world mesh that
 * shares the texture is left alone.
 */
export function refaceDff(
  stock: Uint8Array,
  faces: SignFace[],
  retired: SignFace[] = [],
): Uint8Array {
  for (const face of faces) {
    if (face.keepOutline) {
      throw new Error(`${face.id}: keepOutline faces are not rebuilt`);
    }
  }
  let out = stock;
  for (const face of retired) out = refaceOne(out, face, true);
  for (const face of faces) out = refaceOne(out, face, false);
  return out;
}

/** One quad of a hand-built model: its material, corners in order, and outward normal. */
export interface QuadSpec {
  material: string;
  corners: { p: Vec3; uv: [number, number] }[];
  normal: Vec3;
  /** RGBA as a u32, applied to all four corners. Default white. */
  color?: number;
}

/**
 * Builds a one-geometry model from explicit quads. Materials are created in
 * the order of their first use. Used to make stock models with pieces at
 * different scales in tests.
 */
export function buildQuadDff(quads: QuadSpec[], frameName: string): Uint8Array {
  const names: string[] = [];
  const m: GeometryData = {
    verts: [],
    uvs: [],
    prelit: [],
    tris: [],
    normals: null,
    flags: 0x0001002c,
    surface: f32s([1, 1, 1]),
    matChunks: [],
    matListStruct: u32(0),
    ext: [rwChunk(0x105, u32(0))],
    vers: {
      geometry: RW_VER,
      struct: RW_VER,
      matList: RW_VER,
      ext: RW_VER,
      binMesh: RW_VER,
    },
  };
  for (const q of quads) {
    let idx = names.indexOf(q.material);
    if (idx < 0) {
      idx = names.length;
      names.push(q.material);
    }
    pushQuad(m, q.corners, q.normal, idx, q.color ?? 0xffffffff);
  }
  m.matChunks = names.map(buildMaterialChunk);
  m.matListStruct = concat([
    u32(names.length),
    ...names.map(() => u32(0xffffffff)),
  ]);
  return clumpOf(encodeGeometry(m), frameName);
}
