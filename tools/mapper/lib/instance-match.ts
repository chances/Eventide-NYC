// Re-finds a placed object for a saved annotation change. Tries the stored
// instanceKey first (only if it still names the same object), then the nearest
// instance of the same object within a tolerance of the stored origin.

import type { IplInstance, Vec3 } from "./types.ts";

export const MATCH_TOLERANCE_M = 1.0;

export interface MatchTarget {
  instanceKey?: string;
  objectId: number;
  objectName: string;
  pos: Vec3;
}

export interface MatchResult {
  instance: IplInstance;
  via: "key" | "position";
}

function sameObject(inst: IplInstance, target: MatchTarget): boolean {
  return inst.id === target.objectId &&
    inst.name.toLowerCase() === target.objectName.toLowerCase();
}

export function matchInstance(
  target: MatchTarget,
  instances: readonly IplInstance[],
  tolerance = MATCH_TOLERANCE_M,
): MatchResult | null {
  if (target.instanceKey) {
    const byKey = instances.find((i) => i.key === target.instanceKey);
    if (byKey && sameObject(byKey, target)) {
      return { instance: byKey, via: "key" };
    }
  }
  let best: IplInstance | null = null;
  let bestD = tolerance;
  for (const inst of instances) {
    if (!sameObject(inst, target)) continue;
    const d = Math.hypot(
      inst.pos[0] - target.pos[0],
      inst.pos[1] - target.pos[1],
      inst.pos[2] - target.pos[2],
    );
    if (d <= bestD) {
      bestD = d;
      best = inst;
    }
  }
  return best ? { instance: best, via: "position" } : null;
}
