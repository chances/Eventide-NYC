/**
 * Verifies interpolated Camera.SetFixedPosition paths in Sanny Builder scripts
 * against Staunton Island IPL + COL geometry (boxes and mesh faces).
 *
 * Usage:
 *   deno run --allow-read scripts/verify-camera-paths.ts [scriptPath]
 */

import { join } from "jsr:@std/path@1";

interface ColBox {
  min: [number, number, number];
  max: [number, number, number];
  mat: number;
  flag: number;
}

interface ColEntry {
  name: string;
  min: [number, number, number];
  max: [number, number, number];
  spheres: Array<{ c: [number, number, number]; r: number }>;
  boxes: ColBox[];
  verts: Array<[number, number, number]>;
  faces: Array<[number, number, number, number, number]>;
}

interface SolidPrimitive {
  pack: string;
  name: string;
  min: [number, number, number];
  max: [number, number, number];
  instMaxZ: number;
}

interface CameraSegment {
  label: string;
  line: number;
  from: [number, number, number];
  to: [number, number, number];
  lookTo?: [number, number, number];
}

const PACKS = ["COMNtop", "COMNbtm", "COMSE", "COMSW"] as const;

function rotVec(
  v: [number, number, number],
  q: [number, number, number, number],
): [number, number, number] {
  // GTA III IPL quaternions are stored as conjugate (x, y, z, -w) relative to standard local->world
  const [vx, vy, vz] = v;
  const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

export async function loadStauntonSolids(repoRoot: string): Promise<SolidPrimitive[]> {
  const base = join(repoRoot, "docs", "map_references", "staunton");
  const colMap = new Map<string, ColEntry>();

  for (const p of [...PACKS, "COMROAD"]) {
    const txt = await Deno.readTextFile(join(base, `${p}.col.jsonl`));
    for (const line of txt.split("\n")) {
      if (!line.trim()) continue;
      const obj = JSON.parse(line) as ColEntry;
      colMap.set(obj.name.toLowerCase(), obj);
    }
  }

  const solids: SolidPrimitive[] = [];
  for (const pack of PACKS) {
    const txt = await Deno.readTextFile(join(base, `${pack}.ipl`));
    let inInst = false;
    for (const line of txt.split("\n")) {
      const s = line.trim();
      if (s === "inst") {
        inInst = true;
        continue;
      }
      if (s === "end") {
        inInst = false;
        continue;
      }
      if (!inInst || !s || s.startsWith("#")) continue;
      const parts = s.split(",").map((x) => x.trim());
      if (parts.length < 12) continue;
      const name = parts[1].toLowerCase();
      if (name.startsWith("lod")) continue;
      const col = colMap.get(name);
      if (!col) continue;

      const pos: [number, number, number] = [
        parseFloat(parts[2]),
        parseFloat(parts[3]),
        parseFloat(parts[4]),
      ];
      const scale: [number, number, number] = [
        parseFloat(parts[5]),
        parseFloat(parts[6]),
        parseFloat(parts[7]),
      ];
      const quat: [number, number, number, number] = [
        parseFloat(parts[8]),
        parseFloat(parts[9]),
        parseFloat(parts[10]),
        parseFloat(parts[11]),
      ];

      // Compute instance world maxZ for reporting
      let instMaxZ = -Infinity;
      for (const x of [col.min[0], col.max[0]]) {
        for (const y of [col.min[1], col.max[1]]) {
          for (const z of [col.min[2], col.max[2]]) {
            const [, , rz] = rotVec([x * scale[0], y * scale[1], z * scale[2]], quat);
            const wz = pos[2] + rz;
            if (wz > instMaxZ) instMaxZ = wz;
          }
        }
      }

      for (const b of col.boxes) {
        let minX = Infinity, minY = Infinity, minZ = Infinity;
        let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        for (const x of [b.min[0], b.max[0]]) {
          for (const y of [b.min[1], b.max[1]]) {
            for (const z of [b.min[2], b.max[2]]) {
              const [rx, ry, rz] = rotVec([x * scale[0], y * scale[1], z * scale[2]], quat);
              const wx = pos[0] + rx, wy = pos[1] + ry, wz = pos[2] + rz;
              if (wx < minX) minX = wx;
              if (wx > maxX) maxX = wx;
              if (wy < minY) minY = wy;
              if (wy > maxY) maxY = wy;
              if (wz < minZ) minZ = wz;
              if (wz > maxZ) maxZ = wz;
            }
          }
        }
        solids.push({
          pack,
          name,
          min: [minX, minY, minZ],
          max: [maxX, maxY, maxZ],
          instMaxZ,
        });
      }

      for (const sObj of col.spheres) {
        const [rx, ry, rz] = rotVec(
          [sObj.c[0] * scale[0], sObj.c[1] * scale[1], sObj.c[2] * scale[2]],
          quat,
        );
        const r = sObj.r * Math.max(scale[0], scale[1], scale[2]);
        solids.push({
          pack,
          name,
          min: [pos[0] + rx - r, pos[1] + ry - r, pos[2] + rz - r],
          max: [pos[0] + rx + r, pos[1] + ry + r, pos[2] + rz + r],
          instMaxZ,
        });
      }

      if (col.faces.length > 0) {
        const wverts = col.verts.map((v) => {
          const [rx, ry, rz] = rotVec(
            [v[0] * scale[0], v[1] * scale[1], v[2] * scale[2]],
            quat,
          );
          return [pos[0] + rx, pos[1] + ry, pos[2] + rz] as [number, number, number];
        });
        for (const f of col.faces) {
          const a = wverts[f[0]], b = wverts[f[1]], c = wverts[f[2]];
          solids.push({
            pack,
            name,
            min: [
              Math.min(a[0], b[0], c[0]),
              Math.min(a[1], b[1], c[1]),
              Math.min(a[2], b[2], c[2]),
            ],
            max: [
              Math.max(a[0], b[0], c[0]),
              Math.max(a[1], b[1], c[1]),
              Math.max(a[2], b[2], c[2]),
            ],
            instMaxZ,
          });
        }
      }
    }
  }
  return solids;
}

function segIntersectsAABB(
  a: [number, number, number],
  b: [number, number, number],
  min: [number, number, number],
  max: [number, number, number],
  pad: number,
): number | null {
  let tmin = 0;
  let tmax = 1;
  for (let i = 0; i < 3; i++) {
    const d = b[i] - a[i];
    const lo = min[i] - pad;
    const hi = max[i] + pad;
    if (Math.abs(d) < 1e-8) {
      if (a[i] < lo || a[i] > hi) return null;
    } else {
      let t1 = (lo - a[i]) / d;
      let t2 = (hi - a[i]) / d;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return null;
    }
  }
  return tmin;
}

export function checkSegment(
  solids: SolidPrimitive[],
  from: [number, number, number],
  to: [number, number, number],
  pad = 2.0,
) {
  const byBuilding = new Map<string, { t: number; maxZ: number; pack: string }>();
  for (const s of solids) {
    const t = segIntersectsAABB(from, to, s.min, s.max, pad);
    if (t !== null) {
      const prev = byBuilding.get(s.name);
      if (!prev || t < prev.t) {
        byBuilding.set(s.name, { t, maxZ: s.instMaxZ, pack: s.pack });
      }
    }
  }
  return [...byBuilding.entries()]
    .map(([name, info]) => ({ name, ...info }))
    .sort((a, b) => a.t - b.t);
}

function parseCameraSegments(scriptText: string): CameraSegment[] {
  const lines = scriptText.split(/\r?\n/);
  const segments: CameraSegment[] = [];
  let lastPos: [number, number, number] | null = null;
  let pendingInterp = false;
  let currentLabel = "Camera";

  const posRe =
    /Camera\.SetFixedPosition\(\s*([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)/i;
  const pointRe =
    /Camera\.PointAtPoint\(\s*([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)\s*,\s*([-+]?\d+(?:\.\d+)?)\s*,\s*SwitchType\.(\w+)/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith("// Shot")) {
      currentLabel = line.replace(/^\/\/\s*/, "");
    }
    if (/Camera\.RestoreJumpcut/i.test(line)) {
      lastPos = null;
      pendingInterp = false;
    }
    if (/Camera\.SetInterpolationParameters/i.test(line)) {
      pendingInterp = true;
    }
    const pm = line.match(posRe);
    if (pm) {
      const pos: [number, number, number] = [
        parseFloat(pm[1]),
        parseFloat(pm[2]),
        parseFloat(pm[3]),
      ];
      if (pendingInterp && lastPos) {
        segments.push({
          label: currentLabel,
          line: i + 1,
          from: lastPos,
          to: pos,
        });
        pendingInterp = false;
      }
      lastPos = pos;
    }
    const lm = line.match(pointRe);
    if (lm && segments.length > 0 && lm[4].toLowerCase() === "interpolation") {
      segments[segments.length - 1].lookTo = [
        parseFloat(lm[1]),
        parseFloat(lm[2]),
        parseFloat(lm[3]),
      ];
    }
  }
  return segments;
}

if (import.meta.main) {
  const repoRoot = Deno.cwd();
  const target = Deno.args[0] ?? "threads/bleed.txt";
  const scriptText = await Deno.readTextFile(join(repoRoot, target));
  const solids = await loadStauntonSolids(repoRoot);
  const segments = parseCameraSegments(scriptText);

  console.log(`Loaded ${solids.length} Staunton collision primitives.`);
  console.log(`Checking ${segments.length} interpolated camera segments in ${target} (pad=2.0m):\n`);

  let totalHits = 0;
  for (const seg of segments) {
    // Only check segments in Staunton X range (X < 620)
    if (seg.from[0] > 620 && seg.to[0] > 620) {
      console.log(`[SKIP non-Staunton] L${seg.line} ${seg.label}`);
      continue;
    }
    const hits = checkSegment(solids, seg.from, seg.to, 2.0);
    totalHits += hits.length;
    const status = hits.length === 0 ? "CLEAR" : `HIT (${hits.length})`;
    console.log(
      `[${status}] L${seg.line} ${seg.label}: (${seg.from.join(", ")}) -> (${seg.to.join(", ")})`,
    );
    for (const h of hits) {
      console.log(`   t=${h.t.toFixed(2)} ${h.pack}:${h.name} (maxZ=${h.maxZ.toFixed(1)})`);
    }
  }

  if (totalHits > 0) {
    Deno.exit(1);
  }
}
