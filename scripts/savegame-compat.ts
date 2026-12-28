/**
 * savegame-compat.ts
 *
 * Reports whether the current `main.scm` would break saves from the last playtest drop.
 * Break = the file size or the highest pinned global slot changed. Any other byte change
 * is a note. Nothing here blocks a build: only `deno task savegame:accept` moves the
 * baseline, stored under key `savegame` in dist/.build-cache.json.
 */

import { join } from "@std/path";
import { readBuildCache, updateBuildCache } from "./build-cache.ts";
import { loadMaxPinnedSlot } from "./lint-scripts.ts";

export interface SavegameFingerprint {
  sha256: string;
  size: number;
  maxSlot: number;
}

export interface SavegameStatus {
  kind: "none" | "ok" | "note" | "break";
  reasons: string[];
}

const CACHE_KEY = "savegame";

/** Compares the current `main.scm` fingerprint with the accepted baseline. */
export function classifySavegame(
  current: SavegameFingerprint | null,
  baseline: SavegameFingerprint | null,
): SavegameStatus {
  if (!current) return { kind: "none", reasons: ["main.scm is missing"] };
  if (!baseline) {
    return {
      kind: "none",
      reasons: [
        "no savegame baseline; run `deno task savegame:accept` after a playtest drop",
      ],
    };
  }

  const reasons: string[] = [];
  if (current.size !== baseline.size) {
    reasons.push(`main.scm size changed: ${baseline.size} -> ${current.size} bytes`);
  }
  if (current.maxSlot !== baseline.maxSlot) {
    reasons.push(
      `highest pinned global slot changed: ${baseline.maxSlot} -> ${current.maxSlot}`,
    );
  }
  if (reasons.length > 0) return { kind: "break", reasons };

  if (current.sha256 !== baseline.sha256) {
    return {
      kind: "note",
      reasons: ["same size and slot count, different bytes; same-size edits are not checked"],
    };
  }
  return { kind: "ok", reasons: [] };
}

/** SHA-256, size, and highest pinned slot of `main.scm`; null when it is missing. */
export async function fingerprintMainScm(root: string): Promise<SavegameFingerprint | null> {
  let bytes: Uint8Array;
  try {
    bytes = await Deno.readFile(join(root, "main.scm"));
  } catch {
    return null;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  const sha256 = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return { sha256, size: bytes.byteLength, maxSlot: await loadMaxPinnedSlot(root) };
}

/** The accepted baseline, or null when absent or malformed. */
export async function readSavegameBaseline(root: string): Promise<SavegameFingerprint | null> {
  const value = (await readBuildCache(root))[CACHE_KEY] as
    | Partial<SavegameFingerprint>
    | undefined;
  if (
    !value || typeof value.sha256 !== "string" || typeof value.size !== "number" ||
    typeof value.maxSlot !== "number"
  ) {
    return null;
  }
  return { sha256: value.sha256, size: value.size, maxSlot: value.maxSlot };
}

/** Current `main.scm` compared with the baseline. */
export async function currentSavegameStatus(root: string): Promise<SavegameStatus> {
  return classifySavegame(await fingerprintMainScm(root), await readSavegameBaseline(root));
}

/** Records the current `main.scm` as the baseline. Throws when `main.scm` is missing. */
export async function acceptSavegameBaseline(root: string): Promise<SavegameFingerprint> {
  const current = await fingerprintMainScm(root);
  if (!current) throw new Error("main.scm is missing; build first");
  await updateBuildCache(root, CACHE_KEY, current);
  return current;
}
