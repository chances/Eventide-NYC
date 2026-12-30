/**
 * txd.ts
 *
 * Replaces named textures inside an existing RenderWare texture dictionary
 * (for example `localsignsub.txd`). Every other chunk is copied byte for byte
 * and keeps its order. The dictionary's own header version is kept.
 *
 * Generalises the `sr_6` splice in scripts/build-north-shoreside.ts.
 */

import { buildRw33Txd, type TxdTextureInput } from "../build-menu-txd.ts";

const RW_TEXTURE_DICT = 0x16;
const RW_STRUCT = 0x01;
const RW_TEXTURE_NATIVE = 0x15;

const dec = new TextDecoder();

function readU32(bytes: Uint8Array, off: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(off, true);
}

/** Name of a 0x15 texture native chunk at `off`, read from its struct payload. */
function nativeName(bytes: Uint8Array, off: number): string {
  return dec.decode(bytes.subarray(off + 32, off + 64)).split("\0")[0];
}

/**
 * Builds one texture native chunk (header included) for `tex`. The chunk is
 * taken from a one-texture RW 3.3 dictionary, so it matches the rest of the
 * build's texture output.
 */
function buildNativeChunk(tex: TxdTextureInput): Uint8Array {
  const single = buildRw33Txd([tex]);
  // Root header (12) then the dictionary struct chunk (12 + its size).
  const structEnd = 12 + 12 + readU32(single, 16);
  const nativeEnd = structEnd + 12 + readU32(single, structEnd + 4);
  return single.subarray(structEnd, nativeEnd);
}

/**
 * Returns a copy of `txd` with each texture named in `repl` replaced.
 *
 * Names are matched case-insensitively. Throws if a requested name is not in
 * the dictionary, so a typo never ships silently.
 */
export function replaceTextures(
  txd: Uint8Array,
  repl: Map<string, TxdTextureInput>,
): Uint8Array {
  if (txd.length < 12 || readU32(txd, 0) !== RW_TEXTURE_DICT) {
    throw new Error("replaceTextures: input is not an RW texture dictionary");
  }
  const rootEnd = 12 + readU32(txd, 4);
  if (rootEnd > txd.length) {
    throw new Error("replaceTextures: texture dictionary is truncated");
  }

  const wanted = new Map<string, { key: string; tex: TxdTextureInput }>();
  for (const [key, tex] of repl) {
    wanted.set(key.toLowerCase(), { key, tex });
  }
  const found = new Set<string>();

  const parts: Uint8Array[] = [];
  let off = 12;
  while (off < rootEnd) {
    if (off + 12 > rootEnd) {
      throw new Error("replaceTextures: chunk header runs past the dictionary");
    }
    const type = readU32(txd, off);
    const end = off + 12 + readU32(txd, off + 4);
    if (end > rootEnd) {
      throw new Error("replaceTextures: chunk runs past the dictionary");
    }

    let replaced = false;
    if (type === RW_TEXTURE_NATIVE && readU32(txd, off + 12) === RW_STRUCT) {
      const lower = nativeName(txd, off).toLowerCase();
      const hit = wanted.get(lower);
      if (hit) {
        parts.push(buildNativeChunk(hit.tex));
        found.add(lower);
        replaced = true;
      }
    }
    if (!replaced) parts.push(txd.subarray(off, end));
    off = end;
  }

  const missing = [...wanted.entries()]
    .filter(([lower]) => !found.has(lower))
    .map(([, { key }]) => key);
  if (missing.length > 0) {
    throw new Error(`replaceTextures: not in texture dictionary: ${missing.join(", ")}`);
  }

  const body = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(12 + body + (txd.length - rootEnd));
  const dv = new DataView(out.buffer);
  dv.setUint32(0, RW_TEXTURE_DICT, true);
  dv.setUint32(4, body, true);
  out.set(txd.subarray(8, 12), 8); // keep the original library version
  let p = 12;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  out.set(txd.subarray(rootEnd), p);
  return out;
}
