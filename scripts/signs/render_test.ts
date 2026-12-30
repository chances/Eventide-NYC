import { assert, assertEquals } from "@std/assert";
import type { SignFace } from "./spec.ts";
import { type Fonts, loadFonts, textPolys } from "./text.ts";
import { renderFace } from "./render.ts";

const FONT_DIR = new URL("../../src/signs/fonts/", import.meta.url);

async function readFontBuffer(name: string): Promise<ArrayBuffer> {
  const bytes = await Deno.readFile(new URL(name, FONT_DIR));
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

let cachedFonts: Fonts | undefined;
async function testFonts(): Promise<Fonts> {
  cachedFonts ??= loadFonts(
    await readFontBuffer("Overpass-Bold.ttf"),
    await readFontBuffer("Overpass-SemiBold.ttf"),
  );
  return cachedFonts;
}

function pixel(rgba: Uint8Array, w: number, x: number, y: number): number[] {
  const i = (y * w + x) * 4;
  return [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]];
}

Deno.test("background, border and outside pixels", async () => {
  const fonts = await testFonts();
  const face: SignFace = {
    id: "t",
    txds: ["t"],
    texture: "t",
    width: 64,
    height: 64,
    models: ["t"],
    keepOutline: false,
    panels: [{
      uv: [0, 0, 1, 0.5],
      widthM: 1,
      heightM: 1,
      background: "green",
      border: "white",
      elements: [],
    }],
  };
  const { rgba, overflows } = renderFace(face, fonts);
  assertEquals(pixel(rgba, 64, 32, 16), [0, 103, 71, 255]);
  assertEquals(pixel(rgba, 64, 32, 48)[3], 0);
  assertEquals(overflows, []);
});

Deno.test("capital H is capHeight tall", async () => {
  const fonts = await testFonts();
  const { polys } = textPolys(fonts.bold, "H", 10);
  let minY = Infinity;
  let maxY = -Infinity;
  for (const poly of polys) {
    for (const [, y] of poly) {
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  assert(Math.abs((maxY - minY) - 10) <= 0.05, `H height was ${maxY - minY}`);
});

Deno.test("letters keep their shape on a stretched face", async () => {
  const fonts = await testFonts();
  const size = 256;
  const face: SignFace = {
    id: "t",
    txds: ["t"],
    texture: "t",
    width: size,
    height: size,
    models: ["t"],
    keepOutline: false,
    panels: [{
      uv: [0, 0, 1, 1],
      widthM: 4,
      heightM: 2,
      background: "black",
      border: "black",
      elements: [{
        type: "text",
        text: "O",
        x: 2,
        y: 1.5,
        capHeight: 1,
        weight: "bold",
        align: "center",
        color: "white",
      }],
    }],
  };
  const { rgba } = renderFace(face, fonts);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(rgba, size, x, y);
      if (a > 128 && r > 128 && g > 128 && b > 128) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
  }
  const pxW = maxX - minX + 1;
  const pxH = maxY - minY + 1;
  const o = textPolys(fonts.bold, "O", 1);
  let oMinX = Infinity;
  let oMaxX = -Infinity;
  let oMinY = Infinity;
  let oMaxY = -Infinity;
  for (const poly of o.polys) {
    for (const [x, y] of poly) {
      oMinX = Math.min(oMinX, x);
      oMaxX = Math.max(oMaxX, x);
      oMinY = Math.min(oMinY, y);
      oMaxY = Math.max(oMaxY, y);
    }
  }
  const metreAspect = (oMaxX - oMinX) / (oMaxY - oMinY);
  // 4 m across 256 px is 64 px/m; 2 m tall is 128 px/m, so the pixel aspect
  // is half the metre aspect.
  const pixelAspect = pxW / pxH;
  assert(
    Math.abs(pixelAspect - 0.5 * metreAspect) <= 0.05,
    `pixel aspect ${pixelAspect} vs expected ${0.5 * metreAspect}`,
  );
});

Deno.test("an overlong legend is reported, not clipped silently", async () => {
  const fonts = await testFonts();
  const face: SignFace = {
    id: "t",
    txds: ["t"],
    texture: "t",
    width: 64,
    height: 64,
    models: ["t"],
    keepOutline: false,
    panels: [{
      uv: [0, 0, 1, 1],
      widthM: 1,
      heightM: 1,
      background: "green",
      border: "white",
      elements: [{
        type: "text",
        text: "W".repeat(40),
        x: 0.1,
        y: 0.6,
        capHeight: 0.5,
        weight: "bold",
        align: "left",
        color: "white",
      }],
    }],
  };
  const { overflows } = renderFace(face, fonts);
  assertEquals(overflows, ["t: panels[0].elements[0]"]);
});

Deno.test("renderFace is deterministic", async () => {
  const fonts = await testFonts();
  const face: SignFace = {
    id: "t",
    txds: ["t"],
    texture: "t",
    width: 128,
    height: 64,
    models: ["t"],
    keepOutline: false,
    panels: [{
      uv: [0, 0, 1, 1],
      widthM: 2,
      heightM: 1,
      background: "green",
      border: "white",
      elements: [
        {
          type: "text",
          text: "Exit 1A",
          x: 1,
          y: 0.6,
          capHeight: 0.3,
          weight: "bold",
          align: "center",
          color: "white",
        },
        {
          type: "arrow",
          dir: "up-left",
          x: 0.3,
          y: 0.3,
          length: 0.3,
          color: "white",
        },
        {
          type: "shield",
          shield: { kind: "interstate", number: "87" },
          x: 1.7,
          y: 0.3,
          height: 0.3,
        },
        {
          type: "line",
          points: [[0.1, 0.9], [0.9, 0.9], [0.9, 0.7]],
          width: 0.02,
          color: "yellow",
        },
      ],
    }],
  };
  const a = renderFace(face, fonts);
  const b = renderFace(face, fonts);
  assertEquals(a.rgba, b.rgba);
  assertEquals(a.overflows, b.overflows);
});
