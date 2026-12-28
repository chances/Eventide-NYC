import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { readBuildCache, updateBuildCache } from "./build-cache.ts";

Deno.test("updateBuildCache keeps keys written by an earlier update", async () => {
  const root = await Deno.makeTempDir();
  try {
    await updateBuildCache(root, "a.txt", "hash-a");
    await updateBuildCache(root, "savegame", { size: 1 });
    const cache = await readBuildCache(root);
    assertEquals(cache["a.txt"], "hash-a");
    assertEquals(cache["savegame"], { size: 1 });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("readBuildCache returns an empty object when the file is missing", async () => {
  const root = await Deno.makeTempDir();
  try {
    assertEquals(await readBuildCache(root), {});
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("readBuildCache returns an empty object when the file is not JSON", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(root, "dist"));
    await Deno.writeTextFile(join(root, "dist", ".build-cache.json"), "not json");
    assertEquals(await readBuildCache(root), {});
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
