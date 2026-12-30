import { assertEquals, assertThrows } from "@std/assert";
import { buildRw33Txd, type TxdTextureInput } from "../build-menu-txd.ts";
import { extractTxdTexture } from "../../tools/mapper/lib/parsers/txd.ts";
import { replaceTextures } from "./txd.ts";

const dv = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const dec = new TextDecoder();

function pattern(w: number, h: number, seed: number, alpha: number | null): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    out[i * 4] = (i * 31 + seed * 17) & 0xff;
    out[i * 4 + 1] = (i * 7 + seed * 3) & 0xff;
    out[i * 4 + 2] = (i * 13 + seed) & 0xff;
    out[i * 4 + 3] = alpha ?? ((i * 5 + seed) & 0xff);
  }
  return out;
}

interface NativeChunk {
  name: string;
  off: number;
  end: number;
  bytes: Uint8Array;
}

/** Walks the root texture dictionary and returns its 0x15 children in order. */
function nativeChunks(txd: Uint8Array): NativeChunk[] {
  const view = dv(txd);
  const rootEnd = 12 + view.getUint32(4, true);
  const out: NativeChunk[] = [];
  let off = 12;
  while (off < rootEnd) {
    const type = view.getUint32(off, true);
    const size = view.getUint32(off + 4, true);
    const end = off + 12 + size;
    if (type === 0x15) {
      const name = dec.decode(txd.subarray(off + 32, off + 64)).split("\0")[0];
      out.push({ name, off, end, bytes: txd.subarray(off, end) });
    }
    off = end;
  }
  return out;
}

/** Mip level sizes inside a native chunk, read from the struct payload. */
function mipSizes(txd: Uint8Array, nativeOff: number): number[] {
  const view = dv(txd);
  const payload = nativeOff + 24;
  const numLevels = txd[payload + 85];
  const sizes: number[] = [];
  let p = payload + 88;
  for (let i = 0; i < numLevels; i++) {
    const size = view.getUint32(p, true);
    sizes.push(size);
    p += 4 + size;
  }
  return sizes;
}

function baseTxd(): Uint8Array {
  const alpha: TxdTextureInput = {
    name: "Alpha_Tex",
    width: 256,
    height: 256,
    rgba: pattern(256, 256, 1, 255),
    opaque: true,
  };
  const beta: TxdTextureInput = {
    name: "beta",
    width: 64,
    height: 32,
    rgba: pattern(64, 32, 2, null),
  };
  return buildRw33Txd([alpha, beta]);
}

/** Flat byte pattern used to pin the pre-change buildRw33Txd output. */
function pinnedPattern(w: number, h: number, seed: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < out.length; i++) out[i] = (i * 31 + seed * 17 + (i >> 3)) & 0xff;
  return out;
}

Deno.test("buildRw33Txd without mipmaps keeps its pinned bytes", async () => {
  // Digest taken from the build before the mipmaps flag existed.
  const txd = buildRw33Txd([
    { name: "Alpha_Tex", width: 256, height: 256, rgba: pinnedPattern(256, 256, 1), opaque: true },
    { name: "beta", width: 64, height: 32, rgba: pinnedPattern(64, 32, 2) },
  ]);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(txd)));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  assertEquals(txd.length, 270632);
  assertEquals(hex, "24df8e5d861f190efc8c71324e123c94831393eb9965c4eecfa204f8cd99c426");
});

Deno.test("replaceTextures changes only the named texture, case-insensitively", () => {
  const txd = baseTxd();
  const before = nativeChunks(txd);
  const newRgba = pattern(128, 64, 9, 255);
  const out = replaceTextures(
    txd,
    new Map([["ALPHA_TEX", { name: "Alpha_Tex", width: 128, height: 64, rgba: newRgba, opaque: true }]]),
  );

  const after = nativeChunks(out);
  assertEquals(after.map((c) => c.name), ["Alpha_Tex", "beta"]);
  const betaBefore = before.find((c) => c.name === "beta")!;
  const betaAfter = after.find((c) => c.name === "beta")!;
  assertEquals(betaAfter.bytes, betaBefore.bytes);

  const decoded = extractTxdTexture(out, "alpha_tex");
  assertEquals(decoded?.width, 128);
  assertEquals(decoded?.height, 64);
  // Source is RGBA with opaque alpha; the decoder returns the same pixels.
  assertEquals(decoded?.rgba, newRgba);
});

Deno.test("replaceTextures throws on a name that is not in the TXD", () => {
  const txd = baseTxd();
  assertThrows(
    () =>
      replaceTextures(
        txd,
        new Map([["no_such_tex", { name: "no_such_tex", width: 4, height: 4, rgba: pattern(4, 4, 0, 255) }]]),
      ),
    Error,
    "no_such_tex",
  );
});

Deno.test("mipmapped 256x256 entry has 9 levels, format 0x8500 and box-filter sizes", () => {
  const txd = buildRw33Txd([
    { name: "mip", width: 256, height: 256, rgba: pattern(256, 256, 3, 255), opaque: true, mipmaps: true },
  ]);
  const [native] = nativeChunks(txd);
  const payload = native.off + 24;
  assertEquals(txd[payload + 85], 9);
  assertEquals(dv(txd).getUint32(payload + 72, true), 0x8500);
  assertEquals(mipSizes(txd, native.off), [
    262144, 65536, 16384, 4096, 1024, 256, 64, 16, 4,
  ]);
});

Deno.test("mip levels average 2x2 blocks in premultiplied space", () => {
  // Red channel 0 and 255 in a checker; alpha fully opaque, so the average is plain.
  const rgba = new Uint8Array([
    0, 0, 0, 255, 255, 0, 0, 255,
    0, 0, 0, 255, 255, 0, 0, 255,
  ]);
  const txd = buildRw33Txd([{ name: "tiny", width: 2, height: 2, rgba, mipmaps: true }]);
  const [native] = nativeChunks(txd);
  const payload = native.off + 24;
  const level1Off = payload + 88 + 4 + 2 * 2 * 4 + 4; // mip 1 pixels
  // BGRA: B, G, R, A
  assertEquals(txd[level1Off + 2], 128);
  assertEquals(txd[level1Off + 3], 255);
});

Deno.test("replaceTextures with mipmaps keeps mip-0 pixels and the other chunk intact", () => {
  const txd = baseTxd();
  const before = nativeChunks(txd);
  const newRgba = pattern(256, 256, 5, 255);
  const out = replaceTextures(
    txd,
    new Map([["alpha_tex", { name: "Alpha_Tex", width: 256, height: 256, rgba: newRgba, opaque: true, mipmaps: true }]]),
  );
  const after = nativeChunks(out);
  assertEquals(after.find((c) => c.name === "beta")!.bytes, before.find((c) => c.name === "beta")!.bytes);
  assertEquals(mipSizes(out, after[0].off).length, 9);
  assertEquals(extractTxdTexture(out, "Alpha_Tex")?.rgba, newRgba);
});
