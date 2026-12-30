/**
 * placement_store.ts
 *
 * Server-side save of src/signs/placements.json. The body is checked before
 * anything is written, and the write goes through a temp file, so a rejected or
 * failed save leaves the file on disk as it was.
 */

import { dirname } from "@std/path";
import { ensureDir } from "@std/fs/ensure-dir";
import { checkPlacementFile, type PlacementFile } from "./placement.ts";

/** Checks `body`, then replaces `path`. Throws, writing nothing, when it is bad. */
export async function savePlacementFile(
  path: string,
  body: unknown,
  ide: ReadonlyMap<number, string>,
  signNames: ReadonlySet<string>,
): Promise<PlacementFile> {
  const file = checkPlacementFile(body, ide, signNames);
  await ensureDir(dirname(path));
  const tmp = `${path}.tmp`;
  await Deno.writeTextFile(tmp, JSON.stringify(file, null, 2) + "\n");
  await Deno.rename(tmp, path);
  return file;
}
