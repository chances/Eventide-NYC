/**
 * check-integrity.ts
 *
 * Cross-system static & binary integrity checks for Eventide III:
 * 1. Sanny/CLEO script & FXT token lint (`lintProject` from lint-scripts.ts)
 * 2. `strings.fxt` duplicate-key & `~s~` checks
 * 3. `main.scm` savegame-freeze SHA-256 / byte-size verification
 * 4. `data/maps/*.IDE` & `*.IPL` duplicate-ID and model-name consistency
 * 5. Binary `.col`, `.dff`, `.txd` header & size sanity checks
 * 6. Cross-plugin ASI hook/patch address conflict scanner
 */

import { basename, join, relative } from "@std/path";
import { walk } from "@std/fs/walk";
import { lintProject } from "./lint-scripts.ts";
import { say } from "./log.ts";

export interface IntegrityOptions {
  allowMainScmChange?: boolean;
  checkShoresideSync?: boolean;
}

const BUILD_CACHE_REL = join("dist", ".build-cache.json");

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Verifies `main.scm` SHA-256 against `dist/.build-cache.json` (updates baseline when missing or allowed). */
export async function checkMainScmFreeze(
  root: string,
  allowMainScmChange = false,
): Promise<string[]> {
  const mainPath = join(root, "main.scm");
  let mainBytes: Uint8Array;
  try {
    mainBytes = await Deno.readFile(mainPath);
  } catch {
    return ["main.scm is missing"];
  }

  const cachePath = join(root, BUILD_CACHE_REL);
  let cache: Record<string, string> = {};
  try {
    cache = JSON.parse(await Deno.readTextFile(cachePath));
  } catch {
    // Missing or unreadable cache — initialize below
  }

  const currentHash = await sha256Hex(mainBytes);
  const cachedHash = cache[mainPath];

  if (!cachedHash || allowMainScmChange) {
    if (cachedHash !== currentHash) {
      cache[mainPath] = currentHash;
      await Deno.mkdir(join(root, "dist"), { recursive: true });
      await Deno.writeTextFile(cachePath, JSON.stringify(cache, null, 2));
    }
    return [];
  }

  if (currentHash !== cachedHash) {
    return [
      `main.scm SHA-256 changed (${currentHash.slice(0, 12)}... vs cached ${cachedHash.slice(0, 12)}... in dist/.build-cache.json); pass --allow-main-scm-change if intentional`,
    ];
  }
  return [];
}

/** Parses `data/CLEO/strings.fxt` and returns defined keys + any duplicate/syntax problems. */
export function checkStringsFxt(fxtText: string): {
  keys: Set<string>;
  problems: string[];
} {
  const keys = new Set<string>();
  const problems: string[] = [];
  const lines = fxtText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) continue;
    if (/~s~/i.test(trimmed)) {
      problems.push(`data/CLEO/strings.fxt:${i + 1}: uses \`~s~\` token; GTA III requires \`~w~\``);
    }
    const m = trimmed.match(/^([A-Za-z0-9_]+)\s+/);
    if (m) {
      const key = m[1];
      if (keys.has(key)) {
        problems.push(`data/CLEO/strings.fxt:${i + 1}: duplicate FXT key "${key}"`);
      }
      keys.add(key);
    }
  }
  return { keys, problems };
}

/** Checks binary headers and sizes for `.col`, `.dff`, and `.txd` files. */
export function validateBinaryAsset(
  relPath: string,
  bytes: Uint8Array,
): string[] {
  const problems: string[] = [];
  const ext = relPath.toLowerCase().slice(relPath.lastIndexOf("."));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (ext === ".col") {
    if (bytes.length < 32) {
      problems.push(`${relPath}: COL file too small (${bytes.length} bytes)`);
      return problems;
    }
    let offset = 0;
    let count = 0;
    while (offset + 8 <= bytes.length) {
      const magic = String.fromCharCode(
        bytes[offset],
        bytes[offset + 1],
        bytes[offset + 2],
        bytes[offset + 3],
      );
      if (magic !== "COLL" && magic !== "COL2" && magic !== "COL3") {
        problems.push(
          `${relPath}: invalid COL magic "${magic}" at offset ${offset}`,
        );
        break;
      }
      const size = view.getUint32(offset + 4, true);
      if (size === 0 || offset + 8 + size > bytes.length) {
        problems.push(
          `${relPath}: invalid COL chunk size ${size} at offset ${offset} (file ${bytes.length} bytes)`,
        );
        break;
      }
      if (size > 55000) {
        const nameEnd = bytes.indexOf(0, offset + 8);
        const end = nameEnd >= offset + 8 && nameEnd < offset + 30 ? nameEnd : offset + 30;
        const name = new TextDecoder().decode(bytes.subarray(offset + 8, end));
        problems.push(
          `${relPath}: COL entry "${name}" body size ${size} exceeds GTA III work_buff limit (55000 bytes, 0x00715C28..0x00723300)`,
        );
      }
      offset += 8 + size;
      count++;
    }
    if (count === 0 && problems.length === 0) {
      problems.push(`${relPath}: empty COL archive`);
    }
  } else if (ext === ".txd" || ext === ".dff") {
    if (bytes.length < 12) {
      problems.push(`${relPath}: RenderWare file too small (${bytes.length} bytes)`);
      return problems;
    }
    const chunkType = view.getUint32(0, true);
    const chunkSize = view.getUint32(4, true);
    const expectedType = ext === ".txd" ? 0x16 : 0x10;
    if (chunkType !== expectedType) {
      problems.push(
        `${relPath}: expected RW chunk 0x${expectedType.toString(16)}, got 0x${chunkType.toString(16)}`,
      );
    }
    if (chunkSize === 0 || 12 + chunkSize > bytes.length) {
      problems.push(
        `${relPath}: RW chunk size ${chunkSize} exceeds file length ${bytes.length}`,
      );
    }
  }
  return problems;
}

/** Parses `.IDE` and `.IPL` files under `data/maps` for duplicate IDs and model-name mismatches. */
export async function checkMapsIntegrity(mapsDir: string): Promise<string[]> {
  const problems: string[] = [];
  const ideEntries = new Map<number, { model: string; txd: string; file: string }>();

  for await (const entry of walk(mapsDir, { exts: [".ide", ".IDE"] })) {
    const rel = relative(mapsDir, entry.path).replaceAll("\\", "/");
    const text = await Deno.readTextFile(entry.path);
    let section = "";
    for (const [idx, raw] of text.split(/\r?\n/).entries()) {
      const line = raw.split("#")[0].trim();
      if (!line) continue;
      const lower = line.toLowerCase();
      if (["objs", "tobj", "anim", "hier", "weap", "peds", "cars", "2dfx", "path", "end"].includes(lower)) {
        section = lower === "end" ? "" : lower;
        continue;
      }
      if (section === "objs" || section === "tobj" || section === "anim" || section === "hier") {
        const parts = line.split(",").map((s) => s.trim());
        const id = Number(parts[0]);
        const model = parts[1]?.toLowerCase() ?? "";
        const txd = parts[2]?.toLowerCase() ?? "";
        if (!Number.isInteger(id) || id <= 0) continue;
        const existing = ideEntries.get(id);
        if (existing) {
          problems.push(
            `data/maps/${rel}:${idx + 1}: duplicate IDE object ID ${id} ("${model}" vs "${existing.model}" in ${existing.file})`,
          );
        } else {
          ideEntries.set(id, { model, txd, file: rel });
        }
      }
    }
  }

  for await (const entry of walk(mapsDir, { exts: [".ipl", ".IPL"] })) {
    const rel = relative(mapsDir, entry.path).replaceAll("\\", "/");
    const text = await Deno.readTextFile(entry.path);
    let section = "";
    for (const [idx, raw] of text.split(/\r?\n/).entries()) {
      const line = raw.split("#")[0].trim();
      if (!line) continue;
      const lower = line.toLowerCase();
      if (["inst", "cull", "pick", "zone", "occl", "end"].includes(lower)) {
        section = lower === "end" ? "" : lower;
        continue;
      }
      if (section === "inst") {
        const parts = line.split(",").map((s) => s.trim());
        const id = Number(parts[0]);
        const model = parts[1]?.toLowerCase() ?? "";
        if (!Number.isInteger(id)) continue;
        const ide = ideEntries.get(id);
        if (ide && ide.model !== model) {
          problems.push(
            `data/maps/${rel}:${idx + 1}: IPL ID ${id} references "${model}", but ${ide.file} defines "${ide.model}"`,
          );
        }
      }
    }
  }

  return problems;
}

/**
 * Scans all `plugins/*\/*.cpp` and `*.hpp` files for patch/detour sites and flags
 * any GTA III address where an unchained raw patch collides with another plugin
 * (multiple `InstallDetour` calls at the same function entry chain via E9 trampolines).
 */
export async function checkPluginHookConflicts(pluginsDir: string): Promise<string[]> {
  const problems: string[] = [];
  const patchesByAddr = new Map<number, { plugin: string; kind: "detour" | "raw" }[]>();

  for await (const entry of walk(pluginsDir, { exts: [".cpp", ".hpp", ".h"] })) {
    const pluginName = relative(pluginsDir, entry.path).split(/[\\/]/)[0];
    const text = await Deno.readTextFile(entry.path);
    const clean = text.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

    // Map local ADDR_* constants to numeric addresses
    const addrConsts = new Map<string, number>();
    for (const m of clean.matchAll(/constexpr\s+uintptr_t\s+(ADDR_\w+)\s*=\s*(0x[0-9A-Fa-f]+)/g)) {
      addrConsts.set(m[1], parseInt(m[2], 16));
    }

    const resolveTarget = (expr: string): number | undefined => {
      const t = expr.trim();
      if (/^0x[0-9A-Fa-f]+$/i.test(t)) return parseInt(t, 16);
      return addrConsts.get(t);
    };

    const record = (addr: number | undefined, kind: "detour" | "raw") => {
      if (addr === undefined || addr < 0x400000 || addr >= 0x900000) return;
      if (!patchesByAddr.has(addr)) patchesByAddr.set(addr, []);
      const list = patchesByAddr.get(addr)!;
      if (!list.some((x) => x.plugin === pluginName && x.kind === kind)) {
        list.push({ plugin: pluginName, kind });
      }
    };

    for (const m of clean.matchAll(/\bInstallDetour\s*\(\s*([^,]+),/g)) {
      record(resolveTarget(m[1]), "detour");
    }

    const rawPatterns = [
      /\bWriteCallNop\s*\(\s*([^,]+),/g,
      /\bWriteJumpNop\s*\(\s*([^,]+),/g,
      /\bWriteCall\s*\(\s*([^,]+),/g,
      /\bWriteJump\s*\(\s*([^,]+),/g,
      /\bMakeJMP\s*\(\s*([^,]+),/g,
      /\bMakeCALL\s*\(\s*([^,]+),/g,
      /\bPatch(?:Bytes|Call|Jump|Nop|UInt32|UInt8|Float)?\s*\(\s*([^,]+),/g,
    ];
    for (const re of rawPatterns) {
      for (const m of clean.matchAll(re)) {
        record(resolveTarget(m[1]), "raw");
      }
    }
  }

  for (const [addr, entries] of [...patchesByAddr.entries()].sort((a, b) => a[0] - b[0])) {
    const distinctPlugins = new Set(entries.map((e) => e.plugin));
    const hasRaw = entries.some((e) => e.kind === "raw");
    if (distinctPlugins.size > 1 && hasRaw) {
      problems.push(
        `ASI unchained patch conflict at 0x${addr.toString(16).toUpperCase().padStart(8, "0")}: ${
          entries.map((e) => `${e.plugin}(${e.kind})`).join(", ")
        }`,
      );
    }
  }
  return problems;
}

/** Runs all static & binary integrity checks for `root`. */
export async function checkAllIntegrity(
  root: string,
  options: IntegrityOptions = {},
): Promise<string[]> {
  const problems: string[] = [];

  // 1. Sanny/CLEO script lint
  problems.push(...(await lintProject(root)));

  // 2. strings.fxt duplicate keys & ~s~
  try {
    const fxtText = await Deno.readTextFile(join(root, "data", "CLEO", "strings.fxt"));
    problems.push(...checkStringsFxt(fxtText).problems);
  } catch {
    // Optional
  }

  // 3. main.scm freeze check (SHA-256 stored in dist/.build-cache.json)
  problems.push(...(await checkMainScmFreeze(root, Boolean(options.allowMainScmChange))));

  // 4. Map IDE/IPL integrity
  problems.push(...(await checkMapsIntegrity(join(root, "data", "maps"))));

  // 5. Binary .col/.dff/.txd header sanity + collect all COL model names
  const colModelNames = new Set<string>();
  const dec = new TextDecoder("latin1");
  for await (const entry of walk(join(root, "data"), { exts: [".col", ".dff", ".txd"] })) {
    const rel = relative(root, entry.path).replaceAll("\\", "/");
    const bytes = await Deno.readFile(entry.path);
    problems.push(...validateBinaryAsset(rel, bytes));
    if (rel.toLowerCase().endsWith(".col")) {
      const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let off = 0;
      while (off + 32 <= bytes.length) {
        const size = dv.getUint32(off + 4, true);
        if (size === 0 || off + 8 + size > bytes.length) break;
        const nameBytes = bytes.subarray(off + 8, off + 30);
        const nul = nameBytes.indexOf(0);
        const name = dec.decode(nul >= 0 ? nameBytes.subarray(0, nul) : nameBytes).toLowerCase();
        if (name) colModelNames.add(name);
        off += 8 + size;
      }
    }
  }

  // 5b. Every custom model (.dff in data/models/gta3.img) registered in generic.IDE / misslib.ide
  //     must have a COL entry so CWorld::Add / CPickups::Update never dereferences a NULL CColModel*.
  const customDffs = new Set<string>();
  try {
    for await (const entry of Deno.readDir(join(root, "data", "models", "gta3.img"))) {
      if (entry.isFile && entry.name.toLowerCase().endsWith(".dff")) {
        customDffs.add(entry.name.slice(0, -4).toLowerCase());
      }
    }
  } catch {
    // Optional
  }
  for (const ideFile of ["generic.IDE", "misslib.ide"]) {
    try {
      const ideText = await Deno.readTextFile(join(root, "data", "maps", ideFile));
      let inObjs = false;
      for (const raw of ideText.split(/\r?\n/)) {
        const line = raw.split("#")[0].trim();
        if (!line) continue;
        const lower = line.toLowerCase();
        if (lower === "objs" || lower === "tobj" || lower === "anim") {
          inObjs = true;
          continue;
        }
        if (lower === "end") {
          inObjs = false;
          continue;
        }
        if (!inObjs) continue;
        const parts = line.split(",").map((s) => s.trim());
        const model = parts[1]?.toLowerCase() ?? "";
        if (model && customDffs.has(model) && !colModelNames.has(model)) {
          problems.push(
            `data/maps/${ideFile}: custom model "${model}" has a .dff in data/models/gta3.img/ but no COL entry in any .col archive (causes 0x004BA4DF crash on spawn)`,
          );
        }
      }
    } catch {
      // Optional
    }
  }

  // 6. Cross-plugin ASI hook/patch conflict scan
  problems.push(...(await checkPluginHookConflicts(join(root, "plugins"))));

  return problems;
}

export async function checkIntegrityOrExit(
  root: string,
  options: IntegrityOptions = {},
): Promise<void> {
  const problems = await checkAllIntegrity(root, options);
  if (problems.length === 0) {
    say.pass("All static & binary integrity checks passed");
    return;
  }
  say.error(`Integrity checks failed (${problems.length} issue(s)):`);
  for (const p of problems) say.fail(`  ${p}`);
  Deno.exit(1);
}

if (import.meta.main) {
  const allowMainScmChange = Deno.args.includes("--allow-main-scm-change");
  await checkIntegrityOrExit(Deno.cwd(), { allowMainScmChange });
}
