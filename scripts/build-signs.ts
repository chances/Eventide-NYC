/**
 * build-signs.ts
 *
 * Builds the MUTCD sign textures and models from src/signs/signs.json:
 *  - data/models/gta3.img/<txd>.txd: stock TXDs with each face texture replaced;
 *    speedsigns.txd and nshoresigns.txd are built whole (mod-only TXDs).
 *  - data/models/gta3.img/<model>.dff: stock models whose sign face does not fit
 *    the stock outline, rebuilt from the face's panels (scripts/signs/dff.ts).
 *    A face's `retireFrom` models also lose that face's texture triangles.
 *  - new models (a face with `newModel`): DFF, generic.IDE line and generic.col entry.
 *
 * Writes a file only when its bytes change, so a second build reports nothing.
 * A rebuilt DFF that this build no longer needs is removed, but only while it
 * still holds the bytes this builder last wrote (dist/.sign-outputs.json).
 * Throws when any legend overflows its panel.
 */

import { dirname, join } from "@std/path";
import { ensureDir } from "@std/fs/ensure-dir";
import { parseDff } from "../tools/mapper/lib/parsers/dff.ts";
import { buildRw33Txd, type TxdTextureInput } from "./build-menu-txd.ts";
import {
  buildPlateColEntry,
  generateSignMetalRgba,
  mergeIntoGenericCol,
  patchSectionLines,
} from "./build-speed-signs.ts";
import { Gta3ImgReader } from "./ns/core.ts";
import { analyzeFaces, backMaterialFor, needsReface } from "./signs/faces.ts";
import { buildNewSignDff, plateSize, refaceDff } from "./signs/dff.ts";
import { exitNumbers, resolveFace, type Route } from "./signs/routes.ts";
import { renderFace } from "./signs/render.ts";
import { parseSignFile, type SignFace, WHOLE_TXDS } from "./signs/spec.ts";
import { replaceTextures } from "./signs/txd.ts";
import { loadFonts } from "./signs/text.ts";
import {
  applyPlacements,
  parsePlacementFile,
  type Placement,
} from "./signs/placements.ts";

/** Records the DFFs this builder wrote last time: model name -> SHA-256 of its bytes. */
const MANIFEST = join("dist", ".sign-outputs.json");

function solidRgba(
  w: number,
  h: number,
  rgb: [number, number, number],
): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = rgb[0];
    rgba[i * 4 + 1] = rgb[1];
    rgba[i * 4 + 2] = rgb[2];
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

/** A generated texture that a new sign model's materials name. */
function auxTexture(name: string): TxdTextureInput {
  switch (name) {
    case "signmetal":
      return {
        name,
        width: 64,
        height: 64,
        rgba: generateSignMetalRgba(),
        opaque: true,
      };
    case "sign_post":
      return {
        name,
        width: 32,
        height: 32,
        rgba: solidRgba(32, 32, [90, 95, 100]),
        opaque: true,
      };
    case "greenback_128":
      return {
        name,
        width: 32,
        height: 32,
        rgba: solidRgba(32, 32, [0, 103, 71]),
        opaque: true,
      };
    case "backblue_64":
      return {
        name,
        width: 32,
        height: 32,
        rgba: solidRgba(32, 32, [0, 63, 135]),
        opaque: true,
      };
    default:
      throw new Error(`no generated texture for ${name}`);
  }
}

/**
 * Extra textures a whole TXD needs for its models' other materials: the
 * speed-sign and North Shoreside materials, and the back, post and cap
 * materials of each new sign model in that TXD. Names the faces already
 * supply (`have`) are not added twice.
 */
function auxTextures(
  txd: string,
  newFaces: SignFace[],
  have: Set<string>,
): TxdTextureInput[] {
  const want: string[] = [];
  if (txd === "speedsigns") want.push("signmetal");
  if (txd === "nshoresigns") want.push("sign_post");
  for (const face of newFaces) {
    want.push(backMaterialFor(face), "sign_post", "signmetal");
  }
  const seen = new Set<string>();
  const out: TxdTextureInput[] = [];
  for (const name of want) {
    const key = name.toLowerCase();
    if (have.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(auxTexture(name));
  }
  return out;
}

function readGta3Dir(repoDir: string): string {
  const envText = Deno.readTextFileSync(join(repoDir, ".env"));
  const m = envText.match(/^GTA3=(.+)$/m);
  if (!m) throw new Error("GTA3 missing from .env");
  return m[1].trim().replace(/^["']|["']$/g, "");
}

async function readOptional(path: string): Promise<Uint8Array | null> {
  try {
    return await Deno.readFile(path);
  } catch {
    return null;
  }
}

async function readOptionalText(path: string): Promise<string | null> {
  try {
    return await Deno.readTextFile(path);
  } catch {
    return null;
  }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Writes `bytes` to `path` only when they differ; records the path in `changed`. */
async function writeIfChanged(
  path: string,
  bytes: Uint8Array,
  changed: string[],
) {
  const existing = await readOptional(path);
  if (existing !== null && sameBytes(existing, bytes)) return;
  await ensureDir(dirname(path));
  await Deno.writeFile(path, bytes);
  changed.push(path);
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    bytes.slice().buffer as ArrayBuffer,
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function isOpaque(rgba: Uint8Array): boolean {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return false;
  return true;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key) ?? [];
  list.push(value);
  map.set(key, list);
}

export async function buildSigns(
  repoDir: string,
): Promise<{ changed: string[] }> {
  const gta3Dir = readGta3Dir(repoDir);
  const stock = new Gta3ImgReader(gta3Dir);
  const imgDir = join(repoDir, "data", "models", "gta3.img");
  const changed: string[] = [];

  const signsText = await Deno.readTextFile(
    join(repoDir, "src", "signs", "signs.json"),
  );
  const file = parseSignFile(JSON.parse(signsText));
  const routes = (JSON.parse(
    await Deno.readTextFile(join(repoDir, "src", "signs", "routes.json")),
  ) as { routes: Route[] }).routes;
  const numbers = exitNumbers(routes, file.faces);
  const faces = file.faces.map((face) => resolveFace(face, numbers));

  for (const face of faces) {
    if (face.newModel !== undefined) {
      const txd = face.txds[0];
      if (!(WHOLE_TXDS as readonly string[]).includes(txd)) {
        throw new Error(
          `${face.id}: a new sign model must use a mod-only TXD (${
            WHOLE_TXDS.join(", ")
          }), not ${txd}`,
        );
      }
    }
  }

  const fonts = loadFonts(
    (await Deno.readFile(
      join(repoDir, "src", "signs", "fonts", "Overpass-Bold.ttf"),
    )).buffer as ArrayBuffer,
    (await Deno.readFile(
      join(repoDir, "src", "signs", "fonts", "Overpass-SemiBold.ttf"),
    )).buffer as ArrayBuffer,
  );

  // Render every face; any overflowing legend fails the build by name.
  const textures = new Map<SignFace["id"], TxdTextureInput>();
  const overflows: string[] = [];
  for (const face of faces) {
    const { rgba, overflows: bad } = renderFace(face, fonts);
    overflows.push(...bad);
    textures.set(face.id, {
      name: face.texture,
      width: face.width,
      height: face.height,
      rgba,
      opaque: isOpaque(rgba),
      mipmaps: true,
    });
  }
  if (overflows.length > 0) {
    throw new Error(
      `sign legends overflow their panels: ${overflows.join("; ")}`,
    );
  }

  // TXDs: texture name per TXD, from every face that lists that TXD.
  const txdTextures = new Map<string, Map<string, TxdTextureInput>>();
  for (const face of faces) {
    const tex = textures.get(face.id)!;
    for (const txd of face.txds) {
      const byName = txdTextures.get(txd) ?? new Map<string, TxdTextureInput>();
      byName.set(face.texture.toLowerCase(), tex);
      txdTextures.set(txd, byName);
    }
  }
  const newFaces = faces.filter((face) => face.newModel !== undefined);
  for (const txd of WHOLE_TXDS) {
    if (!txdTextures.has(txd)) continue;
    const byName = txdTextures.get(txd)!;
    const aux = auxTextures(
      txd,
      newFaces.filter((face) => face.txds[0] === txd),
      new Set(byName.keys()),
    );
    await writeIfChanged(
      join(imgDir, `${txd}.txd`),
      buildRw33Txd([...byName.values(), ...aux]),
      changed,
    );
  }
  for (const [txd, byName] of txdTextures) {
    if ((WHOLE_TXDS as readonly string[]).includes(txd)) continue;
    const base = stock.read(`${txd}.txd`);
    const bytes = replaceTextures(base, byName);
    await writeIfChanged(join(imgDir, `${txd}.txd`), bytes, changed);
  }

  // Models: rebuild the faces whose panels do not match the stock outline, and
  // strip the triangles of each `retireFrom` face from its listed models. Faces
  // with keepOutline are never rebuilt, because world meshes share their texture.
  const modelFaces = new Map<string, SignFace[]>();
  const modelRetired = new Map<string, SignFace[]>();
  for (const face of faces) {
    if (face.newModel !== undefined) continue;
    if (!face.keepOutline) {
      for (const model of face.models) push(modelFaces, model, face);
    }
    for (const model of face.retireFrom ?? []) {
      if (!face.models.includes(model)) {
        throw new Error(
          `${face.id}: retireFrom ${model} is not one of its models`,
        );
      }
      push(modelRetired, model, face);
    }
  }
  // DFFs this build wrote, with the hash of their bytes.
  const produced = new Map<string, string>();
  const rebuilt = new Set([...modelFaces.keys(), ...modelRetired.keys()]);
  for (const model of rebuilt) {
    const source = modelSource(stock, imgDir, model);
    const mesh = parseDff(source, model, model);
    if (!mesh) throw new Error(`${model}: not a DFF clump`);
    const need = (modelFaces.get(model) ?? []).filter((face) =>
      needsReface(face, analyzeFaces(mesh, [face.texture]))
    );
    const retired = modelRetired.get(model) ?? [];
    if (need.length === 0 && retired.length === 0) continue;
    const bytes = refaceDff(source, need, retired);
    await writeIfChanged(join(imgDir, `${model}.dff`), bytes, changed);
    produced.set(model, await sha256Hex(bytes));
  }

  // New models: DFF per face, then one IDE and one COL pass for all of them.
  for (const face of newFaces) {
    const model = face.models[0];
    const bytes = buildNewSignDff(face);
    await writeIfChanged(join(imgDir, `${model}.dff`), bytes, changed);
    produced.set(model, await sha256Hex(bytes));
  }
  await registerNewModels(repoDir, gta3Dir, newFaces, changed);

  await removeStaleOutputs(join(repoDir, MANIFEST), imgDir, produced, changed);

  // Placement overrides last, so they survive the IPL writes of the builders above.
  await applyIplPlacements(repoDir, gta3Dir, changed);

  return { changed };
}

/**
 * Removes DFFs that the previous build wrote and this build did not, as long as
 * their bytes are unchanged since that build. Records the removed paths in
 * `changed` and rewrites the manifest to `produced`.
 */
async function removeStaleOutputs(
  manifestPath: string,
  imgDir: string,
  produced: Map<string, string>,
  changed: string[],
): Promise<void> {
  const text = await readOptionalText(manifestPath);
  const previous: Record<string, string> = text === null
    ? {}
    : (JSON.parse(text) as { outputs?: Record<string, string> }).outputs ?? {};
  for (const [model, hash] of Object.entries(previous)) {
    if (produced.has(model)) continue;
    const path = join(imgDir, `${model}.dff`);
    const current = await readOptional(path);
    if (current === null) continue;
    if (await sha256Hex(current) !== hash) continue;
    await Deno.remove(path);
    changed.push(path);
  }
  const next = JSON.stringify(
    { version: 1, outputs: Object.fromEntries(produced) },
    null,
    2,
  ) + "\n";
  if (text !== next) {
    await ensureDir(dirname(manifestPath));
    await Deno.writeTextFile(manifestPath, next);
  }
}

/**
 * Applies src/signs/placements.json to the repo IPLs. An IPL that the repo does
 * not have yet is copied from $GTA3. Records each IPL it writes in `changed`.
 */
export async function applyIplPlacements(
  repoDir: string,
  gta3Dir: string,
  changed: string[],
): Promise<void> {
  const file = parsePlacementFile(
    JSON.parse(
      await Deno.readTextFile(
        join(repoDir, "src", "signs", "placements.json"),
      ),
    ),
  );
  const byIpl = new Map<string, Placement[]>();
  for (const item of file.items) {
    const list = byIpl.get(item.ipl) ?? [];
    list.push(item);
    byIpl.set(item.ipl, list);
  }
  for (const [ipl, items] of byIpl) {
    const parts = ipl.split("/");
    const repoPath = join(repoDir, "data", "maps", ...parts);
    const existing = await readOptionalText(repoPath);
    const base = existing ??
      await Deno.readTextFile(join(gta3Dir, "data", "maps", ...parts));
    const updated = applyPlacements(base, items);
    if (updated === existing) continue;
    await ensureDir(dirname(repoPath));
    await Deno.writeTextFile(repoPath, updated);
    changed.push(repoPath);
  }
}

/** Stock copy of a model, or the repo output for models this mod builds itself. */
function modelSource(
  stock: Gta3ImgReader,
  imgDir: string,
  model: string,
): Uint8Array {
  try {
    return stock.read(`${model}.dff`);
  } catch {
    return Deno.readFileSync(join(imgDir, `${model}.dff`));
  }
}

/**
 * generic.IDE object lines and generic.col entries for every new sign model,
 * written in one pass so a second new sign does not rewrite the first's result.
 */
async function registerNewModels(
  repoDir: string,
  gta3Dir: string,
  faces: SignFace[],
  changed: string[],
) {
  if (faces.length === 0) return;
  const idePath = join(repoDir, "data", "maps", "generic.IDE");
  const ideText = await Deno.readTextFile(
    (await readOptional(idePath)) !== null
      ? idePath
      : join(gta3Dir, "data", "maps", "generic.IDE"),
  );
  const ide = patchSectionLines(
    ideText,
    "objs",
    faces.map((face) =>
      `${face.newModel!.modelId}, ${face.models[0]}, ${face.txds[0]}, 1, 120, 0`
    ),
    (ln) => ln.split(",")[0]?.trim() ?? "",
  );
  if (ide.changed) {
    await ensureDir(dirname(idePath));
    await Deno.writeTextFile(idePath, ide.updated);
    changed.push(idePath);
  }

  const entries = new Map<string, Uint8Array>();
  for (const face of faces) {
    const { w, h } = plateSize(face);
    entries.set(
      face.models[0].toLowerCase(),
      buildPlateColEntry(face.models[0], face.newModel!.modelId, {
        widthM: w,
        heightM: h,
        postHeightM: face.newModel!.postHeightM,
      }),
    );
  }
  const colPath = join(repoDir, "data", "models", "coll", "generic.col");
  const baseCol = (await readOptional(colPath)) ??
    (await Deno.readFile(join(gta3Dir, "models", "coll", "generic.col")));
  await writeIfChanged(colPath, mergeIntoGenericCol(baseCol, entries), changed);
}

if (import.meta.main) {
  const res = await buildSigns(Deno.cwd());
  console.log(`Sign files changed: ${res.changed.length}`);
  for (const path of res.changed) console.log(`  ${path}`);
}
