import { assertEquals } from "@std/assert";
import { type LayerSource, mergeMaterials } from "./merge.ts";

const tex = (
  size: number,
  value: number,
  extra: Partial<LayerSource> = {},
): LayerSource => ({
  data: new Uint8Array(size * size * 4).fill(value),
  width: size,
  height: size,
  filter: 6,
  addrU: 1,
  addrV: 1,
  alphaMode: "opaque",
  ...extra,
});

// Two triangles sharing an edge, one per material
const indices = new Uint32Array([0, 1, 2, 2, 1, 3]);
const groups = [
  { start: 0, count: 3, materialIndex: 0 },
  { start: 3, count: 3, materialIndex: 1 },
];
const white: [number, number, number] = [1, 1, 1];

Deno.test("compatible textures merge into one draw with a layer each", () => {
  const merged = mergeMaterials(indices, groups, [
    { texture: tex(2, 10), tint: white },
    { texture: tex(4, 20, { alphaMode: "cutout" }), tint: white },
  ]);

  assertEquals(merged.buckets.length, 1);
  const [b] = merged.buckets;
  assertEquals([b.start, b.count, b.layers], [0, 6, 2]);
  assertEquals([b.width, b.height, b.cutout, b.blend], [4, 4, true, false]);
  assertEquals([...merged.sourceVertex], [0, 1, 2, 2, 1, 3]);
  assertEquals([...merged.layer], [0, 0, 0, 1, 1, 1]);
  // The 2x2 layer is scaled up, and opaque alpha is forced to 255
  assertEquals([...b.data.subarray(0, 4)], [10, 10, 10, 255]);
  assertEquals(b.data.length, 4 * 4 * 4 * 2);
  assertEquals([...b.data.subarray(64, 68)], [20, 20, 20, 20]);
});

Deno.test("blended and clamped textures keep their own draw", () => {
  for (const extra of [{ alphaMode: "blend" as const }, { addrU: 3 }]) {
    const merged = mergeMaterials(indices, groups, [
      { texture: tex(2, 10), tint: white },
      { texture: tex(2, 20, extra), tint: white },
    ]);
    assertEquals(merged.buckets.map((b) => [b.start, b.count]), [
      [0, 3],
      [3, 3],
    ]);
  }
});

Deno.test("an untextured material joins the textured draw as a tint", () => {
  const merged = mergeMaterials(indices, groups, [
    { texture: null, tint: [1, 0, 0] },
    { texture: tex(2, 20), tint: white },
  ]);

  assertEquals(merged.buckets.length, 1);
  assertEquals([...merged.tint.subarray(0, 3)], [1, 0, 0]);
  const layer = merged.layer[0];
  const { data } = merged.buckets[0];
  assertEquals([...data.subarray(layer * 16, layer * 16 + 4)], [
    255,
    255,
    255,
    255,
  ]);
});

Deno.test("a texture used by two materials is stored once", () => {
  const shared = tex(2, 10);
  const merged = mergeMaterials(indices, groups, [
    { texture: shared, tint: white },
    { texture: shared, tint: white },
  ]);

  assertEquals(merged.buckets[0].layers, 1);
});
