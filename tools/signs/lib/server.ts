// Server-only helpers for the sign editor routes: repo paths, stock game
// assets from $GTA3, and the IDE model ids. Not imported by the islands.
import { join } from "@std/path";
import { encodePngRgba } from "../../../scripts/build-menu-txd.ts";
import { Gta3ImgReader } from "../../../scripts/ns/core.ts";
import type { Route } from "../../../scripts/signs/routes.ts";
import { loadRepoEnv } from "../../mapper/lib/env.ts";
import {
  extractTxdTexture,
  listTxdTextures,
} from "../../mapper/lib/parsers/txd.ts";
import { type Fonts, loadFonts } from "../../../scripts/signs/text.ts";
import { loadSource } from "../../mapper/lib/sources.ts";

export interface SignPaths {
  signs: string;
  routes: string;
  fontsDir: string;
}

let paths: SignPaths | null = null;
let stock: Gta3ImgReader | null = null;

export async function signPaths(): Promise<SignPaths> {
  if (paths !== null) return paths;
  const env = await loadRepoEnv();
  const base = join(env.repoRoot, "src", "signs");
  paths = {
    signs: join(base, "signs.json"),
    routes: join(base, "routes.json"),
    fontsDir: join(base, "fonts"),
  };
  return paths;
}

async function stockImg(): Promise<Gta3ImgReader> {
  if (stock !== null) return stock;
  const env = await loadRepoEnv();
  if (env.gta3Dir === null) throw new Error("GTA3 is missing from .env");
  stock = new Gta3ImgReader(env.gta3Dir);
  return stock;
}

export async function readRoutes(): Promise<Route[]> {
  const text = await Deno.readTextFile((await signPaths()).routes);
  return (JSON.parse(text) as { routes: Route[] }).routes;
}

/** Every model id in the IDE files (stock and repo overrides), sorted. */
export async function ideModelIds(): Promise<number[]> {
  const source = await loadSource("repo");
  return [...source.ideById.keys()].sort((a, b) => a - b);
}

function tryRead(img: Gta3ImgReader, name: string): Uint8Array | null {
  try {
    return img.read(name);
  } catch {
    return null;
  }
}

/** PNG of a stock texture, looked up as the game does (TXD, then generic.txd). */
export async function stockTexturePng(
  txd: string,
  texture: string,
): Promise<Uint8Array | null> {
  const img = await stockImg();
  for (const name of [txd, "generic"]) {
    const bytes = tryRead(img, `${name}.txd`);
    if (bytes === null) continue;
    const tex = extractTxdTexture(bytes, texture);
    if (tex !== null) {
      return await encodePngRgba(tex.width, tex.height, tex.rgba);
    }
  }
  return null;
}

/** Stock DFF bytes of a model, or null when the stock archive lacks it. */
export async function stockModelBytes(
  name: string,
): Promise<Uint8Array | null> {
  return tryRead(await stockImg(), `${name}.dff`);
}

/** Every IDE model id (repo or stock) mapped to its model name. */
export async function ideModelNames(): Promise<Map<number, string>> {
  const source = await loadSource("repo");
  const out = new Map<number, string>();
  for (const [id, entry] of source.ideById) out.set(id, entry.name);
  return out;
}

/** Lowercase texture names of each listed stock TXD, keyed by lowercase TXD name. */
export async function stockTextureNames(
  txds: readonly string[],
): Promise<Map<string, Set<string>>> {
  const img = await stockImg();
  const out = new Map<string, Set<string>>();
  for (const txd of new Set(txds.map((t) => t.toLowerCase()))) {
    const bytes = tryRead(img, `${txd}.txd`);
    if (bytes === null) continue;
    out.set(
      txd,
      new Set(listTxdTextures(bytes).map((n) => n.toLowerCase())),
    );
  }
  return out;
}

let fonts: Fonts | null = null;

/** Overpass Bold and SemiBold from src/signs/fonts, loaded once. */
export async function signFonts(): Promise<Fonts> {
  if (fonts !== null) return fonts;
  const dir = (await signPaths()).fontsDir;
  fonts = loadFonts(
    (await Deno.readFile(join(dir, "Overpass-Bold.ttf"))).buffer as ArrayBuffer,
    (await Deno.readFile(join(dir, "Overpass-SemiBold.ttf")))
      .buffer as ArrayBuffer,
  );
  return fonts;
}
