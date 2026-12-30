import { assertEquals, assertRejects } from "@std/assert";
import { dirname, join } from "@std/path";
import {
  assembleColArchive,
  colFragmentPath,
  parseColArchive,
  writeColFragment,
} from "./col-archive.ts";

function entry(name: string, marker: number): Uint8Array {
  const out = new Uint8Array(33);
  out.set(new TextEncoder().encode("COLL"), 0);
  new DataView(out.buffer).setUint32(4, 25, true);
  out.set(new TextEncoder().encode(name), 8);
  out[32] = marker;
  return out;
}

async function setup(base: Uint8Array[], hand: Uint8Array[] = []) {
  const root = await Deno.makeTempDir();
  const repo = join(root, "repo");
  const gta3 = join(root, "gta3");
  const basePath = join(gta3, "models", "coll", "generic.col");
  await Deno.mkdir(dirname(basePath), { recursive: true });
  await Deno.writeFile(basePath, new Uint8Array(await new Blob(base as BlobPart[]).arrayBuffer()));
  await Deno.mkdir(join(repo, "src", "models", "coll", "generic"), { recursive: true });
  for (const [i, bytes] of hand.entries()) {
    await Deno.writeFile(join(repo, "src", "models", "coll", "generic", `hand${i}.col`), bytes);
  }
  return { repo, gta3 };
}

async function assembled(repo: string) {
  const bytes = await Deno.readFile(join(repo, "data", "models", "coll", "generic.col"));
  return parseColArchive(bytes).map((e) => [e.name, e.bytes[32]]);
}

Deno.test("layers replace base entries by name", async () => {
  const { repo, gta3 } = await setup([entry("a", 1), entry("b", 1)], [entry("A", 2)]);
  await writeColFragment(repo, "gen", [entry("c", 3)]);
  assertEquals(await assembleColArchive(repo, gta3, "generic", ["gen"]), 3);
  assertEquals(await assembled(repo), [["b", 1], ["a", 2], ["c", 3]]);
});

Deno.test("the same name in two source files is an error", async () => {
  const { repo, gta3 } = await setup([], [entry("a", 1)]);
  await writeColFragment(repo, "gen", [entry("a", 2)]);
  await assertRejects(() => assembleColArchive(repo, gta3, "generic", ["gen"]), Error, '"a"');
});

Deno.test("a missing listed fragment is an error", async () => {
  const { repo, gta3 } = await setup([entry("a", 1)]);
  await assertRejects(() => assembleColArchive(repo, gta3, "generic", ["gen"]), Error, "gen");
});

Deno.test("an unlisted leftover fragment is ignored", async () => {
  const { repo, gta3 } = await setup([entry("a", 1)]);
  await writeColFragment(repo, "old", [entry("z", 9)]);
  assertEquals(await assembleColArchive(repo, gta3, "generic", []), 1);
  assertEquals(colFragmentPath(repo, "old").endsWith("old.col"), true);
});

Deno.test("each archive reads only its own base and hand-authored entries", async () => {
  const { repo, gta3 } = await setup([entry("a", 1)], [entry("g", 2)]);
  await Deno.writeFile(join(gta3, "models", "coll", "vehicles.col"), entry("v", 3));
  assertEquals(await assembleColArchive(repo, gta3, "vehicles"), 1);
  const out = await Deno.readFile(join(repo, "data", "models", "coll", "vehicles.col"));
  assertEquals(parseColArchive(out).map((e) => e.name), ["v"]);
});
