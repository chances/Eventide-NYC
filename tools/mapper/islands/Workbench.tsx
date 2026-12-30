import { useComputed, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import {
  type AnnotationItem,
  type AnomalyItem,
  CAMERA_PRESETS,
  type CameraPreset,
  type IplInstance,
  type ShadingMode,
  type SourceInfo,
  type SplinePath,
  type Vec3,
  type WorldPayload,
} from "@/lib/types.ts";
import {
  findPlacement,
  type GroundProbe,
  overlayPlacements,
  type Placement,
  type PlacementFile,
  resetPlacement,
  seatZ,
  type SignModel,
  toPlacement,
} from "@/lib/placement.ts";
import BottomDrawer from "./BottomDrawer.tsx";
import InspectorRail from "./InspectorRail.tsx";
import LayerRail from "./LayerRail.tsx";
import Minimap2D from "./Minimap2D.tsx";
import Viewport3D, { type CameraGoal, type LayerFlags } from "./Viewport3D.tsx";

const CAMERA_STORAGE_KEY = "eventide-mapper:camera";
const SHADING_STORAGE_KEY = "eventide-mapper:shading";
const VALID_SHADING_MODES: ReadonlySet<string> = new Set([
  "vertex",
  "textured-prelit",
  "textured-unlit",
  "normal",
]);

function readSavedShading(): ShadingMode | null {
  try {
    const raw = globalThis.localStorage?.getItem(SHADING_STORAGE_KEY);
    if (raw && VALID_SHADING_MODES.has(raw)) return raw as ShadingMode;
  } catch {
    // ignore storage errors
  }
  return null;
}

function saveShading(mode: ShadingMode): void {
  try {
    globalThis.localStorage?.setItem(SHADING_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

function isVec3(v: unknown): v is Vec3 {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

function readSavedCamera(): { pos: Vec3; target: Vec3 } | null {
  try {
    const raw = globalThis.localStorage?.getItem(CAMERA_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { pos?: unknown; target?: unknown };
    if (isVec3(parsed.pos) && isVec3(parsed.target)) {
      return { pos: parsed.pos, target: parsed.target };
    }
  } catch {
    // ignore storage/parse errors
  }
  return null;
}

function saveCamera(cam: { pos: Vec3; target: Vec3 }): void {
  try {
    globalThis.localStorage?.setItem(CAMERA_STORAGE_KEY, JSON.stringify(cam));
  } catch {
    // ignore quota/private-mode errors
  }
}

interface WorkbenchProps {
  initialSources: SourceInfo[];
  initialQuery?: string;
}

export default function Workbench({
  initialSources,
  initialQuery = "",
}: WorkbenchProps) {
  const sources = useSignal<SourceInfo[]>(initialSources);
  const sourceId = useSignal<string>(initialSources[0]?.id ?? "repo");
  const compareId = useSignal<string>("");
  const world = useSignal<WorldPayload | null>(null);
  const splines = useSignal<SplinePath[]>([]);
  const annotations = useSignal<AnnotationItem[]>([]);
  const anomalies = useSignal<AnomalyItem[]>([]);
  const scanning = useSignal(false);
  const loading = useSignal(false);
  const errorMsg = useSignal<string | null>(null);

  const districtFilter = useSignal("all");
  const searchQuery = useSignal(initialQuery);
  const shadingMode = useSignal<ShadingMode>("vertex");
  const shadingHydrated = useRef(false);
  const selectedKey = useSignal<string | null>(null);
  const rendererBackend = useSignal("Init...");

  const leftOpen = useSignal(true);
  const rightOpen = useSignal(true);
  const bottomOpen = useSignal(true);
  const bottomTab = useSignal<"slice" | "scan" | "diff">("scan");

  const zSliceEnabled = useSignal(false);
  const zSliceValue = useSignal(94);
  const zSliceThickness = useSignal(45);

  const layers = useSignal<LayerFlags>({
    showDff: true,
    showWireframe: false,
    doubleSided: false,
    showCol: true,
    showColBoxes: true,
    showSplines: true,
    showMarkers: true,
    showLodLinks: false,
    diffOverlay: true,
  });

  const initialPreset = CAMERA_PRESETS[0];
  const cameraHydrated = useRef(false);
  const cameraGoal = useSignal<CameraGoal>({
    pos: initialPreset.pos,
    target: initialPreset.target,
    nonce: 0,
  });
  const cameraLive = useSignal<{ pos: Vec3; target: Vec3 }>({
    pos: initialPreset.pos,
    target: initialPreset.target,
  });

  // Sign placements: the saved file plus unsaved edits, overlaid on the repo instances
  const placementFile = useSignal<PlacementFile>({ version: 1, items: [] });
  const placementSaved = useSignal("");
  const placementDirty = useComputed(() =>
    JSON.stringify(placementFile.value) !== placementSaved.value
  );
  const placementStatus = useSignal<string | null>(null);
  const signModels = useSignal<SignModel[]>([]);
  const signNames = useSignal<ReadonlySet<string>>(new Set());
  const groundProbe = useRef<GroundProbe | null>(null);

  const viewInstances = useComputed<IplInstance[]>(() => {
    const base = world.value?.instances ?? [];
    if (sourceId.value !== "repo") return base;
    return overlayPlacements(base, placementFile.value.items, signModels.value);
  });

  const filteredInstances = useComputed<IplInstance[]>(() => {
    const list = viewInstances.value;
    const dist = districtFilter.value;
    const terms = searchQuery.value.trim().toLowerCase().split(/\s+/).filter(
      Boolean,
    );
    return list.filter((i) => {
      if (dist !== "all" && i.district !== dist) return false;
      if (terms.length > 0) {
        const name = i.name.toLowerCase();
        const file = i.sourceFile.toLowerCase();
        if (!terms.some((t) => name.includes(t) || file.includes(t))) {
          return false;
        }
      }
      return true;
    });
  });

  const selected = useComputed<IplInstance | null>(() => {
    const k = selectedKey.value;
    if (!k) return null;
    return viewInstances.value.find((i) => i.key === k) ?? null;
  });

  const districts = useComputed(() => world.value?.districts ?? []);

  const loadWorld = async (reload = false) => {
    loading.value = true;
    errorMsg.value = null;
    try {
      const qs = new URLSearchParams({ source: sourceId.value });
      if (compareId.value) qs.set("compare", compareId.value);
      if (reload) qs.set("reload", "1");
      const res = await fetch(`/api/world?${qs.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status} loading world`);
      world.value = await res.json() as WorldPayload;
    } catch (e) {
      errorMsg.value = e instanceof Error ? e.message : String(e);
    } finally {
      loading.value = false;
    }
  };

  const runScan = async () => {
    scanning.value = true;
    try {
      const qs = new URLSearchParams({
        source: sourceId.value,
        district: districtFilter.value,
      });
      const res = await fetch(`/api/scan?${qs.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status} scanning`);
      const data = await res.json() as { items: AnomalyItem[] };
      anomalies.value = data.items;
      bottomTab.value = "scan";
      bottomOpen.value = true;
    } catch (e) {
      errorMsg.value = e instanceof Error ? e.message : String(e);
    } finally {
      scanning.value = false;
    }
  };

  const loadAnnotations = async () => {
    try {
      const res = await fetch("/api/annotations");
      if (!res.ok) return;
      const data = await res.json() as { items: AnnotationItem[] };
      annotations.value = data.items;
    } catch {
      // ignore
    }
  };

  const loadPlacements = async () => {
    try {
      const res = await fetch("/api/placements");
      if (!res.ok) throw new Error(`HTTP ${res.status} loading placements`);
      const data = await res.json() as {
        file: PlacementFile;
        models: SignModel[];
        signNames: string[];
      };
      placementFile.value = data.file;
      placementSaved.value = JSON.stringify(data.file);
      signModels.value = data.models;
      signNames.value = new Set(data.signNames);
    } catch (e) {
      placementStatus.value = e instanceof Error ? e.message : String(e);
    }
  };

  const moveSign = (inst: IplInstance, pos: Vec3, heading: number) => {
    const items = placementFile.value.items.slice();
    const idx = findPlacement(inst, items);
    const next = toPlacement(
      inst,
      pos,
      heading,
      idx >= 0 ? items[idx] : null,
      world.value?.instances ?? [],
    );
    if (idx >= 0) items[idx] = next;
    else items.push(next);
    placementFile.value = { version: 1, items };
    placementStatus.value = null;
  };

  const resetSign = (inst: IplInstance) => {
    const before = placementFile.value.items;
    const items = resetPlacement(before, inst, world.value?.instances ?? []);
    if (items === before) return;
    placementFile.value = { version: 1, items };
    if (inst.key.startsWith("placement:")) {
      selectedKey.value = null;
      placementStatus.value =
        "Sign removed. Save, then run a build to delete its line.";
    } else {
      placementStatus.value = "Reset to the stock position. Save, then run a " +
        "build to move the line back.";
    }
  };

  const placeSign = (model: SignModel) => {
    const t = cameraLive.value.target;
    const ground = groundProbe.current?.(t[0], t[1]) ?? null;
    if (ground === null) {
      placementStatus.value =
        "No COL ground under the camera target. Turn on the Col layer and aim at the ground.";
      return;
    }
    let nearest: IplInstance | null = null;
    let bestD = Infinity;
    for (const i of world.value?.instances ?? []) {
      const d = Math.hypot(i.pos[0] - t[0], i.pos[1] - t[1]);
      if (d < bestD) {
        bestD = d;
        nearest = i;
      }
    }
    if (nearest === null) {
      placementStatus.value = "No instances loaded to place the sign in.";
      return;
    }
    const added: Placement = {
      modelId: model.id,
      model: model.name,
      ipl: nearest.sourceFile,
      from: null,
      // The origin is above the ground by the model's depth below it (the post).
      pos: [t[0], t[1], seatZ(ground, model.minZ)],
      heading: 0,
    };
    const items = [...placementFile.value.items, added];
    placementFile.value = { version: 1, items };
    selectedKey.value = `placement:${items.length - 1}`;
    placementStatus.value = `Placed ${model.name} at ${t[0].toFixed(1)}, ${
      t[1].toFixed(1)
    }. Adjust it, then Save.`;
  };

  const savePlacements = async () => {
    placementStatus.value = "Saving...";
    try {
      const res = await fetch("/api/placements", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(placementFile.value),
      });
      const data = await res.json() as { file?: PlacementFile; error?: string };
      if (!res.ok || !data.file) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      placementFile.value = data.file;
      placementSaved.value = JSON.stringify(data.file);
      placementStatus.value =
        `Saved ${data.file.items.length} placement(s). Run deno task install to apply them to the game.`;
    } catch (e) {
      placementStatus.value = `Not saved: ${
        e instanceof Error ? e.message : String(e)
      }`;
    }
  };

  const loadSplines = async () => {
    try {
      const res = await fetch("/api/splines");
      if (!res.ok) return;
      const data = await res.json() as { splines: SplinePath[] };
      splines.value = data.splines;
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const saved = readSavedCamera();
    if (saved) {
      cameraLive.value = saved;
      cameraGoal.value = {
        pos: saved.pos,
        target: saved.target,
        nonce: cameraGoal.value.nonce + 1,
      };
    }
    const savedShading = readSavedShading();
    if (savedShading) shadingMode.value = savedShading;
    shadingHydrated.current = true;
    cameraHydrated.current = true;

    const onBeforeUnload = () => {
      if (cameraHydrated.current) saveCamera(cameraLive.value);
    };
    globalThis.addEventListener("beforeunload", onBeforeUnload);
    loadSplines();
    loadAnnotations();
    loadPlacements();
    return () => {
      globalThis.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, []);

  useEffect(() => {
    if (!cameraHydrated.current) return;
    saveCamera(cameraLive.value);
  }, [cameraLive.value]);

  useEffect(() => {
    if (!shadingHydrated.current) return;
    saveShading(shadingMode.value);
  }, [shadingMode.value]);

  useEffect(() => {
    const loc = globalThis.location;
    if (!loc || !globalThis.history?.replaceState) return;
    const url = new URL(loc.href);
    const trimmed = searchQuery.value.trim();
    if (trimmed) url.searchParams.set("q", trimmed);
    else url.searchParams.delete("q");
    if (url.href !== loc.href) {
      globalThis.history.replaceState(null, "", url.toString());
    }
  }, [searchQuery.value]);

  useEffect(() => {
    loadWorld(false);
  }, [sourceId.value, compareId.value]);

  const jumpTo = (target: Vec3, customPos?: Vec3) => {
    const pos: Vec3 = customPos ?? [
      target[0] - 42,
      target[1] - 32,
      target[2] + 24,
    ];
    cameraLive.value = { pos, target };
    cameraGoal.value = { pos, target, nonce: cameraGoal.value.nonce + 1 };
    saveCamera({ pos, target });
  };

  const onPreset = (p: CameraPreset) => {
    cameraLive.value = { pos: p.pos, target: p.target };
    cameraGoal.value = {
      pos: p.pos,
      target: p.target,
      nonce: cameraGoal.value.nonce + 1,
    };
    saveCamera({ pos: p.pos, target: p.target });
  };

  const onSelectAnnotation = (ann: AnnotationItem) => {
    jumpTo(ann.camera.target, ann.camera.pos);
    const list = world.value?.instances ?? [];
    if (ann.instanceKey) {
      const exact = list.find((i) => i.key === ann.instanceKey);
      if (exact) {
        selectedKey.value = exact.key;
        return;
      }
    }
    const lowerName = ann.objectName.toLowerCase();
    const candidates = list.filter((i) => {
      if (ann.sourceFile && i.sourceFile !== ann.sourceFile) return false;
      if (ann.objectId !== undefined && i.id === ann.objectId) return true;
      return Boolean(lowerName) && i.name.toLowerCase() === lowerName;
    });
    if (candidates.length > 0) {
      let best = candidates[0];
      let bestD = Infinity;
      for (const c of candidates) {
        const d = Math.hypot(
          c.pos[0] - ann.coords[0],
          c.pos[1] - ann.coords[1],
          c.pos[2] - ann.coords[2],
        );
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      selectedKey.value = best.key;
    }
  };

  const onAddAnnotation = async (a: Partial<AnnotationItem>) => {
    const res = await fetch("/api/annotations", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(a),
    });
    if (res.ok) {
      const data = await res.json() as { items: AnnotationItem[] };
      annotations.value = data.items;
    }
  };

  const onToggleAnnotation = async (a: AnnotationItem) => {
    const nextStatus = a.status === "open" ? "resolved" : "open";
    const res = await fetch("/api/annotations", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: a.id, status: nextStatus }),
    });
    if (res.ok) {
      const data = await res.json() as { items: AnnotationItem[] };
      annotations.value = data.items;
    }
  };

  const onDeleteAnnotation = async (id: string) => {
    const res = await fetch(`/api/annotations?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    if (res.ok) {
      const data = await res.json() as { items: AnnotationItem[] };
      annotations.value = data.items;
    }
  };

  return (
    <div class="w-screen h-screen flex flex-col bg-[#0b0f14] text-[#e6edf3] overflow-hidden">
      <header class="h-9 px-3 border-b border-[#27313f] bg-[#11161d] flex items-center justify-between gap-4 shrink-0">
        <div class="flex items-center gap-3">
          <span class="font-semibold text-xs tracking-wide text-[#38bdf8]">
            EVENTIDE MAPPER
          </span>
          <span class="text-[10px] mono px-1.5 py-0.5 rounded border border-[#394658] bg-[#171e27] text-[#9aa7b8]">
            {rendererBackend.value}
          </span>
          <span class="text-[10px] mono text-[#6e7b8c]">
            {filteredInstances.value.length} inst |{" "}
            {world.value?.colStats.entryCount ?? 0} COL
          </span>
          {loading.value && (
            <span class="text-[10px] text-[#38bdf8] mono">loading...</span>
          )}
          {errorMsg.value && (
            <span class="text-[10px] text-[#f85149] mono truncate max-w-xs">
              {errorMsg.value}
            </span>
          )}
        </div>
        <div class="flex items-center gap-1.5 text-[10px]">
          <span class="mono text-[#6e7b8c] mr-2 hidden md:inline">
            WASD/QE fly | Drag orbit | Click pick
          </span>
          <button
            type="button"
            onClick={() => {
              leftOpen.value = !leftOpen.value;
            }}
            class="px-2 py-0.5 rounded border border-[#394658] bg-[#171e27] hover:bg-[#1f2834]"
          >
            Layers
          </button>
          <button
            type="button"
            onClick={() => {
              rightOpen.value = !rightOpen.value;
            }}
            class="px-2 py-0.5 rounded border border-[#394658] bg-[#171e27] hover:bg-[#1f2834]"
          >
            Inspector
          </button>
        </div>
      </header>

      <div class="flex-1 flex min-h-0 overflow-hidden">
        {leftOpen.value && (
          <LayerRail
            sources={sources}
            sourceId={sourceId}
            compareId={compareId}
            districts={districts}
            districtFilter={districtFilter}
            searchQuery={searchQuery}
            shadingMode={shadingMode}
            layers={layers}
            presets={CAMERA_PRESETS}
            onPreset={onPreset}
            onReload={() => loadWorld(true)}
          />
        )}

        <main class="flex-1 relative min-w-0">
          <Viewport3D
            sourceId={sourceId}
            instances={filteredInstances}
            splines={splines}
            annotations={annotations}
            selectedKey={selectedKey}
            shadingMode={shadingMode}
            layers={layers}
            zSliceEnabled={zSliceEnabled}
            zSliceValue={zSliceValue}
            zSliceThickness={zSliceThickness}
            cameraGoal={cameraGoal}
            cameraLive={cameraLive}
            rendererBackend={rendererBackend}
            signNames={signNames}
            groundProbe={groundProbe}
          />
          <div class="absolute bottom-3 left-3 w-52 z-10 pointer-events-auto">
            <Minimap2D
              instances={filteredInstances}
              splines={splines}
              cameraLive={cameraLive}
              onJump={(t) => jumpTo(t)}
            />
          </div>
          <div class="absolute top-3 left-3 z-10 pointer-events-none mono text-[10px] px-2 py-1 rounded bg-[#11161d]/85 border border-[#27313f] text-[#9aa7b8]">
            target:{" "}
            {cameraLive.value.target.map((v) => v.toFixed(1)).join(", ")}
          </div>
        </main>

        {rightOpen.value && (
          <InspectorRail
            sourceId={sourceId}
            selected={selected}
            splines={splines}
            annotations={annotations}
            cameraLive={cameraLive}
            placement={{
              signNames: signNames.value,
              models: signModels.value,
              items: placementFile.value.items,
              dirty: placementDirty.value,
              status: placementStatus.value,
              onMove: moveSign,
              onReset: resetSign,
              onPlace: placeSign,
              onSave: savePlacements,
            }}
            onSelectAnnotation={onSelectAnnotation}
            onAddAnnotation={onAddAnnotation}
            onToggleAnnotation={onToggleAnnotation}
            onDeleteAnnotation={onDeleteAnnotation}
          />
        )}
      </div>

      <BottomDrawer
        open={bottomOpen}
        tab={bottomTab}
        zSliceEnabled={zSliceEnabled}
        zSliceValue={zSliceValue}
        zSliceThickness={zSliceThickness}
        instances={filteredInstances}
        splines={splines}
        anomalies={anomalies}
        scanning={scanning}
        world={world}
        onRunScan={runScan}
        onJump={(t) => jumpTo(t)}
      />
    </div>
  );
}
