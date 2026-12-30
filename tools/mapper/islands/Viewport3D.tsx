import { useEffect, useRef } from "preact/hooks";
import type { Signal } from "@preact/signals";
import type {
  AnnotationItem,
  IplInstance,
  Quat4,
  ShadingMode,
  SplinePath,
  Vec3,
} from "@/lib/types.ts";
import {
  type AlphaMode,
  type LayerSource,
  type MaterialGroup,
  type MaterialInput,
  mergeMaterials,
} from "@/lib/merge.ts";
import {
  ensureGhostsForKeys,
  type Ghost,
  ghostIsEdited,
  newGhostId,
} from "@/lib/ghosts.ts";
import {
  centroid,
  headingDeltaBetween,
  pointsInRect,
  type Pose,
  rotatePoseAbout,
  type ScreenPoint,
  toGameRot,
  translatePose,
} from "@/lib/pose-math.ts";
import { createTransformGizmos } from "@/lib/gizmo.ts";
import { screenSizedExtent } from "@/lib/screen-size.ts";

export type GizmoMode = "off" | "transform";

export interface LayerFlags {
  showDff: boolean;
  showWireframe: boolean;
  doubleSided: boolean;
  showCol: boolean;
  showColBoxes: boolean;
  showSplines: boolean;
  showMarkers: boolean;
  showLodLinks: boolean;
  diffOverlay: boolean;
}

export interface CameraGoal {
  pos: Vec3;
  target: Vec3;
  nonce: number;
}

export interface Viewport3DProps {
  sourceId: Signal<string>;
  instances: Signal<IplInstance[]>;
  allInstances: Signal<IplInstance[]>;
  onOpenAnnotation: (id: string) => void;
  splines: Signal<SplinePath[]>;
  annotations: Signal<AnnotationItem[]>;
  selectedKey: Signal<string | null>;
  selectedKeys: Signal<string[]>;
  selectedGhostIds: Signal<string[]>;
  ghosts: Signal<Ghost[]>;
  gizmo: Signal<GizmoMode>;
  shadingMode: Signal<ShadingMode>;
  layers: Signal<LayerFlags>;
  zSliceEnabled: Signal<boolean>;
  zSliceValue: Signal<number>;
  zSliceThickness: Signal<number>;
  cameraGoal: Signal<CameraGoal>;
  cameraLive: Signal<{ pos: Vec3; target: Vec3 }>;
  rendererBackend: Signal<string>;
}

const MAX_AUTO_LOAD_MODELS = 64;

// Textured swaps drawn per frame: each one costs a GPU upload and a shader build
const SWAP_UNITS_PER_FRAME = 4;

interface MeshBundleHeader {
  name: string;
  vertCount: number;
  indexCount: number;
  triMatCount?: number;
  materials: {
    name: string;
    maskName?: string;
    color: [number, number, number, number];
  }[];
  boundSphere: { center: Vec3; radius: number };
  nanCount: number;
  degenerateCount: number;
  sourcePath: string;
}

function parseMeshBundle(buf: ArrayBuffer) {
  const dv = new DataView(buf);
  const headerLen = dv.getUint32(0, true);
  const headerText = new TextDecoder().decode(
    new Uint8Array(buf, 4, headerLen),
  ).replace(/\0+$/, "");
  const header = JSON.parse(headerText) as MeshBundleHeader;
  let off = 4 + headerLen;
  const verts = new Float32Array(buf, off, header.vertCount * 3);
  off += verts.byteLength;
  const normals = new Float32Array(buf, off, header.vertCount * 3);
  off += normals.byteLength;
  const uvs = new Float32Array(buf, off, header.vertCount * 2);
  off += uvs.byteLength;
  const colors = new Uint8Array(buf, off, header.vertCount * 4);
  off += (colors.byteLength + 3) & ~3;
  const indices = new Uint32Array(buf, off, header.indexCount);
  off += indices.byteLength;
  const triMatCount = header.triMatCount ?? 0;
  const triMats = triMatCount > 0 && off + triMatCount * 2 <= buf.byteLength
    ? new Uint16Array(buf, off, triMatCount)
    : new Uint16Array(0);
  return { header, verts, normals, uvs, colors, indices, triMats };
}

/**
 * @remarks Meshes render the conjugate of the stored IPL rotation. Gizmos are
 * drawn from their own scene and composited last; in the world scene the
 * order-independent transparency pass would tint over them. Selection is an
 * outline pass plus a fill child mesh, which ignores raycasts.
 */
// High-contrast yellow: unlike anything in the city's greys, greens and brick
const SELECTION_HEX = 0xffe600;
const SELECTION_RGB = [1, 0.9, 0] as const;

// Stored IPL rotations are inverted; GTA III applies the conjugate, so meshes render it.
function setGameQuaternion(
  obj: {
    quaternion: { set(x: number, y: number, z: number, w: number): unknown };
  },
  ipl: Quat4,
) {
  const q = toGameRot(ipl);
  obj.quaternion.set(q[0], q[1], q[2], q[3]);
}

export default function Viewport3D(props: Viewport3DProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Record<string, unknown>>({});

  useEffect(() => {
    let disposed = false;
    let teardown: (() => void) | null = null;
    const host = hostRef.current;
    if (!host) return;

    (async () => {
      const THREE = await import("three/webgpu");
      const { OrbitControls } = await import(
        "three/addons/controls/OrbitControls.js"
      );
      const { TransformControls } = await import(
        "three/addons/controls/TransformControls.js"
      );
      const { oitPass } = await import(
        "three/addons/tsl/display/OITPassNode.js"
      );
      const { outline } = await import(
        "three/addons/tsl/display/OutlineNode.js"
      );
      const { attribute, float, mix, pass, texture, uv, vec3, vec4 } =
        await import("three/tsl");
      if (disposed) return;

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0b0f14);

      const initW = Math.max(1, host.clientWidth);
      const initH = Math.max(1, host.clientHeight);
      const camera = new THREE.PerspectiveCamera(58, initW / initH, 0.5, 8000);
      camera.up.set(0, 0, 1); // GTA III Z-up
      camera.position.set(
        props.cameraGoal.value.pos[0],
        props.cameraGoal.value.pos[1],
        props.cameraGoal.value.pos[2],
      );

      const renderer = new THREE.WebGPURenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
      renderer.setSize(initW, initH);
      await renderer.init();

      if (disposed) {
        renderer.dispose();
        return;
      }

      const backendName = (renderer as unknown as {
        backend?: { constructor?: { name?: string } };
      }).backend?.constructor?.name ?? "WebGPU/WebGL2";
      props.rendererBackend.value = backendName.includes("WebGPU")
        ? "WebGPU"
        : "WebGL2";

      const gizmoScene = new THREE.Scene();

      // Meshes the outline pass traces, refilled every frame
      const outlined: InstanceType<typeof THREE.Object3D>[] = [];

      // Native Weighted Blended OIT pipeline (Three.js r186+)
      let renderPipeline: { render(): void; dispose?(): void } | null = null;
      try {
        const rp = new THREE.RenderPipeline(renderer);
        // Outline drawn over the scene: solid where visible, fainter where
        // the selected object is hidden behind other geometry
        const selectionOutline = outline(scene, camera, {
          selectedObjects: outlined,
          edgeThickness: float(1),
          downSampleRatio: 1,
        });
        const mask = selectionOutline.visibleEdge
          .add(selectionOutline.hiddenEdge.mul(0.45))
          .mul(6)
          .saturate();
        const world = mix(
          oitPass(scene, camera),
          vec4(vec3(...SELECTION_RGB), 1),
          mask,
        );
        // Gizmos get their own transparent layer: in the world pass, ghosts
        // and order-independent blending would tint over them
        const overlay = pass(gizmoScene, camera);
        rp.outputNode = mix(world, vec4(overlay.rgb, 1), overlay.a);
        renderPipeline = rp;
      } catch {
        renderPipeline = null;
      }

      host.innerHTML = "";
      host.appendChild(renderer.domElement);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.maxDistance = 5000;
      controls.target.set(
        props.cameraGoal.value.target[0],
        props.cameraGoal.value.target[1],
        props.cameraGoal.value.target[2],
      );
      controls.update();

      // Lighting
      const hemi = new THREE.HemisphereLight(0xdce8f8, 0x2a3340, 1.0);
      hemi.position.set(0, 0, 1);
      scene.add(hemi);
      const sun = new THREE.DirectionalLight(0xffffff, 1.15);
      sun.position.set(400, -500, 900);
      scene.add(sun);

      // Ground grid at z=0
      const grid = new THREE.GridHelper(4000, 80, 0x27313f, 0x18202a);
      grid.rotation.x = Math.PI / 2;
      scene.add(grid);

      const axes = new THREE.AxesHelper(60);
      scene.add(axes);

      const groups = {
        markers: new THREE.Group(),
        lodDff: new THREE.Group(),
        dff: new THREE.Group(),
        col: new THREE.Group(),
        colBoxes: new THREE.Group(),
        splines: new THREE.Group(),
        lodLinks: new THREE.Group(),
        annotations: new THREE.Group(),
        ghosts: new THREE.Group(),
      };
      Object.values(groups).forEach((g) => scene.add(g));

      // Z-slice translucent indicator plane
      const slicePlane = new THREE.Mesh(
        new THREE.PlaneGeometry(4000, 4000),
        new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          opacity: 0.08,
          transparent: true,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      slicePlane.visible = false;
      scene.add(slicePlane);

      // Magenta/black checkerboard for missing TXD textures
      const missingData = new Uint8Array(4 * 4 * 4);
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          const idx = (y * 4 + x) * 4;
          const isMag = (x + y) % 2 === 0;
          missingData[idx] = isMag ? 255 : 24;
          missingData[idx + 1] = isMag ? 0 : 24;
          missingData[idx + 2] = isMag ? 255 : 24;
          missingData[idx + 3] = 255;
        }
      }
      const missingTexture: LayerSource = {
        data: missingData,
        width: 4,
        height: 4,
        filter: 6,
        addrU: 1,
        addrV: 1,
        alphaMode: "opaque",
      };

      interface CachedDff {
        geo: InstanceType<typeof THREE.BufferGeometry>;
        materials: MeshBundleHeader["materials"];
      }
      interface CachedMerge {
        geo: InstanceType<typeof THREE.BufferGeometry>;
        buckets: {
          texture: InstanceType<typeof THREE.DataArrayTexture>;
          blend: boolean;
          cutout: boolean;
        }[];
      }

      const loadedLodKeys = new Set<string>();
      const loadedDffKeys = new Set<string>();
      const loadedColKeys = new Set<string>();
      const dffCache = new Map<string, Promise<CachedDff | null>>();
      const texCache = new Map<string, Promise<LayerSource | null>>();
      const mergeCache = new Map<string, Promise<CachedMerge>>();
      let cachedSourceId = "";

      const mapRwWrap = (mode: number) => {
        if (mode === 2) return THREE.MirroredRepeatWrapping;
        if (mode === 3 || mode === 4) return THREE.ClampToEdgeWrapping;
        return THREE.RepeatWrapping; // rwTEXTUREADDRESSWRAP (1) default
      };

      const applyRwFilter = (
        tex: InstanceType<typeof THREE.DataArrayTexture>,
        filterMode: number,
      ) => {
        switch (filterMode) {
          case 1: // rwFILTERNEAREST
            tex.magFilter = THREE.NearestFilter;
            tex.minFilter = THREE.NearestFilter;
            tex.generateMipmaps = false;
            break;
          case 2: // rwFILTERLINEAR
            tex.magFilter = THREE.LinearFilter;
            tex.minFilter = THREE.LinearFilter;
            tex.generateMipmaps = false;
            break;
          case 3: // rwFILTERMIPNEAREST
            tex.magFilter = THREE.NearestFilter;
            tex.minFilter = THREE.NearestMipmapNearestFilter;
            tex.generateMipmaps = true;
            break;
          case 4: // rwFILTERMIPLINEAR
            tex.magFilter = THREE.NearestFilter;
            tex.minFilter = THREE.NearestMipmapLinearFilter;
            tex.generateMipmaps = true;
            break;
          case 5: // rwFILTERLINEARMIPNEAREST
            tex.magFilter = THREE.LinearFilter;
            tex.minFilter = THREE.LinearMipmapNearestFilter;
            tex.generateMipmaps = true;
            break;
          case 6: // rwFILTERLINEARMIPLINEAR
          default:
            tex.magFilter = THREE.LinearFilter;
            tex.minFilter = THREE.LinearMipmapLinearFilter;
            tex.generateMipmaps = true;
            break;
        }
      };

      const fetchTxdTexture = (
        src: string,
        txdName: string,
        texName: string,
      ): Promise<LayerSource | null> => {
        const key = `${src}:${txdName.toLowerCase()}:${texName.toLowerCase()}`;
        const existing = texCache.get(key);
        if (existing) return existing;
        const promise = (async (): Promise<LayerSource | null> => {
          try {
            const url = `/api/txd/${encodeURIComponent(txdName)}?source=${
              encodeURIComponent(src)
            }&tex=${encodeURIComponent(texName)}`;
            const res = await fetch(url);
            if (!res.ok) return null;
            const width = Number(res.headers.get("x-tex-width") ?? 0);
            const height = Number(res.headers.get("x-tex-height") ?? 0);
            if (width <= 0 || height <= 0) return null;
            const filterMode = Number(res.headers.get("x-tex-filter") ?? 6);
            const addrU = Number(res.headers.get("x-tex-addr-u") ?? 1);
            const addrV = Number(res.headers.get("x-tex-addr-v") ?? 1);
            const alphaMode = (res.headers.get("x-tex-alpha-mode") ??
              "opaque") as AlphaMode;
            const rgba = new Uint8Array(await res.arrayBuffer());
            if (disposed) return null;
            return {
              data: rgba,
              width,
              height,
              filter: filterMode,
              addrU,
              addrV,
              alphaMode,
            };
          } catch {
            return null;
          }
        })();
        texCache.set(key, promise);
        return promise;
      };

      // One geometry and texture array per model, shared by all its instances
      const fetchMergedModel = (
        src: string,
        inst: IplInstance,
        dff: CachedDff,
      ): Promise<CachedMerge> => {
        const key = `${src}:${inst.name.toLowerCase()}:${inst.txd}`;
        const existing = mergeCache.get(key);
        if (existing) return existing;
        const promise = (async (): Promise<CachedMerge> => {
          const materials = await Promise.all(
            dff.materials.map(async (m): Promise<MaterialInput> => {
              if (!m.name?.trim()) {
                const c = new THREE.Color().setRGB(
                  m.color[0] / 255,
                  m.color[1] / 255,
                  m.color[2] / 255,
                  THREE.SRGBColorSpace,
                );
                return { texture: null, tint: [c.r, c.g, c.b] };
              }
              const loaded = inst.txd
                ? await fetchTxdTexture(src, inst.txd, m.name)
                : null;
              return { texture: loaded ?? missingTexture, tint: [1, 1, 1] };
            }),
          );

          const indices = dff.geo.index!.array as Uint32Array;
          const groups = dff.geo.groups.map((g: MaterialGroup) => ({
            start: g.start,
            count: g.count,
            materialIndex: g.materialIndex ?? 0,
          }));
          const merged = mergeMaterials(indices, groups, materials);

          const geo = new THREE.BufferGeometry();
          for (const name of ["position", "normal", "uv", "color"]) {
            const from = dff.geo.getAttribute(name);
            const size = from.itemSize;
            const out = new Float32Array(merged.sourceVertex.length * size);
            merged.sourceVertex.forEach((v, i) => {
              for (let k = 0; k < size; k++) {
                out[i * size + k] = from.array[v * size + k];
              }
            });
            geo.setAttribute(name, new THREE.BufferAttribute(out, size));
          }
          geo.setAttribute(
            "texLayer",
            new THREE.BufferAttribute(merged.layer, 1),
          );
          geo.setAttribute("tint", new THREE.BufferAttribute(merged.tint, 3));
          geo.computeBoundingSphere();
          geo.computeBoundingBox();

          const buckets = merged.buckets.map((b, i) => {
            geo.addGroup(b.start, b.count, i);
            const tex = new THREE.DataArrayTexture(
              b.data,
              b.width,
              b.height,
              b.layers,
            );
            tex.wrapS = mapRwWrap(b.addrU);
            tex.wrapT = mapRwWrap(b.addrV);
            applyRwFilter(tex, b.filter);
            tex.flipY = false; // RenderWare UVs have origin at top-left
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.needsUpdate = true;
            return { texture: tex, blend: b.blend, cutout: b.cutout };
          });
          return { geo, buckets };
        })();
        mergeCache.set(key, promise);
        return promise;
      };

      const clearCaches = async () => {
        const pendingDffs = [...dffCache.values()];
        const pendingMerges = [...mergeCache.values()];
        dffCache.clear();
        texCache.clear();
        mergeCache.clear();
        for (const p of pendingDffs) {
          const d = await p;
          d?.geo.dispose();
        }
        for (const p of pendingMerges) {
          const m = await p;
          m.geo.dispose();
          m.buckets.forEach((b) => b.texture.dispose());
        }
      };

      const fetchDffAsset = (
        src: string,
        name: string,
      ): Promise<CachedDff | null> => {
        const cacheKey = `${src}:${name.toLowerCase()}`;
        const existing = dffCache.get(cacheKey);
        if (existing) return existing;
        const promise = (async (): Promise<CachedDff | null> => {
          try {
            const res = await fetch(
              `/api/mesh/${encodeURIComponent(name)}?source=${
                encodeURIComponent(src)
              }`,
            );
            if (!res.ok) return null;
            const bundle = parseMeshBundle(await res.arrayBuffer());
            if (disposed) return null;

            const geo = new THREE.BufferGeometry();
            geo.setAttribute(
              "position",
              new THREE.BufferAttribute(bundle.verts, 3),
            );
            geo.setAttribute(
              "normal",
              new THREE.BufferAttribute(bundle.normals, 3),
            );
            geo.setAttribute("uv", new THREE.BufferAttribute(bundle.uvs, 2));
            const colorFloat = new Float32Array(bundle.header.vertCount * 3);
            for (let i = 0; i < bundle.header.vertCount; i++) {
              colorFloat[i * 3] = bundle.colors[i * 4] / 255;
              colorFloat[i * 3 + 1] = bundle.colors[i * 4 + 1] / 255;
              colorFloat[i * 3 + 2] = bundle.colors[i * 4 + 2] / 255;
            }
            geo.setAttribute(
              "color",
              new THREE.BufferAttribute(colorFloat, 3),
            );

            // Group triangles by material index for exact multi-material binding
            const numTris = Math.floor(bundle.indices.length / 3);
            if (
              bundle.triMats.length === numTris &&
              bundle.header.materials.length > 0
            ) {
              const buckets = new Map<number, number[]>();
              for (let ti = 0; ti < numTris; ti++) {
                const m = Math.min(
                  bundle.triMats[ti],
                  bundle.header.materials.length - 1,
                );
                let arr = buckets.get(m);
                if (!arr) {
                  arr = [];
                  buckets.set(m, arr);
                }
                arr.push(
                  bundle.indices[ti * 3],
                  bundle.indices[ti * 3 + 1],
                  bundle.indices[ti * 3 + 2],
                );
              }
              const sorted = new Uint32Array(bundle.indices.length);
              let cursor = 0;
              for (const [matIdx, tris] of buckets) {
                geo.addGroup(cursor, tris.length, matIdx);
                for (let k = 0; k < tris.length; k++) {
                  sorted[cursor + k] = tris[k];
                }
                cursor += tris.length;
              }
              geo.setIndex(new THREE.BufferAttribute(sorted, 1));
            } else {
              geo.setIndex(new THREE.BufferAttribute(bundle.indices, 1));
            }

            geo.computeVertexNormals();
            geo.computeBoundingSphere();
            geo.computeBoundingBox();
            return { geo, materials: bundle.header.materials };
          } catch {
            return null;
          }
        })();
        dffCache.set(cacheKey, promise);
        return promise;
      };

      const clearGroup = (
        g: InstanceType<typeof THREE.Group>,
        disposeGeo = true,
      ) => {
        while (g.children.length > 0) {
          const ch = g.children[0];
          g.remove(ch);
          const m = ch as {
            geometry?: { dispose(): void };
            material?: { dispose(): void } | { dispose(): void }[];
          };
          if (disposeGeo) m.geometry?.dispose?.();
          if (Array.isArray(m.material)) {
            m.material.forEach((mm) => mm.dispose?.());
          } else {
            m.material?.dispose?.();
          }
        }
      };

      const disposeMeshMaterials = (
        mesh: InstanceType<typeof THREE.Mesh>,
      ) => {
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((mm: { dispose(): void }) => mm.dispose());
        } else {
          mesh.material.dispose();
        }
      };

      interface PendingSwap {
        mesh: InstanceType<typeof THREE.Mesh>;
        token: number;
        merged: CachedMerge;
        build: () => InstanceType<typeof THREE.Material>[];
      }
      const pendingSwaps: PendingSwap[] = [];
      const uploaded = new WeakSet<
        InstanceType<typeof THREE.DataArrayTexture>
      >();

      const flushPendingSwaps = () => {
        let units = 0;
        while (pendingSwaps.length > 0 && units < SWAP_UNITS_PER_FRAME) {
          const { mesh, token, merged, build } = pendingSwaps.shift()!;
          // Superseded by a later shading change, or removed by a reload
          if (mesh.userData.shadeToken !== token || !mesh.parent) continue;
          for (const { texture: tex } of merged.buckets) {
            if (uploaded.has(tex)) continue;
            renderer.initTexture(tex);
            uploaded.add(tex);
            units++;
          }
          disposeMeshMaterials(mesh);
          mesh.geometry = merged.geo;
          mesh.material = build();
          units++;
        }
      };

      const applyShadingToMesh = (
        mesh: InstanceType<typeof THREE.Mesh>,
        inst: IplInstance,
        dff: CachedDff,
        isLod: boolean,
        lodInView = false,
      ) => {
        const l = props.layers.value;
        const mode = props.shadingMode.value;
        const selKey = props.selectedKey.value;
        const side = l.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
        const texturedMode = mode === "textured-prelit" ||
          mode === "textured-unlit";
        const textureLod = lodInView || inst.key === selKey;
        // Read by updateLodVisibility to texture each LOD once it is in view
        mesh.userData.lodTextured = texturedMode && textureLod;
        const wantsTextured = texturedMode &&
          (!isLod || textureLod) &&
          dff.materials.length > 0 &&
          dff.geo.groups.length > 0;

        const token = (mesh.userData.shadeToken ?? 0) + 1;
        mesh.userData.shadeToken = token;

        if (mode === "normal") {
          disposeMeshMaterials(mesh);
          mesh.geometry = dff.geo;
          mesh.material = new THREE.MeshNormalMaterial({
            wireframe: l.showWireframe,
            side,
          });
          return;
        }

        const vertexMaterial = () =>
          new THREE.MeshStandardMaterial({
            vertexColors: true,
            roughness: isLod ? 0.9 : 0.85,
            metalness: isLod ? 0.0 : 0.05,
            wireframe: l.showWireframe,
            side,
          });

        if (!wantsTextured) {
          disposeMeshMaterials(mesh);
          mesh.geometry = dff.geo;
          mesh.material = vertexMaterial();
          return;
        }

        // A new mesh shows vertex colors until its textures are ready; a mesh
        // already on screen keeps its current materials until the swap
        if (
          !Array.isArray(mesh.material) && mesh.material.type ===
            "MeshBasicMaterial" &&
          !mesh.parent
        ) {
          disposeMeshMaterials(mesh);
          mesh.material = vertexMaterial();
        }

        const src = props.sourceId.value;
        const isPrelit = mode === "textured-prelit";
        const build = (merged: CachedMerge) =>
          merged.buckets.map(({ texture: map, blend, cutout }) => {
            const params = {
              wireframe: l.showWireframe,
              side,
              transparent: blend,
              depthWrite: !blend,
              alphaTest: cutout && !blend ? 0.5 : 0,
            };
            const mat = isPrelit
              ? new THREE.MeshStandardNodeMaterial({
                ...params,
                vertexColors: true,
                roughness: 0.9,
                metalness: 0.0,
              })
              : new THREE.MeshBasicNodeMaterial(params);
            const layer = attribute("texLayer", "float").add(0.5).toInt();
            mat.colorNode = texture(map, uv()).depth(layer).mul(
              vec4(attribute("tint", "vec3"), 1),
            );
            return mat;
          });

        fetchMergedModel(src, inst, dff).then((merged) => {
          if (disposed || mesh.userData.shadeToken !== token) return;
          pendingSwaps.push({
            mesh,
            token,
            merged,
            build: () => build(merged),
          });
        });
      };

      let markerInstKeys: string[] = [];
      let markerList: IplInstance[] = [];
      let markerMesh: InstanceType<typeof THREE.InstancedMesh> | null = null;
      let screenSizeKey = "";
      const dummyObj = new THREE.Object3D();
      const tmpColor = new THREE.Color();

      const rebuildMarkersAndLinks = () => {
        clearGroup(groups.markers);
        clearGroup(groups.lodLinks);
        const list = props.instances.value;
        const l = props.layers.value;
        const selSet = new Set(props.selectedKeys.value);
        const sliceOn = props.zSliceEnabled.value;
        const sliceZ = props.zSliceValue.value;
        const sliceT = props.zSliceThickness.value;

        const visible = sliceOn
          ? list.filter((inst) => Math.abs(inst.pos[2] - sliceZ) <= sliceT)
          : list;
        markerInstKeys = visible.map((inst) => inst.key);
        markerList = visible;
        markerMesh = null;
        screenSizeKey = "";

        if (visible.length > 0) {
          const boxGeo = new THREE.BoxGeometry(1, 1, 1);
          const boxMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
          const instMesh = new THREE.InstancedMesh(
            boxGeo,
            boxMat,
            visible.length,
          );
          for (let i = 0; i < visible.length; i++) {
            const inst = visible[i];
            let color = 0x5b6b80;
            if (
              l.diffOverlay &&
              inst.diffStatus &&
              inst.diffStatus !== "unchanged"
            ) {
              if (inst.diffStatus === "added") color = 0x2ea043;
              else if (inst.diffStatus === "removed") color = 0xf85149;
              else color = 0xd29922;
            } else if (selSet.has(inst.key)) {
              color = SELECTION_HEX;
            } else if (!inst.hasDff || (!inst.isLod && !inst.hasCol)) {
              color = 0xf85149;
            } else if (inst.isLod) {
              color = 0x8b5cf6;
            }
            tmpColor.setHex(color);
            instMesh.setColorAt(i, tmpColor);
          }
          if (instMesh.instanceColor) instMesh.instanceColor.needsUpdate = true;
          instMesh.userData = { isMarkerInstanced: true };
          // Sized by updateScreenSizes, which also places the instances
          instMesh.frustumCulled = false;
          groups.markers.add(instMesh);
          markerMesh = instMesh;
        }

        if (l.showLodLinks) {
          const byName = new Map<string, IplInstance>();
          for (const inst of list) {
            byName.set(inst.name.toLowerCase(), inst);
          }
          const lineVerts: number[] = [];
          for (const inst of list) {
            if (!inst.lodTarget) continue;
            const target = byName.get(inst.lodTarget.toLowerCase());
            if (!target) continue;
            lineVerts.push(
              inst.pos[0],
              inst.pos[1],
              inst.pos[2],
              target.pos[0],
              target.pos[1],
              target.pos[2],
            );
          }
          if (lineVerts.length > 0) {
            const g = new THREE.BufferGeometry();
            g.setAttribute(
              "position",
              new THREE.Float32BufferAttribute(lineVerts, 3),
            );
            groups.lodLinks.add(
              new THREE.LineSegments(
                g,
                new THREE.LineBasicMaterial({
                  color: 0x8b5cf6,
                  transparent: true,
                  opacity: 0.45,
                }),
              ),
            );
          }
        }
      };

      const rebuildSplines = () => {
        clearGroup(groups.splines);
        for (const sp of props.splines.value) {
          if (sp.points.length < 2) continue;
          const pts = sp.points.map((p) => new THREE.Vector3(p[0], p[1], p[2]));
          const geo = new THREE.BufferGeometry().setFromPoints(pts);
          const line = new THREE.Line(
            geo,
            new THREE.LineBasicMaterial({ color: sp.color }),
          );
          groups.splines.add(line);
        }
      };

      const rebuildAnnotations = () => {
        clearGroup(groups.annotations);
        screenSizeKey = "";
        const geo = new THREE.OctahedronGeometry(0.5, 0);
        for (const ann of props.annotations.value) {
          const mesh = new THREE.Mesh(
            geo,
            new THREE.MeshBasicMaterial({
              color: ann.status === "open" ? 0xff4da6 : 0x3fb950,
            }),
          );
          mesh.position.set(ann.coords[0], ann.coords[1], ann.coords[2]);
          mesh.userData = { annotationId: ann.id, baseZ: ann.coords[2] };
          groups.annotations.add(mesh);
        }
      };

      // Faint fill over selected meshes, so thin poles and signs read too
      const fillMaterial = new THREE.MeshBasicMaterial({
        color: SELECTION_HEX,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const fills = new Map<
        InstanceType<typeof THREE.Mesh>,
        InstanceType<typeof THREE.Mesh>
      >();
      const meshedKeys = new Set<string>();

      const syncSelection = () => {
        const keys = new Set(props.selectedKeys.value);
        const ghostIds = new Set(props.selectedGhostIds.value);
        outlined.length = 0;
        meshedKeys.clear();
        for (const group of [groups.dff, groups.lodDff, groups.ghosts]) {
          for (const ch of group.children) {
            const ud = ch.userData as {
              instKey?: string;
              inst?: IplInstance;
              ghostId?: string;
            };
            const key = ud.instKey ?? ud.inst?.key;
            const ghostSource = ud.ghostId
              ? props.ghosts.value.find((g) => g.id === ud.ghostId)?.instanceKey
              : undefined;
            const selected = ud.ghostId
              ? ghostIds.has(ud.ghostId) ||
                (ghostSource !== undefined && keys.has(ghostSource))
              : key !== undefined && keys.has(key);
            if (!selected || !ch.visible || !group.visible) continue;
            outlined.push(ch);
            if (key) meshedKeys.add(key);
          }
        }
        const wanted = new Set(outlined);
        for (const [mesh, fill] of fills) {
          if (wanted.has(mesh)) continue;
          mesh.remove(fill);
          fills.delete(mesh);
        }
        for (const obj of outlined) {
          const mesh = obj as InstanceType<typeof THREE.Mesh>;
          let fill = fills.get(mesh);
          if (!fill) {
            fill = new THREE.Mesh(mesh.geometry, fillMaterial);
            fill.raycast = () => {}; // picking stays on the real mesh
            mesh.add(fill);
            fills.set(mesh, fill);
          }
          fill.geometry = mesh.geometry; // shading swaps replace geometry
        }
      };

      // Markers and annotation pins keep a near-constant size on screen
      const updateScreenSizes = () => {
        const height = renderer.domElement.clientHeight || 1;
        const selected = new Set(props.selectedKeys.value);
        const cam = camera.position;
        const stateKey = [
          cam.x.toFixed(1),
          cam.y.toFixed(1),
          cam.z.toFixed(1),
          height,
          ...selected,
          ...meshedKeys,
        ].join("|");
        if (stateKey === screenSizeKey) return;
        screenSizeKey = stateKey;

        const extent = (distance: number, pixels: number, maxWorld: number) =>
          screenSizedExtent({
            distance,
            fovDeg: camera.fov,
            viewportHeight: height,
            pixels,
            maxWorld,
          });

        if (markerMesh) {
          for (let i = 0; i < markerList.length; i++) {
            const inst = markerList[i];
            const [x, y, z] = inst.pos;
            const d = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
            const isSelected = selected.has(inst.key);
            // A selected object with a mesh is outlined; no marker over it
            const s = isSelected && meshedKeys.has(inst.key)
              ? 0
              : extent(d, isSelected ? 10 : 5, inst.isLod ? 6 : 4);
            dummyObj.position.set(x, y, z);
            dummyObj.scale.set(s, s, s);
            dummyObj.updateMatrix();
            markerMesh.setMatrixAt(i, dummyObj.matrix);
          }
          markerMesh.instanceMatrix.needsUpdate = true;
          markerMesh.boundingSphere = null; // recomputed for picking
        }

        for (const pin of groups.annotations.children) {
          const baseZ = pin.userData.baseZ as number;
          const d = Math.hypot(
            pin.position.x - cam.x,
            pin.position.y - cam.y,
            baseZ - cam.z,
          );
          const s = extent(d, 14, 6);
          pin.scale.set(s, s, s);
          pin.position.z = baseZ + s; // sits just above the spot
        }
      };

      const frustum = new THREE.Frustum();
      const projScreenMatrix = new THREE.Matrix4();
      const testSphere = new THREE.Sphere();
      let lodLoadEpoch = 0;

      const loadAllLodMeshes = async (src: string, list: IplInstance[]) => {
        const epoch = ++lodLoadEpoch;
        const lods = list.filter((i) => i.isLod && i.hasDff);
        const batchSize = 6;
        for (let b = 0; b < lods.length; b += batchSize) {
          if (disposed || epoch !== lodLoadEpoch) return;
          const batch = lods.slice(b, b + batchSize);
          await Promise.all(
            batch.map(async (inst) => {
              if (loadedLodKeys.has(inst.key)) return;
              loadedLodKeys.add(inst.key);
              const dff = await fetchDffAsset(src, inst.name);
              if (!dff || disposed || epoch !== lodLoadEpoch) return;
              const mesh = new THREE.Mesh(
                dff.geo,
                new THREE.MeshBasicMaterial(),
              );
              mesh.position.set(inst.pos[0], inst.pos[1], inst.pos[2]);
              setGameQuaternion(mesh, inst.rot);
              mesh.scale.set(inst.scale[0], inst.scale[1], inst.scale[2]);
              mesh.frustumCulled = true;
              mesh.updateMatrixWorld();
              mesh.userData = {
                instKey: inst.key,
                inst,
                dff,
                isLod: true,
                modelNameLower: inst.name.toLowerCase(),
                drawDist: inst.drawDist > 0 ? inst.drawDist : 2000,
              };
              applyShadingToMesh(mesh, inst, dff, true);
              groups.lodDff.add(mesh);
            }),
          );
        }
      };

      const loadNearbyGeometry = async (forceClear = false) => {
        const src = props.sourceId.value;
        const l = props.layers.value;
        if (forceClear) {
          clearGroup(groups.lodDff, false);
          clearGroup(groups.dff, false);
          clearGroup(groups.col, true);
          clearGroup(groups.colBoxes, true);
          loadedLodKeys.clear();
          loadedDffKeys.clear();
          loadedColKeys.clear();
          if (cachedSourceId !== src) {
            cachedSourceId = src;
            await clearCaches();
          }
          // Always load and render all low-LOD meshes
          loadAllLodMeshes(src, props.instances.value);
        }

        camera.updateMatrixWorld();
        projScreenMatrix.multiplyMatrices(
          camera.projectionMatrix,
          camera.matrixWorldInverse,
        );
        frustum.setFromProjectionMatrix(projScreenMatrix);

        const camPos = camera.position;
        const selKey = props.selectedKey.value;

        const candidates = props.instances.value
          .filter((i) => {
            if (i.isLod) return false;
            if (i.key === selKey) return true;
            const drawDist = i.drawDist > 0 ? i.drawDist : 299;
            const dCam = Math.hypot(
              i.pos[0] - camPos.x,
              i.pos[1] - camPos.y,
              i.pos[2] - camPos.z,
            );
            if (dCam > drawDist) return false;
            if (dCam <= 60) return true;
            const r = Math.min(250, Math.max(40, drawDist * 0.5));
            testSphere.center.set(i.pos[0], i.pos[1], i.pos[2]);
            testSphere.radius = r;
            return frustum.intersectsSphere(testSphere);
          })
          .map((i) => ({
            inst: i,
            dist: Math.hypot(
              i.pos[0] - camPos.x,
              i.pos[1] - camPos.y,
              i.pos[2] - camPos.z,
            ),
          }))
          .sort((a, b) => {
            if (a.inst.key === selKey) return -1;
            if (b.inst.key === selKey) return 1;
            return a.dist - b.dist;
          })
          .slice(0, MAX_AUTO_LOAD_MODELS);

        for (const { inst } of candidates) {
          const side = l.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
          if (l.showDff && inst.hasDff && !loadedDffKeys.has(inst.key)) {
            loadedDffKeys.add(inst.key);
            const dff = await fetchDffAsset(src, inst.name);
            if (!dff || disposed) continue;
            const mesh = new THREE.Mesh(dff.geo, new THREE.MeshBasicMaterial());
            mesh.position.set(inst.pos[0], inst.pos[1], inst.pos[2]);
            setGameQuaternion(mesh, inst.rot);
            mesh.scale.set(inst.scale[0], inst.scale[1], inst.scale[2]);
            mesh.frustumCulled = true;
            mesh.userData = {
              instKey: inst.key,
              inst,
              dff,
              isLod: false,
              drawDist: inst.drawDist > 0 ? inst.drawDist : 299,
              lodTarget: inst.lodTarget ? inst.lodTarget.toLowerCase() : null,
            };
            applyShadingToMesh(mesh, inst, dff, false);
            groups.dff.add(mesh);
          }

          if (
            (l.showCol || l.showColBoxes) &&
            inst.hasCol &&
            !loadedColKeys.has(inst.key)
          ) {
            loadedColKeys.add(inst.key);
            try {
              const res = await fetch(
                `/api/col/${encodeURIComponent(inst.name)}?source=${
                  encodeURIComponent(src)
                }`,
              );
              if (!res.ok) continue;
              const data = await res.json() as {
                verts: number[];
                faces: number[];
                boxes: { min: Vec3; max: Vec3 }[];
              };
              if (disposed) return;
              const nf = data.faces.length / 4;
              if (nf > 0) {
                const posArr: number[] = [];
                const colArr: number[] = [];
                for (let fi = 0; fi < nf; fi++) {
                  const a = data.faces[fi * 4];
                  const b = data.faces[fi * 4 + 1];
                  const c = data.faces[fi * 4 + 2];
                  if (
                    a * 3 + 2 >= data.verts.length ||
                    b * 3 + 2 >= data.verts.length ||
                    c * 3 + 2 >= data.verts.length
                  ) continue;
                  const ax = data.verts[a * 3],
                    ay = data.verts[a * 3 + 1],
                    az = data.verts[a * 3 + 2];
                  const bx = data.verts[b * 3],
                    by = data.verts[b * 3 + 1],
                    bz = data.verts[b * 3 + 2];
                  const cx = data.verts[c * 3],
                    cy = data.verts[c * 3 + 1],
                    cz = data.verts[c * 3 + 2];
                  posArr.push(ax, ay, az, bx, by, bz, cx, cy, cz);

                  const ux = bx - ax, uy = by - ay, uz = bz - az;
                  const vx = cx - ax, vy = cy - ay, vz = cz - az;
                  const nx = -(uy * vz - uz * vy);
                  const ny = -(uz * vx - ux * vz);
                  const nz = -(ux * vy - uy * vx);
                  const len = Math.hypot(nx, ny, nz) || 1;
                  const nzn = nz / len;
                  let r = 0.97, g = 0.32, bl = 0.29;
                  if (nzn > 0.5) {
                    r = 0.25;
                    g = 0.73;
                    bl = 0.31;
                  } else if (nzn < -0.1) {
                    r = 0.82;
                    g = 0.60;
                    bl = 0.13;
                  }
                  colArr.push(r, g, bl, r, g, bl, r, g, bl);
                }
                const colGeo = new THREE.BufferGeometry();
                colGeo.setAttribute(
                  "position",
                  new THREE.Float32BufferAttribute(posArr, 3),
                );
                colGeo.setAttribute(
                  "color",
                  new THREE.Float32BufferAttribute(colArr, 3),
                );
                colGeo.computeVertexNormals();
                colGeo.computeBoundingSphere();
                const colMat = new THREE.MeshBasicMaterial({
                  vertexColors: true,
                  transparent: true,
                  opacity: 0.42,
                  side,
                  depthWrite: false,
                });
                const colMesh = new THREE.Mesh(colGeo, colMat);
                colMesh.position.set(inst.pos[0], inst.pos[1], inst.pos[2]);
                colMesh.frustumCulled = true;
                groups.col.add(colMesh);
              }

              if (data.boxes.length > 0) {
                const segVerts: number[] = [];
                for (const box of data.boxes) {
                  const x0 = inst.pos[0] + box.min[0];
                  const y0 = inst.pos[1] + box.min[1];
                  const z0 = inst.pos[2] + box.min[2];
                  const x1 = inst.pos[0] + box.max[0];
                  const y1 = inst.pos[1] + box.max[1];
                  const z1 = inst.pos[2] + box.max[2];
                  if (x1 <= x0 || y1 <= y0 || z1 <= z0) continue;
                  segVerts.push(
                    x0,
                    y0,
                    z0,
                    x1,
                    y0,
                    z0,
                    x1,
                    y0,
                    z0,
                    x1,
                    y1,
                    z0,
                    x1,
                    y1,
                    z0,
                    x0,
                    y1,
                    z0,
                    x0,
                    y1,
                    z0,
                    x0,
                    y0,
                    z0,
                    x0,
                    y0,
                    z1,
                    x1,
                    y0,
                    z1,
                    x1,
                    y0,
                    z1,
                    x1,
                    y1,
                    z1,
                    x1,
                    y1,
                    z1,
                    x0,
                    y1,
                    z1,
                    x0,
                    y1,
                    z1,
                    x0,
                    y0,
                    z1,
                    x0,
                    y0,
                    z0,
                    x0,
                    y0,
                    z1,
                    x1,
                    y0,
                    z0,
                    x1,
                    y0,
                    z1,
                    x1,
                    y1,
                    z0,
                    x1,
                    y1,
                    z1,
                    x0,
                    y1,
                    z0,
                    x0,
                    y1,
                    z1,
                  );
                }
                if (segVerts.length > 0) {
                  const edgeGeo = new THREE.BufferGeometry();
                  edgeGeo.setAttribute(
                    "position",
                    new THREE.Float32BufferAttribute(segVerts, 3),
                  );
                  edgeGeo.computeBoundingSphere();
                  const colBoxLines = new THREE.LineSegments(
                    edgeGeo,
                    new THREE.LineBasicMaterial({ color: 0xffa657 }),
                  );
                  colBoxLines.frustumCulled = true;
                  groups.colBoxes.add(colBoxLines);
                }
              }
            } catch {
              // ignore fetch failure
            }
          }
        }
      };

      const applyLayerVisibility = () => {
        const l = props.layers.value;
        groups.lodDff.visible = l.showDff;
        groups.dff.visible = l.showDff;
        groups.col.visible = l.showCol;
        groups.colBoxes.visible = l.showColBoxes;
        groups.splines.visible = l.showSplines;
        groups.markers.visible = l.showMarkers;
        groups.lodLinks.visible = l.showLodLinks;
        slicePlane.visible = props.zSliceEnabled.value;
        slicePlane.position.z = props.zSliceValue.value;

        const side = l.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
        groups.col.traverse((obj: unknown) => {
          const m =
            (obj as { material?: { side?: number; needsUpdate?: boolean } })
              .material;
          if (m) {
            m.side = side;
            m.needsUpdate = true;
          }
        });
      };

      const reapplyShadingAll = () => {
        for (const grp of [groups.dff, groups.lodDff]) {
          for (const ch of grp.children) {
            const mesh = ch as InstanceType<typeof THREE.Mesh>;
            const ud = mesh.userData as {
              inst?: IplInstance;
              dff?: CachedDff;
              isLod?: boolean;
              lodTextured?: boolean;
            };
            if (ud.inst && ud.dff) {
              const textured = props.shadingMode.value.startsWith("textured");
              applyShadingToMesh(
                mesh,
                ud.inst,
                ud.dff,
                Boolean(ud.isLod),
                textured && ud.lodTextured,
              );
            }
          }
        }
      };

      sceneRef.current = {
        camera,
        controls,
        rebuildMarkersAndLinks,
        rebuildSplines,
        rebuildAnnotations,
        loadNearbyGeometry,
        applyLayerVisibility,
        reapplyShadingAll,
      };

      // Picking, selection, box select and ghost gestures.
      // Ctrl-drag box selects. Dragging a ghost slides it along the terrain.
      // Shift-click adds or removes one object. Capture-phase listeners on the
      // host stop OrbitControls from starting an orbit for these gestures.
      const raycaster = new THREE.Raycaster();
      const pointer = new THREE.Vector2();
      const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
      const planeHit = new THREE.Vector3();
      const projected = new THREE.Vector3();
      const boxEl = document.createElement("div");
      boxEl.style.cssText =
        "position:absolute;left:0;top:0;width:0;height:0;border:1px dashed #38bdf8;background:rgba(56,189,248,0.12);pointer-events:none;display:none;";
      host.appendChild(boxEl);

      let downX = 0, downY = 0;
      let pickMode: "none" | "box" | "ghost" = "none";
      let boxStart = { x: 0, y: 0 };
      let dragIds: string[] = [];
      let dragStart = new Map<string, Pose>();
      let dragAnchor: Vec3 = [0, 0, 0];

      const setPointer = (e: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointer, camera);
      };
      const localXY = (e: PointerEvent) => {
        const rect = renderer.domElement.getBoundingClientRect();
        return { x: e.clientX - rect.left, y: e.clientY - rect.top };
      };
      // Terrain under the pointer (placed meshes, never ghosts), else the z=0 plane
      const terrainHit = (): Vec3 | null => {
        const hits = raycaster.intersectObjects(
          [...groups.dff.children, ...groups.lodDff.children].filter((c) =>
            c.visible
          ),
          false,
        );
        if (hits[0]) {
          const p = hits[0].point;
          return [p.x, p.y, p.z];
        }
        if (raycaster.ray.intersectPlane(plane, planeHit)) {
          return [planeHit.x, planeHit.y, planeHit.z];
        }
        return null;
      };
      const ghostHit = (): string | null => {
        const hit = raycaster.intersectObjects(groups.ghosts.children, false)
          .find((h: { object: { visible: boolean } }) => h.object.visible);
        return hit ? (hit.object.userData.ghostId as string) : null;
      };
      const objectHitKey = (): string | null => {
        const hits = raycaster.intersectObjects(
          [
            ...groups.markers.children,
            ...groups.dff.children,
            ...groups.lodDff.children,
          ],
          false,
        );
        const hit = hits.find(
          (
            h: {
              object: { userData: Record<string, unknown> };
              instanceId?: number;
            },
          ) =>
            h.object.userData?.instKey ||
            (h.object.userData?.isMarkerInstanced &&
              h.instanceId !== undefined),
        );
        if (!hit) return null;
        if (
          hit.object.userData?.isMarkerInstanced && hit.instanceId !== undefined
        ) {
          return markerInstKeys[hit.instanceId] ?? null;
        }
        return hit.object.userData.instKey as string;
      };

      const selectKey = (key: string, additive: boolean) => {
        const cur = props.selectedKeys.value;
        const next = additive
          ? (cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key])
          : [key];
        props.selectedKeys.value = next;
        props.selectedKey.value = next.includes(key)
          ? key
          : (next[next.length - 1] ?? null);
        if (!additive) props.selectedGhostIds.value = [];
      };
      const clearSelection = () => {
        props.selectedKeys.value = [];
        props.selectedKey.value = null;
        props.selectedGhostIds.value = [];
      };

      // Ghosts for the current selection; creates ones that do not exist yet
      const gestureGhosts = (): Ghost[] => {
        const ensured = ensureGhostsForKeys(
          props.ghosts.value,
          props.selectedKeys.value,
          props.allInstances.value,
          newGhostId,
        );
        if (ensured.ghosts.length !== props.ghosts.value.length) {
          props.ghosts.value = ensured.ghosts;
        }
        const out = [...ensured.forKeys];
        for (const id of props.selectedGhostIds.value) {
          const g = ensured.ghosts.find((x) => x.id === id);
          if (g && !out.includes(g)) out.push(g);
        }
        return out;
      };

      const placeGhostMesh = (
        mesh: InstanceType<typeof THREE.Mesh>,
        g: Ghost,
      ) => {
        mesh.position.set(g.current.pos[0], g.current.pos[1], g.current.pos[2]);
        setGameQuaternion(mesh, g.current.rot);
        const s = mesh.userData.scale as Vec3;
        mesh.scale.set(s[0], s[1], s[2]);
        const style = g.removed
          ? "remove"
          : g.kind === "added"
          ? "add"
          : ghostIsEdited(g)
          ? "move"
          : "plain";
        if (mesh.userData.styleKey !== style) {
          mesh.userData.styleKey = style;
          const look = style === "remove"
            ? { color: 0xf85149, opacity: 0.5, wireframe: true }
            : style === "add"
            ? { color: 0x2ea043, opacity: 0.5, wireframe: false }
            : style === "move"
            ? { color: 0x38bdf8, opacity: 0.5, wireframe: false }
            : { color: 0x8b949e, opacity: 0.25, wireframe: false };
          (mesh.material as { dispose(): void }).dispose();
          mesh.material = new THREE.MeshBasicMaterial({
            ...look,
            transparent: true,
            depthWrite: false,
          });
        }
        mesh.updateMatrixWorld();
      };

      const ghostMeshes = new Map<string, InstanceType<typeof THREE.Mesh>>();
      const ghostPending = new Set<string>();
      const placeAllGhostMeshes = () => {
        for (const g of props.ghosts.value) {
          const m = ghostMeshes.get(g.id);
          if (m) placeGhostMesh(m, g);
        }
      };
      const syncGhosts = () => {
        const list = props.ghosts.value;
        const live = new Set(list.map((g) => g.id));
        for (const [id, mesh] of ghostMeshes) {
          if (live.has(id)) continue;
          groups.ghosts.remove(mesh);
          (mesh.material as { dispose(): void }).dispose();
          ghostMeshes.delete(id);
        }
        for (const g of list) {
          const existing = ghostMeshes.get(g.id);
          if (existing) {
            placeGhostMesh(existing, g);
            continue;
          }
          if (ghostPending.has(g.id)) continue;
          ghostPending.add(g.id);
          fetchDffAsset(props.sourceId.value, g.objectName).then((dff) => {
            ghostPending.delete(g.id);
            const latest = props.ghosts.value.find((x) => x.id === g.id);
            if (!dff || disposed || !latest || ghostMeshes.has(g.id)) return;
            const inst = latest.instanceKey
              ? props.allInstances.value.find((i) =>
                i.key === latest.instanceKey
              )
              : undefined;
            // Shares the placed object's geometry; never disposed here
            const mesh = new THREE.Mesh(dff.geo, new THREE.MeshBasicMaterial());
            mesh.userData = {
              ghostId: latest.id,
              scale: inst?.scale ?? [1, 1, 1],
              styleKey: "",
            };
            mesh.frustumCulled = false;
            ghostMeshes.set(latest.id, mesh);
            groups.ghosts.add(mesh);
            placeGhostMesh(mesh, latest);
          });
        }
      };

      // Transform mode: move arrows plus a heading ring on a proxy at the
      // selection centre, drawn in their own pass above the world
      const proxy = new THREE.Object3D();
      scene.add(proxy);
      const gizmos = createTransformGizmos({
        Controls: TransformControls,
        camera,
        domElement: renderer.domElement,
        overlay: gizmoScene,
        proxy,
      });
      const gizmoEvents = [gizmos.move, gizmos.rotate];
      let onHandle = false;
      let gizmoIds: string[] = [];
      let gizmoLastPos: Vec3 = [0, 0, 0];
      const gizmoLastQuat = new THREE.Quaternion();
      const onGizmoDragging = (ev: { value: unknown }) => {
        controls.enabled = !ev.value;
        if (!ev.value) props.ghosts.value = [...props.ghosts.value];
      };
      const onGizmoChange = () => {
        const list = gizmoIds
          .map((id) => props.ghosts.value.find((g) => g.id === id))
          .filter((g): g is Ghost => Boolean(g));
        const p = proxy.position;
        const delta: Vec3 = [
          p.x - gizmoLastPos[0],
          p.y - gizmoLastPos[1],
          p.z - gizmoLastPos[2],
        ];
        gizmoLastPos = [p.x, p.y, p.z];
        const q = proxy.quaternion;
        const deg = headingDeltaBetween(
          [gizmoLastQuat.x, gizmoLastQuat.y, gizmoLastQuat.z, gizmoLastQuat.w],
          [q.x, q.y, q.z, q.w],
        );
        gizmoLastQuat.copy(q);
        for (const g of list) {
          g.current = translatePose(g.current, delta);
          if (deg !== 0) {
            g.current = rotatePoseAbout(g.current, gizmoLastPos, deg);
          }
        }
        placeAllGhostMeshes();
      };
      for (const c of gizmoEvents) {
        c.addEventListener("dragging-changed", onGizmoDragging);
        c.addEventListener("objectChange", onGizmoChange);
      }
      const onHandleUp = () => {
        gizmos.release();
        controls.enabled = true;
      };
      globalThis.addEventListener("pointerup", onHandleUp);

      const syncGizmo = () => {
        if (props.gizmo.value === "off") {
          gizmos.detach();
          gizmoIds = [];
          // Copies that were only shown for the mode go away with it
          const kept = props.ghosts.value.filter((g) =>
            g.kind === "added" || g.removed || ghostIsEdited(g)
          );
          if (kept.length !== props.ghosts.value.length) {
            props.ghosts.value = kept;
          }
          return;
        }
        const list = gestureGhosts();
        gizmoIds = list.map((g) => g.id);
        if (list.length === 0) {
          gizmos.detach();
          return;
        }
        const c = centroid(list.map((g) => g.current));
        gizmoLastPos = c;
        proxy.position.set(c[0], c[1], c[2]);
        proxy.quaternion.identity();
        gizmoLastQuat.identity();
        gizmos.attach();
      };

      const onCapDown = (e: PointerEvent) => {
        if (e.button !== 0) return;
        downX = e.clientX;
        downY = e.clientY;
        setPointer(e);
        // A handle under the pointer belongs to TransformControls: its own
        // pointerdown starts the drag, and OrbitControls stays out
        onHandle = gizmos.claimHandle(pointer);
        if (onHandle) {
          controls.enabled = false;
          return;
        }
        if (e.ctrlKey || e.metaKey) {
          pickMode = "box";
          boxStart = localXY(e);
          boxEl.style.display = "block";
          boxEl.style.left = `${boxStart.x}px`;
          boxEl.style.top = `${boxStart.y}px`;
          boxEl.style.width = "0px";
          boxEl.style.height = "0px";
          globalThis.addEventListener("pointermove", onDragMove);
          globalThis.addEventListener("pointerup", onDragUp);
          e.stopPropagation();
          e.preventDefault();
          return;
        }
        if (e.shiftKey) return; // shift-click is a selection toggle, handled on pointerup
        const id = ghostHit();
        if (id) beginGhostDrag(id);
        if (pickMode === "ghost") {
          e.stopPropagation();
          e.preventDefault();
        }
      };

      const beginGhostDrag = (hitId: string) => {
        const hitGhost = props.ghosts.value.find((g) => g.id === hitId);
        if (!hitGhost) return;
        const inSelection = (hitGhost.instanceKey !== undefined &&
          props.selectedKeys.value.includes(hitGhost.instanceKey)) ||
          props.selectedGhostIds.value.includes(hitGhost.id);
        if (!inSelection) {
          props.selectedKeys.value = hitGhost.instanceKey
            ? [hitGhost.instanceKey]
            : [];
          props.selectedKey.value = hitGhost.instanceKey ?? null;
          props.selectedGhostIds.value = [hitGhost.id];
        }
        const anchor = terrainHit();
        if (!anchor) return;
        const list = gestureGhosts();
        dragIds = list.map((g) => g.id);
        dragStart = new Map(list.map((g): [string, Pose] => [g.id, {
          pos: [...g.current.pos] as Vec3,
          rot: [...g.current.rot] as Pose["rot"],
        }]));
        dragAnchor = anchor;
        pickMode = "ghost";
        globalThis.addEventListener("pointermove", onDragMove);
        globalThis.addEventListener("pointerup", onDragUp);
      };

      const onDragMove = (e: PointerEvent) => {
        if (pickMode === "box") {
          const p = localXY(e);
          const x = Math.min(boxStart.x, p.x);
          const y = Math.min(boxStart.y, p.y);
          boxEl.style.left = `${x}px`;
          boxEl.style.top = `${y}px`;
          boxEl.style.width = `${Math.abs(p.x - boxStart.x)}px`;
          boxEl.style.height = `${Math.abs(p.y - boxStart.y)}px`;
          return;
        }
        if (pickMode !== "ghost") return;
        setPointer(e);
        const hit = terrainHit();
        if (!hit) return;
        const delta: Vec3 = [
          hit[0] - dragAnchor[0],
          hit[1] - dragAnchor[1],
          hit[2] - dragAnchor[2],
        ];
        for (const id of dragIds) {
          const g = props.ghosts.value.find((x) => x.id === id);
          const start = dragStart.get(id);
          if (g && start) g.current = translatePose(start, delta);
        }
        placeAllGhostMeshes();
      };

      const onDragUp = (e: PointerEvent) => {
        globalThis.removeEventListener("pointermove", onDragMove);
        globalThis.removeEventListener("pointerup", onDragUp);
        if (pickMode === "box") {
          pickMode = "none";
          boxEl.style.display = "none";
          const p = localXY(e);
          if (Math.hypot(p.x - boxStart.x, p.y - boxStart.y) < 4) {
            if (!e.shiftKey) clearSelection();
            return;
          }
          const rect = renderer.domElement.getBoundingClientRect();
          const points: ScreenPoint[] = [];
          for (const inst of props.instances.value) {
            projected.set(inst.pos[0], inst.pos[1], inst.pos[2]).project(
              camera,
            );
            if (projected.z < -1 || projected.z > 1) continue;
            points.push({
              key: inst.key,
              x: ((projected.x + 1) / 2) * rect.width,
              y: ((1 - projected.y) / 2) * rect.height,
            });
          }
          const keys = pointsInRect(points, {
            x0: boxStart.x,
            y0: boxStart.y,
            x1: p.x,
            y1: p.y,
          });
          const base = e.shiftKey ? props.selectedKeys.value : [];
          const merged = [...new Set([...base, ...keys])];
          props.selectedKeys.value = merged;
          props.selectedKey.value = merged[merged.length - 1] ?? null;
          if (!e.shiftKey) props.selectedGhostIds.value = [];
          return;
        }
        if (pickMode === "ghost") {
          pickMode = "none";
          // Commit once per gesture so the ghost list and form see the edit
          props.ghosts.value = [...props.ghosts.value];
        }
      };

      // Plain click selection (no drag, no Ctrl)
      const onClickUp = (e: PointerEvent) => {
        if (pickMode !== "none" || onHandle) return;
        if (Math.hypot(e.clientX - downX, e.clientY - downY) > 5) return;
        setPointer(e);
        const annotationId = raycaster.intersectObjects(
          groups.annotations.children,
          false,
        )[0]?.object.userData.annotationId as string | undefined;
        if (annotationId) {
          props.onOpenAnnotation(annotationId);
          return;
        }
        const gid = ghostHit();
        if (gid) {
          const g = props.ghosts.value.find((x) => x.id === gid);
          if (g?.instanceKey) {
            selectKey(g.instanceKey, e.shiftKey);
          } else if (!e.shiftKey) {
            props.selectedKeys.value = [];
            props.selectedKey.value = null;
            props.selectedGhostIds.value = [gid];
          }
          return;
        }
        const key = objectHitKey();
        if (key) {
          selectKey(key, e.shiftKey);
        } else if (!e.shiftKey) {
          clearSelection();
        }
      };

      Object.assign(sceneRef.current, { syncGhosts, syncGizmo });

      host.addEventListener("pointerdown", onCapDown, true);
      renderer.domElement.addEventListener("pointerup", onClickUp);

      // WASD fly keys
      const keys = new Set<string>();
      const onKeyDown = (e: KeyboardEvent) => {
        if (
          (e.target instanceof HTMLInputElement &&
            e.target.type !== "radio") ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        ) return;
        const k = e.key.toLowerCase();
        keys.add(k);
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (k === "g" && !e.repeat) {
          props.gizmo.value = props.gizmo.value === "off" ? "transform" : "off";
        } else if (k === "escape") props.gizmo.value = "off";
      };
      const onKeyUp = (e: KeyboardEvent) => {
        keys.delete(e.key.toLowerCase());
      };
      globalThis.addEventListener("keydown", onKeyDown);
      globalThis.addEventListener("keyup", onKeyUp);

      const onResize = () => {
        if (!host) return;
        const w = Math.max(1, host.clientWidth);
        const h = Math.max(1, host.clientHeight);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      globalThis.addEventListener("resize", onResize);
      const resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(host);

      rebuildMarkersAndLinks();
      rebuildSplines();
      rebuildAnnotations();
      applyLayerVisibility();
      loadNearbyGeometry(true);

      let frame = 0;
      const lastCullPos = new THREE.Vector3(Infinity, Infinity, Infinity);
      const lastCullQuat = new THREE.Quaternion();
      const forward = new THREE.Vector3();
      const right = new THREE.Vector3();
      const up = new THREE.Vector3(0, 0, 1);

      const suppressedLods = new Set<string>();
      const updateLodVisibility = () => {
        const show = props.layers.value.showDff;
        const selKey = props.selectedKey.value;
        suppressedLods.clear();

        for (const ch of groups.dff.children) {
          const ud = ch.userData as {
            instKey?: string;
            drawDist?: number;
            lodTarget?: string | null;
          };
          const maxD = ud.drawDist ?? 299;
          const d = camera.position.distanceTo(ch.position);
          const inRange = d <= maxD || ud.instKey === selKey;
          ch.visible = show && inRange;
          if (inRange && ud.lodTarget) {
            suppressedLods.add(ud.lodTarget);
          }
        }

        const textured = props.shadingMode.value.startsWith("textured");
        camera.updateMatrixWorld();
        projScreenMatrix.multiplyMatrices(
          camera.projectionMatrix,
          camera.matrixWorldInverse,
        );
        frustum.setFromProjectionMatrix(projScreenMatrix);

        for (const ch of groups.lodDff.children) {
          const ud = ch.userData as {
            modelNameLower?: string;
            drawDist?: number;
            inst: IplInstance;
            dff: CachedDff;
            lodTextured?: boolean;
          };
          const maxD = ud.drawDist ?? 2000;
          const d = camera.position.distanceTo(ch.position);
          const hiddenByHigh = ud.modelNameLower
            ? suppressedLods.has(ud.modelNameLower)
            : false;
          ch.visible = show && !hiddenByHigh && d <= maxD;

          const mesh = ch as InstanceType<typeof THREE.Mesh>;
          if (
            textured && ch.visible && !ud.lodTextured &&
            frustum.intersectsObject(mesh)
          ) {
            applyShadingToMesh(mesh, ud.inst, ud.dff, true, true);
          }
        }
      };

      const animate = () => {
        if (disposed) return;
        frame++;

        if (keys.size > 0) {
          const speed = keys.has("shift") ? 6.0 : 2.0;
          camera.getWorldDirection(forward);
          right.crossVectors(forward, up).normalize();
          if (keys.has("w")) {
            camera.position.addScaledVector(forward, speed);
            controls.target.addScaledVector(forward, speed);
          }
          if (keys.has("s")) {
            camera.position.addScaledVector(forward, -speed);
            controls.target.addScaledVector(forward, -speed);
          }
          if (keys.has("a")) {
            camera.position.addScaledVector(right, -speed);
            controls.target.addScaledVector(right, -speed);
          }
          if (keys.has("d")) {
            camera.position.addScaledVector(right, speed);
            controls.target.addScaledVector(right, speed);
          }
          if (keys.has("e")) {
            camera.position.z += speed;
            controls.target.z += speed;
          }
          if (keys.has("q")) {
            camera.position.z -= speed;
            controls.target.z -= speed;
          }
        }

        controls.update();
        if (frame % 15 === 0) {
          props.cameraLive.value = {
            pos: [camera.position.x, camera.position.y, camera.position.z],
            target: [controls.target.x, controls.target.y, controls.target.z],
          };
        }
        if (
          frame % 30 === 0 &&
          (camera.position.distanceTo(lastCullPos) > 15 ||
            camera.quaternion.angleTo(lastCullQuat) > 0.12)
        ) {
          lastCullPos.copy(camera.position);
          lastCullQuat.copy(camera.quaternion);
          loadNearbyGeometry(false);
        }
        updateLodVisibility();
        flushPendingSwaps();
        syncSelection();
        updateScreenSizes();
        if (renderPipeline) {
          renderPipeline.render();
        } else {
          renderer.render(scene, camera);
          renderer.autoClear = false;
          renderer.clearDepth();
          renderer.render(gizmoScene, camera);
          renderer.autoClear = true;
        }
      };
      renderer.setAnimationLoop(animate);

      teardown = () => {
        host.removeEventListener("pointerdown", onCapDown, true);
        renderer.domElement.removeEventListener("pointerup", onClickUp);
        globalThis.removeEventListener("pointermove", onDragMove);
        globalThis.removeEventListener("pointerup", onDragUp);
        for (const c of gizmoEvents) {
          c.removeEventListener("dragging-changed", onGizmoDragging);
          c.removeEventListener("objectChange", onGizmoChange);
        }
        globalThis.removeEventListener("pointerup", onHandleUp);
        gizmos.dispose();
        boxEl.remove();
        globalThis.removeEventListener("keydown", onKeyDown);
        globalThis.removeEventListener("keyup", onKeyUp);
        globalThis.removeEventListener("resize", onResize);
        resizeObserver.disconnect();
        renderer.setAnimationLoop(null);
        renderPipeline?.dispose?.();
        fillMaterial.dispose();
        controls.dispose();
        renderer.dispose();
      };
    })();

    return () => {
      disposed = true;
      teardown?.();
      teardown = null;
    };
  }, []);

  // React to source/instances changes
  useEffect(() => {
    const ref = sceneRef.current as {
      rebuildMarkersAndLinks?: () => void;
      loadNearbyGeometry?: (force?: boolean) => void;
    };
    ref.rebuildMarkersAndLinks?.();
    ref.loadNearbyGeometry?.(true);
  }, [props.sourceId.value, props.instances.value]);

  // React to shading/layer/selection/z-slice changes
  useEffect(() => {
    const ref = sceneRef.current as {
      rebuildMarkersAndLinks?: () => void;
      applyLayerVisibility?: () => void;
      reapplyShadingAll?: () => void;
      loadNearbyGeometry?: (force?: boolean) => void;
    };
    ref.rebuildMarkersAndLinks?.();
    ref.applyLayerVisibility?.();
    ref.reapplyShadingAll?.();
    ref.loadNearbyGeometry?.(false);
  }, [
    props.shadingMode.value,
    props.layers.value,
    props.selectedKey.value,
    props.selectedKeys.value,
    props.zSliceEnabled.value,
    props.zSliceValue.value,
    props.zSliceThickness.value,
  ]);

  // React to splines/annotations changes
  useEffect(() => {
    const ref = sceneRef.current as {
      rebuildSplines?: () => void;
      rebuildAnnotations?: () => void;
    };
    ref.rebuildSplines?.();
    ref.rebuildAnnotations?.();
  }, [props.splines.value, props.annotations.value]);

  // React to ghost list, selection and gizmo mode changes
  useEffect(() => {
    const ref = sceneRef.current as {
      syncGhosts?: () => void;
      syncGizmo?: () => void;
    };
    ref.syncGhosts?.();
    ref.syncGizmo?.();
  }, [
    props.ghosts.value,
    props.gizmo.value,
    props.selectedKeys.value,
    props.selectedGhostIds.value,
  ]);

  // React to camera jumps
  useEffect(() => {
    const goal = props.cameraGoal.value;
    const ref = sceneRef.current as {
      camera?: { position: { set(x: number, y: number, z: number): void } };
      controls?: {
        target: { set(x: number, y: number, z: number): void };
        update(): void;
      };
      loadNearbyGeometry?: (force?: boolean) => void;
    };
    if (ref.camera && ref.controls) {
      ref.camera.position.set(goal.pos[0], goal.pos[1], goal.pos[2]);
      ref.controls.target.set(goal.target[0], goal.target[1], goal.target[2]);
      ref.controls.update();
      ref.loadNearbyGeometry?.(false);
    }
  }, [props.cameraGoal.value.nonce]);

  return (
    <div
      ref={hostRef}
      class="w-full h-full bg-[#0b0f14] relative overflow-hidden"
      aria-label="3D Map Viewport"
    />
  );
}
