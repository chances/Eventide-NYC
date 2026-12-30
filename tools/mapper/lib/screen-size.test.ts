import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { screenSizedExtent } from "./screen-size.ts";

const view = { fovDeg: 90, viewportHeight: 1000, pixels: 10, maxWorld: 100 };

Deno.test("screenSizedExtent keeps a constant pixel size", () => {
  // At fov 90 the view is 2 * distance tall
  assertAlmostEquals(screenSizedExtent({ ...view, distance: 50 }), 1);
  assertAlmostEquals(screenSizedExtent({ ...view, distance: 500 }), 10);
});

Deno.test("screenSizedExtent caps far markers and shrinks near ones", () => {
  assertEquals(screenSizedExtent({ ...view, distance: 1e6 }), 100);
  assert(screenSizedExtent({ ...view, distance: 2 }) < 0.05);
});
