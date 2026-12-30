import { join } from "@std/path";
import { nearestCarPathSegment } from "@/lib/car-paths.ts";
import {
  type AnnotationsFile,
  type CarPathResolver,
  createAnnotation,
  deleteAnnotation,
  readAnnotationsFile,
  updateAnnotation,
} from "@/lib/annotation-store.ts";
import { loadRepoEnv } from "@/lib/env.ts";
import { loadSource } from "@/lib/sources.ts";
import type { AnnotationItem } from "@/lib/types.ts";
import { define } from "@/utils/state.ts";

async function annotationsPath(): Promise<string> {
  const env = await loadRepoEnv();
  return join(env.repoRoot, "tools", "mapper", "annotations.json");
}

/** Links a point to the nearest game car path. Any load failure means no link. */
const resolveCarPath: CarPathResolver = async (sourceId, coords) => {
  try {
    const src = await loadSource(sourceId);
    return nearestCarPathSegment(coords, src.instances, src.carPathsById);
  } catch {
    return undefined;
  }
};

export const handler = define.handlers({
  async GET() {
    const data: AnnotationsFile = await readAnnotationsFile(
      await annotationsPath(),
    );
    return Response.json(data);
  },

  async POST(ctx) {
    const body = await ctx.req.json() as Record<string, unknown>;
    const { item, items } = await createAnnotation(
      await annotationsPath(),
      body,
      resolveCarPath,
    );
    return Response.json({ item, items }, { status: 201 });
  },

  async PUT(ctx) {
    const body = await ctx.req.json() as Record<string, unknown> & {
      id: string;
    };
    const res = await updateAnnotation(
      await annotationsPath(),
      body,
      resolveCarPath,
    );
    if (!res) return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json({ item: res.item, items: res.items });
  },

  async DELETE(ctx) {
    const id = ctx.url.searchParams.get("id");
    if (!id) {
      return Response.json({ error: "Missing id" }, { status: 400 });
    }
    const items: AnnotationItem[] = await deleteAnnotation(
      await annotationsPath(),
      id,
    );
    return Response.json({ ok: true, items });
  },
});
