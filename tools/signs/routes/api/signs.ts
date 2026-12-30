import { define } from "@/utils/state.ts";
import { writeSignFile } from "@/lib/api.ts";
import {
  ideModelIds,
  ideModelNames,
  readRoutes,
  signFonts,
  signPaths,
  stockTextureNames,
} from "@/lib/server.ts";
import { parseSignFile, SpecError } from "../../../../scripts/signs/spec.ts";

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The TXD names a raw body lists, so only their stock copies are read. */
function txdNamesIn(body: unknown): string[] {
  const faces = (body as { faces?: unknown } | null)?.faces;
  if (!Array.isArray(faces)) return [];
  return faces.flatMap((face) => {
    const txds = (face as { txds?: unknown } | null)?.txds;
    return Array.isArray(txds)
      ? txds.filter((t): t is string => typeof t === "string")
      : [];
  });
}

export const handler = define.handlers({
  /** { file, routes, ideModelIds }. `file` is the raw JSON, so key order is kept. */
  async GET() {
    try {
      const { signs } = await signPaths();
      const file = JSON.parse(await Deno.readTextFile(signs));
      parseSignFile(file);
      return Response.json({
        file,
        routes: await readRoutes(),
        ideModelIds: await ideModelIds(),
      });
    } catch (err) {
      return Response.json({ error: message(err) }, { status: 500 });
    }
  },

  /**
   * Checks the body the way the build does, then replaces signs.json. A rejected
   * body (400) leaves the file as it was; a failed read of the game files is 500.
   */
  async PUT(ctx) {
    let body: unknown;
    try {
      body = await ctx.req.json();
    } catch {
      return Response.json({ error: "body is not JSON" }, { status: 400 });
    }
    try {
      const { signs } = await signPaths();
      await writeSignFile(signs, body, {
        routes: await readRoutes(),
        ideModels: await ideModelNames(),
        stockTextures: await stockTextureNames(txdNamesIn(body)),
        fonts: await signFonts(),
      });
      return Response.json({ ok: true });
    } catch (err) {
      const status = err instanceof SpecError ? 400 : 500;
      return Response.json({ error: message(err) }, { status });
    }
  },
});
