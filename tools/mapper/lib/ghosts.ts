// Ghost model for mapper gestures. A ghost is a copy of an object the author
// is changing; the placed object itself is never edited. Pure: no rendering.

import { headingDeltaBetween, type Pose, toGameRot } from "./pose-math.ts";
import { matchInstance, type MatchTarget } from "./instance-match.ts";
import type {
  AnnotationChange,
  AnnotationRelated,
  IdeEntry,
  IplInstance,
  Quat4,
  Vec3,
} from "./types.ts";

/**
 * @remarks Untouched ghosts exist only to show transform mode. They are not
 * saved as changes, and their objects still count as related selections.
 */

export interface Ghost {
  id: string;
  kind: "existing" | "added";
  objectId: number;
  objectName: string;
  sourceFile?: string;
  instanceKey?: string; // existing only
  original: Pose; // placed pose (existing) or spawn pose (added)
  current: Pose;
  removed: boolean;
}

const EPS = 1e-6;

let ghostSeq = 0;

/** Session-unique ghost id. */
export function newGhostId(): string {
  ghostSeq++;
  return `ghost-${ghostSeq}`;
}

function samePose(a: Pose, b: Pose): boolean {
  for (let i = 0; i < 3; i++) {
    if (Math.abs(a.pos[i] - b.pos[i]) > EPS) return false;
  }
  for (let i = 0; i < 4; i++) {
    if (Math.abs(a.rot[i] - b.rot[i]) > EPS) return false;
  }
  return true;
}

function copyPose(p: Pose): Pose {
  return { pos: [...p.pos] as Vec3, rot: [...p.rot] as Quat4 };
}

export function ghostFromInstance(inst: IplInstance, id: string): Ghost {
  const pose: Pose = { pos: [...inst.pos], rot: [...inst.rot] };
  return {
    id,
    kind: "existing",
    objectId: inst.id,
    objectName: inst.name,
    sourceFile: inst.sourceFile,
    instanceKey: inst.key,
    original: pose,
    current: copyPose(pose),
    removed: false,
  };
}

export function ghostAdded(args: {
  id: string;
  objectId: number;
  objectName: string;
  sourceFile?: string;
  pose: Pose;
}): Ghost {
  return {
    id: args.id,
    kind: "added",
    objectId: args.objectId,
    objectName: args.objectName,
    sourceFile: args.sourceFile,
    original: copyPose(args.pose),
    current: copyPose(args.pose),
    removed: false,
  };
}

/** Per-ghost reset: back to the placed or spawn pose, and clears a removal mark. */
export function resetGhost(g: Ghost): Ghost {
  return { ...g, current: copyPose(g.original), removed: false };
}

export function ghostIsEdited(g: Ghost): boolean {
  return g.removed || !samePose(g.original, g.current);
}

/** Turns ghosts into annotation changes. Untouched existing ghosts produce nothing. */
export function ghostsToChanges(ghosts: readonly Ghost[]): AnnotationChange[] {
  const out: AnnotationChange[] = [];
  for (const g of ghosts) {
    const base = {
      objectId: g.objectId,
      objectName: g.objectName,
      ...(g.sourceFile ? { sourceFile: g.sourceFile } : {}),
    };
    if (g.kind === "added") {
      if (g.removed) continue; // an added ghost that is removed never happened
      out.push({ op: "add", ...base, to: copyPose(g.current) });
      continue;
    }
    if (g.removed) {
      out.push({
        op: "remove",
        instanceKey: g.instanceKey,
        ...base,
        from: copyPose(g.original),
      });
      continue;
    }
    if (samePose(g.original, g.current)) continue;
    out.push({
      op: "move",
      instanceKey: g.instanceKey,
      ...base,
      from: copyPose(g.original),
      to: copyPose(g.current),
      headingDelta: headingDeltaBetween(
        toGameRot(g.original.rot),
        toGameRot(g.current.rot),
      ),
    });
  }
  return out;
}

export interface RestoredGhosts {
  ghosts: Ghost[];
  /** Changes whose object could not be re-found. They stay in the saved data. */
  missing: AnnotationChange[];
}

/**
 * Rebuilds ghosts from saved changes. `newId` supplies ids for ghosts.
 * Existing-object changes are matched to live instances; unmatched ones are returned as missing.
 */
export function changesToGhosts(
  changes: readonly AnnotationChange[],
  instances: readonly IplInstance[],
  newId: () => string,
): RestoredGhosts {
  const ghosts: Ghost[] = [];
  const missing: AnnotationChange[] = [];
  for (const c of changes) {
    if (c.op === "add") {
      if (!c.to) {
        missing.push(c);
        continue;
      }
      ghosts.push(ghostAdded({
        id: newId(),
        objectId: c.objectId,
        objectName: c.objectName,
        sourceFile: c.sourceFile,
        pose: c.to,
      }));
      continue;
    }
    const seed = c.from ?? c.to;
    if (!seed) {
      missing.push(c);
      continue;
    }
    const target: MatchTarget = {
      instanceKey: c.instanceKey,
      objectId: c.objectId,
      objectName: c.objectName,
      pos: seed.pos,
    };
    const hit = matchInstance(target, instances);
    if (!hit) {
      missing.push(c);
      continue;
    }
    const ghost = ghostFromInstance(hit.instance, newId());
    if (c.op === "remove") {
      ghost.removed = true;
    } else if (c.to) {
      ghost.current = copyPose(c.to);
    }
    ghosts.push(ghost);
  }
  return { ghosts, missing };
}

/**
 * Ghosts for the given instance keys, creating any that are missing. `forKeys`
 * holds one ghost per key found, in key order. Keys without a live instance are skipped.
 */
export function ensureGhostsForKeys(
  ghosts: readonly Ghost[],
  keys: readonly string[],
  instances: readonly IplInstance[],
  newId: () => string,
): { ghosts: Ghost[]; forKeys: Ghost[] } {
  const byKey = new Map<string, Ghost>();
  for (const g of ghosts) {
    if (g.instanceKey) byKey.set(g.instanceKey, g);
  }
  const created: Ghost[] = [];
  const forKeys: Ghost[] = [];
  for (const key of keys) {
    let g = byKey.get(key);
    if (!g) {
      const inst = instances.find((i) => i.key === key);
      if (!inst) continue;
      g = ghostFromInstance(inst, newId());
      byKey.set(key, g);
      created.push(g);
    }
    forKeys.push(g);
  }
  return { ghosts: [...ghosts, ...created], forKeys };
}

/** Changes to save: edited ghosts first, then any missing changes kept as they were. */
export function changesForSave(
  ghosts: readonly Ghost[],
  missing: readonly AnnotationChange[],
): AnnotationChange[] {
  return [...ghostsToChanges(ghosts), ...missing];
}

/**
 * Selected objects that are not being changed are saved as related context.
 * An object whose ghost is untouched stays related; one with an edit is a change.
 */
export function relatedForSave(
  selected: readonly IplInstance[],
  ghosts: readonly Ghost[],
): AnnotationRelated[] {
  const edited = new Set(
    ghosts
      .filter(ghostIsEdited)
      .map((g) => g.instanceKey)
      .filter((k): k is string => Boolean(k)),
  );
  return selected
    .filter((i) => !edited.has(i.key))
    .map((i) => ({
      instanceKey: i.key,
      objectId: i.id,
      objectName: i.name,
      pos: [...i.pos] as Vec3,
    }));
}

export interface ModelMatch {
  id: number;
  name: string;
  txd: string;
  sourceFile: string;
}

/** Name search over IDE entries: substring match, exact and prefix matches first. */
export function searchModelNames(
  entries: Iterable<IdeEntry>,
  query: string,
  limit = 50,
): ModelMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const exact: ModelMatch[] = [];
  const prefix: ModelMatch[] = [];
  const contains: ModelMatch[] = [];
  const seen = new Set<string>();
  for (const e of entries) {
    const name = e.name.toLowerCase();
    if (!name.includes(q)) continue;
    const key = `${e.id}:${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const m: ModelMatch = {
      id: e.id,
      name: e.name,
      txd: e.txd,
      sourceFile: e.sourceFile,
    };
    if (name === q) exact.push(m);
    else if (name.startsWith(q)) prefix.push(m);
    else contains.push(m);
  }
  return [...exact, ...prefix, ...contains].slice(0, limit);
}
