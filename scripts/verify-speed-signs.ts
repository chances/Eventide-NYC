/**
 * verify-speed-signs.ts
 *
 * Programmatically audits every placed speed limit sign (IDs 1271, 1272,
 * 3194..3197) in data/maps/**\/*.ipl using linear algebra:
 *  - Extracts the actual outward front-face normal n_local from each DFF's
 *    material-0 (front plate) triangles via (p1 - p0) x (p2 - p0).
 *  - Transforms n_local to world space using GTA III's inverted IPL quaternion
 *    convention (CFileLoader::LoadObjectInstance: q_inv = (-qx, -qy, -qz, qw)).
 *  - Reconstructs world-space vehicle road path segments from IDE `path`
 *    sections + IPL `inst` transforms (plus custom North Shoreside routes
 *    from north-routes.ts / north-tunnels.ts).
 *  - Evaluates for each sign:
 *      1. Nearest road segment & lateral signed offset relative to traffic
 *         direction d (right-hand side => dot(p - c, right(d)) > 0).
 *      2. Alignment with oncoming traffic: dot(n_world, -d) (ideal ~= +1.0,
 *         angle error <= 35 deg).
 *      3. Road-side visibility: dot(n_world, normalize(c - p)) >= -0.05
 *         (ensures sign is not turned away from the roadway).
 *
 * Usage:
 *   deno run --allow-read scripts/verify-speed-signs.ts
 *   deno run --allow-read scripts/verify-speed-signs.ts --json
 */

function join(...parts: string[]): string {
  return parts
    .map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, "") : p.replace(/^[\\/]+|[\\/]+$/g, "")))
    .filter((p) => p.length > 0)
    .join("\\");
}
const dec = new TextDecoder();

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number]; // qx, qy, qz, qw

export const SPEED_SIGN_IDS = new Set([1271, 1272, 3194, 3195, 3196, 3197]);
export const NO_PARKING_SIGN_IDS = new Set([1354]);
export const ALL_SIGN_IDS = new Set([...SPEED_SIGN_IDS, ...NO_PARKING_SIGN_IDS]);

/** Optional per-model front material index (defaults to 0). */
const SIGN_FRONT_MAT_INDEX: Record<string, number> = {
  noparkingsign1: 1,
};

export interface SignInstance {
  id: number;
  model: string;
  iplRelPath: string;
  lineNumber: number;
  pos: Vec3;
  quat: Quat;
  nLocal: Vec3;
  nWorld: Vec3;
}

export interface RoadSegment {
  a: Vec3;
  b: Vec3;
  /** Direction of traffic travel along this segment (unit XY, or 3D). */
  dir: Vec3;
  /** Whether the vanilla node link represents a bidirectional road. */
  bidirectional: boolean;
  source: string;
}

export interface SignAuditResult {
  sign: SignInstance;
  status: "OK" | "FAIL" | "NO_ROAD";
  issues: string[];
  nearestDistXY: number;
  nearestDistZ: number;
  /** Nearest point on road centerline. */
  roadPoint: Vec3 | null;
  /** Chosen traffic travel direction (from right-hand-side lane if bidirectional). */
  trafficDir: Vec2 | null;
  /** dot(n_world_xy, -trafficDir) — +1.0 means facing straight into oncoming traffic. */
  facingDot: number;
  /** Angle (deg) between n_world_xy and -trafficDir. */
  facingAngleDeg: number;
  /** Signed lateral offset from road centerline along right(trafficDir) = (dy, -dx). */
  lateralOffset: number;
  /** dot(n_world_xy, normalize(roadPoint - signPos)). Positive = canted toward road. */
  towardRoadDot: number;
  roadSource: string;
  /** Suggested unit IPL quaternion (0, 0, qz, qw) that faces -trafficDir. */
  suggestedQuat: Quat | null;
  suggestedYawDeg: number | null;
}

// ============================================================================
// Linear Algebra Helpers
// ============================================================================
export function dot2(a: Vec2, b: Vec2): number {
  return a[0] * b[0] + a[1] * b[1];
}

export function norm2(v: Vec2): Vec2 {
  const l = Math.hypot(v[0], v[1]);
  return l > 1e-9 ? [v[0] / l, v[1] / l] : [0, 0];
}

export function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-9 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 0];
}

/**
 * Rotates a local vector v by a GTA III IPL quaternion q = (qx, qy, qz, qw).
 * GTA III's CFileLoader::LoadObjectInstance inverts IPL quaternions before
 * building the entity matrix, so v_world = q_inv * v * q_inv^-1.
 */
export function rotateByGtaIplQuat(v: Vec3, q: Quat): Vec3 {
  const [qx, qy, qz, qw] = q;
  // Invert unit quaternion: q_inv = (-qx, -qy, -qz, qw)
  const ix = -qx;
  const iy = -qy;
  const iz = -qz;
  const iw = qw;
  // t = 2 * cross(q_vec, v)
  const tx = 2 * (iy * v[2] - iz * v[1]);
  const ty = 2 * (iz * v[0] - ix * v[2]);
  const tz = 2 * (ix * v[1] - iy * v[0]);
  return [
    v[0] + iw * tx + (iy * tz - iz * ty),
    v[1] + iw * ty + (iz * tx - ix * tz),
    v[2] + iw * tz + (ix * ty - iy * tx),
  ];
}

/**
 * Given a desired world-space front normal direction (nx, ny) for a sign
 * whose local front normal is (0, -1, 0), returns the GTA III IPL quaternion
 * (0, 0, qz, qw) that maps (0, -1, 0) -> (nx, ny, 0).
 */
export function quatForFrontNormalXY(n: Vec2): Quat {
  const [nx, ny] = norm2(n);
  // rotateByGtaIplQuat([0, -1, 0], [0, 0, qz, qw]):
  //   sinA = -2*qw*qz = nx
  //   cosA = qw^2 - qz^2 = -ny
  //   alpha = atan2(sinA, cosA) = atan2(nx, -ny)
  //   theta = -alpha = 2 * atan2(qz, qw)
  const alpha = Math.atan2(nx, -ny);
  const theta = -alpha;
  const half = theta * 0.5;
  let qz = Math.sin(half);
  let qw = Math.cos(half);
  // Keep qw >= 0 for canonical form
  if (qw < 0) {
    qz = -qz;
    qw = -qw;
  }
  const clean = (x: number) => (Math.abs(x) < 1e-7 ? 0 : Number(x.toFixed(6)));
  return [0, 0, clean(qz), clean(qw)];
}

/** Closest point on 3D segment AB to point P (minimizing XY distance). */
function closestPointOnSegmentXY(
  p: Vec3,
  a: Vec3,
  b: Vec3,
): { point: Vec3; t: number; distXY: number } {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const lenSq = abx * abx + aby * aby;
  let t = 0;
  if (lenSq > 1e-9) {
    t = ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const pt: Vec3 = [
    a[0] + t * abx,
    a[1] + t * aby,
    a[2] + t * (b[2] - a[2]),
  ];
  return { point: pt, t, distXY: Math.hypot(p[0] - pt[0], p[1] - pt[1]) };
}

// ============================================================================
// DFF Front-Face Normal Extractor (material 0 = speedXX_64 front plate)
// ============================================================================
export function extractSignFrontNormalFromDff(
  bytes: Uint8Array,
  frontMatIndex = 0,
): Vec3 {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  function findChunk(start: number, end: number, targetType: number): { off: number; len: number } | null {
    let p = start;
    while (p + 12 <= end) {
      const type = dv.getUint32(p, true);
      const len = dv.getUint32(p + 4, true);
      if (type === targetType) return { off: p + 12, len };
      p += 12 + len;
    }
    return null;
  }

  const clump = findChunk(0, bytes.length, 0x10);
  if (!clump) throw new Error("No RW Clump chunk in DFF");
  const geomList = findChunk(clump.off, clump.off + clump.len, 0x1a);
  if (!geomList) throw new Error("No GeometryList chunk in DFF");
  const geom = findChunk(geomList.off, geomList.off + geomList.len, 0x0f);
  if (!geom) throw new Error("No Geometry chunk in DFF");
  const gStruct = findChunk(geom.off, geom.off + geom.len, 0x01);
  if (!gStruct) throw new Error("No Geometry Struct chunk in DFF");

  const s = gStruct.off;
  const flags = dv.getUint32(s, true);
  const nTri = dv.getUint32(s + 4, true);
  const nVert = dv.getUint32(s + 8, true);

  let q = s + 28;
  if (flags & 0x08) q += nVert * 4; // prelit
  if (flags & 0x04) q += nVert * 8; // texcoords1
  if (flags & 0x80) q += nVert * 8; // texcoords2

  const tris: { a: number; b: number; c: number; mat: number }[] = [];
  for (let i = 0; i < nTri; i++) {
    // buildSpeedSignDff writes (b, a, mat, c)
    const b = dv.getUint16(q, true);
    const a = dv.getUint16(q + 2, true);
    const mat = dv.getUint16(q + 4, true);
    const c = dv.getUint16(q + 6, true);
    tris.push({ a, b, c, mat });
    q += 8;
  }
  q += 16; // bounding sphere
  q += 8; // hasPositions, hasNormals

  const verts: Vec3[] = [];
  for (let i = 0; i < nVert; i++) {
    verts.push([
      dv.getFloat32(q, true),
      dv.getFloat32(q + 4, true),
      dv.getFloat32(q + 8, true),
    ]);
    q += 12;
  }

  let nx = 0, ny = 0, nz = 0;
  for (const t of tris) {
    if (t.mat !== frontMatIndex) continue;
    const p0 = verts[t.a];
    const p1 = verts[t.b];
    const p2 = verts[t.c];
    const n = cross3(sub3(p1, p0), sub3(p2, p0));
    nx += n[0];
    ny += n[1];
    nz += n[2];
  }
  const nLocal = norm3([nx, ny, nz]);
  if (Math.hypot(nLocal[0], nLocal[1], nLocal[2]) < 0.5) {
    throw new Error(`Could not compute material-${frontMatIndex} normal from DFF`);
  }
  return nLocal;
}

// ============================================================================
// IDE / IPL Loaders (merges repo overrides over vanilla $GTA3)
// ============================================================================
interface PathNodeRaw {
  type: number; // 1 = external, 2 = internal
  next: number;
  x: number;
  y: number;
  z: number;
  width: number;
  leftLanes: number;
  rightLanes: number;
}

function readGta3Dir(repoDir: string): string {
  const envText = Deno.readTextFileSync(join(repoDir, ".env"));
  const m = envText.match(/^GTA3=(.+)$/m);
  if (!m) throw new Error("GTA3 missing from .env");
  return m[1].trim().replace(/^["']|["']$/g, "");
}

function parseIdeCarPaths(text: string): Map<number, PathNodeRaw[]> {
  const out = new Map<number, PathNodeRaw[]>();
  const lines = text.split(/\r?\n/);
  let inPath = false;
  let curKind = "";
  let curId = -1;
  let curNodes: PathNodeRaw[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === "path") {
      inPath = true;
      continue;
    }
    if (line === "end") {
      if (inPath && curKind === "car" && curId >= 0 && curNodes.length > 0) {
        out.set(curId, curNodes);
      }
      inPath = false;
      curKind = "";
      curId = -1;
      curNodes = [];
      continue;
    }
    if (!inPath) continue;

    const parts = line.split(",").map((s) => s.trim());
    if (parts.length <= 3) {
      if (curKind === "car" && curId >= 0 && curNodes.length > 0) {
        out.set(curId, curNodes);
      }
      curKind = parts[0].toLowerCase();
      curId = Number(parts[1]);
      curNodes = [];
    } else if (curKind === "car" && parts.length >= 9) {
      const nodeType = Number(parts[0]);
      if (nodeType === 0) continue;
      curNodes.push({
        type: nodeType,
        next: Number(parts[1]),
        x: Number(parts[3]) / 16,
        y: Number(parts[4]) / 16,
        z: Number(parts[5]) / 16,
        width: Number(parts[6]) / 16,
        leftLanes: Number(parts[7]),
        rightLanes: Number(parts[8]),
      });
    }
  }
  return out;
}

async function listFilesRecursive(dir: string, ext: string): Promise<string[]> {
  const results: string[] = [];
  try {
    for await (const entry of Deno.readDir(dir)) {
      const full = join(dir, entry.name);
      if (entry.isDirectory) {
        results.push(...(await listFilesRecursive(full, ext)));
      } else if (entry.name.toLowerCase().endsWith(ext.toLowerCase())) {
        results.push(full);
      }
    }
  } catch {
    // ignore missing dirs
  }
  return results;
}

function normRelPath(base: string, full: string): string {
  return full.slice(base.length + 1).replace(/\\/g, "/").toLowerCase();
}

export async function loadRoadSegments(repoDir: string, gta3Dir: string): Promise<RoadSegment[]> {
  // 1. Merge IDE files (repo overrides vanilla)
  const ideFiles = new Map<string, string>();
  const vanillaMaps = join(gta3Dir, "data", "maps");
  const repoMaps = join(repoDir, "data", "maps");
  for (const f of await listFilesRecursive(vanillaMaps, ".ide")) {
    ideFiles.set(normRelPath(vanillaMaps, f), f);
  }
  for (const f of await listFilesRecursive(repoMaps, ".ide")) {
    ideFiles.set(normRelPath(repoMaps, f), f);
  }

  const carPathsById = new Map<number, PathNodeRaw[]>();
  for (const [rel, full] of ideFiles) {
    const text = await Deno.readTextFile(full);
    for (const [id, nodes] of parseIdeCarPaths(text)) {
      carPathsById.set(id, nodes);
    }
    void rel;
  }

  // 2. Merge IPL files (repo overrides vanilla)
  const iplFiles = new Map<string, string>();
  for (const f of await listFilesRecursive(vanillaMaps, ".ipl")) {
    iplFiles.set(normRelPath(vanillaMaps, f), f);
  }
  for (const f of await listFilesRecursive(repoMaps, ".ipl")) {
    iplFiles.set(normRelPath(repoMaps, f), f);
  }

  const segments: RoadSegment[] = [];
  for (const [rel, full] of iplFiles) {
    const text = await Deno.readTextFile(full);
    let inInst = false;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      if (line === "inst") { inInst = true; continue; }
      if (line === "end") { inInst = false; continue; }
      if (!inInst) continue;

      const parts = line.split(",").map((s) => s.trim());
      if (parts.length < 12) continue;
      const id = Number(parts[0]);
      const nodes = carPathsById.get(id);
      if (!nodes) continue;

      const pos: Vec3 = [Number(parts[2]), Number(parts[3]), Number(parts[4])];
      const quat: Quat = [
        Number(parts[8]),
        Number(parts[9]),
        Number(parts[10]),
        Number(parts[11]),
      ];

      const worldPts: Vec3[] = nodes.map((nd) => {
        const rot = rotateByGtaIplQuat([nd.x, nd.y, nd.z], quat);
        return [pos[0] + rot[0], pos[1] + rot[1], pos[2] + rot[2]];
      });

      for (let i = 0; i < nodes.length; i++) {
        const nd = nodes[i];
        if (nd.next < 0 || nd.next >= nodes.length) continue;
        const a = worldPts[i];
        const b = worldPts[nd.next];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len = Math.hypot(dx, dy);
        if (len < 0.5) continue;
        const dir = norm3([dx, dy, b[2] - a[2]]);
        const nextNd = nodes[nd.next];
        const bidir =
          (nd.leftLanes > 0 && nd.rightLanes > 0) ||
          (nextNd.leftLanes > 0 && nextNd.rightLanes > 0);
        segments.push({
          a,
          b,
          dir,
          bidirectional: bidir,
          source: `${rel} id=${id}(${parts[1]})`,
        });
      }
    }
  }

  // 3. Add custom North Shoreside road/tunnel centerlines that don't have IDE car paths
  const customPolylines: { name: string; pts: Vec3[]; bidirectional: boolean }[] = [
    // hill_tunnel2 south portal area (approx N-S tunnel emerging at y~407)
    {
      name: "north-shoreside/hill_tunnel2-south",
      bidirectional: true,
      pts: [
        [-279.8, 360, 84.0],
        [-279.8, 415, 84.0],
        [-279.8, 480, 90.0],
      ],
    },
    // hill_tunnel1 west portal area (W-E tunnel emerging around x~-890, y~558)
    {
      name: "north-shoreside/hill_tunnel1-west",
      bidirectional: true,
      pts: [
        [-890.0, 500, 69.25],
        [-890.0, 558, 74.0],
        [-890.0, 620, 78.48],
      ],
    },
    // Upper tunnel south portal (around x=-255.45, y=684)
    {
      name: "north-shoreside/upper-tunnel-south",
      bidirectional: true,
      pts: [
        [-255.45, 650, 173.2],
        [-255.45, 684, 173.2],
        [-255.45, 725, 173.2],
      ],
    },
    // Upper tunnel west approach (around x=-270, y=737.5)
    {
      name: "north-shoreside/upper-tunnel-eastwest",
      bidirectional: true,
      pts: [
        [-310, 737.5, 172.6],
        [-270, 737.5, 172.6],
        [-230, 737.5, 172.6],
      ],
    },
  ];
  for (const pl of customPolylines) {
    for (let i = 0; i + 1 < pl.pts.length; i++) {
      const a = pl.pts[i];
      const b = pl.pts[i + 1];
      segments.push({
        a,
        b,
        dir: norm3(sub3(b, a)),
        bidirectional: pl.bidirectional,
        source: pl.name,
      });
    }
  }

  return segments;
}

async function readDffBytes(
  model: string,
  modelsImgDir: string,
  gta3Dir: string,
): Promise<Uint8Array> {
  try {
    return await Deno.readFile(join(modelsImgDir, `${model}.dff`));
  } catch {
    const dirBytes = await Deno.readFile(join(gta3Dir, "models", "gta3.dir"));
    const imgPath = join(gta3Dir, "models", "gta3.img");
    const target = `${model}.dff`.toLowerCase();
    const dv = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
    for (let i = 0; i + 32 <= dirBytes.length; i += 32) {
      const name = dec.decode(dirBytes.subarray(i + 8, i + 32)).replace(/\0.*/, "").toLowerCase();
      if (name === target) {
        const offset = dv.getUint32(i, true) * 2048;
        const size = dv.getUint32(i + 4, true) * 2048;
        const file = await Deno.open(imgPath, { read: true });
        try {
          await file.seek(offset, Deno.SeekMode.Start);
          const buf = new Uint8Array(size);
          let read = 0;
          while (read < size) {
            const n = await file.read(buf.subarray(read));
            if (n === null) break;
            read += n;
          }
          return buf.subarray(0, read);
        } finally {
          file.close();
        }
      }
    }
    throw new Error(`DFF not found in repo or gta3.img: ${model}.dff`);
  }
}

export async function loadSignInstances(
  repoDir: string,
  gta3Dir = readGta3Dir(repoDir),
): Promise<SignInstance[]> {
  const repoMaps = join(repoDir, "data", "maps");
  const modelsImg = join(repoDir, "data", "models", "gta3.img");
  const dffNormalCache = new Map<string, Vec3>();
  const signs: SignInstance[] = [];

  for (const full of await listFilesRecursive(repoMaps, ".ipl")) {
    const rel = full.slice(repoMaps.length + 1).replace(/\\/g, "/");
    const text = await Deno.readTextFile(full);
    const lines = text.split(/\r?\n/);
    let inInst = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith("#")) continue;
      if (line === "inst") { inInst = true; continue; }
      if (line === "end") { inInst = false; continue; }
      if (!inInst) continue;

      const parts = line.split(",").map((s) => s.trim());
      if (parts.length < 12) continue;
      const id = Number(parts[0]);
      if (!ALL_SIGN_IDS.has(id)) continue;

      const model = parts[1];
      let nLocal = dffNormalCache.get(model);
      if (!nLocal) {
        const dffBytes = await readDffBytes(model, modelsImg, gta3Dir);
        const frontMat = SIGN_FRONT_MAT_INDEX[model.toLowerCase()] ?? 0;
        nLocal = extractSignFrontNormalFromDff(dffBytes, frontMat);
        dffNormalCache.set(model, nLocal);
      }

      const pos: Vec3 = [Number(parts[2]), Number(parts[3]), Number(parts[4])];
      const quat: Quat = [
        Number(parts[8]),
        Number(parts[9]),
        Number(parts[10]),
        Number(parts[11]),
      ];
      const nWorld = norm3(rotateByGtaIplQuat(nLocal, quat));
      signs.push({
        id,
        model,
        iplRelPath: rel,
        lineNumber: i + 1,
        pos,
        quat,
        nLocal,
        nWorld,
      });
    }
  }
  return signs;
}

export function auditSign(
  sign: SignInstance,
  segments: RoadSegment[],
): SignAuditResult {
  // Prefer road segments at similar elevation (within 10m Z) and closest in XY
  let bestSeg: RoadSegment | null = null;
  let bestPt: Vec3 | null = null;
  let bestDistXY = Infinity;
  let bestDistZ = Infinity;

  for (const seg of segments) {
    const res = closestPointOnSegmentXY(sign.pos, seg.a, seg.b);
    const dz = Math.abs(sign.pos[2] - res.point[2]);
    if (dz > 12) continue;
    if (res.distXY < bestDistXY) {
      bestDistXY = res.distXY;
      bestDistZ = dz;
      bestSeg = seg;
      bestPt = res.point;
    }
  }

  if (!bestSeg || !bestPt || bestDistXY > 40) {
    return {
      sign,
      status: "NO_ROAD",
      issues: ["No matching vehicle road path within 40m XY / 12m Z"],
      nearestDistXY: bestDistXY,
      nearestDistZ: bestDistZ,
      roadPoint: null,
      trafficDir: null,
      facingDot: 0,
      facingAngleDeg: 180,
      lateralOffset: 0,
      towardRoadDot: 0,
      roadSource: "",
      suggestedQuat: null,
      suggestedYawDeg: null,
    };
  }

  const d0 = norm2([bestSeg.dir[0], bestSeg.dir[1]]);
  const candidateDirs: Vec2[] = bestSeg.bidirectional
    ? [d0, [-d0[0], -d0[1]]]
    : [d0];

  const signFromRoad: Vec2 = [
    sign.pos[0] - bestPt[0],
    sign.pos[1] - bestPt[1],
  ];

  // For right-hand traffic (GTA III US roads), the sign stands on the RIGHT
  // side of the traffic lane it governs: dot(sign - road, right(d)) > 0
  // where right(d) = (d.y, -d.x).
  let trafficDir = candidateDirs[0];
  let bestLateral = -Infinity;
  for (const d of candidateDirs) {
    const right: Vec2 = [d[1], -d[0]];
    const lat = dot2(signFromRoad, right);
    if (lat > bestLateral) {
      bestLateral = lat;
      trafficDir = d;
    }
  }

  const isNoParking = NO_PARKING_SIGN_IDS.has(sign.id);
  const oncomingFaceTarget: Vec2 = [-trafficDir[0], -trafficDir[1]];
  const nWorldXY = norm2([sign.nWorld[0], sign.nWorld[1]]);
  const toRoadXY = norm2([-signFromRoad[0], -signFromRoad[1]]);
  const towardRoadDot = dot2(nWorldXY, toRoadXY);

  const faceTarget: Vec2 = isNoParking ? toRoadXY : oncomingFaceTarget;
  const facingDot = Math.max(-1, Math.min(1, dot2(nWorldXY, faceTarget)));
  const facingAngleDeg = (Math.acos(facingDot) * 180) / Math.PI;

  const issues: string[] = [];
  if (isNoParking) {
    if (facingAngleDeg > 30) {
      issues.push(
        `FACING_ERROR: ${facingAngleDeg.toFixed(1)}° off road center (toRoad=${towardRoadDot.toFixed(3)})`,
      );
    }
  } else {
    if (facingAngleDeg > 35) {
      issues.push(
        `FACING_ERROR: ${facingAngleDeg.toFixed(1)}° off oncoming traffic (dot=${facingDot.toFixed(3)})`,
      );
    }
    if (bestLateral < 0) {
      issues.push(
        `WRONG_SIDE: lateral=${bestLateral.toFixed(2)}m (left of chosen traffic dir)`,
      );
    }
    if (towardRoadDot < -0.15) {
      issues.push(
        `AWAY_FROM_ROAD: dot(n_world, to_road)=${towardRoadDot.toFixed(3)}`,
      );
    }
  }

  const suggestedQuat = quatForFrontNormalXY(faceTarget);
  const suggestedYawDeg = (Math.atan2(faceTarget[0], faceTarget[1]) * 180) / Math.PI;

  return {
    sign,
    status: issues.length === 0 ? "OK" : "FAIL",
    issues,
    nearestDistXY: bestDistXY,
    nearestDistZ: bestDistZ,
    roadPoint: bestPt,
    trafficDir,
    facingDot,
    facingAngleDeg,
    lateralOffset: bestLateral,
    towardRoadDot,
    roadSource: bestSeg.source,
    suggestedQuat,
    suggestedYawDeg,
  };
}

if (import.meta.main) {
  const repoDir = Deno.cwd();
  const gta3Dir = readGta3Dir(repoDir);
  const asJson = Deno.args.includes("--json");

  const [signs, segments] = await Promise.all([
    loadSignInstances(repoDir, gta3Dir),
    loadRoadSegments(repoDir, gta3Dir),
  ]);

  const results = signs.map((s) => auditSign(s, segments));
  const okCount = results.filter((r) => r.status === "OK").length;
  const failCount = results.filter((r) => r.status === "FAIL").length;
  const noRoadCount = results.filter((r) => r.status === "NO_ROAD").length;

  if (asJson) {
    console.log(JSON.stringify({ total: results.length, okCount, failCount, noRoadCount, results }, null, 2));
  } else {
    console.log(`Loaded ${segments.length} road segments, checking ${signs.length} road signs (speed + no-parking)...\n`);
    for (const r of results) {
      const s = r.sign;
      const n = s.nWorld;
      const d = r.trafficDir ?? [0, 0];
      const tag = r.status === "OK" ? "OK  " : r.status === "FAIL" ? "FAIL" : "NONE";
      console.log(
        `[${tag}] ${s.iplRelPath}:${s.lineNumber} ${s.model} @ (${s.pos[0].toFixed(1)}, ${s.pos[1].toFixed(1)}, ${s.pos[2].toFixed(2)})`,
      );
      console.log(
        `       n_local=(${s.nLocal.map((v) => v.toFixed(2)).join(",")}) q=(${s.quat.join(",")}) => n_world=(${n[0].toFixed(3)}, ${n[1].toFixed(3)})`,
      );
      if (r.roadPoint) {
        console.log(
          `       road=(${r.roadPoint[0].toFixed(1)}, ${r.roadPoint[1].toFixed(1)}, ${r.roadPoint[2].toFixed(2)}) distXY=${r.nearestDistXY.toFixed(1)}m traffic=(${d[0].toFixed(2)}, ${d[1].toFixed(2)}) lat=${r.lateralOffset.toFixed(2)}m angle=${r.facingAngleDeg.toFixed(1)}° dot=${r.facingDot.toFixed(3)} toRoad=${r.towardRoadDot.toFixed(3)} [${r.roadSource}]`,
        );
      }
      if (r.issues.length > 0) {
        for (const iss of r.issues) console.log(`       ! ${iss}`);
        if (r.suggestedQuat) {
          console.log(`       -> suggested q=(${r.suggestedQuat.join(", ")})`);
        }
      }
    }
    console.log(`\nSummary: ${okCount} OK, ${failCount} FAIL, ${noRoadCount} NO_ROAD (total ${results.length})`);
  }

  void dec;
  if (failCount > 0 || noRoadCount > 0) {
    Deno.exit(1);
  }
}
