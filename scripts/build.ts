/**
 * build.ts
 *
 * Compiles Sanny Builder scripts and packages mod assets into dist/Drag-N-Drop.zip:
 *
 * Supports interactive bisection and step filtering via:
 * --bisect, -b, --step=<N>, --only=<name>, --skip=<name>
 * and recompiles every Sanny script, ignoring the hash cache, with --force.
 *
 * Model assets are bisected with --skip-asset=<asset|model|model:asset>[,...]
 * where <asset> is dff, txd, or col (e.g. --skip-asset=dinerind:col,dff), and a
 * bare <model> skips all of that model's assets (e.g. --skip-asset=dinerind).
 */

import { ensureDir } from "@std/fs/ensure-dir";
import { basename, dirname, extname, join } from "@std/path";
import { applyAnnotations } from "./apply-annotations.ts";
import { sortIplFiles } from "./sort-ipl.ts";
import { buildAmmunationBarricades } from "./build-ammunation-barricades.ts";
import { buildBeretta92Fs } from "./build-beretta-92fs.ts";
import { buildBusBlipTxd } from "./build-bus-blip-txd.ts";
import { buildSpeedometerTxd } from "./build-speedometer-txd.ts";
import { readBuildCache, updateBuildCache } from "./build-cache.ts";
import { buildCarlistSigns } from "./build-carlist-signs.ts";
import { buildCedarGarageDoor } from "./build-cedar-garage-door.ts";
import { buildCharredChinatown } from "./build-charred-chinatown.ts";
import { buildChinatownAntenna } from "./build-chinatown-antenna.ts";
import { buildCliffAccess } from "./build-cliff-access.ts";
import { buildClothesPickupAssets } from "./build-clothes-pickup.ts";
import { buildCyrillicFontAtlas } from "./build-cyrillic-font.ts";
import { buildElfPedAssets } from "./build-elf-peds.ts";
import { buildGangPedAssets, GANG_PED_SPECS } from "./build-gang-peds.ts";
import { buildGoblinPedAssets } from "./build-goblin-peds.ts";
import { buildGraffitiAssets } from "./build-graffiti-assets.ts";
import { buildGraffitiBlipTxd } from "./build-graffiti-blip-txd.ts";
import { buildHepburnDirtRoad } from "./build-hepburn-dirt-road.ts";
import { buildHorticSkin } from "./build-hortic-skin.ts";
import { buildHudTxd } from "./build-hud-txd.ts";
import { buildIgnatiusSkin } from "./build-ignatius-skin.ts";
import { buildLighthousePath } from "./build-lighthouse-path.ts";
import { buildMarieSkin } from "./build-marie-skin.ts";
import { buildMenuTxd, buildSingleTextureTxd, patchVanillaMenuTxd } from "./build-menu-txd.ts";
import {
  buildNorthShoreside,
  TUNNEL_DFFS,
} from "./build-north-shoreside.ts";
import { buildNoodleBlipTxd } from "./build-noodle-blip-txd.ts";
import { buildNymphPedAssets } from "./build-nymph-peds.ts";
import { buildTxdFromPngDir } from "./build-ped-txds.ts";
import { buildPentorSkin } from "./build-pentor-skin.ts";
import { buildPicnicStairs } from "./build-picnic-stairs.ts";
import { buildPreacherSkins } from "./build-preacher-skins.ts";
import { buildReinhardtSkin } from "./build-reinhardt-skin.ts";
import { buildSaveCdAssets } from "./build-savecd-assets.ts";
import { buildSeasonsTxd } from "./build-seasons-txd.ts";
import { buildSkeletonPedAssets } from "./build-skeleton-peds.ts";
import { buildSpeedSigns } from "./build-speed-signs.ts";
import { buildWchospitalTxd } from "./build-wchospital-txd.ts";
import { buildWkwsAssets, WKWS_BILLBOARD_TXDS } from "./build-wkws-assets.ts";
import { checkIntegrityOrExit } from "./check-integrity.ts";
import {
  assembleColArchive,
  COL_ARCHIVES,
  type ColArchive,
  COL_FRAGMENTS,
  colFragmentPath,
  parseColArchive,
  writeColFragment,
} from "./col-archive.ts";
import { buildAsylumCastleAssets } from "./build-asylum-castle.ts";
import { buildCastleRoomAssets } from "./build-eventide-castle.ts";
import { includeTree } from "./includes.ts";
import { say } from "./log.ts";
import {
  EASTERN_BLEND_COLLECTIONS,
  HILL_TUNNEL_DFFS,
} from "./north-tunnels.ts";
import { currentSavegameStatus } from "./savegame-compat.ts";

// Bisection / filtering arguments
const args = Deno.args;
const isBisect = args.includes("--bisect") || args.includes("-b");
const forceArg = args.includes("--force");
const debugBuild =
  args.includes("--debug") || Deno.env.get("DEBUG")?.toLowerCase() === "true";
const skipChecks = args.includes("--skip-checks");
const testHarnessArg = args.includes("--test-harness");
const onlyArg = args
  .find((a) => a.startsWith("--only="))
  ?.slice(7)
  ?.split(",");
const skipArg = args
  .find((a) => a.startsWith("--skip="))
  ?.slice(7)
  ?.split(",");
const stepArg = args
  .find((a) => a.startsWith("--step="))
  ?.slice(7)
  ?.split(",")
  .map(Number);

const skipAssetArg = args
  .find((a) => a.startsWith("--skip-asset="))
  ?.slice(13)
  ?.split(",")
  .map((s) => s.trim().toLowerCase());

type ModelAsset = "dff" | "txd" | "col";
const assetAnswers = new Map<string, boolean>();

/** Whether a manifested model's asset is packaged, per --skip-asset or the --bisect prompt. */
function shouldPackageAsset(modelName: string, asset: ModelAsset): boolean {
  const name = modelName.toLowerCase();
  if (
    skipAssetArg?.includes(asset) ||
    skipAssetArg?.includes(name) ||
    skipAssetArg?.includes(`${name}:${asset}`)
  ) {
    return false;
  }
  if (!isBisect) return true;
  const key = `${name}:${asset}`;
  let answer = assetAnswers.get(key);
  if (answer === undefined) {
    const res = prompt(
      `Package ${asset.toUpperCase()} for ${modelName}? [Y/n]:`,
    );
    answer = res === null || res.trim().toLowerCase() !== "n";
    assetAnswers.set(key, answer);
  }
  return answer;
}

function shouldRun(stepNum: number, stepName: string): boolean {
  if (stepArg && !stepArg.includes(stepNum)) return false;
  if (onlyArg && !onlyArg.includes(stepName)) return false;
  if (skipArg && skipArg.includes(stepName)) return false;
  if (isBisect) {
    const res = prompt(`Build Step ${stepNum} (${stepName})? [Y/n]:`);
    return res === null || res.trim().toLowerCase() !== "n";
  }
  return true;
}

/** Compiles a script using the Sanny Builder CLI. */
async function compile(inputPath: string, outputPath: string) {
  const sannyExe = Deno.env.get("SANNY") || "sanny.exe";
  // The CLI exits 0 on a compile error and writes it to compile.log beside sanny.exe instead
  const logPath = join(dirname(sannyExe), "compile.log");
  const logStamp = async () => {
    try {
      return (await Deno.stat(logPath)).mtime?.getTime();
    } catch {
      return undefined;
    }
  };
  const before = await logStamp();
  const command = new Deno.Command(sannyExe, {
    args: [
      "--no-splash",
      "--mode",
      "gta3_sbl",
      "--compile",
      inputPath,
      outputPath,
    ],
    stdout: "inherit",
  });
  const { success } = await command.output();
  if (!success) {
    say.error(`Failed to compile: ${inputPath}`);
    Deno.exit(1);
  }
  if ((await logStamp()) !== before) {
    const log = (await Deno.readTextFile(logPath)).trim();
    // An error inside an include names the include, not the input, and the compiler drops the failing line
    if (log) {
      say.error(`Failed to compile: ${inputPath}\n${log}`);
      Deno.exit(1);
    }
  }
  say.pass(`Compiled ${basename(outputPath)}`);
}

/** Discovers the installed 32-bit MSVC toolchain and Windows SDK via vswhere. */
async function findMsvcX86Toolchain(): Promise<{
  clExe: string;
  includes: string[];
  libs: string[];
} | null> {
  const vswhere = join(
    Deno.env.get("ProgramFiles(x86)") || "C:\\Program Files (x86)",
    "Microsoft Visual Studio",
    "Installer",
    "vswhere.exe",
  );
  let vsPath = "";
  try {
    const out = await new Deno.Command(vswhere, {
      args: [
        "-latest",
        "-products",
        "*",
        "-requires",
        "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
        "-property",
        "installationPath",
      ],
    }).output();
    if (out.success) {
      vsPath = new TextDecoder().decode(out.stdout).trim();
    }
  } catch {
    return null;
  }
  if (!vsPath) {
    return null;
  }

  const msvcBase = join(vsPath, "VC", "Tools", "MSVC");
  const msvcVersions: string[] = [];
  try {
    for await (const entry of Deno.readDir(msvcBase)) {
      if (entry.isDirectory) msvcVersions.push(entry.name);
    }
  } catch {
    return null;
  }
  msvcVersions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

  let msvcDir = "";
  let clExe = "";
  for (const ver of msvcVersions) {
    const root = join(msvcBase, ver);
    const candidate = join(root, "bin", "Hostx64", "x86", "cl.exe");
    try {
      if (Deno.statSync(candidate).isFile) {
        msvcDir = root;
        clExe = candidate;
        break;
      }
    } catch {
      // Try next MSVC version
    }
  }
  if (!clExe) {
    return null;
  }

  const sdkRoots: string[] = [];
  const envSdk = Deno.env.get("WindowsSdkDir");
  if (envSdk) sdkRoots.push(envSdk);
  sdkRoots.push(
    join(
      Deno.env.get("ProgramFiles(x86)") || "C:\\Program Files (x86)",
      "Windows Kits",
      "10",
    ),
  );
  const vsDriveMatch = vsPath.match(/^[A-Za-z]:/);
  if (vsDriveMatch) {
    sdkRoots.push(join(`${vsDriveMatch[0]}\\`, "Windows Kits", "10"));
  }
  sdkRoots.push("D:\\Windows Kits\\10");

  for (const sdkRoot of sdkRoots) {
    const incBase = join(sdkRoot, "Include");
    const sdkVersions: string[] = [];
    try {
      for await (const entry of Deno.readDir(incBase)) {
        if (entry.isDirectory && entry.name.startsWith("10.")) {
          sdkVersions.push(entry.name);
        }
      }
    } catch {
      continue;
    }
    sdkVersions.sort((a, b) =>
      b.localeCompare(a, undefined, { numeric: true }),
    );
    for (const ver of sdkVersions) {
      if (await allExist([join(incBase, ver, "um", "windows.h")])) {
        return {
          clExe,
          includes: [
            join(msvcDir, "include"),
            join(incBase, ver, "ucrt"),
            join(incBase, ver, "shared"),
            join(incBase, ver, "um"),
          ],
          libs: [
            join(msvcDir, "lib", "x86"),
            join(sdkRoot, "Lib", ver, "ucrt", "x86"),
            join(sdkRoot, "Lib", ver, "um", "x86"),
          ],
        };
      }
    }
  }
  return null;
}

/** Compiles an .asi plugin DLL from C++ source when changed or missing. */
async function compileAsiIfChanged(
  sourcePath: string,
  outputPath: string,
  objDir: string,
  extraLibs: string[] = ["user32.lib"],
  extraDepPaths: string[] = [],
  defines: string[] = [],
) {
  const sharedDebugHeader = join(cwd, "plugins", "common", "DebugWatchpoint.h");
  const depList = [sourcePath, ...extraDepPaths];
  if (await allExist([sharedDebugHeader])) {
    depList.push(sharedDebugHeader);
  }
  const depParts = await Promise.all(
    depList.map(
      async (p) => `${p}\n${await sha256(await Deno.readFile(p))}`,
    ),
  );
  const hash = await sha256(
    `debug=${debugBuild ? 1 : 0}\n` +
      defines.map((d) => `define=${d}\n`).join("") +
      depParts.join("\n"),
  );
  if (
    !forceArg &&
    (await allExist([outputPath])) &&
    hashCache[sourcePath] === hash
  ) {
    say.skip(`  Up to date: ${basename(outputPath)}`);
    return;
  }

  const toolchain = await findMsvcX86Toolchain();
  if (!toolchain) {
    if (await allExist([outputPath])) {
      say.info(
        `  MSVC x86 not found; reusing prebuilt ${basename(outputPath)}`,
      );
      return;
    }
    say.error(`MSVC x86 toolchain not found and ${outputPath} is missing.`);
    Deno.exit(1);
  }

  await ensureDir(dirname(outputPath));
  await ensureDir(objDir);
  const objPath = join(
    objDir,
    `${basename(sourcePath, extname(sourcePath))}.obj`,
  );
  const args = [
    "/nologo",
    "/LD",
    "/O2",
    "/MT",
    "/EHsc",
    "/W4",
    "/WX",
    ...(debugBuild ? ["/DEVENTIDE_DEBUG=1"] : []),
    ...defines.map((d) => `/D${d}`),
    ...toolchain.includes.map((dir) => `/I${dir}`),
    sourcePath,
    `/Fe:${outputPath}`,
    `/Fo:${objPath}`,
    "/link",
    ...toolchain.libs.map((dir) => `/LIBPATH:${dir}`),
    ...extraLibs,
  ];
  const out = await new Deno.Command(toolchain.clExe, { args }).output();
  if (!out.success) {
    say.error(
      `Failed to compile ${basename(sourcePath)}:\n` +
        new TextDecoder().decode(out.stdout) +
        new TextDecoder().decode(out.stderr),
    );
    Deno.exit(1);
  }

  say.pass(`Compiled ${basename(outputPath)}`);
  await saveHash(sourcePath, hash);
}

/** Hex SHA-256 of a string or bytes. */
async function sha256(data: string | Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    typeof data === "string" ? new TextEncoder().encode(data) : data,
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Hashes a script together with every file it `{$INCLUDE}`s, recursively (see includes.ts). */
async function hashScript(path: string): Promise<string> {
  const tree = await includeTree(path);
  const parts = await Promise.all(
    tree.files.map(async (file) => `${file}\n${await Deno.readTextFile(file)}`),
  );
  return await sha256(
    [...parts, ...tree.missing.map((file) => `missing:${file}`)].join("\n"),
  );
}

async function allExist(paths: string[]): Promise<boolean> {
  for (const path of paths) {
    try {
      await Deno.stat(path);
    } catch {
      return false;
    }
  }
  return true;
}

// Snapshot for comparisons. Writes go through updateBuildCache, which re-reads the file, so this
// snapshot never overwrites keys another writer put on disk during the run.
const hashCache: Record<string, unknown> = await readBuildCache(Deno.cwd());

/** Writes one script hash, keeping every key already on disk (see build-cache.ts). */
async function saveHash(key: string, hash: string) {
  hashCache[key] = hash;
  await updateBuildCache(Deno.cwd(), key, hash);
}

/**
 * Like make: compiles only when the hash of the script and the files it includes changed, or the output is
 * missing. A file the script does not include never makes it stale: global slots are pinned in variables.txt,
 * which main and every mission include, so a mission does not depend on main.txt.
 */
async function compileIfChanged(inputPath: string, outputPath: string) {
  const hash = await hashScript(inputPath);
  if (
    !forceArg &&
    (await allExist([outputPath])) &&
    hashCache[inputPath] === hash
  ) {
    say.skip(`  Up to date: ${basename(inputPath)}`);
    return;
  }

  await compile(inputPath, outputPath);
  await saveHash(inputPath, hash);
}

/** Recursively copies src to dest, following symlinks so staging holds real files. */
async function copyFollowingSymlinks(src: string, dest: string) {
  const stat = await Deno.stat(src);
  if (stat.isDirectory) {
    await ensureDir(dest);
    for await (const entry of Deno.readDir(src)) {
      await copyFollowingSymlinks(
        join(src, entry.name),
        join(dest, entry.name),
      );
    }
  } else {
    await Deno.copyFile(src, dest);
  }
}

const cwd = Deno.cwd();
const distDir = join(cwd, "dist");
const modName = "Eventide";
const stagingDir = join(distDir, "staging");
const modStagingDir = join(stagingDir, "modloader", modName);
const dragDropZip = join(distDir, "Drag-N-Drop.zip");
const tarExe =
  Deno.build.os === "windows"
    ? (() => {
        const sysTar = join(
          Deno.env.get("SystemRoot") || "C:\\Windows",
          "System32",
          "tar.exe",
        );
        try {
          if (Deno.statSync(sysTar).isFile) return sysTar;
        } catch {
          // Fallback
        }
        return "tar.exe";
      })()
    : "tar";

// Ensure clean staging directory
try {
  await Deno.remove(stagingDir, { recursive: true });
} catch {
  // Ignored if stagingDir does not exist
}
await ensureDir(modStagingDir);

// 0. Preserve existing zip assets (modloader/.data, modloader.ini, movies/GTAtitles.mpg)
try {
  const stat = await Deno.stat(dragDropZip);
  if (stat.isFile) {
    say.info("Preserving existing zip assets from Drag-N-Drop.zip...");
    const cmd = new Deno.Command(tarExe, {
      args: ["-xf", dragDropZip, "-C", stagingDir],
    });
    await cmd.output();
    // Clear out old mod directory in staging so only selected steps are packaged
    try {
      await Deno.remove(modStagingDir, { recursive: true });
    } catch {
      // Ignored
    }
    // Remove obsolete loose CLEO scripts from the zip; the modloader copies are the ones that run
    try {
      for await (const entry of Deno.readDir(join(stagingDir, "CLEO"))) {
        if (entry.isFile && extname(entry.name) === ".cs") {
          await Deno.remove(join(stagingDir, "CLEO", entry.name));
        }
      }
    } catch {
      // Ignored if the zip has no CLEO folder
    }
    // Remove obsolete loose root models directory if present in zip
    try {
      await Deno.remove(join(stagingDir, "models"), { recursive: true });
    } catch {
      // Ignored
    }
  }
} catch {
  // Archive does not exist yet
}

await ensureDir(modStagingDir);

if (!skipChecks) {
  say.heading("Pre-build: Running static & binary integrity checks...");
  await checkIntegrityOrExit(cwd, { preBuild: true });
} else {
  say.skip("Pre-build: Skipped integrity checks (--skip-checks)");
}

// Step 1: Main Script
if (shouldRun(1, "main")) {
  say.heading("Step 1 (main): Compiling main script...");
  const mainInput = join(cwd, "main.txt");
  const mainOutput = join(cwd, "main.scm");
  await compileIfChanged(mainInput, mainOutput);

  const dataStagingDir = join(modStagingDir, "data");
  await ensureDir(dataStagingDir);
  await Deno.copyFile(mainOutput, join(dataStagingDir, basename(mainOutput)));
  say.done(`  Packaged modloader/${modName}/data/${basename(mainOutput)}`);
}

// Step 2: Help Thread
if (shouldRun(2, "help")) {
  say.heading("Step 2 (help): Compiling help thread...");
  const helpInput = join(cwd, "threads", "help.txt");
  const helpOutput = join(cwd, "threads", "help.cs");
  await compileIfChanged(helpInput, helpOutput);

  const cleoStagingDir = join(modStagingDir, "CLEO");
  await ensureDir(cleoStagingDir);
  await Deno.copyFile(helpOutput, join(cleoStagingDir, basename(helpOutput)));
  say.done(`  Packaged modloader/${modName}/CLEO/${basename(helpOutput)}`);
}

// Step 2b: Porter Tunnel Guard Thread (launched by help.cs)
if (shouldRun(2, "tunnel") || shouldRun(2, "help")) {
  const tunnelInput = join(cwd, "threads", "tunnel.txt");
  const tunnelOutput = join(cwd, "threads", "tunnel.cm");
  if (await allExist([tunnelInput])) {
    say.heading("Step 2b (tunnel): Compiling tunnel guard thread...");
    await compileIfChanged(tunnelInput, tunnelOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      tunnelOutput,
      join(cleoStagingDir, basename(tunnelOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(tunnelOutput)}`);
  }
}

// Step 3: INIT Thread
if (shouldRun(3, "init")) {
  say.heading("Step 3 (init): Compiling INIT thread...");
  const helpInput = join(cwd, "threads", "init.txt");
  const helpOutput = join(cwd, "threads", "init.cm");
  await compileIfChanged(helpInput, helpOutput);

  const cleoStagingDir = join(modStagingDir, "CLEO");
  await ensureDir(cleoStagingDir);
  await Deno.copyFile(helpOutput, join(cleoStagingDir, basename(helpOutput)));
  say.done(`  Packaged modloader/${modName}/CLEO/${basename(helpOutput)}`);
}

// Step 4: Coords Thread
if (shouldRun(4, "coords")) {
  say.heading("Step 4 (coords): Compiling coords thread...");
  const coordsInput = join(cwd, "threads", "coords.txt");
  const coordsOutput = join(cwd, "threads", "coords.cs");
  await compileIfChanged(coordsInput, coordsOutput);

  const cleoStagingDir = join(modStagingDir, "CLEO");
  await ensureDir(cleoStagingDir);
  await Deno.copyFile(
    coordsOutput,
    join(cleoStagingDir, basename(coordsOutput)),
  );
  say.done(`  Packaged modloader/${modName}/CLEO/${basename(coordsOutput)}`);
}

// Step 5: Marie Mission
if (shouldRun(5, "marie")) {
  say.heading("Step 5 (marie): Compiling marie mission...");
  const marieInput = join(cwd, "threads", "marie.txt");
  const marieOutput = join(cwd, "threads", "marie.cm");
  await compileIfChanged(marieInput, marieOutput);

  const cleoStagingDir = join(modStagingDir, "CLEO");
  await ensureDir(cleoStagingDir);
  await Deno.copyFile(marieOutput, join(cleoStagingDir, basename(marieOutput)));
  say.done(`  Packaged modloader/${modName}/CLEO/${basename(marieOutput)}`);
}

// Step 6: Alley Mission
if (shouldRun(6, "alley")) {
  say.heading("Step 6 (alley): Compiling alley mission...");
  const alleyInput = join(cwd, "threads", "alley.txt");
  const alleyOutput = join(cwd, "threads", "alley.cm");
  await compileIfChanged(alleyInput, alleyOutput);

  const cleoStagingDir = join(modStagingDir, "CLEO");
  await ensureDir(cleoStagingDir);
  await Deno.copyFile(alleyOutput, join(cleoStagingDir, basename(alleyOutput)));
  say.done(`  Packaged modloader/${modName}/CLEO/${basename(alleyOutput)}`);
}

// Step 7: Protection Mission
if (shouldRun(7, "protection")) {
  say.heading("Step 7 (protection): Compiling protection mission...");
  const protectionInput = join(cwd, "threads", "protection.txt");
  const protectionOutput = join(cwd, "threads", "protection.cm");
  await compileIfChanged(protectionInput, protectionOutput);

  const cleoStagingDir = join(modStagingDir, "CLEO");
  await ensureDir(cleoStagingDir);
  await Deno.copyFile(
    protectionOutput,
    join(cleoStagingDir, basename(protectionOutput)),
  );
  say.done(
    `  Packaged modloader/${modName}/CLEO/${basename(protectionOutput)}`,
  );
}

// Step 7b: Smuggle Mission
if (shouldRun(7, "smuggle") || shouldRun(7, "protection")) {
  const smuggleInput = join(cwd, "threads", "smuggle.txt");
  const smuggleOutput = join(cwd, "threads", "smuggle.cm");
  if (await allExist([smuggleInput])) {
    say.heading("Step 7b (smuggle): Compiling smuggle mission...");
    await compileIfChanged(smuggleInput, smuggleOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      smuggleOutput,
      join(cleoStagingDir, basename(smuggleOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(smuggleOutput)}`);
  }
}

// Step 7c: Statue Mission
if (shouldRun(7, "statue")) {
  const statueInput = join(cwd, "threads", "statue.txt");
  const statueOutput = join(cwd, "threads", "statue.cm");
  if (await allExist([statueInput])) {
    say.heading("Step 7c (statue): Compiling statue mission...");
    await compileIfChanged(statueInput, statueOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      statueOutput,
      join(cleoStagingDir, basename(statueOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(statueOutput)}`);
  }
}

// Step 7d: Sap Mission
if (shouldRun(7, "sap")) {
  const sapInput = join(cwd, "threads", "sap.txt");
  const sapOutput = join(cwd, "threads", "sap.cm");
  if (await allExist([sapInput])) {
    say.heading("Step 7d (sap): Compiling sap mission...");
    await compileIfChanged(sapInput, sapOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(sapOutput, join(cleoStagingDir, basename(sapOutput)));
    say.done(
      "  Packaged modloader/" + modName + "/CLEO/" + basename(sapOutput),
    );
  }
}

// Step 7e: Ashes Mission
if (shouldRun(7, "ashes")) {
  const ashesInput = join(cwd, "threads", "ashes.txt");
  const ashesOutput = join(cwd, "threads", "ashes.cm");
  if (await allExist([ashesInput])) {
    say.heading("Step 7e (ashes): Compiling ashes mission...");
    await compileIfChanged(ashesInput, ashesOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      ashesOutput,
      join(cleoStagingDir, basename(ashesOutput)),
    );
    say.done(
      "  Packaged modloader/" + modName + "/CLEO/" + basename(ashesOutput),
    );
  }
}

// Step 7f: Bleed Mission (Portland Finale)
if (shouldRun(7, "bleed")) {
  const bleedInput = join(cwd, "threads", "bleed.txt");
  const bleedOutput = join(cwd, "threads", "bleed.cm");
  if (await allExist([bleedInput])) {
    say.heading("Step 7f (bleed): Compiling bleed mission...");
    await compileIfChanged(bleedInput, bleedOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      bleedOutput,
      join(cleoStagingDir, basename(bleedOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(bleedOutput)}`);
  }
}

// Step 7g: Galinda Mission 1 (Closed Storefront)
if (shouldRun(7, "galinda1") || shouldRun(7, "galinda")) {
  const galinda1Input = join(cwd, "threads", "galinda1.txt");
  const galinda1Output = join(cwd, "threads", "galinda1.cm");
  if (await allExist([galinda1Input])) {
    say.heading("Step 7g (galinda1): Compiling Galinda Mission 1...");
    await compileIfChanged(galinda1Input, galinda1Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      galinda1Output,
      join(cleoStagingDir, basename(galinda1Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(galinda1Output)}`);
  }
}

// Step 7h: Hortic Mission 1 (Council Audit)
if (shouldRun(7, "hortic1") || shouldRun(7, "hortic")) {
  const hortic1Input = join(cwd, "threads", "hortic1.txt");
  const hortic1Output = join(cwd, "threads", "hortic1.cm");
  if (await allExist([hortic1Input])) {
    say.heading("Step 7h (hortic1): Compiling Hortic Mission 1...");
    await compileIfChanged(hortic1Input, hortic1Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      hortic1Output,
      join(cleoStagingDir, basename(hortic1Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(hortic1Output)}`);
  }
}

// Step 7i: Hortic Mission 2 (Ward Lockdown)
if (shouldRun(7, "hortic2") || shouldRun(7, "hortic")) {
  const hortic2Input = join(cwd, "threads", "hortic2.txt");
  const hortic2Output = join(cwd, "threads", "hortic2.cm");
  if (await allExist([hortic2Input])) {
    say.heading("Step 7i (hortic2): Compiling Hortic Mission 2...");
    await compileIfChanged(hortic2Input, hortic2Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      hortic2Output,
      join(cleoStagingDir, basename(hortic2Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(hortic2Output)}`);
  }
}

// Step 7j: Galinda Mission 2 (Mineral Freight)
if (shouldRun(7, "galinda2") || shouldRun(7, "galinda")) {
  const galinda2Input = join(cwd, "threads", "galinda2.txt");
  const galinda2Output = join(cwd, "threads", "galinda2.cm");
  if (await allExist([galinda2Input])) {
    say.heading("Step 7j (galinda2): Compiling Galinda Mission 2...");
    await compileIfChanged(galinda2Input, galinda2Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      galinda2Output,
      join(cleoStagingDir, basename(galinda2Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(galinda2Output)}`);
  }
}

// Step 7k: Galinda Mission 3 (Executive Privilege)
if (shouldRun(7, "galinda3") || shouldRun(7, "galinda")) {
  const galinda3Input = join(cwd, "threads", "galinda3.txt");
  const galinda3Output = join(cwd, "threads", "galinda3.cm");
  if (await allExist([galinda3Input])) {
    say.heading("Step 7k (galinda3): Compiling Galinda Mission 3...");
    await compileIfChanged(galinda3Input, galinda3Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      galinda3Output,
      join(cleoStagingDir, basename(galinda3Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(galinda3Output)}`);
  }
}

// Step 7l: Galinda Mission 4 (Hostile Merger)
if (shouldRun(7, "galinda4") || shouldRun(7, "galinda")) {
  const galinda4Input = join(cwd, "threads", "galinda4.txt");
  const galinda4Output = join(cwd, "threads", "galinda4.cm");
  if (await allExist([galinda4Input])) {
    say.heading("Step 7l (galinda4): Compiling Galinda Mission 4...");
    await compileIfChanged(galinda4Input, galinda4Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      galinda4Output,
      join(cleoStagingDir, basename(galinda4Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(galinda4Output)}`);
  }
}

// Step 7l2: Galinda Mission 5 (Act 3 - Black Market Cargo)
if (shouldRun(7, "galinda5") || shouldRun(7, "galinda")) {
  const galinda5Input = join(cwd, "threads", "galinda5.txt");
  const galinda5Output = join(cwd, "threads", "galinda5.cm");
  if (await allExist([galinda5Input])) {
    say.heading("Step 7l2 (galinda5): Compiling Galinda Mission 5...");
    await compileIfChanged(galinda5Input, galinda5Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      galinda5Output,
      join(cleoStagingDir, basename(galinda5Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(galinda5Output)}`);
  }
}

// Step 7m: Cathedral Cult Mission 1 (Cleansing the Steps)
if (shouldRun(7, "cult1") || shouldRun(7, "cult")) {
  const cult1Input = join(cwd, "threads", "cult1.txt");
  const cult1Output = join(cwd, "threads", "cult1.cm");
  if (await allExist([cult1Input])) {
    say.heading("Step 7m (cult1): Compiling Cult Mission 1...");
    await compileIfChanged(cult1Input, cult1Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      cult1Output,
      join(cleoStagingDir, basename(cult1Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(cult1Output)}`);
  }
}

// Step 7n: Cathedral Cult Mission 2 (False Relics)
if (shouldRun(7, "cult2") || shouldRun(7, "cult")) {
  const cult2Input = join(cwd, "threads", "cult2.txt");
  const cult2Output = join(cwd, "threads", "cult2.cm");
  if (await allExist([cult2Input])) {
    say.heading("Step 7n (cult2): Compiling Cult Mission 2...");
    await compileIfChanged(cult2Input, cult2Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      cult2Output,
      join(cleoStagingDir, basename(cult2Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(cult2Output)}`);
  }
}

// Step 7o: Cathedral Cult Mission 3 (Heretic Congregation)
if (shouldRun(7, "cult3") || shouldRun(7, "cult")) {
  const cult3Input = join(cwd, "threads", "cult3.txt");
  const cult3Output = join(cwd, "threads", "cult3.cm");
  if (await allExist([cult3Input])) {
    say.heading("Step 7o (cult3): Compiling Cult Mission 3...");
    await compileIfChanged(cult3Input, cult3Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      cult3Output,
      join(cleoStagingDir, basename(cult3Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(cult3Output)}`);
  }
}

// Step 7p: Cathedral Cult Mission 4 (Choir of Ash)
if (shouldRun(7, "cult4") || shouldRun(7, "cult")) {
  const cult4Input = join(cwd, "threads", "cult4.txt");
  const cult4Output = join(cwd, "threads", "cult4.cm");
  if (await allExist([cult4Input])) {
    say.heading("Step 7p (cult4): Compiling Cult Mission 4...");
    await compileIfChanged(cult4Input, cult4Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      cult4Output,
      join(cleoStagingDir, basename(cult4Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(cult4Output)}`);
  }
}

// Step 7q: Hortic Mission 3 (Bridge Breaker - Act 2 Finale)
if (shouldRun(7, "hortic3") || shouldRun(7, "hortic")) {
  const hortic3Input = join(cwd, "threads", "hortic3.txt");
  const hortic3Output = join(cwd, "threads", "hortic3.cm");
  if (await allExist([hortic3Input])) {
    say.heading(
      "Step 7q (hortic3): Compiling Hortic Mission 3 (Act 2 Finale)...",
    );
    await compileIfChanged(hortic3Input, hortic3Output);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      hortic3Output,
      join(cleoStagingDir, basename(hortic3Output)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(hortic3Output)}`);
  }
}

// Step 7r: Phil's Surplus / Corporal Vance Act 3 Missions (P1-P3)
for (const [sub, title] of [
  ["phil1", "AWOL Recon"],
  ["phil2", "Silent Surplus"],
  ["phil3", "Iron Breakout"],
] as const) {
  if (shouldRun(7, sub) || shouldRun(7, "phil")) {
    const pInput = join(cwd, "threads", `${sub}.txt`);
    const pOutput = join(cwd, "threads", `${sub}.cm`);
    if (await allExist([pInput])) {
      say.heading(`Step 7r (${sub}): Compiling ${title}...`);
      await compileIfChanged(pInput, pOutput);

      const cleoStagingDir = join(modStagingDir, "CLEO");
      await ensureDir(cleoStagingDir);
      await Deno.copyFile(pOutput, join(cleoStagingDir, basename(pOutput)));
      say.done(`  Packaged modloader/${modName}/CLEO/${basename(pOutput)}`);
    }
  }
}

// Step 8: World Thread
if (shouldRun(8, "world")) {
  say.heading("Step 8 (world): Compiling world thread...");
  const worldInput = join(cwd, "threads", "world.txt");
  const worldOutput = join(cwd, "threads", "world.cs");
  await compileIfChanged(worldInput, worldOutput);

  const cleoStagingDir = join(modStagingDir, "CLEO");
  await ensureDir(cleoStagingDir);
  await Deno.copyFile(worldOutput, join(cleoStagingDir, basename(worldOutput)));
  say.done(`  Packaged modloader/${modName}/CLEO/${basename(worldOutput)}`);
}

// Step 9: Triangular Blips Thread
if (shouldRun(9, "triblips")) {
  say.heading("Step 9 (triblips): Compiling triblips thread...");
  const triInput = join(cwd, "threads", "triblips.txt");
  const triOutput = join(cwd, "threads", "triblips.cs");
  await compileIfChanged(triInput, triOutput);

  const cleoStagingDir = join(modStagingDir, "CLEO");
  await ensureDir(cleoStagingDir);
  await Deno.copyFile(triOutput, join(cleoStagingDir, basename(triOutput)));
  say.done(`  Packaged modloader/${modName}/CLEO/${basename(triOutput)}`);
}

// Step 9b: Miasma Thread
if (shouldRun(9, "miasma")) {
  const miasmaInput = join(cwd, "threads", "miasma.txt");
  const miasmaOutput = join(cwd, "threads", "miasma.cs");
  if (await allExist([miasmaInput])) {
    say.heading("Step 9b (miasma): Compiling miasma thread...");
    await compileIfChanged(miasmaInput, miasmaOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      miasmaOutput,
      join(cleoStagingDir, basename(miasmaOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(miasmaOutput)}`);
  }
}

// Step 9c: Shoreside Vale Barrier Thread
if (shouldRun(9, "barrier_com")) {
  const barComInput = join(cwd, "threads", "barrier_com.txt");
  const barComOutput = join(cwd, "threads", "barrier_com.cs");
  if (await allExist([barComInput])) {
    say.heading(
      "Step 9c (barrier_com): Compiling Shoreside barrier thread...",
    );
    await compileIfChanged(barComInput, barComOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      barComOutput,
      join(cleoStagingDir, basename(barComOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(barComOutput)}`);
  }
}

// Step 9d: Staunton Island Safehouse Thread
if (shouldRun(9, "savest")) {
  const saveStInput = join(cwd, "threads", "savest.txt");
  const saveStOutput = join(cwd, "threads", "savest.cs");
  if (await allExist([saveStInput])) {
    say.heading("Step 9d (savest): Compiling Staunton safehouse thread...");
    await compileIfChanged(saveStInput, saveStOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      saveStOutput,
      join(cleoStagingDir, basename(saveStOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(saveStOutput)}`);
  }
}

// Step 9d2: Portland Mansion Safehouse Thread
if (shouldRun(9, "savep")) {
  const savePInput = join(cwd, "threads", "savep.txt");
  const savePOutput = join(cwd, "threads", "savep.cs");
  if (await allExist([savePInput])) {
    say.heading("Step 9d2 (savep): Compiling Portland safehouse thread...");
    await compileIfChanged(savePInput, savePOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      savePOutput,
      join(cleoStagingDir, basename(savePOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(savePOutput)}`);
  }
}

// Step 9e: Streetlight Knockdown & Traffic Law Thread
if (shouldRun(9, "poles")) {
  const polesInput = join(cwd, "threads", "poles.txt");
  const polesOutput = join(cwd, "threads", "poles.cs");
  if (await allExist([polesInput])) {
    say.heading("Step 9e (poles): Compiling pole knockdown thread...");
    await compileIfChanged(polesInput, polesOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      polesOutput,
      join(cleoStagingDir, basename(polesOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(polesOutput)}`);
  }
}

// Step 9f: Galinda Contact & Zoey Protagonist Persistence Thread
if (shouldRun(9, "galinda")) {
  const galindaInput = join(cwd, "threads", "galinda.txt");
  const galindaOutput = join(cwd, "threads", "galinda.cs");
  if (await allExist([galindaInput])) {
    say.heading("Step 9f (galinda): Compiling Galinda thread...");
    await compileIfChanged(galindaInput, galindaOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      galindaOutput,
      join(cleoStagingDir, basename(galindaOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(galindaOutput)}`);
  }
}

// Step 9g: Liberty Campus Rooftop Access Thread
if (shouldRun(9, "campus")) {
  const campusInput = join(cwd, "threads", "campus.txt");
  const campusOutput = join(cwd, "threads", "campus.cs");
  if (await allExist([campusInput])) {
    say.heading("Step 9g (campus): Compiling Liberty Campus thread...");
    await compileIfChanged(campusInput, campusOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      campusOutput,
      join(cleoStagingDir, basename(campusOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(campusOutput)}`);
  }
}

// Step 9h: Hortic Contact Thread
if (shouldRun(9, "hortic")) {
  const horticInput = join(cwd, "threads", "hortic.txt");
  const horticOutput = join(cwd, "threads", "hortic.cs");
  if (await allExist([horticInput])) {
    say.heading("Step 9h (hortic): Compiling Hortic thread...");
    await compileIfChanged(horticInput, horticOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      horticOutput,
      join(cleoStagingDir, basename(horticOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(horticOutput)}`);
  }
}

// Step 9i: Father Ignatius / Cathedral Cult Contact Thread
if (shouldRun(9, "cult")) {
  const cultInput = join(cwd, "threads", "cult.txt");
  const cultOutput = join(cwd, "threads", "cult.cs");
  if (await allExist([cultInput])) {
    say.heading("Step 9i (cult): Compiling Cult thread...");
    await compileIfChanged(cultInput, cultOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(cultOutput, join(cleoStagingDir, basename(cultOutput)));
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(cultOutput)}`);
  }
}

// Step 9j: Shoreside Vale Safehouse Thread
if (shouldRun(9, "savesh")) {
  const saveStInput = join(cwd, "threads", "savesh.txt");
  const saveStOutput = join(cwd, "threads", "savesh.cs");
  if (await allExist([saveStInput])) {
    say.heading("Step 9j (savesh): Compiling Shoreside safehouse thread...");
    await compileIfChanged(saveStInput, saveStOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      saveStOutput,
      join(cleoStagingDir, basename(saveStOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(saveStOutput)}`);
  }
}

// Step 9j2: Act 3 Rogue Army Corporal Contact Thread (Phil's Surplus)
if (shouldRun(9, "phil")) {
  const philInput = join(cwd, "threads", "phil.txt");
  const philOutput = join(cwd, "threads", "phil.cs");
  if (await allExist([philInput])) {
    say.heading("Step 9j2 (phil): Compiling Corporal Vance Act 3 thread...");
    await compileIfChanged(philInput, philOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      philOutput,
      join(cleoStagingDir, basename(philOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(philOutput)}`);
  }
}

// Step 9k: Lady Liberty Noodle Vendors Thread
if (shouldRun(9, "noodles")) {
  const noodlesInput = join(cwd, "threads", "noodles.txt");
  const noodlesOutput = join(cwd, "threads", "noodles.cs");
  if (await allExist([noodlesInput])) {
    say.heading("Step 9k (noodles): Compiling noodle vendor thread...");
    await compileIfChanged(noodlesInput, noodlesOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      noodlesOutput,
      join(cleoStagingDir, basename(noodlesOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(noodlesOutput)}`);
  }
}

// Step 9l: Capital Autos Car Sales Side-Mission
if (shouldRun(9, "carsales")) {
  const csWatcherIn = join(cwd, "threads", "carsales.txt");
  const csWatcherOut = join(cwd, "threads", "carsales.cs");
  const csMissionIn = join(cwd, "threads", "carsales_m.txt");
  const csMissionOut = join(cwd, "threads", "carsales_m.cm");
  const cleoStagingDir = join(modStagingDir, "CLEO");

  if (await allExist([csWatcherIn])) {
    say.heading("Step 9l (carsales): Compiling Capital Autos watcher...");
    await compileIfChanged(csWatcherIn, csWatcherOut);
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(csWatcherOut, join(cleoStagingDir, basename(csWatcherOut)));
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(csWatcherOut)}`);
  }

  if (await allExist([csMissionIn])) {
    say.heading("Step 9l (carsales_m): Compiling Capital Autos mission...");
    await compileIfChanged(csMissionIn, csMissionOut);
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(csMissionOut, join(cleoStagingDir, basename(csMissionOut)));
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(csMissionOut)}`);
  }
}

// Step 9m: Pike Creek Bakery Delivery Thread
if (shouldRun(9, "bakery")) {
  const bakeryInput = join(cwd, "threads", "bakery.txt");
  const bakeryOutput = join(cwd, "threads", "bakery.cs");
  if (await allExist([bakeryInput])) {
    say.heading("Step 9m (bakery): Compiling Pike Creek bakery thread...");
    await compileIfChanged(bakeryInput, bakeryOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      bakeryOutput,
      join(cleoStagingDir, basename(bakeryOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(bakeryOutput)}`);
  }
}

// Step 9n: Graffiti Tagging Thread & Assets
if (shouldRun(9, "graffiti")) {
  const graffitiAssetScript = join(cwd, "scripts", "build-graffiti-assets.ts");
  const graffitiWallsBin = join(cwd, "data", "CLEO", "graffiti_walls.bin");
  const graffitiOutputs = [
    join(cwd, "data", "models", "gta3.img", "graffiti_tag.txd"),
    join(cwd, "data", "models", "gta3.img", "graffiti_tag.dff"),
    join(cwd, "data", "models", "gta3.img", "spraycan.txd"),
    join(cwd, "data", "models", "gta3.img", "spraycan.dff"),
    graffitiWallsBin,
  ];
  const graffitiAssetHash = await sha256(await Deno.readFile(graffitiAssetScript));
  let graffitiMissingInIde = false;
  try {
    const ideTxt = await Deno.readTextFile(join(cwd, "data", "maps", "generic.IDE"));
    if (!ideTxt.includes("graffiti_tag") || !ideTxt.includes("spraycan")) graffitiMissingInIde = true;
  } catch {
    graffitiMissingInIde = true;
  }
  if (
    forceArg ||
    graffitiMissingInIde ||
    !(await allExist(graffitiOutputs)) ||
    hashCache[graffitiAssetScript] !== graffitiAssetHash
  ) {
    say.heading("Step 9n (graffiti): Building graffiti model & wall index...");
    await buildGraffitiAssets(cwd);
    await saveHash(graffitiAssetScript, graffitiAssetHash);
    say.done("  Generated graffiti_tag.dff, graffiti_tag.txd & graffiti_walls.bin");
  }

  const graffitiInput = join(cwd, "threads", "graffiti.txt");
  const graffitiOutput = join(cwd, "threads", "graffiti.cs");
  if (await allExist([graffitiInput])) {
    say.heading("Step 9n (graffiti): Compiling graffiti tagging thread...");
    await compileIfChanged(graffitiInput, graffitiOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      graffitiOutput,
      join(cleoStagingDir, basename(graffitiOutput)),
    );
    await Deno.copyFile(
      graffitiWallsBin,
      join(cleoStagingDir, basename(graffitiWallsBin)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(graffitiOutput)}`);
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(graffitiWallsBin)}`);
  }
}

// Step 9n2: Hobo Goblin & Elven-Eared Civilian Pedestrian Models
if (shouldRun(9, "goblin_peds")) {
  const goblinScript = join(cwd, "scripts", "build-goblin-peds.ts");
  const goblinProbe = join(cwd, "data", "models", "gta3.img", "scum_man.dff");
  const goblinHash = await sha256(await Deno.readFile(goblinScript));
  if (!(await allExist([goblinProbe])) || hashCache[goblinScript] !== goblinHash) {
    say.heading("Step 9n2 (goblin_peds): Generating hobo goblin & elven-eared civilian ped models...");
    await buildGoblinPedAssets(cwd);
    await saveHash(goblinScript, goblinHash);
    say.done("  Generated 2 hobo goblin peds (scum_man, scum_wom) & 24 elven-eared civilian peds");
  }
}

// Step 9n3: Skeleton Taxi Driver Ped Model
if (shouldRun(9, "skeleton_peds")) {
  const skelScript = join(cwd, "scripts", "build-skeleton-peds.ts");
  const skelOutputs = [
    join(cwd, "data", "models", "gta3.img", "taxi_d.dff"),
    join(cwd, "data", "models", "gta3.img", "taxi_d.txd"),
  ];
  const skelHash = await sha256(await Deno.readFile(skelScript));
  if (!(await allExist(skelOutputs)) || hashCache[skelScript] !== skelHash) {
    say.heading("Step 9n3 (skeleton_peds): Generating skeleton taxi_d ped...");
    await buildSkeletonPedAssets(cwd);
    await saveHash(skelScript, skelHash);
    say.done("  Generated taxi_d.dff & taxi_d.txd (white-bone skeleton)");
  }
}

// Step 9n4: Regal Elvish Male03 Ped Model
if (shouldRun(9, "elf_peds")) {
  const elfScript = join(cwd, "scripts", "build-elf-peds.ts");
  const elfOutputs = [
    join(cwd, "data", "models", "gta3.img", "male03.dff"),
    join(cwd, "data", "models", "gta3.img", "male03.txd"),
  ];
  const elfHash = await sha256(await Deno.readFile(elfScript));
  if (!(await allExist(elfOutputs)) || hashCache[elfScript] !== elfHash) {
    say.heading("Step 9n4 (elf_peds): Generating regal elvish male03 ped...");
    await buildElfPedAssets(cwd);
    await saveHash(elfScript, elfHash);
    say.done("  Generated male03.dff & male03.txd (regal elvish humanoid)");
  }
}

// Step 9n6: Woodland Dryad (prostitute) & Water Naiad (prostitute2) Nymph Ped Models
if (shouldRun(9, "nymph_peds")) {
  const nymphScript = join(cwd, "scripts", "build-nymph-peds.ts");
  const nymphOutputs = [
    join(cwd, "data", "models", "gta3.img", "prostitute.dff"),
    join(cwd, "data", "models", "gta3.img", "prostitute.txd"),
    join(cwd, "data", "models", "gta3.img", "prostitute2.dff"),
    join(cwd, "data", "models", "gta3.img", "prostitute2.txd"),
  ];
  const nymphHash = await sha256(await Deno.readFile(nymphScript));
  if (!(await allExist(nymphOutputs)) || hashCache[nymphScript] !== nymphHash) {
    say.heading("Step 9n6 (nymph_peds): Generating Dryad & Naiad nymph ped models...");
    await buildNymphPedAssets(cwd);
    await saveHash(nymphScript, nymphHash);
    say.done("  Generated prostitute (Dryad) & prostitute2 (Naiad) DFF/TXD pairs");
  }
}

// Step 9n7: Fae Gang Ped Models (Leone, Triads, Diablos, Yakuza, Yardies, Cartel)
if (shouldRun(9, "gang_peds")) {
  const gangScript = join(cwd, "scripts", "build-gang-peds.ts");
  const gangOutputs = GANG_PED_SPECS.flatMap((s) => [
    join(cwd, "data", "models", "gta3.img", `${s.model}.dff`),
    join(cwd, "data", "models", "gta3.img", `${s.model}.txd`),
  ]);
  const gangHash = await sha256(await Deno.readFile(gangScript));
  if (!(await allExist(gangOutputs)) || hashCache[gangScript] !== gangHash) {
    say.heading("Step 9n7 (gang_peds): Generating fae gang ped models...");
    await buildGangPedAssets(cwd);
    await saveHash(gangScript, gangHash);
    say.done(`  Generated ${GANG_PED_SPECS.length} fae gang ped DFF/TXD pairs`);
  }
}

// Step 9n5: Chinatown Laundromat Jogging Clothes Pickup
if (shouldRun(9, "clothes_pickup")) {
  const clothesScript = join(cwd, "scripts", "build-clothes-pickup.ts");
  const clothesOutputs = [
    join(cwd, "data", "models", "gta3.img", "clothespick.dff"),
    join(cwd, "data", "models", "gta3.img", "clothespick.txd"),
    join(cwd, "data", "models", "gta3.img", "tonipick.dff"),
    join(cwd, "data", "models", "gta3.img", "tonipick.txd"),
  ];
  const clothesHash = await sha256(await Deno.readFile(clothesScript));
  if (!(await allExist(clothesOutputs)) || hashCache[clothesScript] !== clothesHash) {
    say.heading("Step 9n5 (clothes_pickup): Generating clothespick model...");
    await buildClothesPickupAssets(cwd);
    await saveHash(clothesScript, clothesHash);
    say.done("  Generated clothespick.dff & clothespick.txd (ID 3275)");
  }
  const clothesThreadIn = join(cwd, "threads", "clothes.txt");
  const clothesThreadOut = join(cwd, "threads", "clothes.cs");
  if (await allExist([clothesThreadIn])) {
    say.heading("Step 9n5 (clothes_pickup): Compiling clothes thread...");
    await compileIfChanged(clothesThreadIn, clothesThreadOut);
    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      clothesThreadOut,
      join(cleoStagingDir, basename(clothesThreadOut)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(clothesThreadOut)}`);
  }
}

// Step 9o: Purchasable Properties Thread & Save CD Model
if (shouldRun(9, "properties")) {
  const saveCdScript = join(cwd, "scripts", "build-savecd-assets.ts");
  const saveCdOutputs = [
    join(cwd, "data", "models", "gta3.img", "savecd.txd"),
    join(cwd, "data", "models", "gta3.img", "savecd.dff"),
  ];
  const saveCdHash = await sha256(await Deno.readFile(saveCdScript));
  let saveCdMissingInIde = false;
  try {
    const ideTxt = await Deno.readTextFile(join(cwd, "data", "maps", "generic.IDE"));
    if (!ideTxt.includes("savecd")) saveCdMissingInIde = true;
  } catch {
    saveCdMissingInIde = true;
  }
  if (
    forceArg ||
    saveCdMissingInIde ||
    !(await allExist(saveCdOutputs)) ||
    hashCache[saveCdScript] !== saveCdHash
  ) {
    say.heading("Step 9o (properties): Building savecd model...");
    await buildSaveCdAssets(cwd);
    await saveHash(saveCdScript, saveCdHash);
    say.done("  Generated savecd.dff, savecd.txd & generic.IDE entry");
  }

  const propsInput = join(cwd, "threads", "properties.txt");
  const propsOutput = join(cwd, "threads", "properties.cs");
  if (await allExist([propsInput])) {
    say.heading("Step 9o (properties): Compiling properties thread...");
    await compileIfChanged(propsInput, propsOutput);

    const cleoStagingDir = join(modStagingDir, "CLEO");
    await ensureDir(cleoStagingDir);
    await Deno.copyFile(
      propsOutput,
      join(cleoStagingDir, basename(propsOutput)),
    );
    say.done(`  Packaged modloader/${modName}/CLEO/${basename(propsOutput)}`);
  }
}

// Package CLEO custom strings into CLEO/cleo_text (CLEO reads .fxt from here, not modloader)
const stringsSrc = join(cwd, "data", "CLEO", "strings.fxt");
if (await allExist([stringsSrc])) {
  const cleoTextDir = join(stagingDir, "CLEO", "cleo_text");
  await ensureDir(cleoTextDir);
  await Deno.copyFile(stringsSrc, join(cleoTextDir, "strings.fxt"));
  say.done("  Packaged CLEO/cleo_text/strings.fxt");
}

// Step 10: PauseRadio ASI Plugin
if (shouldRun(10, "pauseradio")) {
  say.heading("Step 10 (pauseradio): Compiling PauseRadio.asi...");
  const asiInput = join(cwd, "plugins", "PauseRadio", "PauseRadio.cpp");
  const asiOutput = join(cwd, "plugins", "PauseRadio", "PauseRadio.asi");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
}

// Step 10b: AudioStream (0AAC / 0AAD compat for both Classic III.CLEO and CLEO Redux)
if (shouldRun(10, "audiostream") || shouldRun(10, "pauseradio")) {
  say.heading("Step 10b (audiostream): Compiling AudioStream.asi...");
  const asiInput = join(cwd, "plugins", "AudioStream", "AudioStream.cpp");
  const asiOutput = join(cwd, "plugins", "AudioStream", "AudioStream.asi");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
}

// Step 11: PauseMusic ASI Plugin
if (shouldRun(11, "pausemusic")) {
  say.heading("Step 11 (pausemusic): Compiling PauseMusic.asi...");
  const asiInput = join(cwd, "plugins", "PauseMusic", "PauseMusic.cpp");
  const asiOutput = join(cwd, "plugins", "PauseMusic", "PauseMusic.asi");
  const iniInput = join(cwd, "plugins", "PauseMusic", "PauseMusic.ini");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  await Deno.copyFile(iniInput, join(modStagingDir, basename(iniInput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(iniInput)}`);
}

// Step 12: MenuLogo ASI Plugin & eventide_menu.txd & Splash Screens
if (shouldRun(12, "menulogo")) {
  say.heading(
    "Step 12 (menulogo): Compiling MenuLogo.asi & Menu/Splash TXDs...",
  );
  const asiInput = join(cwd, "plugins", "MenuLogo", "MenuLogo.cpp");
  const asiOutput = join(cwd, "plugins", "MenuLogo", "MenuLogo.asi");
  const pngInput = join(cwd, "plugins", "MenuLogo", "eventidelogo128.png");
  const titlePngInput = join(cwd, "plugins", "MenuLogo", "gtalogo128.png");
  const wtokPngInput = join(cwd, "plugins", "MenuLogo", "wtoklogo128.png");
  const wlsuPngInput = join(cwd, "plugins", "MenuLogo", "wlsulogo128.png");
  const txdOutput = join(cwd, "plugins", "MenuLogo", "eventide_menu.txd");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));
  await buildMenuTxd(pngInput, txdOutput, titlePngInput, {
    wtoklogo128: wtokPngInput,
    wlsulogo128: wlsuPngInput,
  });

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  await Deno.copyFile(txdOutput, join(modStagingDir, basename(txdOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(txdOutput)}`);

  // Build & package Splash / Startup Loading Screen TXDs into modloader/Eventide/txd/
  const txdStagingDir = join(modStagingDir, "txd");
  await ensureDir(txdStagingDir);

  for (const splashName of ["splash1", "splash2", "splash3"]) {
    const splashPng = join(cwd, "plugins", "MenuLogo", `${splashName}.png`);
    const splashTxdName = `${splashName.toUpperCase()}.txd`;
    const splashTxd = join(cwd, "plugins", "MenuLogo", splashTxdName);
    if (await allExist([splashPng])) {
      const splashHash = await sha256(await Deno.readFile(splashPng));
      if (
        forceArg ||
        !(await allExist([splashTxd])) ||
        hashCache[splashTxd] !== splashHash
      ) {
        await buildSingleTextureTxd(splashName, splashPng, splashTxd);
        await saveHash(splashTxd, splashHash);
      }
      await Deno.copyFile(splashTxd, join(txdStagingDir, splashTxdName));
      say.done(`  Packaged modloader/${modName}/txd/${splashTxdName}`);
    }
  }

  // Patch & package models/menu.txd (Main Menu, Start Game, Options backgrounds)
  const gta3Path = Deno.env.get("GTA3");
  if (gta3Path) {
    const srcMenuTxd = join(gta3Path, "models", "menu.txd");
    const menuMainPng = join(cwd, "plugins", "MenuLogo", "menu_mainmenu24.png");
    const menuStartPng = join(cwd, "plugins", "MenuLogo", "menu_singleplayer24.png");
    const menuOptPng = join(cwd, "plugins", "MenuLogo", "menu_Playersetup24.png");
    const outMenuTxd = join(cwd, "plugins", "MenuLogo", "menu.txd");
    if (await allExist([srcMenuTxd, menuMainPng, menuStartPng, menuOptPng])) {
      const menuHash = await sha256(
        new Uint8Array([
          ...(await Deno.readFile(menuMainPng)),
          ...(await Deno.readFile(menuStartPng)),
          ...(await Deno.readFile(menuOptPng)),
        ]),
      );
      if (
        forceArg ||
        !(await allExist([outMenuTxd])) ||
        hashCache[outMenuTxd] !== menuHash
      ) {
        await patchVanillaMenuTxd(srcMenuTxd, outMenuTxd, {
          mainmenu24: menuMainPng,
          singleplayer24: menuStartPng,
          Playersetup24: menuOptPng,
        });
        await saveHash(outMenuTxd, menuHash);
      }
      const modelsStagingDir = join(modStagingDir, "models");
      await ensureDir(modelsStagingDir);
      await Deno.copyFile(outMenuTxd, join(modelsStagingDir, "menu.txd"));
      say.done(`  Packaged modloader/${modName}/models/menu.txd`);
    }
  }

  const mainsc1Png = join(cwd, "plugins", "MenuLogo", "mainsc1.png");
  const mainsc1Txd = join(cwd, "plugins", "MenuLogo", "mainsc1.txd");
  const mainsc2Txd = join(cwd, "plugins", "MenuLogo", "mainsc2.txd");
  if (await allExist([mainsc1Png])) {
    const mainscHash = await sha256(await Deno.readFile(mainsc1Png));
    if (
      forceArg ||
      !(await allExist([mainsc1Txd])) ||
      hashCache[mainsc1Txd] !== mainscHash
    ) {
      await buildSingleTextureTxd("mainsc1", mainsc1Png, mainsc1Txd);
      await saveHash(mainsc1Txd, mainscHash);
    }
    if (
      forceArg ||
      !(await allExist([mainsc2Txd])) ||
      hashCache[mainsc2Txd] !== mainscHash
    ) {
      await buildSingleTextureTxd("mainsc2", mainsc1Png, mainsc2Txd);
      await saveHash(mainsc2Txd, mainscHash);
    }
    await Deno.copyFile(mainsc1Txd, join(txdStagingDir, "mainsc1.txd"));
    await Deno.copyFile(mainsc2Txd, join(txdStagingDir, "mainsc2.txd"));
    say.done(`  Packaged modloader/${modName}/txd/mainsc1.txd`);
    say.done(`  Packaged modloader/${modName}/txd/mainsc2.txd`);
  }
}

// Step 13: WeaponSprint ASI Plugin
if (shouldRun(13, "weaponsprint")) {
  say.heading("Step 13 (weaponsprint): Compiling WeaponSprint.asi...");
  const asiInput = join(cwd, "plugins", "WeaponSprint", "WeaponSprint.cpp");
  const asiOutput = join(cwd, "plugins", "WeaponSprint", "WeaponSprint.asi");
  const iniInput = join(cwd, "plugins", "WeaponSprint", "WeaponSprint.ini");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  await Deno.copyFile(iniInput, join(modStagingDir, basename(iniInput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(iniInput)}`);
}

// Step 14: CyrillicText ASI Plugin & Caveat-Bold Atlas TXD
if (shouldRun(14, "cyrillic")) {
  say.heading(
    "Step 14 (cyrillic): Compiling CyrillicText.asi & Cyrillic TXD...",
  );
  const ttfInput = join(cwd, "plugins", "MenuLogo", "Caveat-Bold.ttf");
  const genScript = join(cwd, "scripts", "build-cyrillic-font.ts");
  const txdOutput = join(
    cwd,
    "plugins",
    "CyrillicText",
    "eventide_cyrillic.txd",
  );
  const headerOutput = join(cwd, "plugins", "CyrillicText", "cyrillic_atlas.h");
  const asiInput = join(cwd, "plugins", "CyrillicText", "CyrillicText.cpp");
  const asiOutput = join(cwd, "plugins", "CyrillicText", "CyrillicText.asi");

  const atlasHash = await sha256(
    `${await sha256(await Deno.readFile(ttfInput))}\n${await sha256(await Deno.readFile(genScript))}`,
  );
  if (
    forceArg ||
    !(await allExist([txdOutput, headerOutput])) ||
    hashCache[txdOutput] !== atlasHash
  ) {
    await buildCyrillicFontAtlas(ttfInput, txdOutput, headerOutput);
    await saveHash(txdOutput, atlasHash);
    say.pass("Generated eventide_cyrillic.txd & cyrillic_atlas.h");
  } else {
    say.skip("  Up to date: eventide_cyrillic.txd");
  }

  await compileAsiIfChanged(
    asiInput,
    asiOutput,
    join(stagingDir, "obj"),
    ["user32.lib"],
    [headerOutput],
  );

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  await Deno.copyFile(txdOutput, join(modStagingDir, basename(txdOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(txdOutput)}`);
}

// Step 15: Radio ASI Plugin (WKWS 94.8 + WLSU 88.5 + WTOK - Radio Tokyo)
if (shouldRun(15, "radio")) {
  say.heading("Step 15 (radio): Compiling Radio.asi...");
  const asiInput = join(cwd, "plugins", "Radio", "Radio.cpp");
  const asiOutput = join(cwd, "plugins", "Radio", "Radio.asi");
  await compileAsiIfChanged(
    asiInput,
    asiOutput,
    join(stagingDir, "obj"),
    ["user32.lib"],
    [
      join(cwd, "plugins", "Radio", "RadioDsp.hpp"),
      join(cwd, "plugins", "Radio", "RadioHooks.hpp"),
      join(cwd, "plugins", "Radio", "RadioSignal.hpp"),
    ],
  );

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);

  const radioAudioFiles = [
    "WKWS.mp3",
    "WLSU.mp3",
    "WLSU_static.wav",
    "WTOK.mp3",
    "static.wav",
  ];
  const audioStagingDir = join(modStagingDir, "audio");
  for (const fileName of radioAudioFiles) {
    const candidates = [
      join(cwd, "audio", "EC", fileName),
      join(cwd, "audio", fileName),
      join(cwd, "plugins", "Radio", "audio", fileName),
      join(cwd, "plugins", "Radio", fileName),
    ];
    let srcPath: string | null = null;
    for (const candidate of candidates) {
      if (await allExist([candidate])) {
        srcPath = candidate;
        break;
      }
    }
    if (srcPath) {
      await ensureDir(audioStagingDir);
      await Deno.copyFile(srcPath, join(audioStagingDir, fileName));
      say.done(`  Packaged modloader/${modName}/audio/${fileName}`);
    } else {
      say.info(
        `  Optional audio asset not found yet (skipped): audio/${fileName}`,
      );
    }
  }
}

// Step 16: FleeOnShot ASI Plugin
if (shouldRun(16, "fleeonshot")) {
  say.heading("Step 16 (fleeonshot): Compiling FleeOnShot.asi...");
  const asiInput = join(cwd, "plugins", "FleeOnShot", "FleeOnShot.cpp");
  const asiOutput = join(cwd, "plugins", "FleeOnShot", "FleeOnShot.asi");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
}

// Ensure speed limit signs, Cedar Grove cliff access & switchback stairs, northern Shoreside Vale terrain, Ammu-Nation barricades, Chinatown WTOK antenna & Hepburn Heights dirt road (TXD/DFF/COL/IDE/IPLs) are current before map & models packaging
if (shouldRun(17, "map") || shouldRun(19, "models")) {
  const speedSignsScript = join(cwd, "scripts", "build-speed-signs.ts");
  const speedSignOutputs = [
    join(cwd, "data", "models", "gta3.img", "speedsigns.txd"),
    join(cwd, "data", "models", "gta3.img", "speedsign25.dff"),
    join(cwd, "data", "models", "gta3.img", "speedsign35.dff"),
    join(cwd, "data", "models", "gta3.img", "speedsign40.dff"),
    join(cwd, "data", "models", "gta3.img", "speedsign50.dff"),
    join(cwd, "data", "models", "gta3.img", "speedsign55.dff"),
    join(cwd, "data", "models", "gta3.img", "speedsign70.dff"),
    colFragmentPath(cwd, "speed-signs"),
    join(cwd, "data", "maps", "generic.IDE"),
  ];
  const speedSignHash = await sha256(await Deno.readFile(speedSignsScript));
  let speedSignsMissingInMaps = false;
  try {
    const ideTxt = await Deno.readTextFile(join(cwd, "data", "maps", "generic.IDE"));
    const landneTxt = await Deno.readTextFile(join(cwd, "data", "maps", "landne", "landne.ipl"));
    if (!ideTxt.includes("speedsign70") || !landneTxt.includes("speedsign70")) {
      speedSignsMissingInMaps = true;
    }
  } catch {
    speedSignsMissingInMaps = true;
  }
  let rebuiltSpeedSigns = false;
  if (
    forceArg ||
    speedSignsMissingInMaps ||
    !(await allExist(speedSignOutputs)) ||
    hashCache[speedSignsScript] !== speedSignHash
  ) {
    say.heading("Generating speed limit sign models & map placements...");
    await buildSpeedSigns(cwd);
    await saveHash(speedSignsScript, speedSignHash);
    rebuiltSpeedSigns = true;
    say.pass(
      "Generated speedsigns.txd, speedsign35/55.dff, COL fragment, generic.IDE & portal IPLs",
    );
  }

  const cliffAccessScript = join(cwd, "scripts", "build-cliff-access.ts");
  const cliffAccessOutputs = [
    join(cwd, "data", "maps", "landne", "LANDne.col"),
    join(cwd, "data", "models", "gta3.img", "cliffstairs.txd"),
    join(cwd, "data", "models", "gta3.img", "cliffstairs.dff"),
    colFragmentPath(cwd, "cliff-access"),
    join(cwd, "data", "maps", "generic.IDE"),
    join(cwd, "data", "maps", "landne", "landne.ipl"),
  ];
  const cliffAccessHash = await sha256(await Deno.readFile(cliffAccessScript));
  let rebuiltCliffAccess = false;
  if (
    forceArg ||
    rebuiltSpeedSigns ||
    !(await allExist(cliffAccessOutputs)) ||
    hashCache[cliffAccessScript] !== cliffAccessHash
  ) {
    say.heading("Generating Cedar Grove cliff access & staircase assets...");
    await buildCliffAccess(cwd);
    await saveHash(cliffAccessScript, cliffAccessHash);
    rebuiltCliffAccess = true;
    say.pass(
      "Generated LANDne.col (clif1 patch), cliffstairs.txd/dff, COL fragment, generic.IDE & landne.ipl",
    );
  }

  const picnicStairsScript = join(cwd, "scripts", "build-picnic-stairs.ts");
  const picnicStairsOutputs = [
    join(cwd, "data", "models", "gta3.img", "picnicstairs.dff"),
    colFragmentPath(cwd, "picnic-stairs"),
    join(cwd, "data", "maps", "generic.IDE"),
    join(cwd, "data", "maps", "landne", "landne.ipl"),
  ];
  const picnicStairsHash = await sha256(
    await Deno.readFile(picnicStairsScript),
  );
  let rebuiltPicnicStairs = false;
  if (
    forceArg ||
    rebuiltSpeedSigns ||
    rebuiltCliffAccess ||
    !(await allExist(picnicStairsOutputs)) ||
    hashCache[picnicStairsScript] !== picnicStairsHash
  ) {
    say.heading(
      "Generating Cedar Grove waterfront switchback staircase (clif12)...",
    );
    const res = await buildPicnicStairs(cwd);
    await saveHash(picnicStairsScript, picnicStairsHash);
    rebuiltPicnicStairs = true;
    say.pass(
      `Generated picnicstairs.dff (${res.triCount} tris, ${res.colFaceCount} colFaces), COL fragment, generic.IDE & landne.ipl`,
    );
  }

  const northShoresideDir = join(cwd, "src", "models", "North Shoreside");
  const blenderExporter = join(cwd, "tools", "blender", "export_dragonff.py");
  const easternBlend = join(northShoresideDir, "Eastern Tunnel.blend");
  const easternDff = join(northShoresideDir, "nshore_tune.dff");
  const easternCol = join(northShoresideDir, "nshore_tune.col");
  if (await allExist([blenderExporter, easternBlend])) {
    const blenderHash = await sha256(
      [
        await Deno.readTextFile(blenderExporter),
        await sha256(await Deno.readFile(easternBlend)),
        ...EASTERN_BLEND_COLLECTIONS,
      ].join("\n"),
    );
    if (
      forceArg ||
      !(await allExist([
        easternCol,
        ...EASTERN_BLEND_COLLECTIONS.map((f) => join(northShoresideDir, f)),
      ])) ||
      hashCache[easternBlend] !== blenderHash
    ) {
      let blenderExe = Deno.env.get("BLENDER") || "";
      if (!blenderExe && Deno.build.os === "windows") {
        const bfRoot = join(
          Deno.env.get("ProgramFiles") || "C:\\Program Files",
          "Blender Foundation",
        );
        try {
          const dirs: string[] = [];
          for await (const e of Deno.readDir(bfRoot)) {
            if (e.isDirectory && e.name.startsWith("Blender")) dirs.push(e.name);
          }
          dirs.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
          for (const d of dirs) {
            const candidate = join(bfRoot, d, "blender.exe");
            if (await allExist([candidate])) {
              blenderExe = candidate;
              break;
            }
          }
        } catch {
          // Blender not installed in default path
        }
      }
      if (blenderExe) {
        say.heading("Exporting Eastern Tunnel.blend via Blender + DragonFF...");
        const out = await new Deno.Command(blenderExe, {
          args: [
            "--background",
            easternBlend,
            "--python-exit-code",
            "1",
            "--python",
            blenderExporter,
            "--",
            northShoresideDir,
            ...EASTERN_BLEND_COLLECTIONS,
          ],
          stdout: "inherit",
          stderr: "inherit",
        }).output();
        if (!out.success) {
          say.error("Blender DragonFF export failed for Eastern Tunnel.blend");
          Deno.exit(1);
        }
        await saveHash(easternBlend, blenderHash);
        say.pass(
          `Exported ${EASTERN_BLEND_COLLECTIONS.join(", ")} & nshore_tune.col from Eastern Tunnel.blend`,
        );
      } else {
        say.skip(
          `Blender not found; reusing existing ${EASTERN_BLEND_COLLECTIONS.join(", ")} & nshore_tune.col`,
        );
      }
    }
  }

  const northShoresideScript = join(cwd, "scripts", "build-north-shoreside.ts");
  const northShoresideOutputs = [
    join(cwd, "data", "maps", "landne", "LANDne.col"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd01.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd02.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd03.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd04.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd05.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd06.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd07.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd08c.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd08n.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd09c.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd09n.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd10c.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_gnd10n.dff"),
    join(cwd, "data", "models", "gta3.img", "LODnshorgnd.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_rd01.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_rd02.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_rd03.dff"),
    join(cwd, "data", "models", "gta3.img", "nshore_rd04.dff"),
    join(cwd, "data", "models", "gta3.img", "LODnshorrd.dff"),
    join(cwd, "data", "models", "gta3.img", "wchospital.dff"),
    join(cwd, "data", "models", "gta3.img", "LODospital.dff"),
    colFragmentPath(cwd, "north-shoreside"),
    join(cwd, "data", "maps", "generic.IDE"),
    join(cwd, "data", "maps", "landne", "landne.ipl"),
  ];
  const hillTunnelHashes: string[] = [];
  for (const dffName of HILL_TUNNEL_DFFS) {
    const dffPath = join(northShoresideDir, dffName);
    hillTunnelHashes.push(
      (await allExist([dffPath]))
        ? await sha256(await Deno.readFile(dffPath))
        : `no-${dffName}`,
    );
  }
  const northShoresideHash = await sha256(
    [
      await Deno.readTextFile(northShoresideScript),
      await Deno.readTextFile(join(cwd, "scripts", "ns", "core.ts")),
      await Deno.readTextFile(join(cwd, "scripts", "ns", "ridge.ts")),
      await Deno.readTextFile(join(cwd, "scripts", "north-routes.ts")),
      await Deno.readTextFile(join(cwd, "scripts", "north-tunnels.ts")),
      (await allExist([easternCol]))
        ? await sha256(await Deno.readFile(easternCol))
        : "no-eastern-col",
      ...hillTunnelHashes,
    ].join("\n"),
  );
  let rebuiltNorthShoreside = false;
  if (
    forceArg ||
    rebuiltSpeedSigns ||
    rebuiltCliffAccess ||
    rebuiltPicnicStairs ||
    !(await allExist(northShoresideOutputs)) ||
    hashCache[northShoresideScript] !== northShoresideHash
  ) {
    say.heading(
      "Generating northern Shoreside Vale terrain & ridge collision fix...",
    );
    const res = await buildNorthShoreside(cwd);
    await saveHash(northShoresideScript, northShoresideHash);
    rebuiltNorthShoreside = true;
    say.pass(
      `Generated ${res.tiles} DFFs (${res.totalTris} tris, ${res.totalColFaces} COL faces) & patched ${res.patchedChunks} LANDne.col chunks (removedWalls=${res.removedWalls}, restoredFaces=${res.restoredFaces})`,
    );
  }

  const wcHospitalTxdScript = join(cwd, "scripts", "build-wchospital-txd.ts");
  const wcHospitalTxdOutputs = [
    join(cwd, "data", "models", "gta3.img", "wchospital.txd"),
  ];
  const wcHospitalTxdHash = await sha256(
    await Deno.readFile(wcHospitalTxdScript),
  );
  if (
    forceArg ||
    rebuiltNorthShoreside ||
    !(await allExist(wcHospitalTxdOutputs)) ||
    hashCache[wcHospitalTxdScript] !== wcHospitalTxdHash
  ) {
    say.heading("Generating Westchester County Hospital TXD (wchospital.txd)...");
    const res = await buildWchospitalTxd(cwd);
    await saveHash(wcHospitalTxdScript, wcHospitalTxdHash);
    say.pass(`Generated wchospital.txd (${res.bytes} bytes)`);
  }

  const cedarDoorScript = join(cwd, "scripts", "build-cedar-garage-door.ts");
  const cedarDoorOutputs = [
    join(cwd, "data", "models", "gta3.img", "garage7.dff"),
    join(cwd, "data", "models", "gta3.img", "cedargaragedoor.dff"),
    colFragmentPath(cwd, "cedar-garage-door"),
    join(cwd, "data", "maps", "generic.IDE"),
    join(cwd, "data", "maps", "landne", "landne.ipl"),
    join(cwd, "data", "object.dat"),
  ];
  const cedarDoorHash = await sha256(await Deno.readFile(cedarDoorScript));
  let cedarDoorMissingInMaps = false;
  try {
    const ideTxt = await Deno.readTextFile(join(cwd, "data", "maps", "generic.IDE"));
    const landneTxt = await Deno.readTextFile(join(cwd, "data", "maps", "landne", "landne.ipl"));
    const objDatTxt = await Deno.readTextFile(join(cwd, "data", "object.dat"));
    if (
      !ideTxt.includes("cedargaragedoor") ||
      !landneTxt.includes("cedargaragedoor") ||
      !objDatTxt.includes("cedargaragedoor")
    ) {
      cedarDoorMissingInMaps = true;
    }
  } catch {
    cedarDoorMissingInMaps = true;
  }
  if (
    forceArg ||
    rebuiltSpeedSigns ||
    rebuiltNorthShoreside ||
    cedarDoorMissingInMaps ||
    !(await allExist(cedarDoorOutputs)) ||
    hashCache[cedarDoorScript] !== cedarDoorHash
  ) {
    say.heading("Generating Cedar Grove safehouse functioning garage door...");
    const res = await buildCedarGarageDoor(cwd);
    await saveHash(cedarDoorScript, cedarDoorHash);
    say.pass(
      `Patched garage7.dff (stripped ${res.removedTris} tris) & placed cedargaragedoor.dff at (${res.worldPos.map((v) => v.toFixed(2)).join(", ")})`,
    );
  }

  const ammuScript = join(cwd, "scripts", "build-ammunation-barricades.ts");
  const ammuOutputs = [
    join(cwd, "data", "models", "gta3.img", "ammuboards.txd"),
    join(cwd, "data", "models", "gta3.img", "ammu_planks_ind.dff"),
    join(cwd, "data", "models", "gta3.img", "ammu_cluster_com.dff"),
    join(cwd, "data", "models", "gta3.img", "maindragn.txd"),
    join(cwd, "data", "models", "gta3.img", "ind_maintglas.dff"),
    colFragmentPath(cwd, "ammunation-barricades"),
    join(cwd, "data", "maps", "generic.IDE"),
    join(cwd, "data", "maps", "industne", "INDUSTNE.IPL"),
    join(cwd, "data", "maps", "comnbtm", "comNbtm.ipl"),
  ];
  const ammuHash = await sha256(await Deno.readFile(ammuScript));
  if (
    forceArg ||
    rebuiltSpeedSigns ||
    !(await allExist(ammuOutputs)) ||
    hashCache[ammuScript] !== ammuHash
  ) {
    say.heading("Generating Ammu-Nation barricades & smashed glass assets...");
    await buildAmmunationBarricades(cwd);
    await saveHash(ammuScript, ammuHash);
    say.pass(
      "Generated ammuboards.txd, ammu_planks_ind.dff, ammu_cluster_com.dff, maindragn.txd, ind_maintglas.dff & IPLs",
    );
  }

  const carlistScript = join(cwd, "scripts", "build-carlist-signs.ts");
  const carlistOutputs = [
    join(cwd, "data", "models", "gta3.img", "importexp.txd"),
    join(cwd, "data", "models", "gta3.img", "carlist_com.txd"),
    join(cwd, "data", "models", "gta3.img", "carlist_com.dff"),
    join(cwd, "data", "models", "gta3.img", "carlist_ind.txd"),
    join(cwd, "data", "models", "gta3.img", "carlist_ind.dff"),
    colFragmentPath(cwd, "carlist-signs"),
    join(cwd, "data", "maps", "generic.IDE"),
    join(cwd, "data", "maps", "comnbtm", "comNbtm.ipl"),
    join(cwd, "data", "maps", "industne", "INDUSTNE.IPL"),
  ];
  const carlistHash = await sha256(await Deno.readFile(carlistScript));
  let carlistMissingInMaps = false;
  try {
    const ideTxt = await Deno.readTextFile(join(cwd, "data", "maps", "generic.IDE"));
    const comNbtmTxt = await Deno.readTextFile(join(cwd, "data", "maps", "comnbtm", "comNbtm.ipl"));
    const industNeTxt = await Deno.readTextFile(join(cwd, "data", "maps", "industne", "INDUSTNE.IPL"));
    if (
      !ideTxt.includes("carlist_com") ||
      !ideTxt.includes("carlist_ind") ||
      !comNbtmTxt.includes("carlist_com") ||
      !industNeTxt.includes("carlist_ind")
    ) {
      carlistMissingInMaps = true;
    }
  } catch {
    carlistMissingInMaps = true;
  }
  if (
    forceArg ||
    rebuiltSpeedSigns ||
    rebuiltNorthShoreside ||
    carlistMissingInMaps ||
    !(await allExist(carlistOutputs)) ||
    hashCache[carlistScript] !== carlistHash
  ) {
    say.heading("Generating Import/Export vehicle-list signs (Portland, Staunton & Shoreside)...");
    const res = await buildCarlistSigns(cwd);
    await saveHash(carlistScript, carlistHash);
    say.pass(
      `Generated importexp.txd (${res.importexpBytes} B), carlist_com (${res.carlistComTxdBytes}/${res.carlistComDffBytes} B) & carlist_ind (${res.carlistIndTxdBytes}/${res.carlistIndDffBytes} B)`,
    );
  }

  const antennaScript = join(cwd, "scripts", "build-chinatown-antenna.ts");
  const antennaOutputs = [
    join(cwd, "data", "models", "gta3.img", "wtok_antenna.dff"),
    join(cwd, "data", "models", "gta3.img", "LOD_wtokant.dff"),
    join(cwd, "data", "models", "gta3.img", "wtok_antenna.txd"),
    join(cwd, "data", "maps", "industsw", "industSW.col"),
    join(cwd, "data", "maps", "industsw", "industsw.ide"),
    join(cwd, "data", "maps", "industsw", "industSW.ipl"),
  ];
  const antennaHash = await sha256(await Deno.readFile(antennaScript));
  if (
    forceArg ||
    !(await allExist(antennaOutputs)) ||
    hashCache[antennaScript] !== antennaHash
  ) {
    say.heading("Generating Chinatown WTOK rooftop antenna & map assets...");
    await buildChinatownAntenna(cwd);
    await saveHash(antennaScript, antennaHash);
    say.pass(
      "Generated wtok_antenna.dff, LOD_wtokant.dff, wtok_antenna.txd, industSW.col, industsw.ide & industSW.ipl",
    );
  }

  const charredScript = join(cwd, "scripts", "build-charred-chinatown.ts");
  const charredOutputs = [
    join(cwd, "data", "models", "gta3.img", "china2chr.txd"),
    join(cwd, "data", "models", "gta3.img", "fishm_chr.txd"),
    join(cwd, "data", "models", "gta3.img", "chn_awning_chr.dff"),
    join(cwd, "data", "models", "gta3.img", "fishstall3_chr.dff"),
    join(cwd, "data", "models", "gta3.img", "fishstall4_chr.dff"),
    join(cwd, "data", "models", "gta3.img", "fishstall4_des.dff"),
    join(cwd, "data", "models", "coll", "indust.col"),
    colFragmentPath(cwd, "charred-chinatown"),
    join(cwd, "data", "maps", "industsw", "industsw.ide"),
    join(cwd, "data", "maps", "generic.IDE"),
  ];
  const charredHash = await sha256(await Deno.readFile(charredScript));
  if (
    forceArg ||
    rebuiltSpeedSigns ||
    !(await allExist(charredOutputs)) ||
    hashCache[charredScript] !== charredHash
  ) {
    say.heading("Generating post-Ashes charred Chinatown Square assets...");
    await buildCharredChinatown(cwd);
    await saveHash(charredScript, charredHash);
    say.pass(
      "Generated china2chr.txd, fishm_chr.txd, chn_awning_chr/fishstall*_chr/des.dff, COLs & IDEs",
    );
  }

  const hepburnRoadScript = join(cwd, "scripts", "build-hepburn-dirt-road.ts");
  const hepburnRoadOutputs = [
    join(cwd, "data", "models", "gta3.img", "ind_land149.dff"),
    join(cwd, "data", "models", "gta3.img", "ind_land052.dff"),
    join(cwd, "data", "models", "gta3.img", "ind_customroad118.dff"),
    join(cwd, "data", "models", "gta3.img", "treepatchindnew.dff"),
    join(cwd, "data", "models", "gta3.img", "LODepatchindnew.dff"),
    join(cwd, "data", "models", "gta3.img", "treepatch2.dff"),
    join(cwd, "data", "models", "gta3.img", "LODepatch2.dff"),
    join(cwd, "data", "maps", "industnw", "industNW.col"),
    join(cwd, "data", "maps", "indroads", "indroads.col"),
  ];
  const hepburnRoadHash = await sha256(await Deno.readFile(hepburnRoadScript));
  if (
    forceArg ||
    !(await allExist(hepburnRoadOutputs)) ||
    hashCache[hepburnRoadScript] !== hepburnRoadHash
  ) {
    say.heading(
      "Generating Hepburn Heights dirt road geometry & collision assets...",
    );
    const { northTris, southTris, roadLength } =
      await buildHepburnDirtRoad(cwd);
    await saveHash(hepburnRoadScript, hepburnRoadHash);
    say.pass(
      `Generated Hepburn Heights dirt road (${roadLength.toFixed(1)}m, ${northTris + southTris} road/bank tris, 7 DFFs, industNW.col & indroads.col)`,
    );
  }

  const lighthousePathScript = join(cwd, "scripts", "build-lighthouse-path.ts");
  const lighthousePathOutputs = [
    join(cwd, "data", "models", "gta3.img", "ind_land131.dff"),
    join(cwd, "data", "models", "gta3.img", "LOD_land131.dff"),
    join(cwd, "data", "maps", "INDUSTNE", "INDUSTNE.col"),
  ];
  const lighthousePathHash = await sha256(
    await Deno.readFile(lighthousePathScript),
  );
  if (
    forceArg ||
    !(await allExist(lighthousePathOutputs)) ||
    hashCache[lighthousePathScript] !== lighthousePathHash
  ) {
    say.heading(
      "Generating Portland Lighthouse island path & collision assets...",
    );
    const { hiTris, lodTris, colTris } = await buildLighthousePath(cwd);
    await saveHash(lighthousePathScript, lighthousePathHash);
    say.pass(
      `Generated lighthouse path (+${hiTris} hiTris, +${lodTris} lodTris, +${colTris} COL faces in ind_land131.dff, LOD_land131.dff & INDUSTNE.col)`,
    );
  }
}

// Ensure Beretta 92FS Inox assets (MISC.TXD & WEAPONS.DFF) are current before Step 19
const berettaScript = join(cwd, "scripts", "build-beretta-92fs.ts");
const miscTxdOut = join(cwd, "data", "models", "MISC.TXD");
const weaponsDffOut = join(cwd, "data", "models", "Generic", "WEAPONS.DFF");
if (shouldRun(19, "models")) {
  const berettaHash = await sha256(await Deno.readFile(berettaScript));
  if (
    forceArg ||
    !(await allExist([miscTxdOut, weaponsDffOut])) ||
    hashCache[berettaScript] !== berettaHash
  ) {
    say.heading(
      "Generating Beretta 92FS Inox model (WEAPONS.DFF) & MISC.TXD...",
    );
    await buildBeretta92Fs(cwd);
    await saveHash(berettaScript, berettaHash);
    say.pass(
      "Generated data/models/Generic/WEAPONS.DFF & data/models/MISC.TXD",
    );
  }
}

// Step 17: Custom Map Overrides (IPL/IDE/COL)
if (shouldRun(17, "map")) {
  const mapsSrcDir = join(cwd, "data", "maps");

  // After every generator, so a rebuilt IPL gets the mapper's changes again
  const gta3Dir = Deno.env.get("GTA3");
  if (!gta3Dir) throw new Error("GTA3 is not set in .env");
  const annotated = await applyAnnotations({
    annotationsPath: join(cwd, "tools", "mapper", "annotations.json"),
    mapsDir: mapsSrcDir,
    gameMapsDir: join(gta3Dir, "data", "maps"),
  });
  for (const file of annotated.written) {
    say.done(`  Applied mapper changes to data/maps/${file}`);
  }
  for (const id of annotated.resolved) say.done(`  Resolved annotation ${id}`);
  for (const warning of annotated.warnings) {
    console.warn(`Annotation not applied: ${warning}`);
  }

  // Last, because generators and the mapper append their placements
  for (const file of await sortIplFiles(mapsSrcDir)) {
    say.done(`  Sorted data/maps/${file} by id`);
  }

  if (await allExist([mapsSrcDir])) {
    say.heading("Step 17 (map): Packaging custom map overrides...");
    await copyFollowingSymlinks(
      mapsSrcDir,
      join(modStagingDir, "data", "maps"),
    );
    say.done(`  Packaged modloader/${modName}/data/maps`);
  }
}

// Step 18: Custom Vehicle/Data Overrides (handling.cfg, default.ide, carcols.dat, object.dat, GTA3.ZON, MAP.ZON)
if (shouldRun(18, "handling")) {
  const dataOverrides = [
    "handling.cfg",
    "default.ide",
    "carcols.dat",
    "object.dat",
    "GTA3.ZON",
    "MAP.ZON",
    "gta.dat",
  ];
  const existingOverrides: string[] = [];
  for (const fileName of dataOverrides) {
    if (await allExist([join(cwd, "data", fileName)])) {
      existingOverrides.push(fileName);
    }
  }
  if (existingOverrides.length > 0) {
    say.heading("Step 18 (handling): Packaging custom data overrides...");
    const dataStagingDir = join(modStagingDir, "data");
    await ensureDir(dataStagingDir);
    for (const fileName of existingOverrides) {
      await Deno.copyFile(
        join(cwd, "data", fileName),
        join(dataStagingDir, fileName),
      );
      say.done(`  Packaged modloader/${modName}/data/${fileName}`);
    }
  }
}

// data/models/coll/*.col are build artifacts. Run any collision generator whose fragment is
// missing (the castle builders have no other step, so also on script change), then assemble them.
{
  // The castle builders also place their models in the map when run by hand; the build wants only collision.
  /**
   * @remarks Generators never read the assembled archives, so their run order does not affect collision.
   * A partial build (`--step`, `--only`) still runs any generator whose fragment is missing.
   */
  const writeCastleFragment = async (name: string, built: ReturnType<typeof buildCastleRoomAssets>) => {
    const col = (await built).find((a) => a.filename.endsWith(".col"))!;
    await writeColFragment(cwd, name, parseColArchive(col.bytes).map((e) => e.bytes));
  };
  const colBuilders: Record<(typeof COL_FRAGMENTS)[number], () => Promise<unknown>> = {
    "ammunation-barricades": () => buildAmmunationBarricades(cwd),
    "asylum-castle": () => writeCastleFragment("asylum-castle", buildAsylumCastleAssets({})),
    "carlist-signs": () => buildCarlistSigns(cwd),
    "cedar-garage-door": () => buildCedarGarageDoor(cwd),
    "charred-chinatown": () => buildCharredChinatown(cwd),
    "cliff-access": () => buildCliffAccess(cwd),
    "clothes-pickup": () => buildClothesPickupAssets(cwd),
    "eventide-castle": () => writeCastleFragment("eventide-castle", buildCastleRoomAssets({})),
    "graffiti-assets": () => buildGraffitiAssets(cwd),
    "north-shoreside": () => buildNorthShoreside(cwd),
    "picnic-stairs": () => buildPicnicStairs(cwd),
    "savecd-assets": () => buildSaveCdAssets(cwd),
    "speed-signs": () => buildSpeedSigns(cwd),
  };
  for (const name of COL_FRAGMENTS) {
    const script = join(cwd, "scripts", `build-${name}.ts`);
    const hash = await sha256(await Deno.readFile(script));
    const isCastle = name === "eventide-castle" || name === "asylum-castle";
    if (
      !(await allExist([colFragmentPath(cwd, name)])) ||
      (isCastle && (forceArg || hashCache[script] !== hash))
    ) {
      say.heading(`Generating ${name} collision fragment...`);
      await colBuilders[name]();
      if (isCastle) await saveHash(script, hash);
    }
  }
  const gta3Dir = Deno.env.get("GTA3");
  if (!gta3Dir) {
    say.error("GTA3 is not set in .env; cannot assemble the COL archives");
    Deno.exit(1);
  }
  for (const archive of Object.keys(COL_ARCHIVES) as ColArchive[]) {
    const entryCount = await assembleColArchive(cwd, gta3Dir, archive);
    say.pass(`Assembled data/models/coll/${archive}.col (${entryCount} entries)`);
  }
}

// Step 19: Custom Models, Ped Skin TXDs & Collision Archives (models/gta3.img, models/coll, models/Generic, models/hud.txd, models/MISC.TXD & models/frontend.txd)
if (shouldRun(19, "models")) {
  const modelsSrcRoot = join(cwd, "data", "models", "src");
  const modelsImgDir = join(cwd, "data", "models", "gta3.img");
  const modelsCollDir = join(cwd, "data", "models", "coll");

  const horticGenScript = join(cwd, "scripts", "build-hortic-skin.ts");
  const horticDffOut = join(modelsImgDir, "ray.dff");
  const horticHeadPng = join(modelsSrcRoot, "ray", "ray128.png");
  const horticBodyPng = join(modelsSrcRoot, "ray", "ray256.png");
  const horticHash = await sha256(await Deno.readFile(horticGenScript));
  let step20HeadingPrinted = false;
  if (
    forceArg ||
    !(await allExist([horticDffOut, horticHeadPng, horticBodyPng])) ||
    hashCache[horticDffOut] !== horticHash
  ) {
    say.heading("Step 19 (models): Building & packaging model overrides...");
    step20HeadingPrinted = true;
    const { dffBytes } = await buildHorticSkin(cwd);
    await saveHash(horticDffOut, horticHash);
    say.pass(`Built Hortic (ray.dff ${dffBytes}B, ray128.png, ray256.png)`);
  }

  const ignatiusGenScript = join(cwd, "scripts", "build-ignatius-skin.ts");
  const ignatiusHeadPng = join(modelsSrcRoot, "iggy", "miguel128.png");
  const ignatiusBodyPng = join(modelsSrcRoot, "iggy", "miguel256.png");
  const ignatiusHash = await sha256(await Deno.readFile(ignatiusGenScript));
  if (
    forceArg ||
    !(await allExist([ignatiusHeadPng, ignatiusBodyPng])) ||
    hashCache[ignatiusHeadPng] !== ignatiusHash
  ) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Building & packaging model overrides...");
      step20HeadingPrinted = true;
    }
    await buildIgnatiusSkin(cwd);
    await saveHash(ignatiusHeadPng, ignatiusHash);
    say.pass("Built Father Ignatius textures (miguel128.png, miguel256.png)");
  }

  const pentorGenScript = join(cwd, "scripts", "build-pentor-skin.ts");
  const pentorDffOut = join(modelsImgDir, "luigi.dff");
  const pentorHash = await sha256(await Deno.readFile(pentorGenScript));
  if (
    forceArg ||
    !(await allExist([pentorDffOut])) ||
    hashCache[pentorDffOut] !== pentorHash
  ) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Building & packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const { dffBytes } = await buildPentorSkin(cwd);
    await saveHash(pentorDffOut, pentorHash);
    say.pass(`Patched Pentor coat clearance (luigi.dff ${dffBytes}B)`);
  }

  const reinhardtGenScript = join(cwd, "scripts", "build-reinhardt-skin.ts");
  const reinhardtDffOut = join(modelsImgDir, "gang05.dff");
  const reinhardtPngOut = join(modelsSrcRoot, "gang05", "chico.png");
  const reinhardtHash = await sha256(await Deno.readFile(reinhardtGenScript));
  if (
    forceArg ||
    !(await allExist([reinhardtDffOut, reinhardtPngOut])) ||
    hashCache[reinhardtDffOut] !== reinhardtHash
  ) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Building & packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const { dffBytes, height } = await buildReinhardtSkin(cwd);
    await saveHash(reinhardtDffOut, reinhardtHash);
    say.pass(
      `Built Reinhardt (gang05.dff ${dffBytes}B, h=${height.toFixed(2)}m, chico.png)`,
    );
  }

  const marieGenScript = join(cwd, "scripts", "build-marie-skin.ts");
  const marieDffOut = join(modelsImgDir, "misty.dff");
  const marieHeadPngOut = join(modelsSrcRoot, "misty", "misty128.png");
  const marieBodyPngOut = join(modelsSrcRoot, "misty", "pros_xmisty.png");
  const marieHash = await sha256(await Deno.readFile(marieGenScript));
  if (
    forceArg ||
    !(await allExist([marieDffOut, marieHeadPngOut, marieBodyPngOut])) ||
    hashCache[marieDffOut] !== marieHash
  ) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Building & packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const { dffBytes, height } = await buildMarieSkin(cwd);
    await saveHash(marieDffOut, marieHash);
    say.pass(
      `Built Marie (misty.dff ${dffBytes}B, h=${height.toFixed(2)}m, misty128.png, pros_xmisty.png)`,
    );
  }

  const preacherGenScript = join(cwd, "scripts", "build-preacher-skins.ts");
  const preacherOutputs = [
    join(modelsImgDir, "priest.dff"),
    join(modelsSrcRoot, "priest", "priest128.png"),
    join(modelsSrcRoot, "priest", "priest256.png"),
    join(modelsImgDir, "nun1.dff"),
    join(modelsSrcRoot, "nun1", "nun1_128.png"),
    join(modelsSrcRoot, "nun1", "nun1_256.png"),
    join(modelsImgDir, "nun2.dff"),
    join(modelsSrcRoot, "nun2", "nun2_128.png"),
    join(modelsSrcRoot, "nun2", "nun2_256.png"),
  ];
  const preacherHash = await sha256(await Deno.readFile(preacherGenScript));
  if (
    forceArg ||
    !(await allExist(preacherOutputs)) ||
    hashCache[preacherOutputs[0]] !== preacherHash
  ) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Building & packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const { priestDffBytes, nun1DffBytes, nun2DffBytes } =
      await buildPreacherSkins(cwd);
    await saveHash(preacherOutputs[0], preacherHash);
    say.pass(
      `Built Preachers (priest.dff ${priestDffBytes}B, nun1.dff ${nun1DffBytes}B, nun2.dff ${nun2DffBytes}B)`,
    );
  }

  const hudGenScript = join(cwd, "scripts", "build-hud-txd.ts");
  const hudTxdOut = join(cwd, "data", "models", "hud.txd");
  const hudHash = await sha256(await Deno.readFile(hudGenScript));
  if (
    forceArg ||
    !(await allExist([hudTxdOut])) ||
    hashCache[hudTxdOut] !== hudHash
  ) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Building & packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const { bytes } = await buildHudTxd(cwd);
    await saveHash(hudTxdOut, hudHash);
    say.pass(`Built hud.txd (${bytes}B, Hortic radar H + Beretta pistol HUD)`);
  }

  const wkwsScript = join(cwd, "scripts", "build-wkws-assets.ts");
  const wkwsAssetInputs = [
    wkwsScript,
    join(cwd, "plugins", "Radio", "assets", "wkws_studio_sign_raw.jpg"),
    join(cwd, "plugins", "Radio", "assets", "wkws_menu_icon_raw.jpg"),
    join(cwd, "plugins", "Radio", "assets", "wkws_billboard_placeholder.png"),
  ];
  const frontendTxdOut = join(cwd, "data", "models", "frontend.txd");
  const wkwsOutputs = [
    frontendTxdOut,
    join(modelsImgDir, "indradio.txd"),
    ...WKWS_BILLBOARD_TXDS.map((name) => join(modelsImgDir, name)),
  ];
  const wkwsHash = await sha256(
    (
      await Promise.all(
        wkwsAssetInputs.map(
          async (p) => `${p}\n${await sha256(await Deno.readFile(p))}`,
        ),
      )
    ).join("\n"),
  );
  if (
    forceArg ||
    !(await allExist(wkwsOutputs)) ||
    hashCache[wkwsScript] !== wkwsHash
  ) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Building & packaging model overrides...");
      step20HeadingPrinted = true;
    }
    await buildWkwsAssets(cwd);
    await saveHash(wkwsScript, wkwsHash);
    say.pass(
      "Built WKWS 94.8 signage & menu logo TXDs (frontend.txd, indradio.txd, 6 billboard TXDs)",
    );
  }

  const srcModelDirs: string[] = [];
  try {
    for await (const entry of Deno.readDir(modelsSrcRoot)) {
      if (entry.isDirectory) srcModelDirs.push(entry.name);
    }
  } catch {
    // No data/models/src directory yet
  }
  srcModelDirs.sort((a, b) => a.localeCompare(b));

  if (srcModelDirs.length > 0) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Building & packaging model overrides...");
      step20HeadingPrinted = true;
    }
    await ensureDir(modelsImgDir);
    for (const modelName of srcModelDirs) {
      const pngDir = join(modelsSrcRoot, modelName);
      const txdOut = join(modelsImgDir, `${modelName}.txd`);
      const pngNames: string[] = [];
      for await (const entry of Deno.readDir(pngDir)) {
        if (entry.isFile && extname(entry.name).toLowerCase() === ".png") {
          pngNames.push(entry.name);
        }
      }
      pngNames.sort((a, b) => a.localeCompare(b));
      if (pngNames.length === 0) continue;

      const hashes: string[] = [];
      for (const pngName of pngNames) {
        hashes.push(
          `${pngName}:${await sha256(await Deno.readFile(join(pngDir, pngName)))}`,
        );
      }
      const combinedHash = await sha256(hashes.join("\n"));
      if (
        forceArg ||
        !(await allExist([txdOut])) ||
        hashCache[txdOut] !== combinedHash
      ) {
        const texNames = await buildTxdFromPngDir(pngDir, txdOut, true);
        await saveHash(txdOut, combinedHash);
        say.pass(`Built ${modelName}.txd (${texNames.join(", ")})`);
      } else {
        say.skip(`  Up to date: ${modelName}.txd`);
      }
    }
  }

  const imgFiles: string[] = [];
  try {
    for await (const entry of Deno.readDir(modelsImgDir)) {
      if (entry.isFile) imgFiles.push(entry.name);
    }
  } catch {
    // No data/models/gta3.img overrides yet
  }
  imgFiles.sort((a, b) => a.localeCompare(b));

  if (imgFiles.length > 0) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const srcTunnelSet = new Set<string>(
      [...TUNNEL_DFFS, ...HILL_TUNNEL_DFFS].map((f) => f.toLowerCase()),
    );
    const imgStagingDir = join(modStagingDir, "models", "gta3.img");
    await ensureDir(imgStagingDir);
    for (const fileName of imgFiles) {
      if (srcTunnelSet.has(fileName.toLowerCase())) continue;
      const ext = extname(fileName).toLowerCase().slice(1);
      const modelName = basename(fileName, extname(fileName));
      if (
        (ext === "dff" || ext === "txd" || ext === "col") &&
        !shouldPackageAsset(modelName, ext as ModelAsset)
      ) {
        say.skip(`  Skipped asset: ${fileName}`);
        continue;
      }
      await Deno.copyFile(
        join(modelsImgDir, fileName),
        join(imgStagingDir, fileName),
      );
      say.done(`  Packaged modloader/${modName}/models/gta3.img/${fileName}`);
    }
  }

  const srcTunnelDir = join(cwd, "src", "models", "North Shoreside");
  const srcTunnelFiles: string[] = [];
  for (const fileName of [...TUNNEL_DFFS, ...HILL_TUNNEL_DFFS]) {
    if (await allExist([join(srcTunnelDir, fileName)])) {
      srcTunnelFiles.push(fileName);
    }
  }
  if (srcTunnelFiles.length > 0) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const imgStagingDir = join(modStagingDir, "models", "gta3.img");
    await ensureDir(imgStagingDir);
    for (const fileName of srcTunnelFiles) {
      const modelName = basename(fileName, extname(fileName));
      if (!shouldPackageAsset(modelName, "dff")) {
        say.skip(`  Skipped asset: ${fileName}`);
        continue;
      }
      await Deno.copyFile(
        join(srcTunnelDir, fileName),
        join(imgStagingDir, fileName),
      );
      say.done(`  Packaged modloader/${modName}/models/gta3.img/${fileName}`);
    }
  }

  const collFiles: string[] = [];
  try {
    for await (const entry of Deno.readDir(modelsCollDir)) {
      if (entry.isFile) collFiles.push(entry.name);
    }
  } catch {
    // No data/models/coll overrides yet
  }
  collFiles.sort((a, b) => a.localeCompare(b));

  if (collFiles.length > 0) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const collStagingDir = join(modStagingDir, "models", "coll");
    await ensureDir(collStagingDir);
    for (const fileName of collFiles) {
      const ext = extname(fileName).toLowerCase().slice(1);
      const modelName = basename(fileName, extname(fileName));
      if (ext === "col" && !shouldPackageAsset(modelName, "col")) {
        say.skip(`  Skipped asset: ${fileName}`);
        continue;
      }
      await Deno.copyFile(
        join(modelsCollDir, fileName),
        join(collStagingDir, fileName),
      );
      say.done(`  Packaged modloader/${modName}/models/coll/${fileName}`);
    }
  }

  const modelsTxdImgDir = join(cwd, "data", "models", "txd.img");
  const txdImgFiles: string[] = [];
  try {
    for await (const entry of Deno.readDir(modelsTxdImgDir)) {
      if (entry.isFile) txdImgFiles.push(entry.name);
    }
  } catch {
    // No data/models/txd.img overrides yet
  }
  txdImgFiles.sort((a, b) => a.localeCompare(b));

  if (txdImgFiles.length > 0) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const txdImgStagingDir = join(modStagingDir, "models", "txd.img");
    await ensureDir(txdImgStagingDir);
    for (const fileName of txdImgFiles) {
      const ext = extname(fileName).toLowerCase().slice(1);
      const modelName = basename(fileName, extname(fileName));
      if (ext === "txd" && !shouldPackageAsset(modelName, "txd")) {
        say.skip(`  Skipped asset: ${fileName}`);
        continue;
      }
      await Deno.copyFile(
        join(modelsTxdImgDir, fileName),
        join(txdImgStagingDir, fileName),
      );
      say.done(`  Packaged modloader/${modName}/models/txd.img/${fileName}`);
    }
  }

  if ((await allExist([hudTxdOut])) && shouldPackageAsset("hud", "txd")) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const modelsStagingDir = join(modStagingDir, "models");
    await ensureDir(modelsStagingDir);
    await Deno.copyFile(hudTxdOut, join(modelsStagingDir, "hud.txd"));
    say.done(`  Packaged modloader/${modName}/models/hud.txd`);
  } else if (await allExist([hudTxdOut])) {
    say.skip("  Skipped asset: hud.txd");
  }

  if ((await allExist([miscTxdOut])) && shouldPackageAsset("misc", "txd")) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const modelsStagingDir = join(modStagingDir, "models");
    await ensureDir(modelsStagingDir);
    await Deno.copyFile(miscTxdOut, join(modelsStagingDir, "MISC.TXD"));
    say.done(`  Packaged modloader/${modName}/models/MISC.TXD`);
  } else if (await allExist([miscTxdOut])) {
    say.skip("  Skipped asset: MISC.TXD");
  }

  if (
    (await allExist([weaponsDffOut])) &&
    shouldPackageAsset("weapons", "dff")
  ) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const genericStagingDir = join(modStagingDir, "models", "Generic");
    await ensureDir(genericStagingDir);
    await Deno.copyFile(weaponsDffOut, join(genericStagingDir, "WEAPONS.DFF"));
    say.done(`  Packaged modloader/${modName}/models/Generic/WEAPONS.DFF`);
  } else if (await allExist([weaponsDffOut])) {
    say.skip("  Skipped asset: WEAPONS.DFF");
  }

  if (
    (await allExist([frontendTxdOut])) &&
    shouldPackageAsset("frontend", "txd")
  ) {
    if (!step20HeadingPrinted) {
      say.heading("Step 19 (models): Packaging model overrides...");
      step20HeadingPrinted = true;
    }
    const modelsStagingDir = join(modStagingDir, "models");
    await ensureDir(modelsStagingDir);
    await Deno.copyFile(frontendTxdOut, join(modelsStagingDir, "frontend.txd"));
    say.done(`  Packaged modloader/${modName}/models/frontend.txd`);
  } else if (await allExist([frontendTxdOut])) {
    say.skip("  Skipped asset: frontend.txd");
  }
}

// Step 20: ParamedicCash ASI Plugin
if (shouldRun(20, "paramediccash")) {
  say.heading("Step 20 (paramediccash): Compiling ParamedicCash.asi...");
  const asiInput = join(cwd, "plugins", "ParamedicCash", "ParamedicCash.cpp");
  const asiOutput = join(cwd, "plugins", "ParamedicCash", "ParamedicCash.asi");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
}

// Step 21: TrafficLaw ASI Plugin
if (shouldRun(21, "trafficlaw")) {
  say.heading("Step 21 (trafficlaw): Compiling TrafficLaw.asi...");
  const asiInput = join(cwd, "plugins", "TrafficLaw", "TrafficLaw.cpp");
  const asiOutput = join(cwd, "plugins", "TrafficLaw", "TrafficLaw.asi");
  const iniInput = join(cwd, "plugins", "TrafficLaw", "TrafficLaw.ini");
  const speedoApiHeader = join(cwd, "plugins", "common", "SpeedLimitApi.h");
  await compileAsiIfChanged(
    asiInput,
    asiOutput,
    join(stagingDir, "obj"),
    ["user32.lib"],
    [speedoApiHeader],
  );

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  await Deno.copyFile(iniInput, join(modStagingDir, basename(iniInput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(iniInput)}`);
}

// Step 22: ShortRangeBlips ASI Plugin & Custom Blip TXDs
if (shouldRun(22, "shortrangeblips")) {
  say.heading(
    "Step 22 (shortrangeblips): Compiling ShortRangeBlips.asi & Custom Blip TXDs...",
  );
  const asiInput = join(
    cwd,
    "plugins",
    "ShortRangeBlips",
    "ShortRangeBlips.cpp",
  );
  const asiOutput = join(
    cwd,
    "plugins",
    "ShortRangeBlips",
    "ShortRangeBlips.asi",
  );
  const iniInput = join(
    cwd,
    "plugins",
    "ShortRangeBlips",
    "ShortRangeBlips.ini",
  );
  const busGenScript = join(cwd, "scripts", "build-bus-blip-txd.ts");
  const busPngOutput = join(cwd, "plugins", "ShortRangeBlips", "busblip64.png");
  const busTxdOutput = join(
    cwd,
    "plugins",
    "ShortRangeBlips",
    "eventide_busblip.txd",
  );
  const busHash = await sha256(await Deno.readFile(busGenScript));
  if (
    forceArg ||
    !(await allExist([busPngOutput, busTxdOutput])) ||
    hashCache[busTxdOutput] !== busHash
  ) {
    await buildBusBlipTxd(busPngOutput, busTxdOutput);
    await saveHash(busTxdOutput, busHash);
    say.pass("Generated busblip64.png & eventide_busblip.txd");
  } else {
    say.skip("  Up to date: eventide_busblip.txd");
  }

  const noodleGenScript = join(cwd, "scripts", "build-noodle-blip-txd.ts");
  const noodlePngOutput = join(
    cwd,
    "plugins",
    "ShortRangeBlips",
    "noodleblip64.png",
  );
  const noodleTxdOutput = join(
    cwd,
    "plugins",
    "ShortRangeBlips",
    "eventide_noodleblip.txd",
  );
  const noodleHash = await sha256(await Deno.readFile(noodleGenScript));
  if (
    forceArg ||
    !(await allExist([noodlePngOutput, noodleTxdOutput])) ||
    hashCache[noodleTxdOutput] !== noodleHash
  ) {
    await buildNoodleBlipTxd(noodlePngOutput, noodleTxdOutput);
    await saveHash(noodleTxdOutput, noodleHash);
    say.pass("Generated noodleblip64.png & eventide_noodleblip.txd");
  } else {
    say.skip("  Up to date: eventide_noodleblip.txd");
  }

  const graffitiGenScript = join(cwd, "scripts", "build-graffiti-blip-txd.ts");
  const graffitiPngOutput = join(
    cwd,
    "plugins",
    "ShortRangeBlips",
    "graffitiblip64.png",
  );
  const graffitiTxdOutput = join(
    cwd,
    "plugins",
    "ShortRangeBlips",
    "eventide_graffitiblip.txd",
  );
  const graffitiHash = await sha256(await Deno.readFile(graffitiGenScript));
  if (
    forceArg ||
    !(await allExist([graffitiPngOutput, graffitiTxdOutput])) ||
    hashCache[graffitiTxdOutput] !== graffitiHash
  ) {
    await buildGraffitiBlipTxd(graffitiPngOutput, graffitiTxdOutput);
    await saveHash(graffitiTxdOutput, graffitiHash);
    say.pass("Generated graffitiblip64.png & eventide_graffitiblip.txd");
  } else {
    say.skip("  Up to date: eventide_graffitiblip.txd");
  }

  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  await Deno.copyFile(iniInput, join(modStagingDir, basename(iniInput)));
  await Deno.copyFile(
    busTxdOutput,
    join(modStagingDir, basename(busTxdOutput)),
  );
  await Deno.copyFile(
    noodleTxdOutput,
    join(modStagingDir, basename(noodleTxdOutput)),
  );
  await Deno.copyFile(
    graffitiTxdOutput,
    join(modStagingDir, basename(graffitiTxdOutput)),
  );
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(iniInput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(busTxdOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(noodleTxdOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(graffitiTxdOutput)}`);
}

// Step 23: BatMove ASI Plugin
if (shouldRun(23, "batmove")) {
  say.heading("Step 23 (batmove): Compiling BatMove.asi...");
  const asiInput = join(cwd, "plugins", "BatMove", "BatMove.cpp");
  const asiOutput = join(cwd, "plugins", "BatMove", "BatMove.asi");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
}

// Step 24: BusTransit ASI Plugin
if (shouldRun(24, "bustransit")) {
  say.heading("Step 24 (bustransit): Compiling BusTransit.asi...");
  const asiInput = join(cwd, "plugins", "BusTransit", "BusTransit.cpp");
  const asiOutput = join(cwd, "plugins", "BusTransit", "BusTransit.asi");
  const iniInput = join(cwd, "plugins", "BusTransit", "BusTransit.ini");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  await Deno.copyFile(iniInput, join(modStagingDir, basename(iniInput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(iniInput)}`);
}

// Step 25: GarageDoorFix ASI Plugin
if (shouldRun(25, "garagedoorfix")) {
  say.heading("Step 25 (garagedoorfix): Compiling GarageDoorFix.asi...");
  const asiInput = join(cwd, "plugins", "GarageDoorFix", "GarageDoorFix.cpp");
  const asiOutput = join(cwd, "plugins", "GarageDoorFix", "GarageDoorFix.asi");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
}

// Step 26: PlayerSkinFix ASI Plugin
if (shouldRun(26, "playerskinfix")) {
  say.heading("Step 26 (playerskinfix): Compiling PlayerSkinFix.asi...");
  const asiInput = join(cwd, "plugins", "PlayerSkinFix", "PlayerSkinFix.cpp");
  const asiOutput = join(cwd, "plugins", "PlayerSkinFix", "PlayerSkinFix.asi");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
}

// Step 27: SeasonalWeather ASI Plugin & eventide_seasons.txd
if (shouldRun(27, "seasonalweather")) {
  say.heading("Step 27 (seasonalweather): Compiling SeasonalWeather.asi & eventide_seasons.txd...");
  const asiInput = join(cwd, "plugins", "SeasonalWeather", "SeasonalWeather.cpp");
  const asiOutput = join(cwd, "plugins", "SeasonalWeather", "SeasonalWeather.asi");
  const txdOutput = join(cwd, "plugins", "SeasonalWeather", "eventide_seasons.txd");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));
  await buildSeasonsTxd(txdOutput);

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
  await Deno.copyFile(txdOutput, join(modStagingDir, basename(txdOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(txdOutput)}`);
}

// Step 28: FlyableHeli ASI Plugin
if (shouldRun(28, "flyableheli")) {
  say.heading("Step 28 (flyableheli): Compiling FlyableHeli.asi...");
  const asiInput = join(cwd, "plugins", "FlyableHeli", "FlyableHeli.cpp");
  const asiOutput = join(cwd, "plugins", "FlyableHeli", "FlyableHeli.asi");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
}

// Step 29: Graffiti ASI Plugin
if (shouldRun(29, "graffiti_asi")) {
  say.heading("Step 29 (graffiti_asi): Compiling Graffiti.asi...");
  const asiInput = join(cwd, "plugins", "Graffiti", "Graffiti.cpp");
  const asiOutput = join(cwd, "plugins", "Graffiti", "Graffiti.asi");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
}

// Step 30: ClockSpeed ASI Plugin
if (shouldRun(30, "clockspeed")) {
  say.heading("Step 30 (clockspeed): Compiling ClockSpeed.asi...");
  const asiInput = join(cwd, "plugins", "ClockSpeed", "ClockSpeed.cpp");
  const asiOutput = join(cwd, "plugins", "ClockSpeed", "ClockSpeed.asi");
  const iniInput = join(cwd, "plugins", "ClockSpeed", "ClockSpeed.ini");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  await Deno.copyFile(iniInput, join(modStagingDir, basename(iniInput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(iniInput)}`);
}

// Step 31: PistolDriveBy ASI Plugin
if (shouldRun(31, "pistoldriveby")) {
  say.heading("Step 31 (pistoldriveby): Compiling PistolDriveBy.asi...");
  const asiInput = join(cwd, "plugins", "PistolDriveBy", "PistolDriveBy.cpp");
  const asiOutput = join(cwd, "plugins", "PistolDriveBy", "PistolDriveBy.asi");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
}

// Step 32: Speedometer ASI Plugin & eventide_speedo.txd
if (shouldRun(32, "speedometer")) {
  say.heading("Step 33 (speedometer): Compiling Speedometer.asi & eventide_speedo.txd...");
  const asiInput = join(cwd, "plugins", "Speedometer", "Speedometer.cpp");
  const asiOutput = join(cwd, "plugins", "Speedometer", "Speedometer.asi");
  const speedoMathHeader = join(cwd, "plugins", "Speedometer", "SpeedometerMath.hpp");
  const speedoApiHeader = join(cwd, "plugins", "common", "SpeedLimitApi.h");
  const txdGenScript = join(cwd, "scripts", "build-speedometer-txd.ts");
  const signGenScript = join(cwd, "scripts", "build-speed-signs.ts");
  const txdOutput = join(cwd, "plugins", "Speedometer", "eventide_speedo.txd");
  const txdHash = await sha256(
    `${await Deno.readTextFile(txdGenScript)}\n${await Deno.readTextFile(signGenScript)}`,
  );
  if (
    forceArg ||
    !(await allExist([txdOutput])) ||
    hashCache[txdOutput] !== txdHash
  ) {
    await buildSpeedometerTxd(txdOutput);
    await saveHash(txdOutput, txdHash);
    say.pass("Generated eventide_speedo.txd");
  } else {
    say.skip("  Up to date: eventide_speedo.txd");
  }

  await compileAsiIfChanged(
    asiInput,
    asiOutput,
    join(stagingDir, "obj"),
    ["user32.lib"],
    [speedoMathHeader, speedoApiHeader],
    Deno.env.get("SPEED_LIMIT_HUD")?.toLowerCase() === "true"
      ? ["EVENTIDE_SPEED_LIMIT_HUD=1"]
      : [],
  );

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  await Deno.copyFile(txdOutput, join(modStagingDir, basename(txdOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(txdOutput)}`);
}

// Step 33: CarSigns ASI Plugin (dynamic red-ink strikethroughs on Import/Export signs)
if (shouldRun(33, "carsigns")) {
  say.heading("Step 32 (carsigns): Compiling CarSigns.asi...");
  const asiInput = join(cwd, "plugins", "CarSigns", "CarSigns.cpp");
  const asiOutput = join(cwd, "plugins", "CarSigns", "CarSigns.asi");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));

  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
}

// Step 34: Optional In-Game TestHarness ASI Plugin (--test-harness only)
if (testHarnessArg) {
  say.heading("Step 34 (testharness): Compiling TestHarness.asi...");
  const asiInput = join(cwd, "plugins", "TestHarness", "TestHarness.cpp");
  const asiOutput = join(cwd, "plugins", "TestHarness", "TestHarness.asi");
  const iniInput = join(cwd, "plugins", "TestHarness", "TestHarness.ini");
  await compileAsiIfChanged(asiInput, asiOutput, join(stagingDir, "obj"));
  await Deno.copyFile(asiOutput, join(modStagingDir, basename(asiOutput)));
  await Deno.copyFile(iniInput, join(modStagingDir, basename(iniInput)));
  say.done(`  Packaged modloader/${modName}/${basename(asiOutput)}`);
  say.done(`  Packaged modloader/${modName}/${basename(iniInput)}`);
} else {
  // Ensure normal builds never carry over TestHarness from a previous zip
  for (const stale of ["TestHarness.asi", "TestHarness.ini"]) {
    try {
      await Deno.remove(join(modStagingDir, stale));
    } catch {
      // Not present
    }
  }
}

// Clean compiler scratch directory before zipping
try {
  await Deno.remove(join(stagingDir, "obj"), { recursive: true });
} catch {
  // Ignored
}

if (!skipChecks) {
  say.heading("Post-build: Verifying generated assets...");
  await checkIntegrityOrExit(cwd);
}

// Savegame status never fails the build; `run` shows the loud banner and `savegame:accept` moves the baseline.
say.heading("Savegame status (main.scm)...");
const savegameStatus = await currentSavegameStatus(cwd);
if (savegameStatus.kind === "break") {
  say.error("main.scm would break saves from the last playtest drop:");
  for (const reason of savegameStatus.reasons) say.fail(`  ${reason}`);
} else if (savegameStatus.kind === "ok") {
  say.pass("main.scm matches the savegame baseline");
} else {
  for (const reason of savegameStatus.reasons) say.skip(`  ${reason}`);
}

// Packaging archive into dist/Drag-N-Drop.zip
say.heading("Packaging dist/Drag-N-Drop.zip...");
await ensureDir(distDir);
const topLevelEntries: string[] = [];
for await (const entry of Deno.readDir(stagingDir)) {
  topLevelEntries.push(entry.name);
}

if (topLevelEntries.length === 0) {
  say.error("No assets in staging directory to package.");
  Deno.exit(1);
}

const tarCmd = new Deno.Command(tarExe, {
  args: ["-a", "-cf", dragDropZip, "-C", stagingDir, ...topLevelEntries],
});
const { success: tarSuccess, stderr: tarStderr } = await tarCmd.output();
if (!tarSuccess) {
  say.error(
    "Failed to create Drag-N-Drop.zip:",
    new TextDecoder().decode(tarStderr),
  );
  Deno.exit(1);
}

// Clean up staging directory
try {
  await Deno.remove(stagingDir, { recursive: true });
} catch {
  // Ignored
}

say.pass("dist/Drag-N-Drop.zip built");
