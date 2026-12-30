/**
 * Applies the mapper's annotation changes (tools/mapper/annotations.json) to the
 * IPL placements in data/maps and marks finished annotations resolved.
 *
 * @remarks Resolved annotations are applied again on every build, since map generators
 * can rewrite an IPL. Placements are matched by object id and pose, never by the
 * line number in `instanceKey`.
 *
 * A removal whose placement is not found leaves an open annotation open with a
 * warning, and counts as applied once the annotation is resolved. Deleting a
 * resolved annotation stops it being re-applied, but does not revert the IPL.
 */

import { dirname, join } from "@std/path";
import {
  readAnnotationsFile,
  writeAnnotationsFile,
} from "../tools/mapper/lib/annotation-store.ts";
import type {
  AnnotationChange,
  AnnotationItem,
  AnnotationPose,
} from "../tools/mapper/lib/types.ts";

const POS_EPS = 0.01;
const ROT_EPS = 0.001;

type Pos = AnnotationPose["pos"];

function samePos(a: Pos, b: Pos): boolean {
  return a.every((v, i) => Math.abs(v - b[i]) <= POS_EPS);
}

function samePose(a: AnnotationPose, b: AnnotationPose): boolean {
  if (!samePos(a.pos, b.pos)) return false;
  // q and -q are the same rotation
  return [1, -1].some((s) =>
    a.rot.every((v, i) => Math.abs(v - s * b.rot[i]) <= ROT_EPS)
  );
}

function num(v: number): string {
  return String(Number(v.toFixed(6)));
}

function poseFields(p: AnnotationPose): { pos: string[]; rot: string[] } {
  return { pos: p.pos.map(num), rot: p.rot.map(num) };
}

/** `id, name, x, y, z, sx, sy, sz, rx, ry, rz, rw` */
function parseInst(line: string) {
  const f = line.split(",").map((s) => s.trim());
  if (f.length !== 12) return null;
  const n = f.map(Number);
  return {
    id: n[0],
    fields: f,
    pose: {
      pos: [n[2], n[3], n[4]],
      rot: [n[8], n[9], n[10], n[11]],
    } as AnnotationPose,
  };
}

/** Line indexes of the placements inside the `inst` section, and its `end`. */
function instSection(lines: string[]): { rows: number[]; end: number } {
  const start = lines.findIndex((l) => l.trim() === "inst");
  const rows: number[] = [];
  if (start === -1) return { rows, end: -1 };
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].trim() === "end") return { rows, end: i };
    rows.push(i);
  }
  return { rows, end: -1 };
}

/** Finds a placement of the object, preferring a full pose match over position alone. */
function findRow(
  lines: string[],
  objectId: number,
  pose: AnnotationPose,
  exact: boolean,
): number {
  const rows = instSection(lines).rows.filter((i) =>
    parseInst(lines[i])?.id === objectId
  );
  const full = rows.find((i) => samePose(parseInst(lines[i])!.pose, pose));
  if (full !== undefined) return full;
  if (exact) return -1;
  return rows.find((i) => samePos(parseInst(lines[i])!.pose.pos, pose.pos)) ??
    -1;
}

/**
 * Whether later changes already carried this object on from `pose`: it is at a
 * pose they moved it to, or they removed it.
 */
function superseded(
  lines: string[],
  change: AnnotationChange,
  pose: AnnotationPose,
  later: AnnotationChange[],
): boolean {
  let cur = pose;
  for (const next of later) {
    if (next.objectId !== change.objectId) continue;
    if (next.sourceFile !== change.sourceFile) continue;
    if (!next.from || !samePose(next.from, cur)) continue;
    if (next.op === "remove") return true;
    cur = next.to!;
    if (findRow(lines, change.objectId, cur, true) !== -1) return true;
  }
  return false;
}

/** Applies one change in place. Returns false when the placement cannot be found. */
function applyChange(
  lines: string[],
  change: AnnotationChange,
  later: AnnotationChange[],
  wasResolved: boolean,
): boolean {
  const { objectId, from, to } = change;
  if (to && findRow(lines, objectId, to, true) !== -1) return true;
  if (to && superseded(lines, change, to, later)) return true;

  if (change.op === "add") {
    const { end } = instSection(lines);
    if (end === -1) return false;
    const { pos, rot } = poseFields(to!);
    lines.splice(
      end,
      0,
      [objectId, change.objectName, ...pos, 1, 1, 1, ...rot].join(", "),
    );
    return true;
  }

  if (!from) return false;
  const row = findRow(lines, objectId, from, false);
  if (change.op === "remove") {
    if (row === -1) return wasResolved;
    lines.splice(row, 1);
    return true;
  }
  if (row === -1) return false;
  const f = parseInst(lines[row])!.fields;
  const { pos, rot } = poseFields(to!);
  lines[row] = [f[0], f[1], ...pos, f[5], f[6], f[7], ...rot].join(", ");
  return true;
}

function sourceFileOf(change: AnnotationChange): string | null {
  const file = change.sourceFile;
  if (!file || file.includes("..") || !/\.ipl$/i.test(file)) return null;
  return file;
}

/** Changes the build applies: repo annotations only, oldest first. */
function applicable(items: AnnotationItem[]): AnnotationItem[] {
  return items
    .filter((i) => (i.sourceId ?? "repo") === "repo" && i.changes?.length)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Edits the IPL texts in `maps`. `done` lists annotations whose changes all hold. */
export function applyChanges(
  maps: Map<string, string>,
  items: AnnotationItem[],
): { done: string[]; warnings: string[] } {
  const todo = applicable(items).flatMap((item) =>
    item.changes!.map((change) => ({ item, change }))
  );
  const all = todo.map((t) => t.change);
  const failed = new Set<string>();
  const warnings: string[] = [];

  todo.forEach(({ item, change }, index) => {
    const file = sourceFileOf(change);
    const text = file === null ? undefined : maps.get(file);
    let applied = false;
    if (file !== null && text !== undefined) {
      const eol = text.includes("\r\n") ? "\r\n" : "\n";
      const lines = text.split(eol);
      applied = applyChange(
        lines,
        change,
        all.slice(index + 1),
        item.status === "resolved",
      );
      if (applied) maps.set(file, lines.join(eol));
    }
    if (!applied) {
      failed.add(item.id);
      warnings.push(
        `"${item.title}": could not ${change.op} ${change.objectName} in ${
          change.sourceFile ?? "(no source file)"
        }`,
      );
    }
  });

  const done = applicable(items).map((i) => i.id).filter((id) =>
    !failed.has(id)
  );
  return { done, warnings };
}

async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(path);
  } catch (err) {
    if (err instanceof Deno.errors.NotFound) return undefined;
    throw err;
  }
}

export async function applyAnnotations(opts: {
  annotationsPath: string;
  mapsDir: string;
  gameMapsDir: string;
}): Promise<{ written: string[]; resolved: string[]; warnings: string[] }> {
  const data = await readAnnotationsFile(opts.annotationsPath);
  const maps = new Map<string, string>();
  const repoText = new Map<string, string | undefined>();
  const files = new Set(
    applicable(data.items).flatMap((i) => i.changes!.map(sourceFileOf)),
  );
  for (const file of files) {
    if (file === null) continue;
    const own = await readIfExists(join(opts.mapsDir, file));
    const text = own ?? await readIfExists(join(opts.gameMapsDir, file));
    repoText.set(file, own);
    if (text !== undefined) maps.set(file, text);
  }
  const seeded = new Map(maps);

  const { done, warnings } = applyChanges(maps, data.items);

  const written: string[] = [];
  for (const [file, text] of maps) {
    // An untouched game file is not copied into the repo
    if (text === (repoText.get(file) ?? seeded.get(file))) continue;
    const path = join(opts.mapsDir, file);
    await Deno.mkdir(dirname(path), { recursive: true });
    await Deno.writeTextFile(path, text);
    written.push(file);
  }

  const resolved: string[] = [];
  for (const item of data.items) {
    if (item.status === "open" && done.includes(item.id)) {
      item.status = "resolved";
      resolved.push(item.id);
    }
  }
  if (resolved.length > 0) {
    await writeAnnotationsFile(opts.annotationsPath, data);
  }
  return { written, resolved, warnings };
}
