import { join } from "@std/path";
import { define } from "@/utils/state.ts";
import { signPaths } from "@/lib/server.ts";

const FILES: Record<string, string> = {
  bold: "Overpass-Bold.ttf",
  semibold: "Overpass-SemiBold.ttf",
};

export const handler = define.handlers({
  /** TTF bytes of the Overpass weight `weight` (bold or semibold). */
  async GET(ctx) {
    const file = FILES[ctx.url.searchParams.get("weight") ?? ""];
    if (file === undefined) {
      return Response.json({ error: "weight must be bold or semibold" }, {
        status: 400,
      });
    }
    const bytes = await Deno.readFile(join((await signPaths()).fontsDir, file));
    return new Response(bytes, {
      headers: { "content-type": "font/ttf", "cache-control": "max-age=3600" },
    });
  },
});
