import { diffSources } from "@/lib/diff.ts";
import { loadSource } from "@/lib/sources.ts";
import {
  CAMERA_PRESETS,
  HARD_COL_BODY_BYTES,
  MAX_COL_BODY_BYTES,
  type WorldPayload,
} from "@/lib/types.ts";
import { define } from "@/utils/state.ts";

export const handler = define.handlers({
  async GET(ctx) {
    const sourceId = ctx.url.searchParams.get("source") ?? "repo";
    const compareId = ctx.url.searchParams.get("compare") ?? "";
    const reload = ctx.url.searchParams.get("reload") === "1";

    const primary = await loadSource(sourceId, reload);
    const compare = compareId && compareId !== sourceId
      ? await loadSource(compareId, reload)
      : null;

    const diff = compare ? diffSources(primary, compare) : null;

    let overWarn = 0;
    let overHard = 0;
    for (const c of primary.colEntries) {
      if (c.bodyBytes > HARD_COL_BODY_BYTES) overHard++;
      else if (c.bodyBytes > MAX_COL_BODY_BYTES) overWarn++;
    }

    const largest = [...primary.colEntries]
      .sort((a, b) => b.bodyBytes - a.bodyBytes)
      .slice(0, 12)
      .map((c) => ({ name: c.name, file: c.file, bytes: c.bodyBytes }));

    const payload: WorldPayload = {
      source: primary.info,
      compare: compare?.info ?? null,
      districts: primary.districts,
      presets: CAMERA_PRESETS,
      instances: diff ? diff.instances : primary.instances,
      colStats: {
        fileCount: primary.colFileCount,
        entryCount: primary.colEntries.length,
        overWarn,
        overHard,
        largest,
      },
      diffSummary: diff?.summary ?? null,
    };

    return Response.json(payload);
  },
});
