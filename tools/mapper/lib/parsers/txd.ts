const dec = new TextDecoder();

export type AlphaMode = "opaque" | "cutout" | "blend";

export interface DecodedTexture {
  name: string;
  maskName: string;
  width: number;
  height: number;
  rgba: Uint8Array;
  filterMode: number;
  addressU: number;
  addressV: number;
  hasAlpha: boolean;
  alphaMode: AlphaMode;
}

function rgb565ToRgb(c: number): [number, number, number] {
  const r = ((c >> 11) & 0x1f) * 255 / 31;
  const g = ((c >> 5) & 0x3f) * 255 / 63;
  const b = (c & 0x1f) * 255 / 31;
  return [r | 0, g | 0, b | 0];
}

function decodeDxt1(
  src: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const bxCount = Math.max(1, Math.ceil(width / 4));
  const byCount = Math.max(1, Math.ceil(height / 4));
  let p = 0;

  for (let by = 0; by < byCount; by++) {
    for (let bx = 0; bx < bxCount; bx++) {
      if (p + 8 > src.length) return out;
      const c0 = dv.getUint16(p, true);
      const c1 = dv.getUint16(p + 2, true);
      const bits = dv.getUint32(p + 4, true);
      p += 8;

      const rgb0 = rgb565ToRgb(c0);
      const rgb1 = rgb565ToRgb(c1);
      const pal: [number, number, number, number][] = [
        [rgb0[0], rgb0[1], rgb0[2], 255],
        [rgb1[0], rgb1[1], rgb1[2], 255],
        c0 > c1
          ? [
            (2 * rgb0[0] + rgb1[0]) / 3 | 0,
            (2 * rgb0[1] + rgb1[1]) / 3 | 0,
            (2 * rgb0[2] + rgb1[2]) / 3 | 0,
            255,
          ]
          : [
            (rgb0[0] + rgb1[0]) / 2 | 0,
            (rgb0[1] + rgb1[1]) / 2 | 0,
            (rgb0[2] + rgb1[2]) / 2 | 0,
            255,
          ],
        c0 > c1
          ? [
            (rgb0[0] + 2 * rgb1[0]) / 3 | 0,
            (rgb0[1] + 2 * rgb1[1]) / 3 | 0,
            (rgb0[2] + 2 * rgb1[2]) / 3 | 0,
            255,
          ]
          : [0, 0, 0, 0],
      ];

      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          const y = by * 4 + py;
          if (x >= width || y >= height) continue;
          const idx = (bits >> ((py * 4 + px) * 2)) & 0x03;
          const o = (y * width + x) * 4;
          const col = pal[idx];
          out[o] = col[0];
          out[o + 1] = col[1];
          out[o + 2] = col[2];
          out[o + 3] = col[3];
        }
      }
    }
  }
  return out;
}

function decodeDxt3(
  src: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const bxCount = Math.max(1, Math.ceil(width / 4));
  const byCount = Math.max(1, Math.ceil(height / 4));
  let p = 0;

  for (let by = 0; by < byCount; by++) {
    for (let bx = 0; bx < bxCount; bx++) {
      if (p + 16 > src.length) return out;
      const alphaOff = p;
      p += 8;
      const c0 = dv.getUint16(p, true);
      const c1 = dv.getUint16(p + 2, true);
      const bits = dv.getUint32(p + 4, true);
      p += 8;

      const rgb0 = rgb565ToRgb(c0);
      const rgb1 = rgb565ToRgb(c1);
      const pal: [number, number, number][] = [
        rgb0,
        rgb1,
        [
          (2 * rgb0[0] + rgb1[0]) / 3 | 0,
          (2 * rgb0[1] + rgb1[1]) / 3 | 0,
          (2 * rgb0[2] + rgb1[2]) / 3 | 0,
        ],
        [
          (rgb0[0] + 2 * rgb1[0]) / 3 | 0,
          (rgb0[1] + 2 * rgb1[1]) / 3 | 0,
          (rgb0[2] + 2 * rgb1[2]) / 3 | 0,
        ],
      ];

      for (let py = 0; py < 4; py++) {
        const aRow = dv.getUint16(alphaOff + py * 2, true);
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          const y = by * 4 + py;
          if (x >= width || y >= height) continue;
          const idx = (bits >> ((py * 4 + px) * 2)) & 0x03;
          const a = ((aRow >> (px * 4)) & 0x0f) * 17;
          const o = (y * width + x) * 4;
          out[o] = pal[idx][0];
          out[o + 1] = pal[idx][1];
          out[o + 2] = pal[idx][2];
          out[o + 3] = a;
        }
      }
    }
  }
  return out;
}

function decodeDxt5(
  src: Uint8Array,
  width: number,
  height: number,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength);
  const bxCount = Math.max(1, Math.ceil(width / 4));
  const byCount = Math.max(1, Math.ceil(height / 4));
  let p = 0;

  for (let by = 0; by < byCount; by++) {
    for (let bx = 0; bx < bxCount; bx++) {
      if (p + 16 > src.length) return out;
      const a0 = src[p];
      const a1 = src[p + 1];
      const aBitsLo = dv.getUint32(p + 2, true);
      const aBitsHi = dv.getUint16(p + 6, true);
      const aPal = [a0, a1, 0, 0, 0, 0, 0, 0];
      if (a0 > a1) {
        aPal[2] = (6 * a0 + 1 * a1) / 7 | 0;
        aPal[3] = (5 * a0 + 2 * a1) / 7 | 0;
        aPal[4] = (4 * a0 + 3 * a1) / 7 | 0;
        aPal[5] = (3 * a0 + 4 * a1) / 7 | 0;
        aPal[6] = (2 * a0 + 5 * a1) / 7 | 0;
        aPal[7] = (1 * a0 + 6 * a1) / 7 | 0;
      } else {
        aPal[2] = (4 * a0 + 1 * a1) / 5 | 0;
        aPal[3] = (3 * a0 + 2 * a1) / 5 | 0;
        aPal[4] = (2 * a0 + 3 * a1) / 5 | 0;
        aPal[5] = (1 * a0 + 4 * a1) / 5 | 0;
        aPal[6] = 0;
        aPal[7] = 255;
      }
      p += 8;

      const c0 = dv.getUint16(p, true);
      const c1 = dv.getUint16(p + 2, true);
      const bits = dv.getUint32(p + 4, true);
      p += 8;

      const rgb0 = rgb565ToRgb(c0);
      const rgb1 = rgb565ToRgb(c1);
      const pal: [number, number, number][] = [
        rgb0,
        rgb1,
        [
          (2 * rgb0[0] + rgb1[0]) / 3 | 0,
          (2 * rgb0[1] + rgb1[1]) / 3 | 0,
          (2 * rgb0[2] + rgb1[2]) / 3 | 0,
        ],
        [
          (rgb0[0] + 2 * rgb1[0]) / 3 | 0,
          (rgb0[1] + 2 * rgb1[1]) / 3 | 0,
          (rgb0[2] + 2 * rgb1[2]) / 3 | 0,
        ],
      ];

      for (let py = 0; py < 4; py++) {
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          const y = by * 4 + py;
          if (x >= width || y >= height) continue;
          const i = py * 4 + px;
          const cIdx = (bits >> (i * 2)) & 0x03;
          const bitPos = i * 3;
          let aIdx: number;
          if (bitPos <= 29) {
            aIdx = (aBitsLo >>> bitPos) & 0x07;
          } else if (bitPos >= 32) {
            aIdx = (aBitsHi >>> (bitPos - 32)) & 0x07;
          } else {
            // crosses 32-bit boundary
            aIdx = ((aBitsLo >>> bitPos) | (aBitsHi << (32 - bitPos))) & 0x07;
          }
          const o = (y * width + x) * 4;
          out[o] = pal[cIdx][0];
          out[o + 1] = pal[cIdx][1];
          out[o + 2] = pal[cIdx][2];
          out[o + 3] = aPal[aIdx];
        }
      }
    }
  }
  return out;
}

function classifyAlpha(
  rgba: Uint8Array,
  hasAlphaFlag: boolean,
  hasMaskName: boolean,
): AlphaMode {
  let hasZero = false;
  let hasMid = false;
  for (let i = 3; i < rgba.length; i += 4) {
    const a = rgba[i];
    if (a < 245) {
      if (a <= 15) hasZero = true;
      else hasMid = true;
    }
    if (hasMid) return "blend";
  }
  if (hasZero) return "cutout";
  return hasAlphaFlag && hasMaskName ? "cutout" : "opaque";
}

export function listTxdTextures(txdBytes: Uint8Array): string[] {
  const names: string[] = [];
  if (txdBytes.length < 24) return names;
  const dv = new DataView(
    txdBytes.buffer,
    txdBytes.byteOffset,
    txdBytes.byteLength,
  );
  const rootType = dv.getUint32(0, true);
  const rootSize = dv.getUint32(4, true);
  if (rootType !== 0x16) return names;

  let off = 12;
  const end = Math.min(txdBytes.length, 12 + rootSize);
  while (off + 12 <= end) {
    const type = dv.getUint32(off, true);
    const size = dv.getUint32(off + 4, true);
    if (type === 0x15 && off + 12 + 48 <= end) {
      const sType = dv.getUint32(off + 12, true);
      if (sType === 0x01) {
        const n = dec.decode(txdBytes.subarray(off + 32, off + 64)).split(
          "\0",
        )[0];
        if (n) names.push(n);
      }
    }
    off += 12 + size;
  }
  return names;
}

export function extractTxdTexture(
  txdBytes: Uint8Array,
  targetName: string,
): DecodedTexture | null {
  if (txdBytes.length < 24) return null;
  const dv = new DataView(
    txdBytes.buffer,
    txdBytes.byteOffset,
    txdBytes.byteLength,
  );
  const rootType = dv.getUint32(0, true);
  const rootSize = dv.getUint32(4, true);
  if (rootType !== 0x16) return null;

  const target = targetName.toLowerCase();
  let off = 12;
  const end = Math.min(txdBytes.length, 12 + rootSize);

  while (off + 12 <= end) {
    const type = dv.getUint32(off, true);
    const size = dv.getUint32(off + 4, true);
    const chEnd = Math.min(end, off + 12 + size);
    if (type === 0x15) {
      const sType = dv.getUint32(off + 12, true);
      if (sType === 0x01 && off + 24 + 92 <= chEnd) {
        const p = off + 24;
        const platformId = dv.getUint32(p, true);
        const filterAddressing = dv.getUint32(p + 4, true);
        const filterMode = filterAddressing & 0xff;
        const addressU = (filterAddressing >> 8) & 0x0f;
        const addressV = (filterAddressing >> 12) & 0x0f;

        const name = dec.decode(txdBytes.subarray(p + 8, p + 40)).split("\0")[0]
          .trim();
        if (name.toLowerCase() === target) {
          const maskName = dec.decode(txdBytes.subarray(p + 40, p + 72)).split(
            "\0",
          )[0].trim();
          const rasterFormat = dv.getUint32(p + 72, true);
          const formatOrAlpha = dv.getUint32(p + 76, true);
          const width = dv.getUint16(p + 80, true);
          const height = dv.getUint16(p + 82, true);
          const depth = txdBytes[p + 84];
          const compressionByte = txdBytes[p + 87];
          const pixelFmt = rasterFormat & 0x0f00;
          const isPal8 = (rasterFormat & 0x2000) !== 0;
          const isPal4 = (rasterFormat & 0x4000) !== 0;

          let comp = compressionByte;
          let hasAlphaFlag = false;
          if (platformId === 9) {
            const fourcc = dec.decode(txdBytes.subarray(p + 76, p + 80));
            if (fourcc === "DXT1") comp = 1;
            else if (fourcc === "DXT3") comp = 3;
            else if (fourcc === "DXT5") comp = 5;
            hasAlphaFlag = (compressionByte & 0x01) !== 0;
          } else {
            hasAlphaFlag = formatOrAlpha !== 0;
          }

          if (width === 0 || height === 0) return null;

          let cur = p + 88;
          let palette: Uint8Array | null = null;
          if (isPal8) {
            if (cur + 1024 > chEnd) return null;
            palette = txdBytes.subarray(cur, cur + 1024);
            cur += 1024;
          } else if (isPal4) {
            if (cur + 64 > chEnd) return null;
            palette = txdBytes.subarray(cur, cur + 64);
            cur += 64;
          }

          if (cur + 4 > chEnd) return null;
          const dataSize = dv.getUint32(cur, true);
          cur += 4;
          if (cur + dataSize > chEnd) return null;
          const src = txdBytes.subarray(cur, cur + dataSize);

          let rgba: Uint8Array | null = null;
          if (comp === 1) {
            rgba = decodeDxt1(src, width, height);
          } else if (comp === 3) {
            rgba = decodeDxt3(src, width, height);
          } else if (comp === 5) {
            rgba = decodeDxt5(src, width, height);
          } else if (isPal8 && palette) {
            rgba = new Uint8Array(width * height * 4);
            const keepAlpha = hasAlphaFlag || pixelFmt === 0x0500 ||
              pixelFmt === 0x0300 || pixelFmt === 0x0100;
            for (let i = 0; i < width * height && i < src.length; i++) {
              const pi = src[i] * 4;
              rgba[i * 4] = palette[pi];
              rgba[i * 4 + 1] = palette[pi + 1];
              rgba[i * 4 + 2] = palette[pi + 2];
              rgba[i * 4 + 3] = keepAlpha ? palette[pi + 3] : 255;
            }
          } else if (isPal4 && palette) {
            rgba = new Uint8Array(width * height * 4);
            const keepAlpha = hasAlphaFlag || pixelFmt === 0x0500 ||
              pixelFmt === 0x0300 || pixelFmt === 0x0100;
            for (let i = 0; i < width * height; i++) {
              const byte = src[i >> 1];
              if (byte === undefined) break;
              const nib = (i & 1) === 0 ? (byte & 0x0f) : (byte >> 4);
              const pi = nib * 4;
              rgba[i * 4] = palette[pi];
              rgba[i * 4 + 1] = palette[pi + 1];
              rgba[i * 4 + 2] = palette[pi + 2];
              rgba[i * 4 + 3] = keepAlpha ? palette[pi + 3] : 255;
            }
          } else if (depth === 32 && src.length >= width * height * 4) {
            rgba = new Uint8Array(width * height * 4);
            const keepAlpha = hasAlphaFlag || pixelFmt === 0x0500;
            for (let i = 0; i < width * height; i++) {
              rgba[i * 4] = src[i * 4 + 2];
              rgba[i * 4 + 1] = src[i * 4 + 1];
              rgba[i * 4 + 2] = src[i * 4];
              rgba[i * 4 + 3] = keepAlpha ? src[i * 4 + 3] : 255;
            }
          } else if (depth === 24 && src.length >= width * height * 3) {
            rgba = new Uint8Array(width * height * 4);
            for (let i = 0; i < width * height; i++) {
              rgba[i * 4] = src[i * 3 + 2];
              rgba[i * 4 + 1] = src[i * 3 + 1];
              rgba[i * 4 + 2] = src[i * 3];
              rgba[i * 4 + 3] = 255;
            }
          } else if (depth === 16) {
            rgba = new Uint8Array(width * height * 4);
            const sdv = new DataView(
              src.buffer,
              src.byteOffset,
              src.byteLength,
            );
            for (
              let i = 0;
              i < width * height && i * 2 + 2 <= src.length;
              i++
            ) {
              const v = sdv.getUint16(i * 2, true);
              if (pixelFmt === 0x0100) {
                // ARGB1555
                rgba[i * 4] = ((v >> 10) & 0x1f) * 255 / 31 | 0;
                rgba[i * 4 + 1] = ((v >> 5) & 0x1f) * 255 / 31 | 0;
                rgba[i * 4 + 2] = (v & 0x1f) * 255 / 31 | 0;
                rgba[i * 4 + 3] = (v & 0x8000) ? 255 : 0;
              } else if (pixelFmt === 0x0300) {
                // ARGB4444
                rgba[i * 4] = ((v >> 8) & 0x0f) * 17;
                rgba[i * 4 + 1] = ((v >> 4) & 0x0f) * 17;
                rgba[i * 4 + 2] = (v & 0x0f) * 17;
                rgba[i * 4 + 3] = ((v >> 12) & 0x0f) * 17;
              } else {
                const rgb = rgb565ToRgb(v);
                rgba[i * 4] = rgb[0];
                rgba[i * 4 + 1] = rgb[1];
                rgba[i * 4 + 2] = rgb[2];
                rgba[i * 4 + 3] = 255;
              }
            }
          }

          if (!rgba) return null;
          return {
            name,
            maskName,
            width,
            height,
            rgba,
            filterMode,
            addressU,
            addressV,
            hasAlpha: hasAlphaFlag,
            alphaMode: classifyAlpha(rgba, hasAlphaFlag, maskName.length > 0),
          };
        }
      }
    }
    off = chEnd;
  }

  return null;
}
