import { assert, assertEquals, assertThrows } from "@std/assert";
import type { Element, SignFace } from "./spec.ts";
import { type Fonts, loadFonts } from "./text.ts";
import { elementBounds, renderFace } from "./render.ts";
import { autoLayout, type Row } from "./layout.ts";

const FONT_DIR = new URL("../../src/signs/fonts/", import.meta.url);
const EPS = 1e-6;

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

function faceOf(
  elements: Element[],
  widthM: number,
  heightM: number,
): SignFace {
  return {
    id: "layout-test",
    txds: ["t"],
    texture: "t",
    width: 256,
    height: Math.round(256 * (heightM / widthM)),
    models: ["t"],
    keepOutline: false,
    panels: [{
      uv: [0, 0, 1, 1],
      widthM,
      heightM,
      background: "green",
      border: "white",
      elements,
    }],
  };
}

function capOf(elements: Element[]): number {
  for (const el of elements) if (el.type === "text") return el.capHeight;
  throw new Error("no text element");
}

Deno.test("autoLayout fits three destinations", async () => {
  const fonts = await testFonts();
  const rows: Row[] = [
    { text: "Portland Island" },
    { text: "Staunton Island" },
    { text: "Shoreside Vale", weight: "semibold" },
  ];
  const elements = autoLayout(rows, 3.0, 1.2, fonts);
  const { overflows } = renderFace(faceOf(elements, 3.0, 1.2), fonts);
  assertEquals(overflows, []);
  assertEquals(elements.filter((el) => el.type === "text").length, 3);
});

Deno.test("autoLayout caps the legend at 0.35 m", async () => {
  const fonts = await testFonts();
  const elements = autoLayout([{ text: "Hi" }], 20, 5, fonts);
  assertEquals(capOf(elements), 0.35);
});

Deno.test("autoLayout keeps every element inside the edge margin H", async () => {
  const fonts = await testFonts();
  const W = 2.4;
  const Hgt = 1.0;
  const elements = autoLayout(
    [{ text: "Portland Island" }, { text: "Callahan Bridge", arrow: "left" }],
    W,
    Hgt,
    fonts,
  );
  const m = capOf(elements);
  for (const el of elements) {
    const [x0, y0, x1, y1] = elementBounds(el, fonts);
    assert(x0 >= m - EPS && x1 <= W - m + EPS, `x ${x0}..${x1} outside margin ${m}`);
    assert(y0 >= m - EPS && y1 <= Hgt - m + EPS, `y ${y0}..${y1} outside margin ${m}`);
  }
});

Deno.test("autoLayout puts a shield left of its text", async () => {
  const fonts = await testFonts();
  const elements = autoLayout(
    [{ text: "Albany", shield: { kind: "interstate", number: "87" } }],
    6,
    2,
    fonts,
  );
  const shield = elements.find((el) => el.type === "shield");
  const text = elements.find((el) => el.type === "text");
  assert(shield && text);
  const sb = elementBounds(shield, fonts);
  const tb = elementBounds(text, fonts);
  assert(sb[2] < tb[0], "shield must end before the text starts");
});

Deno.test("autoLayout places arrows at the row ends or after the text", async () => {
  const fonts = await testFonts();
  const cases: { arrow: Row["arrow"]; side: "left" | "right" }[] = [
    { arrow: "left", side: "left" },
    { arrow: "right", side: "right" },
    { arrow: "up", side: "right" },
  ];
  for (const { arrow, side } of cases) {
    const elements = autoLayout([{ text: "Staunton", arrow }], 6, 2, fonts);
    const a = elements.find((el) => el.type === "arrow");
    const t = elements.find((el) => el.type === "text");
    assert(a && t, `${arrow}: arrow and text expected`);
    const ab = elementBounds(a, fonts);
    const tb = elementBounds(t, fonts);
    if (side === "left") assert(ab[2] < tb[0], "left arrow must precede the text");
    else assert(ab[0] > tb[2], `${arrow} arrow must follow the text`);
  }
});

Deno.test("autoLayout centres each row horizontally", async () => {
  const fonts = await testFonts();
  const W = 4.0;
  const elements = autoLayout(
    [{ text: "Portland" }, { text: "Staunton Island Harbour" }],
    W,
    1.5,
    fonts,
  );
  const texts = elements.filter((el) => el.type === "text");
  assertEquals(texts.length, 2);
  for (const el of texts) {
    const [x0, , x1] = elementBounds(el, fonts);
    assert(Math.abs((x0 + x1) / 2 - W / 2) < 0.02, "row is not centred");
  }
});

Deno.test("autoLayout throws when the rows cannot fit", async () => {
  const fonts = await testFonts();
  assertThrows(
    () => autoLayout([{ text: "Staunton Island Harbour Shoreside Vale" }], 0.5, 0.5, fonts),
    Error,
  );
});

Deno.test("autoLayout returns no elements for no rows", async () => {
  const fonts = await testFonts();
  assertEquals(autoLayout([], 2, 1, fonts), []);
});
