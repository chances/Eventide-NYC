import { assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { savePlacementFile } from "./placement_store.ts";

const IDE = new Map<number, string>([[3196, "speedsign50"]]);
const SIGNS = new Set(["speedsign50"]);
const GOOD = {
  version: 1,
  items: [{
    modelId: 3196,
    model: "speedsign50",
    ipl: "industnw/industNW.ipl",
    from: [100, 200, 10],
    pos: [150, 200, 10],
    heading: 0,
  }],
};

Deno.test("a rejected save leaves the placements file on disk unchanged", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const path = join(dir, "placements.json");
    await savePlacementFile(path, GOOD, IDE, SIGNS);
    const before = await Deno.readTextFile(path);
    const bad = structuredClone(GOOD) as { items: Record<string, unknown>[] };
    bad.items[0].pos = [Number.NaN, 200, 10];
    await assertRejects(
      () => savePlacementFile(path, bad, IDE, SIGNS),
      Error,
      "pos",
    );
    assertEquals(await Deno.readTextFile(path), before);
    await assertRejects(
      () => Deno.stat(`${path}.tmp`),
      Deno.errors.NotFound,
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("an accepted save writes the file and returns it", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const path = join(dir, "nested", "placements.json");
    const file = await savePlacementFile(path, GOOD, IDE, SIGNS);
    assertEquals(file.items.length, 1);
    assertEquals(JSON.parse(await Deno.readTextFile(path)), GOOD);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
