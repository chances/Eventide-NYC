import { join, relative } from "@std/path";
import { loadRepoEnv } from "./env.ts";
import { lodCounterpartName } from "./lod.ts";
import { parseColFile } from "./parsers/col.ts";
import { parseDff } from "./parsers/dff.ts";
import { parseIde } from "./parsers/ide.ts";
import { parseIdePaths } from "./parsers/ide-path.ts";
import { ImgArchive, openImgArchive } from "./parsers/img.ts";
import { parseIpl, type RawIplInst } from "./parsers/ipl.ts";
import { extractTxdTexture, listTxdTextures } from "./parsers/txd.ts";
import type {
  CarPathGroup,
  ColEntry,
  DffMesh,
  IdeEntry,
  IplInstance,
  SourceInfo,
} from "./types.ts";

export interface LoadedSource {
  info: SourceInfo;
  ideById: Map<number, IdeEntry>;
  ideByName: Map<string, IdeEntry>;
  carPathsById: Map<number, CarPathGroup>; // car path groups by object id
  rawInsts: RawIplInst[];
  instances: IplInstance[];
  colByName: Map<string, ColEntry>;
  colEntries: ColEntry[];
  colFileCount: number;
  districts: string[];
  looseFiles: Map<string, string>; // lowercase basename -> full path
  img: ImgArchive | null;
  loadedAt: number;
}

const sourceCache = new Map<string, LoadedSource>();

async function existsDir(path: string | null): Promise<boolean> {
  if (!path) return false;
  try {
    return (await Deno.stat(path)).isDirectory;
  } catch {
    return false;
  }
}

async function existsFile(path: string): Promise<boolean> {
  try {
    return (await Deno.stat(path)).isFile;
  } catch {
    return false;
  }
}

async function walkFiles(
  root: string,
  out: string[],
  maxDepth = 5,
): Promise<void> {
  if (maxDepth < 0) return;
  try {
    for await (const entry of Deno.readDir(root)) {
      const full = join(root, entry.name);
      if (entry.isDirectory) {
        await walkFiles(full, out, maxDepth - 1);
      } else if (entry.isFile) {
        out.push(full);
      }
    }
  } catch {
    // unreadable directory
  }
}

export async function listSources(): Promise<SourceInfo[]> {
  const env = await loadRepoEnv();
  const sources: SourceInfo[] = [];

  const repoExists = await existsDir(join(env.repoRoot, "data", "maps"));
  sources.push({
    id: "repo",
    label: "Repo (data/ + src/models/)",
    kind: "repo",
    path: env.repoRoot,
    exists: repoExists,
    hasImg: await existsFile(
      join(env.gta3Dir ?? "", "models", "gta3.img"),
    ),
    description: "Source maps and authored models inside this repository",
  });

  if (env.gta3Dir) {
    const gameExists = await existsDir(env.gta3Dir);
    const hasImg = await existsFile(join(env.gta3Dir, "models", "gta3.img"));
    sources.push({
      id: "game",
      label: "Installed ($GTA3)",
      kind: "game",
      path: env.gta3Dir,
      exists: gameExists,
      hasImg,
      description: "Live game directory from root .env GTA3",
    });
  }

  if (env.vanillaDir) {
    const vanillaExists = await existsDir(env.vanillaDir);
    const hasImg = await existsFile(
      join(env.vanillaDir, "models", "gta3.img"),
    );
    sources.push({
      id: "vanilla",
      label: "Vanilla ($GTA3_VANILLA)",
      kind: "custom",
      path: env.vanillaDir,
      exists: vanillaExists,
      hasImg,
      description: "Baseline vanilla directory from root .env GTA3_VANILLA",
    });
  }

  return sources;
}

function districtFromPath(mapsDir: string, filePath: string): string {
  const rel = relative(mapsDir, filePath).replaceAll("\\", "/").toLowerCase();
  const parts = rel.split("/");
  if (parts.length >= 2) return parts[0];
  return parts[0].replace(/\.ipl$/i, "") || "root";
}

async function resolveSourceInfo(sourceIdOrPath: string): Promise<SourceInfo> {
  const known = await listSources();
  const hit = known.find((s) => s.id === sourceIdOrPath);
  if (hit) return hit;

  const exists = await existsDir(sourceIdOrPath);
  const hasImg = await existsFile(join(sourceIdOrPath, "models", "gta3.img"));
  return {
    id: sourceIdOrPath,
    label: `Custom (${sourceIdOrPath.split(/[\\/]/).pop() || sourceIdOrPath})`,
    kind: "custom",
    path: sourceIdOrPath,
    exists,
    hasImg,
    description: "Custom local directory",
  };
}

export async function loadSource(
  sourceIdOrPath: string,
  forceReload = false,
): Promise<LoadedSource> {
  const info = await resolveSourceInfo(sourceIdOrPath);
  if (!forceReload) {
    const cached = sourceCache.get(info.id);
    if (cached) return cached;
  }

  const env = await loadRepoEnv();
  const mapsDir = info.kind === "repo"
    ? join(info.path, "data", "maps")
    : join(info.path, "data", "maps");

  const looseFiles = new Map<string, string>();
  const scanDirs: string[] = [];

  if (info.kind === "repo") {
    if (env.gta3Dir) {
      scanDirs.push(join(env.gta3Dir, "models"));
    }
    scanDirs.push(
      join(info.path, "data", "models", "gta3.img"),
      join(info.path, "src", "models"),
    );
  } else {
    scanDirs.push(join(info.path, "models"));
  }

  for (const dir of scanDirs) {
    const files: string[] = [];
    await walkFiles(dir, files, 4);
    for (const f of files) {
      const lower = f.split(/[\\/]/).pop()?.toLowerCase() ?? "";
      if (
        lower.endsWith(".dff") ||
        lower.endsWith(".col") ||
        lower.endsWith(".txd")
      ) {
        // Later dirs (src/models) override earlier dirs (data/models/gta3.img)
        looseFiles.set(lower, f);
      }
    }
  }

  // Also check if $GTA3 has gta3.img when loading repo so we can inspect vanilla meshes
  const imgBase = info.kind === "repo" ? env.gta3Dir : info.path;
  const img = imgBase
    ? await openImgArchive(
      join(imgBase, "models", "gta3.dir"),
      join(imgBase, "models", "gta3.img"),
    )
    : null;

  const mapFiles: string[] = [];
  await walkFiles(mapsDir, mapFiles, 4);

  const ideById = new Map<number, IdeEntry>();
  const ideByName = new Map<string, IdeEntry>();
  const carPathsById = new Map<number, CarPathGroup>();
  const rawInsts: RawIplInst[] = [];
  const colByName = new Map<string, ColEntry>();
  const colEntries: ColEntry[] = [];
  let colFileCount = 0;

  // For repo, load base vanilla IDEs from $GTA3 first, then overlay repo IDEs
  const baseIdePaths: string[] = [];
  if (info.kind === "repo" && env.gta3Dir) {
    const vanillaMapsDir = join(env.gta3Dir, "data", "maps");
    const vanillaMapFiles: string[] = [];
    await walkFiles(vanillaMapsDir, vanillaMapFiles, 4);
    for (const f of vanillaMapFiles) {
      if (f.toLowerCase().endsWith(".ide")) baseIdePaths.push(f);
    }
    for (const idePath of baseIdePaths) {
      try {
        const text = await Deno.readTextFile(idePath);
        const rel = `vanilla:${
          relative(vanillaMapsDir, idePath).replaceAll("\\", "/")
        }`;
        for (const entry of parseIde(text, rel)) {
          ideById.set(entry.id, entry);
          ideByName.set(entry.name.toLowerCase(), entry);
        }
        for (const group of parseIdePaths(text, rel)) {
          carPathsById.set(group.id, group);
        }
      } catch {
        // skip unreadable
      }
    }
  }

  const idePaths = mapFiles.filter((f) => f.toLowerCase().endsWith(".ide"));
  const iplPaths = mapFiles.filter((f) => f.toLowerCase().endsWith(".ipl"));
  const colPaths = mapFiles.filter((f) => f.toLowerCase().endsWith(".col"));

  for (const idePath of idePaths) {
    try {
      const text = await Deno.readTextFile(idePath);
      const rel = relative(mapsDir, idePath).replaceAll("\\", "/");
      for (const entry of parseIde(text, rel)) {
        ideById.set(entry.id, entry);
        ideByName.set(entry.name.toLowerCase(), entry);
      }
      for (const group of parseIdePaths(text, rel)) {
        carPathsById.set(group.id, group);
      }
    } catch {
      // skip unreadable
    }
  }

  const districtSet = new Set<string>();
  for (const iplPath of iplPaths) {
    try {
      const text = await Deno.readTextFile(iplPath);
      const rel = relative(mapsDir, iplPath).replaceAll("\\", "/");
      const district = districtFromPath(mapsDir, iplPath);
      districtSet.add(district);
      rawInsts.push(...parseIpl(text, rel, district));
    } catch {
      // skip unreadable
    }
  }

  for (const colPath of colPaths) {
    try {
      const bytes = await Deno.readFile(colPath);
      const rel = relative(mapsDir, colPath).replaceAll("\\", "/");
      const parsed = parseColFile(bytes, rel);
      colFileCount++;
      for (const entry of parsed) {
        colEntries.push(entry);
        colByName.set(entry.name.toLowerCase(), entry);
      }
    } catch {
      // skip unreadable
    }
  }

  // Also load standalone .col files in src/models (e.g. nshore_tune.col)
  for (const [basename, fullPath] of looseFiles) {
    if (!basename.endsWith(".col")) continue;
    try {
      const bytes = await Deno.readFile(fullPath);
      const rel = relative(info.path, fullPath).replaceAll("\\", "/");
      const parsed = parseColFile(bytes, rel);
      colFileCount++;
      for (const entry of parsed) {
        colEntries.push(entry);
        colByName.set(entry.name.toLowerCase(), entry);
      }
    } catch {
      // skip
    }
  }

  const hasDff = (name: string): boolean => {
    const f = `${name.toLowerCase()}.dff`;
    return looseFiles.has(f) || (img?.has(f) ?? false);
  };
  const hasTxd = (txdName: string): boolean => {
    const f = `${txdName.toLowerCase()}.txd`;
    return looseFiles.has(f) || (img?.has(f) ?? false);
  };

  const instances: IplInstance[] = rawInsts.map((inst, idx) => {
    const ide = ideById.get(inst.id) ?? ideByName.get(inst.name.toLowerCase());
    const col = colByName.get(inst.name.toLowerCase());
    const isLod = inst.name.toLowerCase().startsWith("lod");
    const txd = ide?.txd ?? "";

    // LOD counterpart by GTA III naming (hill_tunnel2 -> LODl_tunnel2), when defined in IDE
    const lodCandidate = isLod ? null : lodCounterpartName(inst.name);
    const lodTarget = lodCandidate && ideByName.has(lodCandidate)
      ? lodCandidate
      : null;

    return {
      key: `${inst.sourceFile}:${idx}:${inst.id}:${inst.name}`,
      id: inst.id,
      name: inst.name,
      pos: inst.pos,
      scale: inst.scale,
      rot: inst.rot,
      sourceFile: inst.sourceFile,
      district: inst.district,
      txd,
      drawDist: ide?.drawDist ?? 0,
      flags: ide?.flags ?? 0,
      hasIde: Boolean(ide),
      hasDff: hasDff(inst.name),
      hasCol: Boolean(col),
      hasTxd: txd ? hasTxd(txd) : false,
      colBodyBytes: col?.bodyBytes ?? null,
      colFile: col?.file ?? null,
      isLod,
      lodTarget,
    };
  });

  const loaded: LoadedSource = {
    info,
    ideById,
    ideByName,
    carPathsById,
    rawInsts,
    instances,
    colByName,
    colEntries,
    colFileCount,
    districts: [...districtSet].sort(),
    looseFiles,
    img,
    loadedAt: Date.now(),
  };

  sourceCache.set(info.id, loaded);
  return loaded;
}

export function clearSourceCache(): void {
  sourceCache.clear();
}

export async function readAssetBytes(
  source: LoadedSource,
  filename: string,
): Promise<{ bytes: Uint8Array; origin: string } | null> {
  const key = filename.toLowerCase();
  const loosePath = source.looseFiles.get(key);
  if (loosePath) {
    try {
      return { bytes: await Deno.readFile(loosePath), origin: loosePath };
    } catch {
      // fall through to img
    }
  }
  if (source.img?.has(key)) {
    const bytes = await source.img.read(key);
    if (bytes) {
      return { bytes, origin: `gta3.img:${key}` };
    }
  }
  return null;
}

export async function loadDffMesh(
  source: LoadedSource,
  modelName: string,
): Promise<DffMesh | null> {
  const asset = await readAssetBytes(source, `${modelName}.dff`);
  if (!asset) return null;
  return parseDff(asset.bytes, modelName, asset.origin);
}

export async function loadTxdTexture(
  source: LoadedSource,
  txdName: string,
  textureName: string,
) {
  const asset = await readAssetBytes(source, `${txdName}.txd`);
  if (asset) {
    const tex = extractTxdTexture(asset.bytes, textureName);
    if (tex) return tex;
  }
  if (txdName.toLowerCase() !== "generic") {
    const generic = await readAssetBytes(source, "generic.txd");
    if (generic) return extractTxdTexture(generic.bytes, textureName);
  }
  return null;
}

export async function getTxdTextureList(
  source: LoadedSource,
  txdName: string,
): Promise<string[]> {
  const asset = await readAssetBytes(source, `${txdName}.txd`);
  if (!asset) return [];
  return listTxdTextures(asset.bytes);
}
