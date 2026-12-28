import { runAnomalyScan } from "@/lib/scanner.ts";
import { loadSource } from "@/lib/sources.ts";
import { define } from "@/utils/state.ts";

export const handler = define.handlers({
  async GET(ctx) {
    const sourceId = ctx.url.searchParams.get("source") ?? "repo";
    const district = ctx.url.searchParams.get("district") ?? "all";
    const source = await loadSource(sourceId);
    const items = runAnomalyScan(source, district);

    const counts = { critical: 0, warning: 0, info: 0 };
    for (const item of items) counts[item.severity]++;

    return Response.json({
      source: source.info.id,
      district,
      counts,
      items,
    });
  },
});
