/**
 * savegame-accept.ts
 *
 * Records the current `main.scm` as the savegame baseline. Run it after a playtest drop so the
 * next `deno task run` warns only about changes made after that drop.
 */

import { say } from "./log.ts";
import { acceptSavegameBaseline } from "./savegame-compat.ts";

if (import.meta.main) {
  try {
    const accepted = await acceptSavegameBaseline(Deno.cwd());
    say.pass(
      `Savegame baseline set: ${accepted.size} bytes, highest pinned slot ${accepted.maxSlot}, sha256 ${accepted.sha256.slice(0, 12)}...`,
    );
  } catch (error) {
    say.error(error instanceof Error ? error.message : String(error));
    Deno.exit(1);
  }
}
