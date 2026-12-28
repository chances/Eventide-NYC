import { HttpError } from "fresh";
import { loadSource } from "@/lib/sources.ts";
import { define } from "@/utils/state.ts";

export const handler = define.handlers({
  async GET(ctx) {
    const name = ctx.params.name;
    const sourceId = ctx.url.searchParams.get("source") ?? "repo";
    const source = await loadSource(sourceId);
    const col = source.colByName.get(name.toLowerCase());
    if (!col) {
      throw new HttpError(404, `COL not found: ${name}`);
    }

    return Response.json({
      name: col.name,
      file: col.file,
      bodyBytes: col.bodyBytes,
      bounds: col.bounds,
      spheres: col.spheres,
      boxes: col.boxes,
      verts: Array.from(col.verts),
      faces: Array.from(col.faces),
      degenerateCount: col.degenerateCount,
      oobCount: col.oobCount,
      nanCount: col.nanCount,
      duplicateCount: col.duplicateCount,
      invertedFloorCount: col.invertedFloorCount,
    });
  },
});
