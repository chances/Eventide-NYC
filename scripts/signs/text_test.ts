import { assertEquals } from "@std/assert";
import { resolveParse } from "./text.ts";

// Deno loads the CommonJS build (parse under `default`). The browser editor gets
// the ES module build, which has only named exports.
const BUILDS = {
  "CommonJS": "npm:opentype.js@^1.3.4",
  "ES module": "npm:opentype.js@^1.3.4/dist/opentype.mjs",
};

for (const [build, specifier] of Object.entries(BUILDS)) {
  Deno.test(`resolveParse reads a font with the ${build} build`, async () => {
    const parse = resolveParse(await import(specifier));
    const bytes = await Deno.readFile(
      new URL("../../src/signs/fonts/Overpass-Bold.ttf", import.meta.url),
    );
    assertEquals(parse(bytes.buffer).charToGlyph("H").unicode, 72);
  });
}
