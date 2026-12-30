import { searchModelNames } from "@/lib/ghosts.ts";
import { loadSource } from "@/lib/sources.ts";
import { define } from "@/utils/state.ts";

export const handler = define.handlers({
  async GET(ctx) {
    const sourceId = ctx.url.searchParams.get("source") ?? "repo";
    const q = ctx.url.searchParams.get("q") ?? "";
    const src = await loadSource(sourceId);
    const matches = searchModelNames(src.ideById.values(), q, 50);
    return Response.json({ matches });
  },
});
