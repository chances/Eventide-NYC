import { useComputed, useSignal } from "@preact/signals";
import { Fragment } from "preact";
import { useEffect, useRef } from "preact/hooks";
import {
  type AnnotationChange,
  type AnnotationItem,
  type AnnotationRelated,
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
import { matchInstance } from "@/lib/instance-match.ts";
import { buildSaveBody } from "@/lib/annotation-save.ts";
import {
  changesToGhosts,
  ensureGhostsForKeys,
  type Ghost,
  ghostAdded,
  type ModelMatch,
  newGhostId,
  resetGhost,
} from "@/lib/ghosts.ts";
import BottomDrawer from "./BottomDrawer.tsx";
import InspectorRail, { type AnnotationForm } from "./InspectorRail.tsx";
import LayerRail from "./LayerRail.tsx";
import Minimap2D from "./Minimap2D.tsx";
import Viewport3D, {
  type CameraGoal,
  type GizmoMode,
  type LayerFlags,
} from "./Viewport3D.tsx";

/**
 * @remarks Saved view state (camera, shading, layers, panels) is restored in the
 * mount effect. Each save effect waits for its hydrated ref so defaults never
 * overwrite stored values.
 */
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

const VIEW_STORAGE_KEY = "eventide-mapper:view";

interface SavedView {
  layers?: Partial<Record<keyof LayerFlags, unknown>>;
  left?: unknown;
  right?: unknown;
  bottom?: unknown;
}

function readSavedView(): SavedView {
  try {
    const raw = globalThis.localStorage?.getItem(VIEW_STORAGE_KEY);
    return (raw ? JSON.parse(raw) as SavedView | null : null) ?? {};
  } catch {
    return {};
  }
}

function saveView(view: SavedView): void {
  try {
    globalThis.localStorage?.setItem(VIEW_STORAGE_KEY, JSON.stringify(view));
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

const CONTROL_HINTS = [
  ["WASD / QE", "Fly"],
  ["Drag", "Orbit"],
  ["Click", "Select"],
  ["Shift-click", "Add or remove"],
  ["Ctrl-drag", "Box select"],
  ["Drag ghost", "Slide on terrain"],
  ["G", "Transform mode"],
  ["Esc", "Leave mode"],
] as const;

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
  const committedSourceId = useSignal<string>(sourceId.value);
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
  const viewHydrated = useRef(false);
  const selectedKey = useSignal<string | null>(null);
  const selectedKeys = useSignal<string[]>([]);
  const selectedGhostIds = useSignal<string[]>([]);
  const ghosts = useSignal<Ghost[]>([]);
  const gizmo = useSignal<GizmoMode>("off");
  const missingChanges = useSignal<AnnotationChange[]>([]);
  const missingRelated = useSignal<AnnotationRelated[]>([]);
  const editing = useSignal<AnnotationItem | null>(null);
  const form = useSignal<AnnotationForm>({
    title: "",
    note: "",
    category: "general",
  });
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

  const filteredInstances = useComputed<IplInstance[]>(() => {
    const list = world.value?.instances ?? [];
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

  const allInstances = useComputed<IplInstance[]>(
    () => world.value?.instances ?? [],
  );

  const selected = useComputed<IplInstance | null>(() => {
    const k = selectedKey.value;
    if (!k) return null;
    return (world.value?.instances ?? []).find((i) => i.key === k) ?? null;
  });

  const districts = useComputed(() => world.value?.districts ?? []);

  const loadWorld = async (reload = false) => {
    loading.value = true;
    errorMsg.value = null;
    try {
      const qs = new URLSearchParams({ source: committedSourceId.value });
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
        source: committedSourceId.value,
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

    // Only known boolean flags, so new layers keep their defaults
    const view = readSavedView();
    const restored = { ...layers.value };
    for (const key of Object.keys(restored) as (keyof LayerFlags)[]) {
      const value = view.layers?.[key];
      if (typeof value === "boolean") restored[key] = value;
    }
    layers.value = restored;
    if (typeof view.left === "boolean") leftOpen.value = view.left;
    if (typeof view.right === "boolean") rightOpen.value = view.right;
    if (typeof view.bottom === "boolean") bottomOpen.value = view.bottom;
    viewHydrated.current = true;

    const onBeforeUnload = () => {
      if (cameraHydrated.current) saveCamera(cameraLive.value);
    };
    globalThis.addEventListener("beforeunload", onBeforeUnload);
    loadSplines();
    loadAnnotations();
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
    if (!viewHydrated.current) return;
    saveView({
      layers: layers.value,
      left: leftOpen.value,
      right: rightOpen.value,
      bottom: bottomOpen.value,
    });
  }, [layers.value, leftOpen.value, rightOpen.value, bottomOpen.value]);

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

  // Switching source drops ghost work only after the author confirms
  useEffect(() => {
    const next = sourceId.value;
    if (next === committedSourceId.value) return;
    if (
      ghosts.value.length > 0 &&
      !globalThis.confirm(
        "Switch data source and discard unsaved ghost edits?",
      )
    ) {
      sourceId.value = committedSourceId.value;
      return;
    }
    clearWorkingSet();
    committedSourceId.value = next;
  }, [sourceId.value]);

  useEffect(() => {
    loadWorld(false);
  }, [committedSourceId.value, compareId.value]);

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

  const selectedInstances = (): IplInstance[] => {
    const list = world.value?.instances ?? [];
    return selectedKeys.value
      .map((k) => list.find((i) => i.key === k))
      .filter((i): i is IplInstance => Boolean(i));
  };

  const clearWorkingSet = () => {
    editing.value = null;
    ghosts.value = [];
    missingChanges.value = [];
    missingRelated.value = [];
    selectedKeys.value = [];
    selectedKey.value = null;
    selectedGhostIds.value = [];
    gizmo.value = "off";
    form.value = { title: "", note: "", category: "general" };
  };

  // Opens a saved annotation: camera, selection, ghosts and form come back
  const onEditAnnotation = (ann: AnnotationItem) => {
    if (
      editing.value?.id !== ann.id &&
      ghosts.value.length > 0 &&
      !globalThis.confirm(
        "Open another annotation and discard unsaved ghost edits?",
      )
    ) {
      return;
    }
    jumpTo(ann.camera.target, ann.camera.pos);
    const list = world.value?.instances ?? [];
    gizmo.value = "off";
    if ((ann.changes ?? []).length === 0 && (ann.related ?? []).length === 0) {
      // Note-only annotation: select the object it was made for, as before
      const lowerName = ann.objectName.toLowerCase();
      const exact = ann.instanceKey
        ? list.find((i) => i.key === ann.instanceKey)
        : undefined;
      const hit = exact ?? matchInstance({
        instanceKey: ann.instanceKey,
        objectId: ann.objectId ?? -1,
        objectName: ann.objectName,
        pos: ann.coords,
      }, list)?.instance ??
        list.find((i) =>
          lowerName !== "" && i.name.toLowerCase() === lowerName &&
          (!ann.sourceFile || i.sourceFile === ann.sourceFile)
        );
      selectedKeys.value = hit ? [hit.key] : [];
      selectedKey.value = hit?.key ?? null;
      selectedGhostIds.value = [];
      ghosts.value = [];
      missingChanges.value = [];
      missingRelated.value = [];
    } else {
      const restored = changesToGhosts(ann.changes ?? [], list, newGhostId);
      const relatedKeys: string[] = [];
      const relatedMissing: AnnotationRelated[] = [];
      for (const r of ann.related ?? []) {
        const hit = matchInstance(r, list);
        if (hit) relatedKeys.push(hit.instance.key);
        else relatedMissing.push(r);
      }
      const ghostKeys = restored.ghosts
        .map((g) => g.instanceKey)
        .filter((k): k is string => Boolean(k));
      const keys = [...new Set([...ghostKeys, ...relatedKeys])];
      selectedKeys.value = keys;
      selectedKey.value = keys[keys.length - 1] ?? null;
      selectedGhostIds.value = restored.ghosts
        .filter((g) => !g.instanceKey)
        .map((g) => g.id);
      ghosts.value = restored.ghosts;
      missingChanges.value = restored.missing;
      missingRelated.value = relatedMissing;
    }
    editing.value = ann;
    form.value = {
      title: ann.title,
      note: ann.note,
      category: ann.category,
    };
  };

  const cancelEdit = () => {
    clearWorkingSet();
  };

  // Saves a new annotation, or overwrites the one being edited
  const onSaveAnnotation = async () => {
    const chosen = selectedInstances();
    const primary = selected.value ?? chosen[chosen.length - 1] ?? null;
    const body = buildSaveBody({
      form: form.value,
      sourceId: committedSourceId.value,
      selected: chosen,
      primary,
      ghosts: ghosts.value,
      missing: missingChanges.value,
      missingRelated: missingRelated.value,
      camera: cameraLive.value,
      editing: editing.value !== null,
      cameraTarget: cameraLive.value.target,
    });
    const cur = editing.value;
    const res = cur
      ? await fetch("/api/annotations", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, id: cur.id }),
      })
      : await fetch("/api/annotations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...body, status: "open" }),
      });
    if (!res.ok) {
      errorMsg.value = `HTTP ${res.status} saving annotation`;
      return;
    }
    const data = await res.json() as { items: AnnotationItem[] };
    annotations.value = data.items;
    clearWorkingSet();
  };

  // Gesture helpers: each acts on ghosts of the current selection
  const addGhostModel = (m: ModelMatch) => {
    const target = cameraLive.value.target;
    const g = ghostAdded({
      id: newGhostId(),
      objectId: m.id,
      objectName: m.name,
      sourceFile: m.sourceFile,
      pose: { pos: [...target] as Vec3, rot: [0, 0, 0, 1] },
    });
    ghosts.value = [...ghosts.value, g];
    selectedKeys.value = [];
    selectedKey.value = null;
    selectedGhostIds.value = [g.id];
  };

  const addGhostCopy = () => {
    const src = selected.value;
    if (!src) return;
    addGhostModel({
      id: src.id,
      name: src.name,
      txd: src.txd,
      sourceFile: src.sourceFile,
    });
  };

  const markRemoved = () => {
    const ensured = ensureGhostsForKeys(
      ghosts.value,
      selectedKeys.value,
      world.value?.instances ?? [],
      newGhostId,
    );
    const ids = new Set(selectedGhostIds.value);
    const next: Ghost[] = [];
    for (const g of ensured.ghosts) {
      const marked = ensured.forKeys.includes(g) || ids.has(g.id);
      if (!marked) {
        next.push(g);
        continue;
      }
      // An added ghost that is removed never existed: drop it
      if (g.kind === "added") continue;
      next.push({ ...g, removed: true });
    }
    ghosts.value = next;
    selectedKeys.value = [];
    selectedKey.value = null;
    selectedGhostIds.value = [];
  };

  const resetGhostById = (id: string) => {
    ghosts.value = ghosts.value.map((g) => g.id === id ? resetGhost(g) : g);
  };

  const removeGhostById = (id: string) => {
    ghosts.value = ghosts.value.filter((g) => g.id !== id);
    selectedGhostIds.value = selectedGhostIds.value.filter((x) => x !== id);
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
    if (editing.value?.id === id) clearWorkingSet();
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
        <div class="flex items-center gap-3 min-w-0 whitespace-nowrap">
          <h1 class="font-semibold text-xs text-[#e6edf3]">Eventide Mapper</h1>
          <span class="text-[11px] text-[#9aa7b8] tabular-nums truncate">
            {filteredInstances.value.length.toLocaleString("en-US")} objects ·
            {" "}
            {(world.value?.colStats.entryCount ?? 0).toLocaleString("en-US")}
            {" "}
            collision models
          </span>
          {loading.value && (
            <span class="text-[11px] text-[#38bdf8]">Loading…</span>
          )}
          {errorMsg.value && (
            <span class="text-[11px] text-[#f85149] truncate max-w-xs">
              {errorMsg.value}
            </span>
          )}
        </div>
        <div class="flex items-center gap-1 text-[11px] shrink-0">
          {([["Layers", leftOpen], ["Inspector", rightOpen]] as const).map(
            ([label, open]) => (
              <button
                key={label}
                type="button"
                aria-pressed={open.value}
                onClick={() => {
                  open.value = !open.value;
                }}
                class={`px-2 py-0.5 rounded border ${
                  open.value
                    ? "border-[#394658] bg-[#1f2834] text-[#e6edf3]"
                    : "border-transparent text-[#9aa7b8] hover:text-[#e6edf3]"
                }`}
              >
                {label}
              </button>
            ),
          )}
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
          {gizmo.value === "transform" && (
            <>
              <div class="absolute inset-0 z-10 pointer-events-none border-2 border-[#ffe600]" />
              <div
                role="status"
                class="absolute top-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none whitespace-nowrap rounded bg-[#ffe600] px-3 py-1 text-[11px] font-semibold text-[#0b0f14]"
              >
                {selectedKeys.value.length + selectedGhostIds.value.length > 0
                  ? "Transform: drag arrows or ring · G to finish"
                  : "Transform: click an object to move it · G to finish"}
              </div>
            </>
          )}
          <Viewport3D
            sourceId={sourceId}
            instances={filteredInstances}
            allInstances={allInstances}
            onOpenAnnotation={(id) => {
              const ann = annotations.value.find((x) => x.id === id);
              if (ann) onEditAnnotation(ann);
            }}
            splines={splines}
            annotations={annotations}
            selectedKey={selectedKey}
            selectedKeys={selectedKeys}
            selectedGhostIds={selectedGhostIds}
            ghosts={ghosts}
            gizmo={gizmo}
            shadingMode={shadingMode}
            layers={layers}
            zSliceEnabled={zSliceEnabled}
            zSliceValue={zSliceValue}
            zSliceThickness={zSliceThickness}
            cameraGoal={cameraGoal}
            cameraLive={cameraLive}
            rendererBackend={rendererBackend}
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
          <details
            open
            class="absolute top-3 right-3 z-10 rounded bg-[#11161d]/85 border border-[#27313f] text-[10px] text-[#9aa7b8]"
          >
            <summary class="px-2 py-1 cursor-pointer select-none">
              Controls
            </summary>
            <dl class="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 px-2 pb-1.5">
              {CONTROL_HINTS.map(([keys, action]) => (
                <Fragment key={keys}>
                  <dt class="mono text-[#e6edf3]">{keys}</dt>
                  <dd>{action}</dd>
                </Fragment>
              ))}
            </dl>
            <div class="px-2 py-1 border-t border-[#27313f] text-[#6e7b8c]">
              Renderer: {rendererBackend.value}
            </div>
          </details>
        </main>

        {rightOpen.value && (
          <InspectorRail
            sourceId={sourceId}
            selected={selected}
            selectedCount={selectedKeys.value.length}
            selectedGhostCount={selectedGhostIds.value.length}
            annotations={annotations}
            cameraLive={cameraLive}
            ghosts={ghosts}
            gizmo={gizmo}
            missingChanges={missingChanges}
            missingRelated={missingRelated}
            editing={editing}
            form={form}
            onEditAnnotation={onEditAnnotation}
            onSaveAnnotation={onSaveAnnotation}
            onCancelEdit={cancelEdit}
            onToggleAnnotation={onToggleAnnotation}
            onDeleteAnnotation={onDeleteAnnotation}
            onAddGhostCopy={addGhostCopy}
            onAddGhostModel={addGhostModel}
            onMarkRemoved={markRemoved}
            onResetGhost={resetGhostById}
            onRemoveGhost={removeGhostById}
            onSetGizmo={(m) => {
              gizmo.value = m;
            }}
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
