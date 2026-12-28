import type { DffMaterial, DffMesh } from "../types.ts";

const dec = new TextDecoder();

interface RwChunk {
  type: number;
  size: number;
  start: number;
  end: number;
}

function readChunk(dv: DataView, off: number): RwChunk {
  const type = dv.getUint32(off, true);
  const size = dv.getUint32(off + 4, true);
  return { type, size, start: off + 12, end: off + 12 + size };
}

function listChildren(dv: DataView, start: number, end: number): RwChunk[] {
  const out: RwChunk[] = [];
  let off = start;
  while (off + 12 <= end) {
    const ch = readChunk(dv, off);
    if (ch.end > end || ch.size < 0) break;
    out.push(ch);
    off = ch.end;
  }
  return out;
}

function parseMaterialList(
  dv: DataView,
  bytes: Uint8Array,
  matListChunk: RwChunk,
): DffMaterial[] {
  const out: DffMaterial[] = [];
  const children = listChildren(dv, matListChunk.start, matListChunk.end);
  for (const ch of children) {
    if (ch.type !== 0x07) continue; // Material
    const mChildren = listChildren(dv, ch.start, ch.end);
    const mStruct = mChildren.find((c) => c.type === 0x01);
    let color: [number, number, number, number] = [200, 200, 200, 255];
    if (mStruct && mStruct.start + 8 <= mStruct.end) {
      color = [
        bytes[mStruct.start + 4],
        bytes[mStruct.start + 5],
        bytes[mStruct.start + 6],
        bytes[mStruct.start + 7],
      ];
    }
    let name = "";
    let maskName = "";
    const texChunk = mChildren.find((c) => c.type === 0x06); // Texture
    if (texChunk) {
      const strs = listChildren(dv, texChunk.start, texChunk.end).filter(
        (c) => c.type === 0x02,
      );
      if (strs[0]) {
        name = dec.decode(bytes.subarray(strs[0].start, strs[0].end)).split(
          "\0",
        )[0];
      }
      if (strs[1]) {
        maskName = dec.decode(bytes.subarray(strs[1].start, strs[1].end)).split(
          "\0",
        )[0];
      }
    }
    out.push({ name, maskName, color });
  }
  return out;
}

export function parseDff(
  bytes: Uint8Array,
  name: string,
  sourcePath: string,
): DffMesh | null {
  if (bytes.length < 24) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const root = readChunk(dv, 0);
  if (root.type !== 0x10 || root.end > bytes.length) return null; // Clump

  const geomList = listChildren(dv, root.start, root.end).find(
    (c) => c.type === 0x1a,
  );
  if (!geomList) return null;

  const geoms = listChildren(dv, geomList.start, geomList.end).filter(
    (c) => c.type === 0x0f,
  );
  if (geoms.length === 0) return null;

  const allVerts: number[] = [];
  const allNormals: number[] = [];
  const allUvs: number[] = [];
  const allColors: number[] = [];
  const allIndices: number[] = [];
  const allTriMats: number[] = [];
  const allMaterials: DffMaterial[] = [];

  let nanCount = 0;
  let degenerateCount = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (const geom of geoms) {
    const gChildren = listChildren(dv, geom.start, geom.end);
    const gStruct = gChildren.find((c) => c.type === 0x01);
    if (!gStruct || gStruct.start + 28 > gStruct.end) continue;

    const matOffset = allMaterials.length;
    const matList = gChildren.find((c) => c.type === 0x08);
    if (matList) {
      allMaterials.push(...parseMaterialList(dv, bytes, matList));
    }

    let p = gStruct.start;
    const flags = dv.getUint32(p, true);
    p += 4;
    const numTris = dv.getUint32(p, true);
    p += 4;
    const numVerts = dv.getUint32(p, true);
    p += 4;
    p += 4; // numMorphTargets
    p += 12; // surface props

    const hasColors = (flags & 0x08) !== 0;
    const hasUv = (flags & 0x04) !== 0;
    const hasUv2 = (flags & 0x80) !== 0;
    const hasNormals = (flags & 0x10) !== 0;

    const vertOffset = allVerts.length / 3;

    const colStart = p;
    if (hasColors) p += numVerts * 4;
    const uvStart = p;
    if (hasUv) p += numVerts * 8;
    if (hasUv2) p += numVerts * 8;

    const triStart = p;
    p += numTris * 8;
    if (p + 24 > gStruct.end) continue;
    p += 16; // bounding sphere
    const flagVerts = dv.getUint32(p, true);
    const flagNorms = dv.getUint32(p + 4, true);
    p += 8;

    if (!flagVerts || p + numVerts * 12 > gStruct.end) continue;

    for (let i = 0; i < numVerts; i++) {
      const x = dv.getFloat32(p, true);
      const y = dv.getFloat32(p + 4, true);
      const z = dv.getFloat32(p + 8, true);
      p += 12;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        nanCount++;
        allVerts.push(0, 0, 0);
      } else {
        allVerts.push(x, y, z);
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }

      if (hasColors && colStart + i * 4 + 4 <= gStruct.end) {
        allColors.push(
          bytes[colStart + i * 4],
          bytes[colStart + i * 4 + 1],
          bytes[colStart + i * 4 + 2],
          bytes[colStart + i * 4 + 3],
        );
      } else {
        allColors.push(210, 215, 224, 255);
      }

      if (hasUv && uvStart + i * 8 + 8 <= gStruct.end) {
        allUvs.push(
          dv.getFloat32(uvStart + i * 8, true),
          dv.getFloat32(uvStart + i * 8 + 4, true),
        );
      } else {
        allUvs.push(0, 0);
      }
    }

    if ((hasNormals || flagNorms) && p + numVerts * 12 <= gStruct.end) {
      for (let i = 0; i < numVerts; i++) {
        allNormals.push(
          dv.getFloat32(p, true),
          dv.getFloat32(p + 4, true),
          dv.getFloat32(p + 8, true),
        );
        p += 12;
      }
    } else {
      for (let i = 0; i < numVerts; i++) {
        allNormals.push(0, 0, 1);
      }
    }

    for (let i = 0; i < numTris; i++) {
      const tp = triStart + i * 8;
      if (tp + 8 > gStruct.end) break;
      const v2 = dv.getUint16(tp, true);
      const v1 = dv.getUint16(tp + 2, true);
      const mat = dv.getUint16(tp + 4, true);
      const v3 = dv.getUint16(tp + 6, true);
      if (v1 >= numVerts || v2 >= numVerts || v3 >= numVerts) {
        degenerateCount++;
        continue;
      }
      allIndices.push(vertOffset + v1, vertOffset + v2, vertOffset + v3);
      allTriMats.push(matOffset + mat);

      const ia = (vertOffset + v1) * 3;
      const ib = (vertOffset + v2) * 3;
      const ic = (vertOffset + v3) * 3;
      const ux = allVerts[ib] - allVerts[ia];
      const uy = allVerts[ib + 1] - allVerts[ia + 1];
      const uz = allVerts[ib + 2] - allVerts[ia + 2];
      const vx = allVerts[ic] - allVerts[ia];
      const vy = allVerts[ic + 1] - allVerts[ia + 1];
      const vz = allVerts[ic + 2] - allVerts[ia + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      if (Math.hypot(nx, ny, nz) < 1e-4) degenerateCount++;
    }
  }

  if (allVerts.length === 0) return null;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  let maxR = 0;
  for (let i = 0; i < allVerts.length; i += 3) {
    const r = Math.hypot(
      allVerts[i] - cx,
      allVerts[i + 1] - cy,
      allVerts[i + 2] - cz,
    );
    if (r > maxR) maxR = r;
  }

  return {
    name,
    verts: new Float32Array(allVerts),
    normals: new Float32Array(allNormals),
    uvs: new Float32Array(allUvs),
    colors: new Uint8Array(allColors),
    indices: new Uint32Array(allIndices),
    triMats: new Uint16Array(allTriMats),
    materials: allMaterials,
    boundSphere: { center: [cx, cy, cz], radius: maxR },
    nanCount,
    degenerateCount,
    sourcePath,
  };
}
