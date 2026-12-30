export type Vec3 = [number, number, number];
export type Quat4 = [number, number, number, number];
export type ShadingMode =
  | "vertex"
  | "textured-prelit"
  | "textured-unlit"
  | "normal";

export const MAX_COL_BODY_BYTES = 54_000;
export const HARD_COL_BODY_BYTES = 55_000;

export interface SourceInfo {
  id: string;
  label: string;
  kind: "repo" | "game" | "custom";
  path: string;
  exists: boolean;
  hasImg: boolean;
  description: string;
}

export interface IdeEntry {
  id: number;
  name: string;
  txd: string;
  meshCount: number;
  drawDist: number;
  flags: number;
  sourceFile: string;
  isTimed: boolean;
}

export interface IplInstance {
  key: string;
  id: number;
  name: string;
  pos: Vec3;
  scale: Vec3;
  rot: Quat4;
  sourceFile: string;
  district: string;
  txd: string;
  drawDist: number;
  flags: number;
  hasIde: boolean;
  hasDff: boolean;
  hasCol: boolean;
  hasTxd: boolean;
  colBodyBytes: number | null;
  colFile: string | null;
  isLod: boolean;
  lodTarget: string | null;
  diffStatus?: "unchanged" | "added" | "removed" | "moved" | "changed";
  diffDetail?: string;
}

export interface ColSphere {
  center: Vec3;
  radius: number;
  mat: number;
  flag: number;
}

export interface ColBox {
  min: Vec3;
  max: Vec3;
  mat: number;
  flag: number;
}

export interface ColBounds {
  radius: number;
  center: Vec3;
  min: Vec3;
  max: Vec3;
}

export interface ColEntry {
  name: string;
  file: string;
  bodyBytes: number;
  bounds: ColBounds;
  spheres: ColSphere[];
  boxes: ColBox[];
  verts: Float32Array;
  faces: Uint32Array; // stride 4: a, b, c, mat
  faceFlags: Uint8Array;
  degenerateCount: number;
  oobCount: number;
  nanCount: number;
  duplicateCount: number;
  invertedFloorCount: number;
}

export interface DffMaterial {
  name: string;
  maskName: string;
  color: [number, number, number, number];
}

export interface DffMesh {
  name: string;
  verts: Float32Array; // x, y, z
  normals: Float32Array; // nx, ny, nz
  uvs: Float32Array; // u, v
  colors: Uint8Array; // r, g, b, a (length = numVerts * 4)
  indices: Uint32Array; // triangles
  triMats: Uint16Array; // material index per tri
  materials: DffMaterial[];
  boundSphere: { center: Vec3; radius: number };
  nanCount: number;
  degenerateCount: number;
  sourcePath: string;
}

export interface SplinePath {
  id: string;
  label: string;
  color: string;
  points: Vec3[];
  halfWidth: number;
}

export interface CameraPreset {
  id: string;
  label: string;
  district: string;
  pos: Vec3;
  target: Vec3;
}

export interface AnomalyItem {
  id: string;
  severity: "critical" | "warning" | "info";
  category:
    | "missing-asset"
    | "col-limit"
    | "degenerate-geo"
    | "inverted-normal"
    | "spline-gap"
    | "lod-draw";
  title: string;
  detail: string;
  objectName: string;
  file?: string;
  coords: Vec3;
}

export interface CarPathNode {
  type: number; // 0 = null, 1 = external, 2 = internal
  next: number; // index in the same 12-node group, -1 = none
  cross: boolean;
  pos: Vec3; // object-local, already divided by 16
  width: number;
  numLeft: number;
  numRight: number;
}

export interface CarPathGroup {
  id: number;
  modelName: string;
  sourceFile: string;
  nodes: CarPathNode[]; // always 12 entries
}

export interface AnnotationPose {
  pos: Vec3;
  rot: Quat4;
}

export interface AnnotationChange {
  op: "move" | "add" | "remove";
  instanceKey?: string; // absent for "add"
  objectId: number;
  objectName: string;
  sourceFile?: string;
  from?: AnnotationPose; // absent for "add"
  to?: AnnotationPose; // absent for "remove"
  headingDelta?: number; // degrees, counter-clockwise, move only
}

export interface AnnotationRelated {
  instanceKey: string;
  objectId: number;
  objectName: string;
  pos: Vec3;
}

export interface AnnotationCarPath {
  objectName: string;
  instanceKey: string;
  distance: number;
  point: Vec3;
}

/**
 * @remarks `scripts/apply-annotations.ts` applies `changes` to data/maps during
 * the build and sets `status` to "resolved". It keeps applying resolved ones.
 */
export interface AnnotationItem {
  id: string;
  title: string;
  coords: Vec3;
  camera: { pos: Vec3; target: Vec3 };
  sourceId?: string;
  instanceKey?: string;
  objectId?: number;
  objectName: string;
  sourceFile?: string;
  category: string;
  status: "open" | "resolved";
  note: string;
  createdAt: string;
  changes?: AnnotationChange[];
  related?: AnnotationRelated[];
  carPath?: AnnotationCarPath;
}

export interface WorldPayload {
  source: SourceInfo;
  compare: SourceInfo | null;
  districts: string[];
  presets: CameraPreset[];
  instances: IplInstance[];
  colStats: {
    fileCount: number;
    entryCount: number;
    overWarn: number;
    overHard: number;
    largest: { name: string; file: string; bytes: number }[];
  };
  diffSummary: {
    added: number;
    removed: number;
    moved: number;
    changed: number;
  } | null;
}

export const CAMERA_PRESETS: CameraPreset[] = [
  {
    id: "east-tunnel",
    label: "Eastern Tunnel Portal",
    district: "landne",
    pos: [-355, 455, 118],
    target: [-310.7, 487.5, 94.0],
  },
  {
    id: "west-tunnel",
    label: "Western Tunnel Portal",
    district: "landne",
    pos: [-825, 600, 108],
    target: [-861.7, 632.8, 83.5],
  },
  {
    id: "hospital",
    label: "Westchester Hospital",
    district: "landne",
    pos: [240, 880, 210],
    target: [316.0, 958.0, 160.0],
  },
  {
    id: "lighthouse",
    label: "Lighthouse Path",
    district: "industne",
    pos: [1595, -330, 32],
    target: [1638.4, -361.2, 9.2],
  },
  {
    id: "liberty-overview",
    label: "Liberty City Overview",
    district: "all",
    pos: [150, -1100, 950],
    target: [150, -150, 40],
  },
];
