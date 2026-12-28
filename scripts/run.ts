/**
 * run.ts
 *
 * Prints the savegame status, launches GTA III from the installation directory specified in .env, waits for
 * it to exit, and says from the game logs whether it quit or crashed.
 */

import { join } from "@std/path";
import { diagnoseExit } from "./game-exit.ts";
import { say } from "./log.ts";
import { currentSavegameStatus } from "./savegame-compat.ts";

const gta3Base = Deno.env.get("GTA3");
const gta3Exe = Deno.env.get("GTA3_EXE");
if (!gta3Base) {
  say.error("GTA3 environment variable is not set in .env");
  Deno.exit(1);
}

const exePath = join(gta3Base, gta3Exe ?? "gta3.exe");

try {
  const stat = await Deno.stat(exePath);
  if (!stat.isFile) {
    throw new Error("Not a file");
  }
} catch {
  say.error(`Executable not found at ${exePath}`);
  Deno.exit(1);
}

await warnSavegameBreak();

say.info(`Launching Grand Theft Auto III: ${exePath}`);

const command = new Deno.Command(exePath, {
  cwd: gta3Base,
});

const launchedAt = Date.now();
const child = command.spawn();
say.wait("Waiting for the game to exit");
const status = await child.status;

reportExit(status.code);

/** Prints a banner before launch when main.scm would break saves from the last playtest drop. Never blocks the launch. */
async function warnSavegameBreak() {
  const status = await currentSavegameStatus(Deno.cwd());
  if (status.kind === "break") {
    const rule = "=".repeat(72);
    say.error(rule);
    say.error("SAVEGAME BREAK: saves from the last playtest drop will NOT load");
    for (const reason of status.reasons) say.fail(`  ${reason}`);
    say.error("Playtesters: start a new game from the intro.");
    say.error(rule);
  } else {
    say.skip(`Savegame status: ${status.reasons[0] ?? "main.scm matches the baseline"}`);
  }
}

/** A game log's text, or "" when it is missing or was last written before this launch. */
async function freshLog(...path: string[]): Promise<string> {
  const file = join(gta3Base!, ...path);
  try {
    const modified = (await Deno.stat(file)).mtime?.getTime() ?? 0;
    return modified >= launchedAt ? await Deno.readTextFile(file) : "";
  } catch {
    return "";
  }
}

/** Says whether the game quit or crashed, by its logs: the exit code is not a signal (see game-exit.ts). */
async function reportExit(code: number) {
  const diagnosis = diagnoseExit({
    cleo: await freshLog("cleo.log"),
    scrlog: await freshLog("scrlog.log"),
    modloader: await freshLog("modloader", "modloader.log"),
  });
  if (!diagnosis.known) {
    say.skip(
      `The game exited with code ${code}; it wrote no log, so a crash cannot be ruled out`,
    );
  } else if (diagnosis.crashed) {
    say.error(`The game crashed: ${diagnosis.signs.join("; ")}`);
    if (diagnosis.exception) say.fail(`  ${diagnosis.exception}`);
  } else {
    say.pass("The game exited normally");
    if (code !== 0) {
      say.skip(
        `Exit code ${code} is the last window message's wParam, not an error`,
      );
    }
  }
}

