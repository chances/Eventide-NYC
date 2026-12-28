import { join } from "@std/path";
import { loadRepoEnv } from "@/lib/env.ts";
import type { AnnotationItem } from "@/lib/types.ts";
import { define } from "@/utils/state.ts";

interface AnnotationsFile {
  version: 1;
  items: AnnotationItem[];
}

async function annotationsPath(): Promise<string> {
  const env = await loadRepoEnv();
  return join(env.repoRoot, "tools", "mapper", "annotations.json");
}

async function readAnnotations(): Promise<AnnotationsFile> {
  const path = await annotationsPath();
  try {
    const text = await Deno.readTextFile(path);
    const parsed = JSON.parse(text) as AnnotationsFile;
    if (Array.isArray(parsed.items)) return parsed;
  } catch {
    // initialize empty
  }
  return { version: 1, items: [] };
}

async function writeAnnotations(data: AnnotationsFile): Promise<void> {
  const path = await annotationsPath();
  await Deno.writeTextFile(path, JSON.stringify(data, null, 2) + "\n");
}

function pickAnnotationFields(
  body: Partial<AnnotationItem>,
): Pick<
  AnnotationItem,
  "sourceId" | "instanceKey" | "objectId" | "sourceFile" | "splineId"
> {
  const out: Pick<
    AnnotationItem,
    "sourceId" | "instanceKey" | "objectId" | "sourceFile" | "splineId"
  > = {};
  if (typeof body.sourceId === "string" && body.sourceId.trim()) {
    out.sourceId = body.sourceId.trim();
  }
  if (typeof body.instanceKey === "string" && body.instanceKey.trim()) {
    out.instanceKey = body.instanceKey.trim();
  }
  if (typeof body.objectId === "number" && Number.isFinite(body.objectId)) {
    out.objectId = body.objectId;
  }
  if (typeof body.sourceFile === "string" && body.sourceFile.trim()) {
    out.sourceFile = body.sourceFile.trim();
  }
  if (typeof body.splineId === "string" && body.splineId.trim()) {
    out.splineId = body.splineId.trim();
  }
  return out;
}

export const handler = define.handlers({
  async GET() {
    const data = await readAnnotations();
    return Response.json(data);
  },

  async POST(ctx) {
    const body = await ctx.req.json() as Partial<AnnotationItem>;
    const data = await readAnnotations();
    const item: AnnotationItem = {
      id: body.id ?? `ann-${Date.now()}`,
      title: String(body.title ?? "Untitled issue").slice(0, 120),
      coords: Array.isArray(body.coords) && body.coords.length === 3
        ? [
          Number(body.coords[0]),
          Number(body.coords[1]),
          Number(body.coords[2]),
        ]
        : [0, 0, 0],
      camera: body.camera ?? { pos: [0, 0, 50], target: [0, 0, 0] },
      ...pickAnnotationFields(body),
      objectName: String(body.objectName ?? ""),
      category: String(body.category ?? "general"),
      status: body.status === "resolved" ? "resolved" : "open",
      note: String(body.note ?? ""),
      createdAt: new Date().toISOString(),
    };
    data.items.unshift(item);
    await writeAnnotations(data);
    return Response.json({ item, items: data.items }, { status: 201 });
  },

  async PUT(ctx) {
    const body = await ctx.req.json() as Partial<AnnotationItem> & {
      id: string;
    };
    const data = await readAnnotations();
    const idx = data.items.findIndex((i) => i.id === body.id);
    if (idx === -1) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }
    const cur = data.items[idx];
    data.items[idx] = {
      ...cur,
      ...(body.title !== undefined
        ? { title: String(body.title).slice(0, 120) }
        : {}),
      ...(body.status !== undefined
        ? { status: body.status === "resolved" ? "resolved" : "open" }
        : {}),
      ...(body.note !== undefined ? { note: String(body.note) } : {}),
      ...(body.category !== undefined
        ? { category: String(body.category) }
        : {}),
      ...pickAnnotationFields(body),
    };
    await writeAnnotations(data);
    return Response.json({ item: data.items[idx], items: data.items });
  },

  async DELETE(ctx) {
    const id = ctx.url.searchParams.get("id");
    if (!id) {
      return Response.json({ error: "Missing id" }, { status: 400 });
    }
    const data = await readAnnotations();
    data.items = data.items.filter((i) => i.id !== id);
    await writeAnnotations(data);
    return Response.json({ ok: true, items: data.items });
  },
});
