import { assertEquals, assertNotEquals } from "@std/assert";
import {
  generateSpeedLimitSignRgba,
  speedometerTextures,
} from "./build-speedometer-txd.ts";

Deno.test("speedometer texture set", () => {
  const t = speedometerTextures();
  assertEquals(t.map((x) => `${x.name}:${x.width}x${x.height}`), [
    "spdial:256x256",
    "spneedle:256x256",
    "spengine:64x64",
    "splim25:128x128",
    "splim40:128x128",
    "splim50:128x128",
    "splim55:128x128",
    "splim65:128x128",
  ]);
  for (const x of t) assertEquals(x.rgba.length, x.width * x.height * 4);
});

Deno.test("dial and needle transparency", () => {
  const [dial, needle] = speedometerTextures();
  const a = (rgba: Uint8Array, x: number, y: number) =>
    rgba[(y * 256 + x) * 4 + 3];
  assertEquals(a(dial.rgba, 2, 2), 0);
  assertEquals(a(dial.rgba, 128, 128), 255);
  assertEquals(a(needle.rgba, 128, 40), 255);
  assertEquals(a(needle.rgba, 40, 128), 0);
});

Deno.test("sign digits differ per limit", () => {
  assertNotEquals(
    generateSpeedLimitSignRgba("25"),
    generateSpeedLimitSignRgba("65"),
  );
});
