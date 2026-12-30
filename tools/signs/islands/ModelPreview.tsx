import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import * as THREE from "three";
import { parseDff } from "../../mapper/lib/parsers/dff.ts";
import type { DffMesh } from "../../mapper/lib/types.ts";
import { analyzeFaces, needsReface } from "../../../scripts/signs/faces.ts";
import { buildNewSignDff, refaceDff } from "../../../scripts/signs/dff.ts";
import type { Fonts } from "../../../scripts/signs/text.ts";
import type { SignFace } from "../../../scripts/signs/spec.ts";
import { rasterize } from "../lib/browser.ts";

interface Props {
  /** The selected face, with {exit} resolved. */
  target: SignFace;
  /** The model of `target` to show: one of target.models. */
  model: string;
  /** Every face in the file, resolved, for models shared by several faces. */
  faces: SignFace[];
  fonts: Fonts;
}

interface Orbit {
  target: THREE.Vector3;
  radius: number;
  theta: number;
  phi: number;
}

/** Camera position on a sphere around the target. Drag to turn, wheel to zoom. */
function placeCamera(camera: THREE.PerspectiveCamera, o: Orbit): void {
  const s = Math.sin(o.phi);
  camera.position.set(
    o.target.x + o.radius * s * Math.sin(o.theta),
    o.target.y + o.radius * Math.cos(o.phi),
    o.target.z + o.radius * s * Math.cos(o.theta),
  );
  camera.lookAt(o.target);
}

/**
 * The model the build would write for `target`: a new sign's own DFF, or the
 * stock model with every face that needs it rebuilt (the same rule as
 * scripts/build-signs.ts).
 */
/** Stock model bytes, fetched once per name. */
const stockCache = new Map<string, Promise<Uint8Array>>();

function stockBytes(name: string): Promise<Uint8Array> {
  let hit = stockCache.get(name);
  if (hit === undefined) {
    hit = fetch(`/api/model?name=${encodeURIComponent(name)}`).then(
      async (res) => {
        if (!res.ok) throw new Error(`no stock model ${name}`);
        return new Uint8Array(await res.arrayBuffer());
      },
    );
    stockCache.set(name, hit);
  }
  return hit;
}

async function buildModel(
  target: SignFace,
  model: string,
  faces: SignFace[],
): Promise<{ bytes: Uint8Array; rebuilt: boolean; name: string }> {
  if (target.newModel !== undefined) {
    return {
      bytes: buildNewSignDff(target),
      rebuilt: true,
      name: target.models[0],
    };
  }
  const name = model;
  const stock = await stockBytes(name);
  const stockMesh = parseDff(stock, name, name);
  if (stockMesh === null) throw new Error(`${name}: not a DFF clump`);
  const list = faces.filter((f) =>
    !f.keepOutline && f.newModel === undefined && f.models.includes(name)
  );
  const need = list.filter((f) =>
    needsReface(f, analyzeFaces(stockMesh, [f.texture]))
  );
  if (need.length === 0) return { bytes: stock, rebuilt: false, name };
  return { bytes: refaceDff(stock, need), rebuilt: true, name };
}

function toGeometry(mesh: DffMesh): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(mesh.verts, 3));
  if (mesh.normals.length === mesh.verts.length) {
    geo.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
  }
  if (mesh.uvs.length === (mesh.verts.length / 3) * 2) {
    geo.setAttribute("uv", new THREE.BufferAttribute(mesh.uvs, 2));
  }
  // Group triangles by material so each piece takes its own texture.
  const tris = mesh.indices.length / 3;
  const order = Array.from({ length: tris }, (_, i) => i)
    .sort((a, b) => mesh.triMats[a] - mesh.triMats[b]);
  const index = new Uint32Array(tris * 3);
  order.forEach((tri, k) => {
    index[k * 3] = mesh.indices[tri * 3];
    index[k * 3 + 1] = mesh.indices[tri * 3 + 1];
    index[k * 3 + 2] = mesh.indices[tri * 3 + 2];
  });
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  let start = 0;
  for (let k = 1; k <= tris; k++) {
    if (k === tris || mesh.triMats[order[k]] !== mesh.triMats[order[start]]) {
      geo.addGroup(start * 3, (k - start) * 3, mesh.triMats[order[start]]);
      start = k;
    }
  }
  geo.computeBoundingSphere();
  return geo;
}

export default function ModelPreview(
  { target, model, faces, fonts }: Props,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<
    {
      renderer: THREE.WebGLRenderer;
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      orbit: Orbit;
      content: THREE.Group;
      frame: number;
    } | null
  >(null);
  const [status, setStatus] = useState("Loading model...");

  // The key changes whenever anything the model depends on changes.
  const key = useMemo(
    () =>
      JSON.stringify([
        target,
        model,
        faces.filter((f) => f.models.includes(model)),
      ]),
    [target, model, faces],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio, 2));
    renderer.setSize(host.clientWidth || 480, 320);
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0f14);
    scene.add(new THREE.AmbientLight(0xffffff, 1.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(1, 2, 1.5);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(
      40,
      (host.clientWidth || 480) / 320,
      0.05,
      5000,
    );
    const content = new THREE.Group();
    scene.add(content);
    const orbit: Orbit = {
      target: new THREE.Vector3(),
      radius: 5,
      theta: 0.8,
      phi: 1.1,
    };
    const dom = renderer.domElement;
    let drag: { x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      drag = { x: e.clientX, y: e.clientY };
      dom.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (drag === null) return;
      orbit.theta -= (e.clientX - drag.x) * 0.01;
      orbit.phi = Math.min(
        Math.PI - 0.05,
        Math.max(0.05, orbit.phi - (e.clientY - drag.y) * 0.01),
      );
      drag = { x: e.clientX, y: e.clientY };
    };
    const onUp = () => {
      drag = null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbit.radius = Math.max(0.1, orbit.radius * Math.exp(e.deltaY * 0.001));
    };
    dom.addEventListener("pointerdown", onDown);
    dom.addEventListener("pointermove", onMove);
    dom.addEventListener("pointerup", onUp);
    dom.addEventListener("pointercancel", onUp);
    dom.addEventListener("wheel", onWheel, { passive: false });
    const state = { renderer, scene, camera, orbit, content, frame: 0 };
    const loop = () => {
      state.frame = requestAnimationFrame(loop);
      placeCamera(camera, orbit);
      renderer.render(scene, camera);
    };
    loop();
    sceneRef.current = state;
    return () => {
      cancelAnimationFrame(state.frame);
      dom.removeEventListener("pointerdown", onDown);
      dom.removeEventListener("pointermove", onMove);
      dom.removeEventListener("pointerup", onUp);
      dom.removeEventListener("pointercancel", onUp);
      dom.removeEventListener("wheel", onWheel);
      renderer.dispose();
      renderer.domElement.remove();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const state = sceneRef.current;
    if (state === null) return;
    const rebuild = async (state: NonNullable<typeof sceneRef.current>) => {
      setStatus("Building model...");
      const { bytes, rebuilt, name } = await buildModel(target, model, faces);
      const mesh = parseDff(bytes, name, name);
      if (mesh === null) throw new Error(`${name}: not a DFF clump`);
      const textures = new Map<string, HTMLCanvasElement>();
      for (const f of faces) {
        if (!f.models.includes(name) && f.id !== target.id) continue;
        textures.set(f.texture.toLowerCase(), rasterize(f, fonts).canvas);
      }
      if (cancelled) return;
      while (state.content.children.length > 0) {
        const child = state.content.children[0] as THREE.Mesh;
        state.content.remove(child);
        child.geometry.dispose();
      }
      const mats = mesh.materials.map((m) => {
        const canvas = textures.get(m.name.toLowerCase());
        if (canvas !== undefined) {
          const tex = new THREE.CanvasTexture(canvas);
          tex.flipY = false;
          tex.colorSpace = THREE.SRGBColorSpace;
          return new THREE.MeshBasicMaterial({
            map: tex,
            side: THREE.DoubleSide,
          });
        }
        return new THREE.MeshStandardMaterial({
          color: 0x4b5563,
          side: THREE.DoubleSide,
        });
      });
      if (mats.length === 0) {
        mats.push(new THREE.MeshStandardMaterial({ color: 0x4b5563 }));
      }
      const geo = toGeometry(mesh);
      state.content.add(new THREE.Mesh(geo, mats));
      const c = mesh.boundSphere.center;
      const r = Math.max(mesh.boundSphere.radius, 0.5);
      state.orbit.target.set(c[0], c[1], c[2]);
      state.orbit.radius = r * 2.6;
      state.camera.near = r / 100;
      state.camera.far = r * 100;
      state.camera.updateProjectionMatrix();
      setStatus(
        rebuilt
          ? "Rebuilt in the browser from the face panels (as the build does)"
          : "Stock model, no rebuild needed",
      );
    };
    // Debounced: a drag changes the face on every pointer move.
    const timer = setTimeout(() => {
      rebuild(state).catch((err) => {
        if (!cancelled) {
          setStatus(err instanceof Error ? err.message : String(err));
        }
      });
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, fonts]);

  return (
    <div class="rounded border border-[#27313f] bg-[#0b0f14] p-2">
      <div ref={hostRef} class="h-[320px] w-full" />
      <p class="mt-1 text-xs text-[#9aa7b8]">{status}</p>
    </div>
  );
}
