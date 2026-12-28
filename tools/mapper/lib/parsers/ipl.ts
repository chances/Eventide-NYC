import type { Quat4, Vec3 } from "../types.ts";

export interface RawIplInst {
  id: number;
  name: string;
  pos: Vec3;
  scale: Vec3;
  rot: Quat4;
  sourceFile: string;
  district: string;
}

export function parseIpl(
  text: string,
  sourceFile: string,
  district: string,
): RawIplInst[] {
  const out: RawIplInst[] = [];
  let inInst = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const lower = line.toLowerCase();
    if (lower === "inst") {
      inInst = true;
      continue;
    }
    if (lower === "end") {
      inInst = false;
      continue;
    }
    if (!inInst) continue;

    const parts = line.split(/[,\s]+/).filter(Boolean);
    if (parts.length < 12) continue;

    const id = Number.parseInt(parts[0], 10);
    const name = parts[1];
    if (!Number.isFinite(id) || !name) continue;

    const px = Number.parseFloat(parts[2]);
    const py = Number.parseFloat(parts[3]);
    const pz = Number.parseFloat(parts[4]);
    const sx = Number.parseFloat(parts[5]);
    const sy = Number.parseFloat(parts[6]);
    const sz = Number.parseFloat(parts[7]);
    const rx = Number.parseFloat(parts[8]);
    const ry = Number.parseFloat(parts[9]);
    const rz = Number.parseFloat(parts[10]);
    const rw = Number.parseFloat(parts[11]);

    if (
      ![px, py, pz, sx, sy, sz, rx, ry, rz, rw].every((n) => Number.isFinite(n))
    ) {
      continue;
    }

    out.push({
      id,
      name,
      pos: [px, py, pz],
      scale: [sx, sy, sz],
      rot: [rx, ry, rz, rw],
      sourceFile,
      district,
    });
  }

  return out;
}
