/**
 * build-speedometer-txd.ts
 *
 * Generates plugins/Speedometer/eventide_speedo.txd, the sprite set for the
 * graphical speedometer cluster:
 *  - spdial      256x256  chrome ring, dark face, ticks 0..160 mph, MPH label
 *  - spneedle    256x256  red needle + black hub, drawn upright, rotated at draw time
 *  - spengine    64x64    check-engine outline, white, tinted at draw time
 *  - splim25..65 128x128  US white "SPEED LIMIT" posted-value signs
 *
 * Run as main to also write dial_preview.png beside the TXD.
 */

import { dirname, join } from "@std/path";
import { ensureDir } from "@std/fs/ensure-dir";
import {
  buildRw33Txd,
  encodePngRgba,
  type TxdTextureInput,
} from "./build-menu-txd.ts";
import { generateSpeedLimitSignRgba } from "./build-speed-signs.ts";

export { generateSpeedLimitSignRgba };

type Px = [number, number, number, number];

const SUB_OFFSETS = [0.25, 0.75];
const SIGN_LIMITS = ["25", "40", "50", "55", "65"];

// 5x7 bitmap font for the dial numbers, the MPH label and nothing else.
// 1 and 8 are needed by the dial's 0..160 scale; the 7x9 sign font has no 1.
const GLYPH_5X7: Record<string, string[]> = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
};

interface Glyph {
  x0: number;
  y0: number;
  scale: number;
  rows: string[];
}

/** Lays out a 5x7 string centred on (cx, cy). Origins are whole pixels so each font cell stays crisp. */
function layoutText(
  text: string,
  cx: number,
  cy: number,
  scale: number,
  gap: number,
): Glyph[] {
  const gw = 5 * scale;
  const gh = 7 * scale;
  const total = text.length * gw + (text.length - 1) * gap;
  let x = Math.round(cx - total / 2);
  const y = Math.round(cy - gh / 2);
  const out: Glyph[] = [];
  for (const ch of text) {
    const rows = GLYPH_5X7[ch];
    if (!rows) throw new Error(`No speedometer glyph for "${ch}"`);
    out.push({ x0: x, y0: y, scale, rows });
    x += gw + gap;
  }
  return out;
}

function glyphHit(glyphs: Glyph[], x: number, y: number): boolean {
  for (const g of glyphs) {
    const col = Math.floor((x - g.x0) / g.scale);
    const row = Math.floor((y - g.y0) / g.scale);
    if (col < 0 || row < 0 || col >= 5 || row >= 7) continue;
    if (g.rows[row][col] === "1") return true;
  }
  return false;
}

function sdRoundedBox(
  px: number,
  py: number,
  cx: number,
  cy: number,
  hx: number,
  hy: number,
  r: number,
): number {
  const qx = Math.abs(px - cx) - hx + r;
  const qy = Math.abs(py - cy) - hy + r;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

function distToSegment(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / len2));
  return Math.hypot(x - (ax + t * vx), y - (ay + t * vy));
}

function pointInPolygon(
  x: number,
  y: number,
  poly: [number, number][],
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

/** 2x2 supersampling. Alpha is averaged; colour is weighted by alpha so edges do not darken. */
function supersample(
  W: number,
  H: number,
  shade: (x: number, y: number) => Px,
): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  for (let py = 0; py < H; py++) {
    for (let px = 0; px < W; px++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (const oy of SUB_OFFSETS) {
        for (const ox of SUB_OFFSETS) {
          const [r, g, b, a] = shade(px + ox, py + oy);
          sr += r * a;
          sg += g * a;
          sb += b * a;
          sa += a;
        }
      }
      const o = (py * W + px) * 4;
      if (sa > 0) {
        out[o + 0] = Math.round(sr / sa);
        out[o + 1] = Math.round(sg / sa);
        out[o + 2] = Math.round(sb / sa);
      }
      out[o + 3] = Math.round(sa / (SUB_OFFSETS.length ** 2));
    }
  }
  return out;
}

// ============================================================================
// Dial (spdial)
// ============================================================================

const DIAL_C = 128;
const DIAL_MAX_MPH = 160;
const DIAL_NUMBER_RADIUS = 70;
const DIAL_INSET = { cx: 128, cy: 190, hx: 30, hy: 11, r: 4 };
const CHROME_LIGHT: [number, number] = (() => {
  const len = Math.hypot(-0.5, -0.85);
  return [-0.5 / len, -0.85 / len];
})();

/** Clockwise from up, radians. 0 mph is -135 degrees, 160 mph is +135. */
function dialAngle(mph: number): number {
  return ((-135 + (270 * mph) / DIAL_MAX_MPH) * Math.PI) / 180;
}

/** Unit vector for a dial value, in texture space (y down). */
function dialDir(mph: number): [number, number] {
  const a = dialAngle(mph);
  return [Math.sin(a), -Math.cos(a)];
}

interface Tick {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  hw: number;
}

const DIAL_TICKS: Tick[] = [];
for (let mph = 0; mph <= DIAL_MAX_MPH; mph += 10) {
  const major = mph % 20 === 0;
  const [dx, dy] = dialDir(mph);
  const r1 = major ? 96 : 102;
  const r2 = 110;
  DIAL_TICKS.push({
    x1: DIAL_C + dx * r1,
    y1: DIAL_C + dy * r1,
    x2: DIAL_C + dx * r2,
    y2: DIAL_C + dy * r2,
    hw: major ? 1.1 : 0.8,
  });
}

const DIAL_NUMBER_GLYPHS: Glyph[] = [];
for (let mph = 0; mph <= DIAL_MAX_MPH; mph += 20) {
  const [dx, dy] = dialDir(mph);
  DIAL_NUMBER_GLYPHS.push(
    ...layoutText(
      String(mph),
      DIAL_C + dx * DIAL_NUMBER_RADIUS,
      DIAL_C + dy * DIAL_NUMBER_RADIUS,
      2,
      2,
    ),
  );
}

const DIAL_MPH_GLYPHS = layoutText("MPH", 128, 96, 3, 3);

function dialSample(x: number, y: number): Px {
  const dx = x - DIAL_C;
  const dy = y - DIAL_C;
  const r = Math.hypot(dx, dy);
  if (r > 126) return [0, 0, 0, 0];

  if (r >= 114) {
    const s = 0.5 +
      0.5 * ((dx / r) * CHROME_LIGHT[0] + (dy / r) * CHROME_LIGHT[1]);
    let v = 70 + 170 * s * s;
    if (r > 124.5 || r < 115.5) v *= 0.6; // dark edge lines either side of the chrome
    return [v * 0.96, v * 0.98, v, 255];
  }

  for (const t of DIAL_TICKS) {
    if (distToSegment(x, y, t.x1, t.y1, t.x2, t.y2) <= t.hw) {
      return [240, 240, 240, 255];
    }
  }
  if (glyphHit(DIAL_NUMBER_GLYPHS, x, y) || glyphHit(DIAL_MPH_GLYPHS, x, y)) {
    return [240, 240, 240, 255];
  }

  const dIn = sdRoundedBox(
    x,
    y,
    DIAL_INSET.cx,
    DIAL_INSET.cy,
    DIAL_INSET.hx,
    DIAL_INSET.hy,
    DIAL_INSET.r,
  );
  if (dIn <= 0) {
    return dIn > -1.5 ? [120, 120, 126, 255] : [5, 6, 8, 255];
  }
  return [14, 14, 16, 255];
}

// ============================================================================
// Needle (spneedle)
// ============================================================================

const NEEDLE_POLY: [number, number][] = [
  [128, 30],
  [131.5, 44],
  [133, 128],
  [131.5, 150],
  [124.5, 150],
  [123, 128],
  [124.5, 44],
];

function needleSample(x: number, y: number): Px {
  const dh = Math.hypot(x - 128, y - 128);
  if (dh <= 12) return dh > 9.5 ? [60, 60, 64, 255] : [20, 20, 22, 255];
  if (pointInPolygon(x, y, NEEDLE_POLY)) {
    return x < 128 ? [170, 14, 14, 255] : [226, 40, 36, 255];
  }
  return [0, 0, 0, 0];
}

// ============================================================================
// Check-engine lamp (spengine), 64x64, pure white
// ============================================================================

// Engine side profile: stroked block, cylinder head, intake on the left,
// exhaust stub on the right, and a mounting base. Reads as an engine, not a battery.
function engineSample(x: number, y: number): Px {
  const on = Math.abs(sdRoundedBox(x, y, 30, 38, 18, 9, 2)) <= 1.75 || // block outline
    sdRoundedBox(x, y, 30, 23, 14, 5, 1.5) <= 0 || // cylinder head
    sdRoundedBox(x, y, 8, 26, 4, 5, 1) <= 0 || // air intake, left
    sdRoundedBox(x, y, 55, 42, 3, 6, 1.5) <= 0 || // exhaust stub, right
    sdRoundedBox(x, y, 30, 50, 13, 2, 1) <= 0; // mounting base
  return on ? [255, 255, 255, 255] : [0, 0, 0, 0];
}

// ============================================================================
// Public API
// ============================================================================

export function speedometerTextures(): TxdTextureInput[] {
  return [
    {
      name: "spdial",
      width: 256,
      height: 256,
      rgba: supersample(256, 256, dialSample),
    },
    {
      name: "spneedle",
      width: 256,
      height: 256,
      rgba: supersample(256, 256, needleSample),
    },
    {
      name: "spengine",
      width: 64,
      height: 64,
      rgba: supersample(64, 64, engineSample),
    },
    ...SIGN_LIMITS.map((limit) => ({
      name: `splim${limit}`,
      width: 128,
      height: 128,
      rgba: generateSpeedLimitSignRgba(limit),
      opaque: true,
    })),
  ];
}

export async function buildSpeedometerTxd(txdPath: string): Promise<void> {
  await ensureDir(dirname(txdPath));
  await Deno.writeFile(txdPath, buildRw33Txd(speedometerTextures()));
}

// ============================================================================
// Preview (dial_preview.png): dial with the needle at 96 mph, lamp, five signs
// ============================================================================

const PREVIEW_W = 640;
const PREVIEW_H = 384;
const PREVIEW_BG: [number, number, number] = [58, 62, 70];

function blit(
  canvas: Uint8Array,
  src: Uint8Array,
  sw: number,
  sh: number,
  ox: number,
  oy: number,
  rotateAroundPivot = 0,
): void {
  const cos = Math.cos(rotateAroundPivot);
  const sin = Math.sin(rotateAroundPivot);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let sx = x;
      let sy = y;
      if (rotateAroundPivot !== 0) {
        // Inverse-map each destination pixel back into the upright needle.
        const px = x + 0.5 - 128;
        const py = y + 0.5 - 128;
        sx = Math.floor(128 + px * cos + py * sin);
        sy = Math.floor(128 - px * sin + py * cos);
        if (sx < 0 || sy < 0 || sx >= sw || sy >= sh) continue;
      }
      const s = (sy * sw + sx) * 4;
      const a = src[s + 3] / 255;
      if (a === 0) continue;
      const d = ((oy + y) * PREVIEW_W + (ox + x)) * 4;
      canvas[d + 0] = Math.round(src[s + 0] * a + canvas[d + 0] * (1 - a));
      canvas[d + 1] = Math.round(src[s + 1] * a + canvas[d + 1] * (1 - a));
      canvas[d + 2] = Math.round(src[s + 2] * a + canvas[d + 2] * (1 - a));
      canvas[d + 3] = 255;
    }
  }
}

export function renderSpeedometerPreview(
  textures: TxdTextureInput[] = speedometerTextures(),
): Uint8Array {
  const canvas = new Uint8Array(PREVIEW_W * PREVIEW_H * 4);
  for (let i = 0; i < canvas.length; i += 4) {
    canvas[i] = PREVIEW_BG[0];
    canvas[i + 1] = PREVIEW_BG[1];
    canvas[i + 2] = PREVIEW_BG[2];
    canvas[i + 3] = 255;
  }
  const byName = new Map(textures.map((t) => [t.name, t]));
  const get = (name: string): TxdTextureInput => {
    const t = byName.get(name);
    if (!t) throw new Error(`Missing speedometer texture ${name}`);
    return t;
  };
  const dial = get("spdial");
  blit(canvas, dial.rgba, 256, 256, 0, 0);
  blit(canvas, get("spneedle").rgba, 256, 256, 0, 0, dialAngle(96));
  const engine = get("spengine");
  blit(canvas, engine.rgba, 64, 64, 300, 40);
  SIGN_LIMITS.forEach((limit, i) => {
    const sign = get(`splim${limit}`);
    blit(canvas, sign.rgba, 128, 128, i * 128, 256);
  });
  return canvas;
}

if (import.meta.main) {
  const outDir = join(Deno.cwd(), "plugins", "Speedometer");
  const txdPath = join(outDir, "eventide_speedo.txd");
  await buildSpeedometerTxd(txdPath);
  const previewPath = join(outDir, "dial_preview.png");
  await Deno.writeFile(
    previewPath,
    await encodePngRgba(PREVIEW_W, PREVIEW_H, renderSpeedometerPreview()),
  );
  console.log(`Wrote ${txdPath}`);
  console.log(`Wrote ${previewPath}`);
}
