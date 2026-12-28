import { getMapSplines } from "./routes.ts";
import type { LoadedSource } from "./sources.ts";
import {
  type AnomalyItem,
  HARD_COL_BODY_BYTES,
  MAX_COL_BODY_BYTES,
  type Vec3,
} from "./types.ts";

function pointInTri2D(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): boolean {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

function triZAt(
  px: number,
  py: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): number | null {
  if (!pointInTri2D(px, py, ax, ay, bx, by, cx, cy)) return null;
  const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(det) < 1e-6) return null;
  const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / det;
  const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / det;
  const l3 = 1 - l1 - l2;
  return l1 * az + l2 * bz + l3 * cz;
}

export function runAnomalyScan(
  source: LoadedSource,
  districtFilter?: string,
): AnomalyItem[] {
  const items: AnomalyItem[] = [];
  let seq = 1;
  const push = (a: Omit<AnomalyItem, "id">) => {
    items.push({ id: `anom-${seq++}`, ...a });
  };

  const insts = districtFilter && districtFilter !== "all"
    ? source.instances.filter((i) => i.district === districtFilter)
    : source.instances;

  // 1. Missing assets (DFF, COL, TXD, IDE)
  const seenMissing = new Set<string>();
  for (const inst of insts) {
    if (!inst.hasIde) {
      const k = `ide:${inst.id}:${inst.name}`;
      if (!seenMissing.has(k)) {
        seenMissing.add(k);
        push({
          severity: "warning",
          category: "missing-asset",
          title: `Missing IDE entry for ${inst.name}`,
          detail:
            `IPL id ${inst.id} in ${inst.sourceFile} has no matching IDE definition.`,
          objectName: inst.name,
          file: inst.sourceFile,
          coords: inst.pos,
        });
      }
    }
    if (!inst.hasDff) {
      const k = `dff:${inst.name}`;
      if (!seenMissing.has(k)) {
        seenMissing.add(k);
        push({
          severity: "critical",
          category: "missing-asset",
          title: `Missing DFF mesh: ${inst.name}`,
          detail:
            `Placed in ${inst.sourceFile} but ${inst.name}.dff was not found.`,
          objectName: inst.name,
          file: inst.sourceFile,
          coords: inst.pos,
        });
      }
    }
    if (!inst.isLod && !inst.hasCol) {
      const k = `col:${inst.name}`;
      if (!seenMissing.has(k)) {
        seenMissing.add(k);
        push({
          severity: "critical",
          category: "missing-asset",
          title: `Missing COL collision: ${inst.name}`,
          detail:
            `Non-LOD placement in ${inst.sourceFile} has no COLL entry (players can fall through).`,
          objectName: inst.name,
          file: inst.sourceFile,
          coords: inst.pos,
        });
      }
    }
    if (inst.txd && !inst.hasTxd) {
      const k = `txd:${inst.txd}`;
      if (!seenMissing.has(k)) {
        seenMissing.add(k);
        push({
          severity: "warning",
          category: "missing-asset",
          title: `Missing TXD archive: ${inst.txd}.txd`,
          detail: `Referenced by ${inst.name} in ${inst.sourceFile}.`,
          objectName: inst.name,
          file: inst.sourceFile,
          coords: inst.pos,
        });
      }
    }

    // 5. Draw distance / LOD sanity
    if (!inst.isLod && inst.drawDist > 0 && inst.drawDist < 40) {
      push({
        severity: "info",
        category: "lod-draw",
        title: `Very short draw distance (${inst.drawDist}m): ${inst.name}`,
        detail: `May pop out prematurely in ${inst.sourceFile}.`,
        objectName: inst.name,
        file: inst.sourceFile,
        coords: inst.pos,
      });
    }
  }

  // Build quick lookup from col name to an instance position
  const firstPos = new Map<string, Vec3>();
  for (const inst of source.instances) {
    const k = inst.name.toLowerCase();
    if (!firstPos.has(k)) firstPos.set(k, inst.pos);
  }

  // 2 & 3. COLL limits, degenerate/OOB/NaN geometry, inverted normals
  for (const col of source.colEntries) {
    const pos = firstPos.get(col.name.toLowerCase()) ?? col.bounds.center;

    if (col.bodyBytes > HARD_COL_BODY_BYTES) {
      push({
        severity: "critical",
        category: "col-limit",
        title: `COLL exceeds 55 KB crash limit: ${col.name}`,
        detail:
          `${col.bodyBytes} B > ${HARD_COL_BODY_BYTES} B work_buff in ${col.file}. Corrupts aSkidmarks.`,
        objectName: col.name,
        file: col.file,
        coords: pos,
      });
    } else if (col.bodyBytes > MAX_COL_BODY_BYTES) {
      push({
        severity: "warning",
        category: "col-limit",
        title: `COLL near 55 KB limit: ${col.name}`,
        detail:
          `${col.bodyBytes} B > ${MAX_COL_BODY_BYTES} B ceiling in ${col.file}.`,
        objectName: col.name,
        file: col.file,
        coords: pos,
      });
    }

    if (col.nanCount > 0 || col.oobCount > 0) {
      push({
        severity: "critical",
        category: "degenerate-geo",
        title: `Invalid COL data in ${col.name}`,
        detail:
          `NaN values: ${col.nanCount}, OOB face indices: ${col.oobCount} (${col.file}).`,
        objectName: col.name,
        file: col.file,
        coords: pos,
      });
    }

    if (col.degenerateCount > 0) {
      push({
        severity: "warning",
        category: "degenerate-geo",
        title: `Degenerate COL faces in ${col.name}`,
        detail:
          `${col.degenerateCount} zero-area/collapsed faces, ${col.duplicateCount} duplicates (${col.file}).`,
        objectName: col.name,
        file: col.file,
        coords: pos,
      });
    }

    if (col.invertedFloorCount > 4) {
      push({
        severity: "warning",
        category: "inverted-normal",
        title: `Downward/inverted COL faces in ${col.name}`,
        detail:
          `${col.invertedFloorCount} faces have nz < -0.75 (check winding for single-sided collision).`,
        objectName: col.name,
        file: col.file,
        coords: pos,
      });
    }

    // Bounding sphere sanity
    const diag = Math.hypot(
      col.bounds.max[0] - col.bounds.min[0],
      col.bounds.max[1] - col.bounds.min[1],
      col.bounds.max[2] - col.bounds.min[2],
    );
    if (col.bounds.radius > 0 && diag * 0.4 > col.bounds.radius + 5) {
      push({
        severity: "warning",
        category: "lod-draw",
        title: `Undersized COL bound sphere: ${col.name}`,
        detail: `Bound radius ${
          col.bounds.radius.toFixed(1)
        }m < bbox half-diag ${(diag * 0.5).toFixed(1)}m.`,
        objectName: col.name,
        file: col.file,
        coords: pos,
      });
    }
  }

  // 4. Spline raycast gap detector
  const splines = getMapSplines();
  for (const spline of splines) {
    if (spline.points.length < 2) continue;
    for (let i = 0; i < spline.points.length; i++) {
      const [px, py, pz] = spline.points[i];
      let bestFloorZ: number | null = null;

      for (const inst of source.instances) {
        if (!inst.hasCol) continue;
        // Quick distance cull
        if (Math.hypot(inst.pos[0] - px, inst.pos[1] - py) > 350) continue;
        const col = source.colByName.get(inst.name.toLowerCase());
        if (!col) continue;

        const lx = px - inst.pos[0];
        const ly = py - inst.pos[1];
        const nf = col.faces.length / 4;
        for (let fi = 0; fi < nf; fi++) {
          const a = col.faces[fi * 4];
          const b = col.faces[fi * 4 + 1];
          const c = col.faces[fi * 4 + 2];
          if (
            a * 3 + 2 >= col.verts.length || b * 3 + 2 >= col.verts.length ||
            c * 3 + 2 >= col.verts.length
          ) {
            continue;
          }
          const z = triZAt(
            lx,
            ly,
            col.verts[a * 3],
            col.verts[a * 3 + 1],
            col.verts[a * 3 + 2],
            col.verts[b * 3],
            col.verts[b * 3 + 1],
            col.verts[b * 3 + 2],
            col.verts[c * 3],
            col.verts[c * 3 + 1],
            col.verts[c * 3 + 2],
          );
          if (z !== null) {
            const worldZ = z + inst.pos[2];
            if (
              worldZ <= pz + 4 && (bestFloorZ === null || worldZ > bestFloorZ)
            ) {
              bestFloorZ = worldZ;
            }
          }
        }
      }

      if (bestFloorZ === null) {
        push({
          severity: "critical",
          category: "spline-gap",
          title: `No COL floor under ${spline.label} (pt ${i})`,
          detail: `Vertical raycast found no collision floor at (${
            px.toFixed(1)
          }, ${py.toFixed(1)}, ${pz.toFixed(1)}).`,
          objectName: spline.id,
          coords: [px, py, pz],
        });
      } else if (pz - bestFloorZ > 3.5) {
        push({
          severity: "warning",
          category: "spline-gap",
          title: `Z drop under ${spline.label} (pt ${i})`,
          detail: `Floor is ${(pz - bestFloorZ).toFixed(2)}m below spline Z (${
            bestFloorZ.toFixed(2)
          } vs ${pz.toFixed(2)}).`,
          objectName: spline.id,
          coords: [px, py, pz],
        });
      }
    }
  }

  const rank = { critical: 0, warning: 1, info: 2 };
  items.sort((a, b) => rank[a.severity] - rank[b.severity]);
  return items;
}
