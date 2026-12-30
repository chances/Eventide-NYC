// Polygon fill for sign textures. Pure TypeScript: no Deno.* calls.
import type { Poly } from "./text.ts";

const SUB = 4; // sub-samples per pixel side: 4x4 = 16 per pixel
const SAMPLES = SUB * SUB;

/**
 * Fills `polys` into an RGBA8 buffer (row-major, top row first) with the
 * nonzero winding rule and 4x4 supersampling. Coverage is composited over
 * whatever the buffer already holds, so layers can be drawn in order.
 * Coordinates are in pixels; pixel (x, y) covers [x, x + 1) x [y, y + 1).
 */
export function fillPolys(
  rgba: Uint8Array,
  w: number,
  h: number,
  polys: Poly[],
  rgb: [number, number, number],
): void {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const edges: [number, number, number, number][] = [];
  for (const poly of polys) {
    const n = poly.length;
    if (n < 2) continue;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = poly[i];
      const [bx, by] = poly[(i + 1) % n];
      minX = Math.min(minX, ax);
      maxX = Math.max(maxX, ax);
      minY = Math.min(minY, ay);
      maxY = Math.max(maxY, ay);
      if (ay !== by) edges.push([ax, ay, bx, by]);
    }
  }
  if (edges.length === 0) return;

  const x0 = Math.max(0, Math.floor(minX));
  const y0 = Math.max(0, Math.floor(minY));
  const x1 = Math.min(w - 1, Math.ceil(maxX));
  const y1 = Math.min(h - 1, Math.ceil(maxY));
  if (x0 > x1 || y0 > y1) return;

  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const count = new Uint8Array(bw * bh);
  const crossings: { x: number; dir: number }[] = [];

  for (let row = y0; row <= y1; row++) {
    for (let s = 0; s < SUB; s++) {
      const sy = row + (s + 0.5) / SUB;
      crossings.length = 0;
      for (const [ax, ay, bx, by] of edges) {
        const lo = Math.min(ay, by);
        const hi = Math.max(ay, by);
        if (sy < lo || sy >= hi) continue;
        crossings.push({
          x: ax + ((sy - ay) * (bx - ax)) / (by - ay),
          dir: by > ay ? 1 : -1,
        });
      }
      crossings.sort((p, q) => p.x - q.x);

      let winding = 0;
      let spanStart = 0;
      for (const c of crossings) {
        const before = winding;
        winding += c.dir;
        if (before === 0 && winding !== 0) {
          spanStart = c.x;
        } else if (before !== 0 && winding === 0) {
          markSpan(count, bw, x0, x1, row - y0, spanStart, c.x);
        }
      }
    }
  }

  for (let row = 0; row < bh; row++) {
    for (let col = 0; col < bw; col++) {
      const n = count[row * bw + col];
      if (n === 0) continue;
      const srcA = n / SAMPLES;
      const i = ((row + y0) * w + (col + x0)) * 4;
      const dstA = rgba[i + 3] / 255;
      const outA = srcA + dstA * (1 - srcA);
      if (outA <= 0) continue;
      for (let ch = 0; ch < 3; ch++) {
        const v = (rgb[ch] * srcA + rgba[i + ch] * dstA * (1 - srcA)) / outA;
        rgba[i + ch] = Math.round(v);
      }
      rgba[i + 3] = Math.round(outA * 255);
    }
  }
}

/** Adds one covered span [xa, xb) on a sub-scanline to the pixel counts. */
function markSpan(
  count: Uint8Array,
  bw: number,
  x0: number,
  x1: number,
  rowInBox: number,
  xa: number,
  xb: number,
): void {
  const from = Math.max(x0, Math.floor(xa));
  const to = Math.min(x1, Math.floor(xb));
  for (let col = from; col <= to; col++) {
    const idx = rowInBox * bw + (col - x0);
    for (let s = 0; s < SUB; s++) {
      const sx = col + (s + 0.5) / SUB;
      if (sx >= xa && sx < xb) count[idx]++;
    }
  }
}
