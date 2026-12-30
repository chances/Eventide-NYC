// Validation and save for PUT /api/signs as plain functions, so the route only
// does the I/O around them.
import { dirname } from "@std/path";
import { ensureDir } from "@std/fs/ensure-dir";
import {
  exitNumbers,
  resolveFace,
  type Route,
} from "../../../scripts/signs/routes.ts";
import { renderFace } from "../../../scripts/signs/render.ts";
import {
  parseSignFile,
  type SignFile,
  SpecError,
  WHOLE_TXDS,
} from "../../../scripts/signs/spec.ts";
import type { Fonts } from "../../../scripts/signs/text.ts";

export interface SignCheckContext {
  routes: Route[];
  /** Every IDE model id (repo or stock) mapped to its model name. */
  ideModels: ReadonlyMap<number, string>;
  /** Lowercase TXD name to the lowercase texture names in its stock copy. */
  stockTextures: ReadonlyMap<string, ReadonlySet<string>>;
  /** Overpass, for the overflow check the build runs. */
  fonts: Fonts;
}

/**
 * Checks a sign file body. Throws SpecError with the first problem. The checks
 * are the ones scripts/build-signs.ts makes, so an accepted file builds.
 */
export function checkSignFile(body: unknown, ctx: SignCheckContext): SignFile {
  const file = parseSignFile(body);
  const owner = new Map<number, string>();
  for (const face of file.faces) {
    if (face.newModel === undefined) continue;
    const id = face.newModel.modelId;
    const ide = ctx.ideModels.get(id);
    // The sign's own IDE line (left by a build) is fine; any other name is not.
    if (
      ide !== undefined && ide.toLowerCase() !== face.models[0].toLowerCase()
    ) {
      throw new SpecError(
        `${face.id}: model id ${id} is already used by an IDE entry (${ide})`,
      );
    }
    const other = owner.get(id);
    if (other !== undefined) {
      throw new SpecError(
        `${face.id}: model id ${id} is also used by ${other}`,
      );
    }
    owner.set(id, face.id);
  }
  checkTextures(file);
  let numbers: Map<string, string>;
  try {
    numbers = exitNumbers(ctx.routes, file.faces);
  } catch (err) {
    throw new SpecError(err instanceof Error ? err.message : String(err));
  }
  const overflows: string[] = [];
  for (const face of file.faces) {
    overflows.push(
      ...renderFace(resolveFace(face, numbers), ctx.fonts).overflows,
    );
  }
  if (overflows.length > 0) {
    throw new SpecError(
      `sign legends overflow their panels: ${overflows.join("; ")}`,
    );
  }
  return file;

  function checkTextures(f: SignFile) {
    for (const face of f.faces) {
      if (face.newModel !== undefined) {
        const txd = face.txds[0];
        if (!(WHOLE_TXDS as readonly string[]).includes(txd)) {
          throw new SpecError(
            `${face.id}: a new sign model must use a mod-only TXD (${
              WHOLE_TXDS.join(", ")
            }), not ${txd}`,
          );
        }
      }
      for (const txd of face.txds) {
        if ((WHOLE_TXDS as readonly string[]).includes(txd)) continue;
        const names = ctx.stockTextures.get(txd.toLowerCase());
        if (names === undefined) {
          throw new SpecError(
            `${face.id}: ${txd}.txd is not in the stock game`,
          );
        }
        if (!names.has(face.texture.toLowerCase())) {
          throw new SpecError(
            `${face.id}: texture ${face.texture} is not in the stock ${txd}.txd`,
          );
        }
      }
    }
  }
}

/** The text to write for a valid body: its own key order, 2-space JSON, final newline. */
export function encodeSignBody(body: unknown, ctx: SignCheckContext): string {
  checkSignFile(body, ctx);
  return `${JSON.stringify(body, null, 2)}\n`;
}

/**
 * Checks the body, then replaces the signs file through a temp file. A rejected
 * body throws before anything is written, so the file on disk stays as it was.
 */
export async function writeSignFile(
  path: string,
  body: unknown,
  ctx: SignCheckContext,
): Promise<void> {
  const text = encodeSignBody(body, ctx);
  await ensureDir(dirname(path));
  const tmp = `${path}.tmp`;
  await Deno.writeTextFile(tmp, text);
  await Deno.rename(tmp, path);
}
