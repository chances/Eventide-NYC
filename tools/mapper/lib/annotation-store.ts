import type {
  AnnotationCarPath,
  AnnotationChange,
  AnnotationItem,
  AnnotationPose,
  AnnotationRelated,
  Quat4,
  Vec3,
} from "./types.ts";

/**
 * @remarks Only a missing file reads as empty. Any other read or parse error
 * throws, so a damaged annotations file is never overwritten. Writes go to a
 * temp file and are renamed into place.
 */

export interface AnnotationsFile {
  version: 1;
  items: AnnotationItem[];
}

/** Returns the car path link for a point, or undefined when none is close enough. */
export type CarPathResolver = (
  sourceId: string,
  coords: Vec3,
) => Promise<AnnotationCarPath | undefined>;

const CHANGE_OPS = new Set(["move", "add", "remove"]);

export function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export function sanitizeVec3(v: unknown): Vec3 | undefined {
  if (!Array.isArray(v) || v.length !== 3) return undefined;
  if (!v.every(isFiniteNumber)) return undefined;
  return [v[0], v[1], v[2]];
}

export function sanitizeQuat(v: unknown): Quat4 | undefined {
  if (!Array.isArray(v) || v.length !== 4) return undefined;
  if (!v.every(isFiniteNumber)) return undefined;
  return [v[0], v[1], v[2], v[3]];
}

function sanitizePose(v: unknown): AnnotationPose | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const pos = sanitizeVec3(o.pos);
  const rot = sanitizeQuat(o.rot);
  if (!pos || !rot) return undefined;
  return { pos, rot };
}

export function sanitizeCamera(
  v: unknown,
): { pos: Vec3; target: Vec3 } | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const pos = sanitizeVec3(o.pos);
  const target = sanitizeVec3(o.target);
  if (!pos || !target) return undefined;
  return { pos, target };
}

/** Keeps only well-formed change entries. Returns undefined when the input is not an array. */
export function sanitizeChanges(v: unknown): AnnotationChange[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: AnnotationChange[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    if (typeof o.op !== "string" || !CHANGE_OPS.has(o.op)) continue;
    if (!isFiniteNumber(o.objectId)) continue;
    const change: AnnotationChange = {
      op: o.op as AnnotationChange["op"],
      objectId: o.objectId,
      objectName: String(o.objectName ?? ""),
    };
    if (typeof o.instanceKey === "string" && o.instanceKey.trim()) {
      change.instanceKey = o.instanceKey.trim();
    }
    if (typeof o.sourceFile === "string" && o.sourceFile.trim()) {
      change.sourceFile = o.sourceFile.trim();
    }
    const from = sanitizePose(o.from);
    if (from) change.from = from;
    const to = sanitizePose(o.to);
    if (to) change.to = to;
    if (isFiniteNumber(o.headingDelta)) change.headingDelta = o.headingDelta;
    if (change.op === "add" && !change.to) continue;
    if (change.op !== "add" && !change.instanceKey) continue;
    if (change.op === "move" && !change.to) continue;
    out.push(change);
  }
  return out;
}

/** Keeps only well-formed related-object entries. Undefined when the input is not an array. */
export function sanitizeRelated(v: unknown): AnnotationRelated[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: AnnotationRelated[] = [];
  for (const raw of v) {
    if (!raw || typeof raw !== "object") continue;
    const o = raw as Record<string, unknown>;
    const pos = sanitizeVec3(o.pos);
    if (typeof o.instanceKey !== "string" || !o.instanceKey) continue;
    if (!isFiniteNumber(o.objectId) || !pos) continue;
    out.push({
      instanceKey: o.instanceKey,
      objectId: o.objectId,
      objectName: String(o.objectName ?? ""),
      pos,
    });
  }
  return out;
}

/** Scalar and link fields shared by POST and PUT. Only keys present in the body are returned. */
export function pickEditableFields(
  body: Record<string, unknown>,
): Partial<AnnotationItem> {
  const out: Partial<AnnotationItem> = {};
  if (typeof body.sourceId === "string" && body.sourceId.trim()) {
    out.sourceId = body.sourceId.trim();
  }
  if (typeof body.instanceKey === "string" && body.instanceKey.trim()) {
    out.instanceKey = body.instanceKey.trim();
  }
  if (isFiniteNumber(body.objectId)) out.objectId = body.objectId;
  if (typeof body.objectName === "string") out.objectName = body.objectName;
  if (typeof body.sourceFile === "string" && body.sourceFile.trim()) {
    out.sourceFile = body.sourceFile.trim();
  }
  const changes = sanitizeChanges(body.changes);
  if (changes) out.changes = changes;
  const related = sanitizeRelated(body.related);
  if (related) out.related = related;
  return out;
}

/**
 * Reads the annotations file. A missing file is an empty list. Any other read,
 * parse or shape error throws, so a damaged file is never silently replaced.
 */
export async function readAnnotationsFile(
  path: string,
): Promise<AnnotationsFile> {
  let text: string;
  try {
    text = await Deno.readTextFile(path);
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) return { version: 1, items: [] };
    throw err;
  }
  const parsed = JSON.parse(text) as Partial<AnnotationsFile>;
  if (!parsed || !Array.isArray(parsed.items)) {
    throw new Error(`${path}: expected an "items" array`);
  }
  return parsed as AnnotationsFile;
}

/** Writes to a temp file beside the target, then renames it over the target. */
export async function writeAnnotationsFile(
  path: string,
  data: AnnotationsFile,
): Promise<void> {
  const tmp = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await Deno.writeTextFile(tmp, JSON.stringify(data, null, 2) + "\n");
    await Deno.rename(tmp, path);
  } catch (err) {
    await Deno.remove(tmp).catch(() => {});
    throw err;
  }
}

async function withCarPath(
  item: AnnotationItem,
  resolver: CarPathResolver,
  sourceId: string,
): Promise<AnnotationItem> {
  const link = await resolver(sourceId, item.coords);
  const { carPath: _old, ...rest } = item;
  return link ? { ...rest, carPath: link } : rest;
}

export async function createAnnotation(
  path: string,
  body: Record<string, unknown>,
  resolver: CarPathResolver,
  now: () => string = () => new Date().toISOString(),
): Promise<{ item: AnnotationItem; items: AnnotationItem[] }> {
  const data = await readAnnotationsFile(path);
  const sourceId = typeof body.sourceId === "string" && body.sourceId.trim()
    ? body.sourceId.trim()
    : "repo";
  const draft: AnnotationItem = {
    id: typeof body.id === "string" && body.id ? body.id : `ann-${Date.now()}`,
    title: String(body.title ?? "Untitled issue").slice(0, 120),
    coords: sanitizeVec3(body.coords) ?? [0, 0, 0],
    camera: sanitizeCamera(body.camera) ?? {
      pos: [0, 0, 50],
      target: [0, 0, 0],
    },
    objectName: String(body.objectName ?? ""),
    category: String(body.category ?? "general"),
    status: body.status === "resolved" ? "resolved" : "open",
    note: String(body.note ?? ""),
    createdAt: now(),
    ...pickEditableFields(body),
  };
  const item = await withCarPath(draft, resolver, sourceId);
  data.items.unshift(item);
  await writeAnnotationsFile(path, data);
  return { item, items: data.items };
}

/** Returns null when the id is unknown. Fields absent from the body are left unchanged. */
export async function updateAnnotation(
  path: string,
  body: Record<string, unknown> & { id: string },
  resolver: CarPathResolver,
): Promise<{ item: AnnotationItem; items: AnnotationItem[] } | null> {
  const data = await readAnnotationsFile(path);
  const idx = data.items.findIndex((i) => i.id === body.id);
  if (idx === -1) return null;
  const cur = data.items[idx];
  const next: AnnotationItem = { ...cur, ...pickEditableFields(body) };
  if (body.title !== undefined) {
    next.title = String(body.title).slice(0, 120);
  }
  if (body.status !== undefined) {
    next.status = body.status === "resolved" ? "resolved" : "open";
  }
  if (body.note !== undefined) next.note = String(body.note);
  if (body.category !== undefined) next.category = String(body.category);
  const coords = sanitizeVec3(body.coords);
  if (coords) next.coords = coords;
  const camera = sanitizeCamera(body.camera);
  if (camera) next.camera = camera;

  const sourceId = next.sourceId ?? "repo";
  // Re-link only when the point moved; untouched items keep what they stored
  const item = coords !== undefined
    ? await withCarPath(next, resolver, sourceId)
    : next;
  data.items[idx] = item;
  await writeAnnotationsFile(path, data);
  return { item, items: data.items };
}

export async function deleteAnnotation(
  path: string,
  id: string,
): Promise<AnnotationItem[]> {
  const data = await readAnnotationsFile(path);
  data.items = data.items.filter((i) => i.id !== id);
  await writeAnnotationsFile(path, data);
  return data.items;
}
