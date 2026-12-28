/**
 * Folds a model's materials into as few draws as possible: textures that can
 * share a sampler and a blend state become layers of one texture array.
 */

export type AlphaMode = "opaque" | "cutout" | "blend";

export interface LayerSource {
  data: Uint8Array; // RGBA8
  width: number;
  height: number;
  filter: number; // RenderWare filter and address modes
  addrU: number;
  addrV: number;
  alphaMode: AlphaMode;
}

export interface MaterialInput {
  texture: LayerSource | null;
  tint: [number, number, number];
}

export interface MaterialGroup {
  start: number;
  count: number;
  materialIndex: number;
}

export interface Bucket {
  blend: boolean;
  cutout: boolean;
  filter: number;
  addrU: number;
  addrV: number;
  width: number;
  height: number;
  layers: number;
  data: Uint8Array; // width * height * 4 * layers
  start: number; // vertex range of this draw
  count: number;
}

export interface MergedModel {
  sourceVertex: Uint32Array; // original vertex for each merged vertex
  layer: Float32Array; // texture array layer per merged vertex
  tint: Float32Array; // rgb per merged vertex
  buckets: Bucket[];
}

const PLAIN: LayerSource = {
  data: new Uint8Array([255, 255, 255, 255]),
  width: 1,
  height: 1,
  filter: 6,
  addrU: 1,
  addrV: 1,
  alphaMode: "opaque",
};

const bucketKey = (t: LayerSource) =>
  `${t.alphaMode === "blend"}:${t.filter}:${t.addrU}:${t.addrV}`;

// Nearest-neighbor copy of one texture into a layer of the array
function writeLayer(
  out: Uint8Array,
  offset: number,
  src: LayerSource,
  width: number,
  height: number,
) {
  for (let y = 0; y < height; y++) {
    const sy = Math.floor((y * src.height) / height);
    for (let x = 0; x < width; x++) {
      const from = (sy * src.width + Math.floor((x * src.width) / width)) * 4;
      const to = offset + (y * width + x) * 4;
      out.set(src.data.subarray(from, from + 4), to);
      if (src.alphaMode === "opaque") out[to + 3] = 255;
    }
  }
}

export function mergeMaterials(
  indices: Uint32Array,
  groups: MaterialGroup[],
  materials: MaterialInput[],
): MergedModel {
  // Untextured materials ride along with any solid draw, as a white layer
  const host =
    materials.find((m) => m.texture && m.texture.alphaMode !== "blend")
      ?.texture ?? PLAIN;

  const pending = new Map<
    string,
    { textures: LayerSource[]; groups: [MaterialGroup, number][] }
  >();
  for (const group of groups) {
    const texture = materials[group.materialIndex].texture;
    const key = bucketKey(texture ?? host);
    let bucket = pending.get(key);
    if (!bucket) pending.set(key, bucket = { textures: [], groups: [] });
    const layerTexture = texture ?? PLAIN;
    let layer = bucket.textures.indexOf(layerTexture);
    if (layer < 0) layer = bucket.textures.push(layerTexture) - 1;
    bucket.groups.push([group, layer]);
  }

  const total = groups.reduce((sum, g) => sum + g.count, 0);
  const sourceVertex = new Uint32Array(total);
  const layer = new Float32Array(total);
  const tint = new Float32Array(total * 3);
  const buckets: Bucket[] = [];
  let cursor = 0;

  for (const bucket of pending.values()) {
    const sampler = bucket.textures.find((t) => t !== PLAIN) ?? host;
    const width = Math.max(...bucket.textures.map((t) => t.width));
    const height = Math.max(...bucket.textures.map((t) => t.height));
    const data = new Uint8Array(width * height * 4 * bucket.textures.length);
    bucket.textures.forEach((t, i) =>
      writeLayer(data, i * width * height * 4, t, width, height)
    );

    const start = cursor;
    for (const [group, groupLayer] of bucket.groups) {
      const { tint: rgb } = materials[group.materialIndex];
      for (let i = 0; i < group.count; i++, cursor++) {
        sourceVertex[cursor] = indices[group.start + i];
        layer[cursor] = groupLayer;
        tint.set(rgb, cursor * 3);
      }
    }

    buckets.push({
      blend: sampler.alphaMode === "blend",
      cutout: bucket.textures.some((t) => t.alphaMode === "cutout"),
      filter: sampler.filter,
      addrU: sampler.addrU,
      addrV: sampler.addrV,
      width,
      height,
      layers: bucket.textures.length,
      data,
      start,
      count: cursor - start,
    });
  }

  return { sourceVertex, layer, tint, buckets };
}
