import { assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import {
  acceptSavegameBaseline,
  classifySavegame,
  readSavegameBaseline,
  type SavegameFingerprint,
} from "./savegame-compat.ts";
import { loadMaxPinnedSlot } from "./lint-scripts.ts";

const base: SavegameFingerprint = { sha256: "aaa", size: 100, maxSlot: 5000 };

Deno.test("classifySavegame: no current main.scm is none", () => {
  assertEquals(classifySavegame(null, base).kind, "none");
});

Deno.test("classifySavegame: no baseline is none", () => {
  assertEquals(classifySavegame(base, null).kind, "none");
});

Deno.test("classifySavegame: identical fingerprints are ok", () => {
  assertEquals(classifySavegame({ ...base }, base).kind, "ok");
});

Deno.test("classifySavegame: a size change is a break", () => {
  const status = classifySavegame({ ...base, sha256: "bbb", size: 101 }, base);
  assertEquals(status.kind, "break");
  assertStringIncludes(status.reasons.join("\n"), "100");
  assertStringIncludes(status.reasons.join("\n"), "101");
});

Deno.test("classifySavegame: a highest-slot change is a break", () => {
  const status = classifySavegame({ ...base, sha256: "bbb", maxSlot: 5172 }, base);
  assertEquals(status.kind, "break");
  assertStringIncludes(status.reasons.join("\n"), "5172");
});

Deno.test("classifySavegame: same size and slot, different bytes is a note", () => {
  assertEquals(classifySavegame({ ...base, sha256: "bbb" }, base).kind, "note");
});

Deno.test("readSavegameBaseline ignores a malformed entry", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.mkdir(join(root, "dist"));
    await Deno.writeTextFile(
      join(root, "dist", ".build-cache.json"),
      JSON.stringify({ savegame: "bad" }),
    );
    assertEquals(await readSavegameBaseline(root), null);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("acceptSavegameBaseline round-trips and reads the highest pinned slot", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeFile(join(root, "main.scm"), new Uint8Array([1, 2, 3, 4]));
    await Deno.mkdir(join(root, "utils"));
    await Deno.writeTextFile(join(root, "utils", "globals.txt"), "Alloc($a, 5000)\nAlloc($b, 5042)\n");
    await Deno.writeTextFile(join(root, "main.txt"), "");
    await Deno.mkdir(join(root, "threads"));

    assertEquals(await loadMaxPinnedSlot(root), 5042);
    const accepted = await acceptSavegameBaseline(root);
    assertEquals(accepted.size, 4);
    assertEquals(accepted.maxSlot, 5042);
    assertEquals(await readSavegameBaseline(root), accepted);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("acceptSavegameBaseline throws when main.scm is missing", async () => {
  const root = await Deno.makeTempDir();
  try {
    let threw = false;
    try {
      await acceptSavegameBaseline(root);
    } catch {
      threw = true;
    }
    assertEquals(threw, true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
