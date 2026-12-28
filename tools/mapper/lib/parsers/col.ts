import type { ColBox, ColEntry, ColSphere } from "../types.ts";

const dec = new TextDecoder();

export function parseColFile(bytes: Uint8Array, fileLabel: string): ColEntry[] {
  const entries: ColEntry[] = [];
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 0;

  while (off + 8 <= bytes.length) {
    const fourcc = dec.decode(bytes.subarray(off, off + 4));
    if (fourcc !== "COLL") break;

    const bodyBytes = dv.getUint32(off + 4, true);
    const bodyStart = off + 8;
    const bodyEnd = bodyStart + bodyBytes;
    if (bodyEnd > bytes.length || bodyBytes < 68) break;

    const rawName = dec.decode(bytes.subarray(bodyStart, bodyStart + 22));
    const name = rawName.split("\0")[0].trim();

    let p = bodyStart + 24; // 22 name + 2 id/padding
    const radius = dv.getFloat32(p, true);
    const cx = dv.getFloat32(p + 4, true);
    const cy = dv.getFloat32(p + 8, true);
    const cz = dv.getFloat32(p + 12, true);
    const minX = dv.getFloat32(p + 16, true);
    const minY = dv.getFloat32(p + 20, true);
    const minZ = dv.getFloat32(p + 24, true);
    const maxX = dv.getFloat32(p + 28, true);
    const maxY = dv.getFloat32(p + 32, true);
    const maxZ = dv.getFloat32(p + 36, true);
    p += 40;

    let nanCount = 0;
    const checkFinite = (n: number) => {
      if (!Number.isFinite(n)) nanCount++;
    };
    [radius, cx, cy, cz, minX, minY, minZ, maxX, maxY, maxZ].forEach(
      checkFinite,
    );

    const spheres: ColSphere[] = [];
    if (p + 4 <= bodyEnd) {
      const ns = dv.getUint32(p, true);
      p += 4;
      for (let i = 0; i < ns && p + 20 <= bodyEnd; i++) {
        spheres.push({
          radius: dv.getFloat32(p, true),
          center: [
            dv.getFloat32(p + 4, true),
            dv.getFloat32(p + 8, true),
            dv.getFloat32(p + 12, true),
          ],
          mat: bytes[p + 16],
          flag: bytes[p + 17],
        });
        p += 20;
      }
    }

    if (p + 4 <= bodyEnd) {
      const nl = dv.getUint32(p, true);
      p += 4 + nl * 24;
    }

    const boxes: ColBox[] = [];
    if (p + 4 <= bodyEnd) {
      const nb = dv.getUint32(p, true);
      p += 4;
      for (let i = 0; i < nb && p + 28 <= bodyEnd; i++) {
        boxes.push({
          min: [
            dv.getFloat32(p, true),
            dv.getFloat32(p + 4, true),
            dv.getFloat32(p + 8, true),
          ],
          max: [
            dv.getFloat32(p + 12, true),
            dv.getFloat32(p + 16, true),
            dv.getFloat32(p + 20, true),
          ],
          mat: bytes[p + 24],
          flag: bytes[p + 25],
        });
        p += 28;
      }
    }

    let verts = new Float32Array(0);
    if (p + 4 <= bodyEnd) {
      const nv = dv.getUint32(p, true);
      p += 4;
      const safeNv = Math.min(nv, Math.floor((bodyEnd - p) / 12));
      verts = new Float32Array(safeNv * 3);
      for (let i = 0; i < safeNv; i++) {
        const x = dv.getFloat32(p, true);
        const y = dv.getFloat32(p + 4, true);
        const z = dv.getFloat32(p + 8, true);
        checkFinite(x);
        checkFinite(y);
        checkFinite(z);
        verts[i * 3] = x;
        verts[i * 3 + 1] = y;
        verts[i * 3 + 2] = z;
        p += 12;
      }
    }

    const numVerts = verts.length / 3;
    let faces = new Uint32Array(0);
    let faceFlags = new Uint8Array(0);
    let degenerateCount = 0;
    let oobCount = 0;
    let duplicateCount = 0;
    let invertedFloorCount = 0;
    const seen = new Set<string>();

    if (p + 4 <= bodyEnd) {
      const nf = dv.getUint32(p, true);
      p += 4;
      const safeNf = Math.min(nf, Math.floor((bodyEnd - p) / 16));
      faces = new Uint32Array(safeNf * 4);
      faceFlags = new Uint8Array(safeNf);

      for (let i = 0; i < safeNf; i++) {
        const a = dv.getUint32(p, true);
        const b = dv.getUint32(p + 4, true);
        const c = dv.getUint32(p + 8, true);
        const mat = bytes[p + 12];
        const flag = bytes[p + 13];
        p += 16;

        faces[i * 4] = a;
        faces[i * 4 + 1] = b;
        faces[i * 4 + 2] = c;
        faces[i * 4 + 3] = mat;
        faceFlags[i] = flag;

        if (a >= numVerts || b >= numVerts || c >= numVerts) {
          oobCount++;
          continue;
        }
        if (a === b || b === c || a === c) {
          degenerateCount++;
          continue;
        }
        const key = [a, b, c].sort((x, y) => x - y).join(",");
        if (seen.has(key)) duplicateCount++;
        else seen.add(key);

        const ax = verts[a * 3], ay = verts[a * 3 + 1], az = verts[a * 3 + 2];
        const bx = verts[b * 3], by = verts[b * 3 + 1], bz = verts[b * 3 + 2];
        const cxv = verts[c * 3],
          cyv = verts[c * 3 + 1],
          czv = verts[c * 3 + 2];
        const ux = bx - ax, uy = by - ay, uz = bz - az;
        const vx = cxv - ax, vy = cyv - ay, vz = czv - az;
        // GTA III COL winding is CW viewed from outside
        const nx = -(uy * vz - uz * vy);
        const ny = -(uz * vx - ux * vz);
        const nz = -(ux * vy - uy * vx);
        const len = Math.hypot(nx, ny, nz);
        if (!Number.isFinite(len) || len < 1e-4) {
          degenerateCount++;
        } else if (nz / len < -0.75) {
          invertedFloorCount++;
        }
      }
    }

    entries.push({
      name,
      file: fileLabel,
      bodyBytes,
      bounds: {
        radius,
        center: [cx, cy, cz],
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
      },
      spheres,
      boxes,
      verts,
      faces,
      faceFlags,
      degenerateCount,
      oobCount,
      nanCount,
      duplicateCount,
      invertedFloorCount,
    });

    off = bodyEnd;
  }

  return entries;
}
