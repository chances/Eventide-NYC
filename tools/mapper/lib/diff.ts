import type { LoadedSource } from "./sources.ts";
import type { IplInstance } from "./types.ts";

export interface DiffResult {
  instances: IplInstance[];
  summary: {
    added: number;
    removed: number;
    moved: number;
    changed: number;
  };
}

function instSig(inst: IplInstance): string {
  return `${inst.id}:${inst.name.toLowerCase()}:${inst.pos[0].toFixed(1)},${
    inst.pos[1].toFixed(1)
  },${inst.pos[2].toFixed(1)}`;
}

export function diffSources(
  primary: LoadedSource,
  compare: LoadedSource,
): DiffResult {
  const cmpBySig = new Map<string, IplInstance>();
  const cmpByName = new Map<string, IplInstance[]>();

  for (const inst of compare.instances) {
    cmpBySig.set(instSig(inst), inst);
    const k = inst.name.toLowerCase();
    const list = cmpByName.get(k);
    if (list) list.push(inst);
    else cmpByName.set(k, [inst]);
  }

  let added = 0;
  let removed = 0;
  let moved = 0;
  let changed = 0;

  const matchedCompare = new Set<string>();
  const out: IplInstance[] = primary.instances.map((inst) => {
    const exact = cmpBySig.get(instSig(inst));
    if (exact) {
      matchedCompare.add(exact.key);
      const colDelta = (inst.colBodyBytes ?? 0) - (exact.colBodyBytes ?? 0);
      if (
        colDelta !== 0 || inst.hasCol !== exact.hasCol ||
        inst.hasDff !== exact.hasDff
      ) {
        changed++;
        return {
          ...inst,
          diffStatus: "changed",
          diffDetail: colDelta !== 0
            ? `COL delta ${colDelta > 0 ? "+" : ""}${colDelta} B`
            : `Asset presence changed (COL:${exact.hasCol}->${inst.hasCol}, DFF:${exact.hasDff}->${inst.hasDff})`,
        };
      }
      return { ...inst, diffStatus: "unchanged" };
    }

    const sameName = cmpByName.get(inst.name.toLowerCase());
    if (sameName && sameName.length > 0) {
      const nearest = sameName[0];
      matchedCompare.add(nearest.key);
      const dist = Math.hypot(
        inst.pos[0] - nearest.pos[0],
        inst.pos[1] - nearest.pos[1],
        inst.pos[2] - nearest.pos[2],
      );
      if (dist > 0.25) {
        moved++;
        return {
          ...inst,
          diffStatus: "moved",
          diffDetail: `Moved ${dist.toFixed(2)} m from (${
            nearest.pos.map((v) => v.toFixed(1)).join(", ")
          })`,
        };
      }
      changed++;
      return {
        ...inst,
        diffStatus: "changed",
        diffDetail: "Transform/metadata changed",
      };
    }

    added++;
    return {
      ...inst,
      diffStatus: "added",
      diffDetail: "Only in primary source",
    };
  });

  for (const inst of compare.instances) {
    if (!matchedCompare.has(inst.key)) {
      removed++;
      out.push({
        ...inst,
        key: `removed:${inst.key}`,
        diffStatus: "removed",
        diffDetail: "Only in compare baseline",
      });
    }
  }

  return {
    instances: out,
    summary: { added, removed, moved, changed },
  };
}
