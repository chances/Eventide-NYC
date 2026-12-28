/**
 * build-cache.ts
 *
 * Read-merge-write access to `dist/.build-cache.json`. Every writer reads the file fresh
 * before it sets its key, so one writer never erases another writer's keys.
 */

import { join } from "@std/path";

const CACHE_REL = join("dist", ".build-cache.json");

/** The whole cache object, or `{}` when the file is missing or not JSON. */
export async function readBuildCache(root: string): Promise<Record<string, unknown>> {
  try {
    const parsed = JSON.parse(await Deno.readTextFile(join(root, CACHE_REL)));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Sets one key, keeping every other key already on disk. */
export async function updateBuildCache(
  root: string,
  key: string,
  value: unknown,
): Promise<void> {
  const cache = await readBuildCache(root);
  cache[key] = value;
  await Deno.mkdir(join(root, "dist"), { recursive: true });
  await Deno.writeTextFile(join(root, CACHE_REL), JSON.stringify(cache, null, 2));
}
