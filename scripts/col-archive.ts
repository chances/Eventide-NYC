/**
 * The only reader, merger and writer of `data/models/coll/*.col`, which are build artifacts.
 *
 * Layers per archive, lowest first:
 *  1. `$GTA3/models/coll/<archive>.col` (vanilla)
 *  2. `src/models/coll/<archive>/*.col` (hand-authored, tracked)
 *  3. `.cache/col/<generator>.col` (one fragment per generator, ignored)
 */
import { dirname, join } from "@std/path";

/** Each assembled archive and the generators that contribute a fragment to it. */
export const COL_ARCHIVES = {
  generic: [
    "ammunation-barricades",
    "asylum-castle",
    "carlist-signs",
    "cedar-garage-door",
    "charred-chinatown",
    "cliff-access",
    "clothes-pickup",
    "eventide-castle",
    "graffiti-assets",
    "north-shoreside",
    "picnic-stairs",
    "savecd-assets",
    "speed-signs",
  ],
  indust: [],
  vehicles: [],
} as const;

export type ColArchive = keyof typeof COL_ARCHIVES;

/** Every generator. `build.ts` runs any whose fragment is missing. */
export const COL_FRAGMENTS = Object.values(COL_ARCHIVES).flat();

export interface ColEntry {
  /** Lower-cased model name. */
  name: string;
  /** The whole chunk, header included. */
  bytes: Uint8Array;
}

export function parseColArchive(bytes: Uint8Array): ColEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const latin1 = new TextDecoder("latin1");
  const entries: ColEntry[] = [];
  let off = 0;
  while (off + 32 <= bytes.length) {
    if (latin1.decode(bytes.subarray(off, off + 4)) !== "COLL") break;
    const total = 8 + view.getUint32(off + 4, true);
    if (off + total > bytes.length) throw new Error(`Truncated COL chunk at offset ${off}`);
    const name = latin1.decode(bytes.subarray(off + 8, off + 30)).split("\0")[0].toLowerCase();
    entries.push({ name, bytes: bytes.subarray(off, off + total) });
    off += total;
  }
  return entries;
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let off = 0;
  for (const chunk of chunks) {
    out.set(chunk, off);
    off += chunk.length;
  }
  return out;
}

export function colFragmentPath(repoDir: string, generator: string): string {
  return join(repoDir, ".cache", "col", `${generator}.col`);
}

export async function writeColFragment(
  repoDir: string,
  generator: string,
  entries: Iterable<Uint8Array>,
): Promise<void> {
  const path = colFragmentPath(repoDir, generator);
  await Deno.mkdir(dirname(path), { recursive: true });
  await Deno.writeFile(path, concat([...entries]));
}

async function handAuthoredFiles(repoDir: string, archive: ColArchive): Promise<string[]> {
  const dir = join(repoDir, "src", "models", "coll", archive);
  const files: string[] = [];
  try {
    for await (const e of Deno.readDir(dir)) {
      if (e.isFile && e.name.toLowerCase().endsWith(".col")) files.push(join(dir, e.name));
    }
  } catch (err) {
    if (!(err instanceof Deno.errors.NotFound)) throw err;
  }
  return files.sort();
}

/**
 * Writes `data/models/coll/<archive>.col` and returns its entry count.
 *
 * @remarks The base is read from the game folder, so nothing may install into `$GTA3/models/coll/`.
 * Only listed fragments are read: a fragment left in `.cache/col/` by another branch is ignored.
 */
export async function assembleColArchive(
  repoDir: string,
  gta3Dir: string,
  archive: ColArchive,
  fragments: readonly string[] = COL_ARCHIVES[archive],
): Promise<number> {
  const fileName = `${archive}.col`;
  const base = parseColArchive(await Deno.readFile(join(gta3Dir, "models", "coll", fileName)));

  const sources = await handAuthoredFiles(repoDir, archive);
  for (const generator of fragments) sources.push(colFragmentPath(repoDir, generator));

  const overrides = new Map<string, { source: string; bytes: Uint8Array }>();
  for (const source of sources) {
    for (const { name, bytes } of parseColArchive(await Deno.readFile(source))) {
      const prior = overrides.get(name);
      if (prior) {
        throw new Error(`COL entry "${name}" is defined in both ${prior.source} and ${source}`);
      }
      overrides.set(name, { source, bytes });
    }
  }

  const merged = [
    ...base.filter((e) => !overrides.has(e.name)).map((e) => e.bytes),
    ...[...overrides.values()].map((o) => o.bytes),
  ];
  const outPath = join(repoDir, "data", "models", "coll", fileName);
  await Deno.mkdir(dirname(outPath), { recursive: true });
  await Deno.writeFile(outPath, concat(merged));
  return merged.length;
}
