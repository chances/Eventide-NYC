/**
 * build-cedar-garage-door.ts
 *
 * Turns the Cedar Grove safehouse right bay (garage7) into a functioning garage
 * with an animated white panelled door matching the left bay's visual style:
 *   - Patches data/models/gta3.img/garage7.dff to remove the static tilted-up
 *     door geometry in the right bay (X > 0), keeping the left bay and building intact.
 *   - Generates data/models/gta3.img/cedargaragedoor.dff (ID 3277, TXD colmansion,
 *     material garagedoor1) pivoted at its top edge so GarageDoorFix.asi can
 *     animate it as a canopy/tilt-up garage door.
 *   - Adds cedargaragedoor collision box to data/models/coll/generic.col.
 *   - Registers ID 3277 in data/maps/generic.IDE.
 *   - Registers cedargaragedoor in data/object.dat as a movable CObject.
 *   - Places cedargaragedoor in data/maps/landne/landne.ipl flush in the right bay.
 */

import { dirname, join } from "@std/path";
import { ensureDir } from "@std/fs/ensure-dir";

export const CEDAR_GARAGE_DOOR_ID = 3277;

const RW_VER = 0x0800ffff;
const enc = new TextEncoder();
const dec = new TextDecoder();

// garage7 in landne.ipl: -425.768, 291.301, 61.8911, rot=(0, 0, -0.382683, 0.92388)
// Local right-bay doorway center: X = 2.709, Y = -5.354, Z_top = 4.038
const GARAGE7_POS: [number, number, number] = [-425.768, 291.301, 61.8911];
const GARAGE7_QUAT: [number, number, number, number] = [0, 0, -0.382683, 0.92388];
const DOOR_LOCAL_OFFSET: [number, number, number] = [2.709, -5.354, 4.038];

const DOOR_WIDTH = 4.77;
const DOOR_THICKNESS = 0.28;
const DOOR_HEIGHT = 4.16;

function u32(val: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, val >>> 0, true);
  return b;
}

function f32s(vals: number[]): Uint8Array {
  const b = new Uint8Array(vals.length * 4);
  const dv = new DataView(b.buffer);
  for (let i = 0; i < vals.length; i++) dv.setFloat32(i * 4, vals[i], true);
  return b;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function rwChunk(type: number, payload: Uint8Array, ver = RW_VER): Uint8Array {
  const hdr = new Uint8Array(12);
  const dv = new DataView(hdr.buffer);
  dv.setUint32(0, type >>> 0, true);
  dv.setUint32(4, payload.length >>> 0, true);
  dv.setUint32(8, ver >>> 0, true);
  return concat([hdr, payload]);
}

function rwString(str: string): Uint8Array {
  const raw = enc.encode(str);
  const paddedLen = Math.max(4, Math.ceil((raw.length + 1) / 4) * 4);
  const out = new Uint8Array(paddedLen);
  out.set(raw);
  return rwChunk(0x02, out);
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await Deno.stat(p);
    return true;
  } catch {
    return false;
  }
}

function readGta3Dir(repoDir: string): string {
  const envText = Deno.readTextFileSync(join(repoDir, ".env"));
  const m = envText.match(/^GTA3=(.+)$/m);
  if (!m) throw new Error("GTA3 missing from .env");
  return m[1].trim().replace(/^["']|["']$/g, "");
}

async function readGta3ImgEntry(
  gta3Dir: string,
  entryName: string,
): Promise<Uint8Array> {
  const dirBytes = await Deno.readFile(join(gta3Dir, "models", "gta3.dir"));
  const dirDv = new DataView(dirBytes.buffer);
  const target = entryName.toLowerCase();
  for (let i = 0; i < dirBytes.length; i += 32) {
    const rawName = dirBytes.subarray(i + 8, i + 32);
    const z = rawName.indexOf(0);
    const name = dec
      .decode(z >= 0 ? rawName.subarray(0, z) : rawName)
      .toLowerCase();
    if (name === target) {
      const off = dirDv.getUint32(i, true) * 2048;
      const size = dirDv.getUint32(i + 4, true) * 2048;
      const imgFile = await Deno.open(join(gta3Dir, "models", "gta3.img"), {
        read: true,
      });
      const buf = new Uint8Array(size);
      await imgFile.seek(off, Deno.SeekMode.Start);
      let readTotal = 0;
      while (readTotal < size) {
        const n = await imgFile.read(buf.subarray(readTotal));
        if (n === null) break;
        readTotal += n;
      }
      imgFile.close();
      return buf;
    }
  }
  throw new Error(`Missing ${entryName} in gta3.dir`);
}

function patchGarage7Dff(src: Uint8Array): {
  dff: Uint8Array;
  removedTris: number;
} {
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const clumpLen = dv.getUint32(4, true);
  const clumpEnd = 12 + clumpLen;

  const clumpChildren: Uint8Array[] = [];
  let p = 12;
  let patchedGeomList = false;
  let removedTris = 0;

  while (p + 12 <= clumpEnd) {
    const t = dv.getUint32(p, true);
    const s = dv.getUint32(p + 4, true);
    const v = dv.getUint32(p + 8, true);
    if (t !== 0x1a) {
      clumpChildren.push(src.subarray(p, p + 12 + s));
      p += 12 + s;
      continue;
    }

    const glStart = p + 12;
    const glHdrChunk = src.subarray(glStart, glStart + 16);
    const gStart = glStart + 16;
    const gSize = dv.getUint32(gStart + 4, true);
    const gVer = dv.getUint32(gStart + 8, true);

    let gp = gStart + 12;
    const gEnd = gp + gSize;

    let geomStructBytes: Uint8Array | null = null;
    let matListRaw: Uint8Array | null = null;
    const extOther: Uint8Array[] = [];
    let binSplits: { matIdx: number; indices: number[] }[] = [];
    let binFlags = 0;

    let flags = 0;
    let nTri = 0;
    let nVert = 0;
    const verts: [number, number, number][] = [];

    while (gp + 12 <= gEnd) {
      const gt = dv.getUint32(gp, true);
      const gs = dv.getUint32(gp + 4, true);
      const gb = gp + 12;
      const ge = gb + gs;

      if (gt === 0x01) {
        geomStructBytes = src.slice(gb, ge);
        flags = dv.getUint32(gb, true);
        nTri = dv.getUint32(gb + 4, true);
        nVert = dv.getUint32(gb + 8, true);
        let off = gb + 28;
        if (flags & 0x08) off += nVert * 4;
        if (flags & 0x04) off += nVert * 8;
        if (flags & 0x80) off += nVert * 8;
        off += nTri * 8 + 16 + 8;
        for (let i = 0; i < nVert; i++) {
          verts.push([
            dv.getFloat32(off, true),
            dv.getFloat32(off + 4, true),
            dv.getFloat32(off + 8, true),
          ]);
          off += 12;
        }
      } else if (gt === 0x08) {
        matListRaw = src.subarray(gp, gp + 12 + gs);
      } else if (gt === 0x03) {
        let ep = gb;
        while (ep + 12 <= ge) {
          const et = dv.getUint32(ep, true);
          const es = dv.getUint32(ep + 4, true);
          if (et === 0x050e) {
            binFlags = dv.getUint32(ep + 12, true);
            const numSplits = dv.getUint32(ep + 16, true);
            let sp = ep + 24;
            for (let i = 0; i < numSplits; i++) {
              const numIndices = dv.getUint32(sp, true);
              const matIdx = dv.getUint32(sp + 4, true);
              sp += 8;
              const indices: number[] = [];
              for (let k = 0; k < numIndices; k++) {
                indices.push(dv.getUint32(sp + k * 4, true));
              }
              sp += numIndices * 4;
              binSplits.push({ matIdx, indices });
            }
          } else {
            extOther.push(src.subarray(ep, ep + 12 + es));
          }
          ep += 12 + es;
        }
      }
      gp += 12 + gs;
    }

    if (!geomStructBytes || !matListRaw || binSplits.length === 0) {
      throw new Error("Unexpected garage7.dff geometry layout");
    }

    // Filter out the right-bay static tilted-up door triangles from matIdx 2 (garagedoor1).
    const isRightBayDoorVert = (vi: number): boolean => {
      const [x, y] = verts[vi];
      return x > 0.0 && y < -2.0;
    };

    const newSplits = binSplits.map((sp) => {
      if (sp.matIdx !== 2) return sp;
      const kept: number[] = [];
      for (let k = 0; k + 2 < sp.indices.length; k += 3) {
        const a = sp.indices[k];
        const b = sp.indices[k + 1];
        const c = sp.indices[k + 2];
        if (
          isRightBayDoorVert(a) ||
          isRightBayDoorVert(b) ||
          isRightBayDoorVert(c)
        ) {
          removedTris++;
          continue;
        }
        kept.push(a, b, c);
      }
      return { matIdx: sp.matIdx, indices: kept };
    });

    // Rebuild Geometry 0x01's face list directly from newSplits so nTri matches BinMeshPLG
    const sdv = new DataView(geomStructBytes.buffer);
    let triOff = 28;
    if (flags & 0x08) triOff += nVert * 4;
    if (flags & 0x04) triOff += nVert * 8;
    if (flags & 0x80) triOff += nVert * 8;

    const keptTriBytes: Uint8Array[] = [];
    for (const sp of newSplits) {
      for (let k = 0; k + 2 < sp.indices.length; k += 3) {
        const triBuf = new Uint8Array(8);
        const tdv = new DataView(triBuf.buffer);
        tdv.setUint16(0, sp.indices[k + 1], true); // v2
        tdv.setUint16(2, sp.indices[k], true);     // v1
        tdv.setUint16(4, sp.matIdx, true);         // mat
        tdv.setUint16(6, sp.indices[k + 2], true); // v3
        keptTriBytes.push(triBuf);
      }
    }

    const newNTri = keptTriBytes.length;
    const beforeTris = geomStructBytes.subarray(0, triOff);
    const afterTris = geomStructBytes.subarray(triOff + nTri * 8);
    const newGeomStruct = concat([beforeTris, ...keptTriBytes, afterTris]);
    new DataView(newGeomStruct.buffer).setUint32(4, newNTri, true);

    // Rebuild BinMeshPLG
    const totalIndices = newSplits.reduce((acc, s) => acc + s.indices.length, 0);
    const binSize = 12 + newSplits.length * 8 + totalIndices * 4;
    const binBuf = new Uint8Array(binSize);
    const bdv = new DataView(binBuf.buffer);
    bdv.setUint32(0, binFlags, true);
    bdv.setUint32(4, newSplits.length, true);
    bdv.setUint32(8, totalIndices, true);
    let bp = 12;
    for (const sp of newSplits) {
      bdv.setUint32(bp, sp.indices.length, true);
      bdv.setUint32(bp + 4, sp.matIdx, true);
      bp += 8;
      for (const idx of sp.indices) {
        bdv.setUint32(bp, idx, true);
        bp += 4;
      }
    }

    const geomExtChunk = rwChunk(
      0x03,
      concat([rwChunk(0x050e, binBuf), ...extOther]),
      gVer,
    );
    const geomChunk = rwChunk(
      0x0f,
      concat([rwChunk(0x01, newGeomStruct, gVer), matListRaw, geomExtChunk]),
      gVer,
    );
    clumpChildren.push(rwChunk(0x1a, concat([glHdrChunk, geomChunk]), v));
    patchedGeomList = true;
    p += 12 + s;
  }

  if (!patchedGeomList || removedTris === 0) {
    throw new Error(
      `Failed to strip right-bay door from garage7.dff (patched=${patchedGeomList}, removedTris=${removedTris})`,
    );
  }
  return { dff: rwChunk(0x10, concat(clumpChildren), RW_VER), removedTris };
}

function patchMatListTexture(matListChunk: Uint8Array, texName: string): Uint8Array {
  const dv = new DataView(
    matListChunk.buffer,
    matListChunk.byteOffset,
    matListChunk.byteLength,
  );
  // Walk MaterialList (0x08) -> [0x01 struct, 0x07 Material...]
  const mlEnd = matListChunk.length;
  const mlChildren: Uint8Array[] = [];
  let p = 12;
  while (p + 12 <= mlEnd) {
    const t = dv.getUint32(p, true);
    const s = dv.getUint32(p + 4, true);
    const v = dv.getUint32(p + 8, true);
    if (t !== 0x07) {
      mlChildren.push(matListChunk.subarray(p, p + 12 + s));
      p += 12 + s;
      continue;
    }
    // Inside Material (0x07): keep 0x01 struct, patch 0x06 Texture's first 0x02 string
    const matChildren: Uint8Array[] = [];
    let mp = p + 12;
    const matEnd = p + 12 + s;
    while (mp + 12 <= matEnd) {
      const mt = dv.getUint32(mp, true);
      const ms = dv.getUint32(mp + 4, true);
      const mv = dv.getUint32(mp + 8, true);
      if (mt !== 0x06) {
        matChildren.push(matListChunk.subarray(mp, mp + 12 + ms));
        mp += 12 + ms;
        continue;
      }
      const texChildren: Uint8Array[] = [];
      let tp = mp + 12;
      const texEnd = mp + 12 + ms;
      let replacedName = false;
      while (tp + 12 <= texEnd) {
        const tt = dv.getUint32(tp, true);
        const ts = dv.getUint32(tp + 4, true);
        if (tt === 0x02 && !replacedName) {
          texChildren.push(rwString(texName));
          replacedName = true;
        } else {
          texChildren.push(matListChunk.subarray(tp, tp + 12 + ts));
        }
        tp += 12 + ts;
      }
      matChildren.push(rwChunk(0x06, concat(texChildren), mv));
      mp += 12 + ms;
    }
    mlChildren.push(rwChunk(0x07, concat(matChildren), v));
    p += 12 + s;
  }
  return rwChunk(0x08, concat(mlChildren), dv.getUint32(8, true));
}

function buildCedarDoorDffFromVanilla(src: Uint8Array): Uint8Array {
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const clumpEnd = 12 + dv.getUint32(4, true);
  const clumpChildren: Uint8Array[] = [];
  let p = 12;
  let patched = false;

  while (p + 12 <= clumpEnd) {
    const t = dv.getUint32(p, true);
    const s = dv.getUint32(p + 4, true);
    const v = dv.getUint32(p + 8, true);
    if (t !== 0x1a) {
      clumpChildren.push(src.subarray(p, p + 12 + s));
      p += 12 + s;
      continue;
    }

    const glStart = p + 12;
    const glHdrChunk = src.subarray(glStart, glStart + 16);
    const gStart = glStart + 16;
    const gSize = dv.getUint32(gStart + 4, true);
    const gVer = dv.getUint32(gStart + 8, true);
    let gp = gStart + 12;
    const gEnd = gp + gSize;

    let flags = 0;
    let nMorph = 1;
    let morphFloats: [number, number, number] = [1, 1, 1];
    let hasPos = 1;
    let hasNorm = 0;
    let prelit: number[] = [];
    let matListRaw: Uint8Array | null = null;
    const extOther: Uint8Array[] = [];

    while (gp + 12 <= gEnd) {
      const gt = dv.getUint32(gp, true);
      const gs = dv.getUint32(gp + 4, true);
      const gb = gp + 12;
      const ge = gb + gs;
      if (gt === 0x01) {
        flags = dv.getUint32(gb, true);
        const nTri = dv.getUint32(gb + 4, true);
        const nVert = dv.getUint32(gb + 8, true);
        nMorph = dv.getUint32(gb + 12, true);
        morphFloats = [
          dv.getFloat32(gb + 16, true),
          dv.getFloat32(gb + 20, true),
          dv.getFloat32(gb + 24, true),
        ];
        let q = gb + 28;
        if (flags & 0x08) {
          for (let i = 0; i < nVert; i++) {
            prelit.push(dv.getUint32(q, true));
            q += 4;
          }
        }
        if (flags & (0x04 | 0x80)) q += nVert * 8;
        q += nTri * 8;
        hasPos = dv.getUint32(q + 16, true);
        hasNorm = dv.getUint32(q + 20, true);
      } else if (gt === 0x08) {
        matListRaw = patchMatListTexture(src.subarray(gp, ge), "garagedoor1");
      } else if (gt === 0x03) {
        let ep = gb;
        while (ep + 12 <= ge) {
          const et = dv.getUint32(ep, true);
          const es = dv.getUint32(ep + 4, true);
          if (et !== 0x050e) {
            extOther.push(src.subarray(ep, ep + 12 + es));
          }
          ep += 12 + es;
        }
      }
      gp = ge;
    }

    if (!matListRaw) throw new Error("Missing MaterialList in door4_garage.dff");

    const hw = DOOR_WIDTH / 2;
    const h = DOOR_HEIGHT;
    const newVerts: [number, number, number][] = [
      [-hw, 0, -h],
      [hw, 0, -h],
      [hw, 0, 0],
      [-hw, 0, 0],
    ];
    const newUvs: [number, number][] = [
      [0.0, 0.0],
      [1.0, 0.0],
      [1.0, 1.0],
      [0.0, 1.0],
    ];
    if (prelit.length !== 4) {
      prelit = [0xffe8e8e8, 0xffe8e8e8, 0xffe8e8e8, 0xffe8e8e8];
    } else {
      prelit = [0xffe8e8e8, 0xffe8e8e8, 0xffe8e8e8, 0xffe8e8e8];
    }

    // Double-sided quad (front -Y + back +Y)
    const newTris = [
      { v2: 1, v1: 0, mat: 0, v3: 2 },
      { v2: 3, v1: 2, mat: 0, v3: 0 },
      { v2: 2, v1: 0, mat: 0, v3: 1 },
      { v2: 0, v1: 2, mat: 0, v3: 3 },
    ];
    const binIndices = [0, 1, 2, 2, 3, 0, 0, 2, 1, 2, 0, 3];
    const maxR = Math.hypot(hw, h / 2) + 0.05;

    const structLen =
      28 +
      prelit.length * 4 +
      newUvs.length * 8 +
      newTris.length * 8 +
      24 +
      newVerts.length * 12;
    const geomStruct = new Uint8Array(structLen);
    const gdv = new DataView(geomStruct.buffer);
    gdv.setUint32(0, flags >>> 0, true);
    gdv.setUint32(4, newTris.length, true);
    gdv.setUint32(8, newVerts.length, true);
    gdv.setUint32(12, nMorph, true);
    gdv.setFloat32(16, morphFloats[0], true);
    gdv.setFloat32(20, morphFloats[1], true);
    gdv.setFloat32(24, morphFloats[2], true);

    let w = 28;
    for (const c of prelit) {
      gdv.setUint32(w, c >>> 0, true);
      w += 4;
    }
    for (const [u, vCoord] of newUvs) {
      gdv.setFloat32(w, u, true);
      gdv.setFloat32(w + 4, vCoord, true);
      w += 8;
    }
    for (const tri of newTris) {
      gdv.setUint16(w, tri.v2, true);
      gdv.setUint16(w + 2, tri.v1, true);
      gdv.setUint16(w + 4, tri.mat, true);
      gdv.setUint16(w + 6, tri.v3, true);
      w += 8;
    }
    gdv.setFloat32(w, 0, true);
    gdv.setFloat32(w + 4, 0, true);
    gdv.setFloat32(w + 8, -h / 2, true);
    gdv.setFloat32(w + 12, maxR, true);
    gdv.setUint32(w + 16, hasPos, true);
    gdv.setUint32(w + 20, 0, true);
    w += 24;
    for (const vtx of newVerts) {
      gdv.setFloat32(w, vtx[0], true);
      gdv.setFloat32(w + 4, vtx[1], true);
      gdv.setFloat32(w + 8, vtx[2], true);
      w += 12;
    }

    const binBuf = new Uint8Array(12 + 8 + binIndices.length * 4);
    const bdv = new DataView(binBuf.buffer);
    bdv.setUint32(0, 0, true);
    bdv.setUint32(4, 1, true);
    bdv.setUint32(8, binIndices.length, true);
    bdv.setUint32(12, binIndices.length, true);
    bdv.setUint32(16, 0, true);
    for (let i = 0; i < binIndices.length; i++) {
      bdv.setUint32(20 + i * 4, binIndices[i], true);
    }

    const geomExtChunk = rwChunk(
      0x03,
      concat([rwChunk(0x050e, binBuf), ...extOther]),
      gVer,
    );
    const geomChunk = rwChunk(
      0x0f,
      concat([rwChunk(0x01, geomStruct, gVer), matListRaw, geomExtChunk]),
      gVer,
    );
    clumpChildren.push(rwChunk(0x1a, concat([glHdrChunk, geomChunk]), v));
    patched = true;
    p += 12 + s;
  }

  if (!patched) throw new Error("Failed to patch door4_garage.dff");
  return rwChunk(0x10, concat(clumpChildren), RW_VER);
}

function buildCedarDoorColEntry(): Uint8Array {
  const hw = DOOR_WIDTH / 2;
  const ht = DOOR_THICKNESS / 2;
  const h = DOOR_HEIGHT;
  const radius = Math.hypot(hw, ht, h / 2) + 0.05;

  // COL1: name(24) + bounds(40) + nSpheres(4) + nUnknown(4) + nBoxes(4) + box(28) + nVerts(4) + nFaces(4)
  const bodySize = 24 + 40 + 4 + 4 + 4 + 28 + 4 + 4;
  const out = new Uint8Array(8 + bodySize);
  const dv = new DataView(out.buffer);
  out.set(enc.encode("COLL"), 0);
  dv.setUint32(4, bodySize, true);
  out.set(enc.encode("cedargaragedoor"), 8);
  dv.setUint16(30, CEDAR_GARAGE_DOOR_ID, true);

  let p = 32;
  dv.setFloat32(p, radius, true); p += 4;
  dv.setFloat32(p, 0, true); dv.setFloat32(p + 4, 0, true); dv.setFloat32(p + 8, -h / 2, true); p += 12;
  dv.setFloat32(p, -hw, true); dv.setFloat32(p + 4, -ht, true); dv.setFloat32(p + 8, -h, true); p += 12;
  dv.setFloat32(p, hw, true); dv.setFloat32(p + 4, ht, true); dv.setFloat32(p + 8, 0, true); p += 12;

  dv.setUint32(p, 0, true); p += 4; // nSpheres
  dv.setUint32(p, 0, true); p += 4; // nUnknown
  dv.setUint32(p, 1, true); p += 4; // nBoxes
  dv.setFloat32(p, -hw, true); dv.setFloat32(p + 4, -ht, true); dv.setFloat32(p + 8, -h, true); p += 12;
  dv.setFloat32(p, hw, true); dv.setFloat32(p + 4, ht, true); dv.setFloat32(p + 8, 0, true); p += 12;
  out[p] = 1; // surface=1 (metal/concrete)
  p += 4;
  dv.setUint32(p, 0, true); p += 4; // nVerts
  dv.setUint32(p, 0, true); // nFaces
  return out;
}

function mergeIntoGenericCol(
  existingBytes: Uint8Array,
  entriesToReplace: Map<string, Uint8Array>,
): Uint8Array {
  const dv = new DataView(
    existingBytes.buffer,
    existingBytes.byteOffset,
    existingBytes.byteLength,
  );
  const kept: Uint8Array[] = [];
  let p = 0;
  while (p + 8 <= existingBytes.length) {
    const sz = dv.getUint32(p + 4, true);
    const name = dec
      .decode(existingBytes.subarray(p + 8, p + 30))
      .replace(/\0.*/, "")
      .toLowerCase();
    const total = 8 + sz;
    if (!entriesToReplace.has(name)) {
      kept.push(existingBytes.subarray(p, p + total));
    }
    p += total;
  }
  for (const entry of entriesToReplace.values()) {
    kept.push(entry);
  }
  return concat(kept);
}

function patchSectionLines(
  text: string,
  sectionName: string,
  linesToEnsure: string[],
  dedupeKeyFn: (line: string) => string,
  stripPredicate?: (line: string) => boolean,
): { updated: string; changed: boolean } {
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const re = new RegExp(`^(${sectionName})\\r?\\n([\\s\\S]*?)\\r?\\nend`, "m");
  let changed = false;
  const updated = text.replace(re, (_m, hdr: string, body: string) => {
    const rawLines = body.split(/\r?\n/);
    const existingLines = stripPredicate
      ? rawLines.filter((l) => !stripPredicate(l))
      : rawLines;
    if (existingLines.length !== rawLines.length) changed = true;
    const existingKeys = new Set(existingLines.map(dedupeKeyFn));
    const additions = linesToEnsure.filter(
      (l) => !existingKeys.has(dedupeKeyFn(l)),
    );
    if (additions.length === 0 && !changed) {
      return `${hdr}${nl}${body}${nl}end`;
    }
    if (additions.length > 0) changed = true;
    return `${hdr}${nl}${[...existingLines, ...additions].join(nl)}${nl}end`;
  });
  return { updated, changed };
}

function computeDoorWorldPos(): [number, number, number] {
  const [px, py, pz] = GARAGE7_POS;
  const [lx, ly, lz] = DOOR_LOCAL_OFFSET;
  const [, , qz, qw] = GARAGE7_QUAT;
  // GTA III IPL quaternions rotate local coords by -2*atan2(qz, qw) (+45 deg for qz=-0.382683, qw=0.92388)
  const cosA = qw * qw - qz * qz;
  const sinA = -2 * qw * qz;
  return [
    px + lx * cosA - ly * sinA,
    py + lx * sinA + ly * cosA,
    pz + lz,
  ];
}

export async function buildCedarGarageDoor(repoDir: string): Promise<{
  removedTris: number;
  worldPos: [number, number, number];
}> {
  const gta3Dir = readGta3Dir(repoDir);
  const modelsImgDir = join(repoDir, "data", "models", "gta3.img");
  const modelsCollDir = join(repoDir, "data", "models", "coll");
  const landneDir = join(repoDir, "data", "maps", "landne");
  await ensureDir(modelsImgDir);
  await ensureDir(modelsCollDir);
  await ensureDir(landneDir);

  const vanillaGarage7 = await readGta3ImgEntry(gta3Dir, "garage7.dff");
  const { dff: patchedGarage7, removedTris } = patchGarage7Dff(vanillaGarage7);
  await Deno.writeFile(join(modelsImgDir, "garage7.dff"), patchedGarage7);

  const vanillaDoor4 = await readGta3ImgEntry(gta3Dir, "door4_garage.dff");
  const doorDff = buildCedarDoorDffFromVanilla(vanillaDoor4);
  await Deno.writeFile(join(modelsImgDir, "cedargaragedoor.dff"), doorDff);

  const genericColPath = join(modelsCollDir, "generic.col");
  const baseCol = (await fileExists(genericColPath))
    ? await Deno.readFile(genericColPath)
    : await Deno.readFile(join(gta3Dir, "models", "coll", "generic.col"));
  await Deno.writeFile(
    genericColPath,
    mergeIntoGenericCol(
      baseCol,
      new Map([["cedargaragedoor", buildCedarDoorColEntry()]]),
    ),
  );

  const idePath = join(repoDir, "data", "maps", "generic.IDE");
  await ensureDir(dirname(idePath));
  const ideText = (await fileExists(idePath))
    ? await Deno.readTextFile(idePath)
    : await Deno.readTextFile(join(gta3Dir, "data", "maps", "generic.IDE"));
  const { updated: patchedIde, changed: ideChanged } = patchSectionLines(
    ideText,
    "objs",
    [`${CEDAR_GARAGE_DOOR_ID}, cedargaragedoor, colmansion, 1, 200, 0`],
    (ln) => ln.split(",")[0]?.trim() ?? "",
    (ln) => ln.split(",")[0]?.trim() === String(CEDAR_GARAGE_DOOR_ID),
  );
  if (ideChanged || !(await fileExists(idePath))) {
    await Deno.writeTextFile(idePath, patchedIde);
  }

  // Register cedargaragedoor in data/object.dat so GTA III spawns it as a movable CObject
  const objDatPath = join(repoDir, "data", "object.dat");
  const objDatText = (await fileExists(objDatPath))
    ? await Deno.readTextFile(objDatPath)
    : await Deno.readTextFile(join(gta3Dir, "data", "object.dat"));
  if (!/^\s*cedargaragedoor\b/m.test(objDatText)) {
    const nl = objDatText.includes("\r\n") ? "\r\n" : "\n";
    const entry =
      "cedargaragedoor\t\t99999.0,\t99999.0\t0.99,\t\t0.1,\t\t50.0,\t\t0.0,\t\t1.0,\t0,\t4,\t1";
    const updatedObjDat = objDatText.replace(
      /^(\*[^\r\n]*)/m,
      `${entry}${nl}$1`,
    );
    await Deno.writeTextFile(
      objDatPath,
      updatedObjDat === objDatText
        ? `${objDatText.trimEnd()}${nl}${entry}${nl}`
        : updatedObjDat,
    );
  }

  const worldPos = computeDoorWorldPos();
  const iplPath = join(landneDir, "landne.ipl");
  const iplExisted = await fileExists(iplPath);
  const iplText = iplExisted
    ? await Deno.readTextFile(iplPath)
    : await Deno.readTextFile(
        join(gta3Dir, "data", "maps", "landne", "LANDne.ipl"),
      );
  const instLine = `${CEDAR_GARAGE_DOOR_ID}, cedargaragedoor, ${worldPos[0].toFixed(4)}, ${worldPos[1].toFixed(4)}, ${worldPos[2].toFixed(4)}, 1, 1, 1, ${GARAGE7_QUAT.join(", ")}`;
  const { updated: patchedIpl, changed: iplChanged } = patchSectionLines(
    iplText,
    "inst",
    [instLine],
    (ln) => ln.split(",")[0]?.trim() ?? "",
    (ln) => ln.split(",")[0]?.trim() === String(CEDAR_GARAGE_DOOR_ID),
  );
  if (!iplExisted || iplChanged) {
    await Deno.writeTextFile(iplPath, patchedIpl);
  }

  return { removedTris, worldPos };
}

if (import.meta.main) {
  const res = await buildCedarGarageDoor(Deno.cwd());
  console.log(
    `Built Cedar Grove garage door (ID ${CEDAR_GARAGE_DOOR_ID}): stripped ${res.removedTris} tris from garage7.dff, placed at (${res.worldPos.map((v) => v.toFixed(3)).join(", ")})`,
  );
}
