import { useState } from "preact/hooks";
import type { Signal } from "@preact/signals";
import {
  type AnnotationChange,
  type AnnotationItem,
  type AnnotationRelated,
  HARD_COL_BODY_BYTES,
  type IplInstance,
  MAX_COL_BODY_BYTES,
  type Vec3,
} from "@/lib/types.ts";
import { type Ghost, ghostIsEdited, type ModelMatch } from "@/lib/ghosts.ts";
import type { GizmoMode } from "./Viewport3D.tsx";

export interface AnnotationForm {
  title: string;
  note: string;
  category: string;
}

interface InspectorRailProps {
  sourceId: Signal<string>;
  selected: Signal<IplInstance | null>;
  selectedCount: number;
  selectedGhostCount: number;
  annotations: Signal<AnnotationItem[]>;
  cameraLive: Signal<{ pos: Vec3; target: Vec3 }>;
  ghosts: Signal<Ghost[]>;
  gizmo: Signal<GizmoMode>;
  missingChanges: Signal<AnnotationChange[]>;
  missingRelated: Signal<AnnotationRelated[]>;
  editing: Signal<AnnotationItem | null>;
  form: Signal<AnnotationForm>;
  onEditAnnotation: (a: AnnotationItem) => void;
  onSaveAnnotation: () => Promise<void>;
  onCancelEdit: () => void;
  onToggleAnnotation: (a: AnnotationItem) => Promise<void>;
  onDeleteAnnotation: (id: string) => Promise<void>;
  onAddGhostCopy: () => void;
  onAddGhostModel: (m: ModelMatch) => void;
  onMarkRemoved: () => void;
  onResetGhost: (id: string) => void;
  onRemoveGhost: (id: string) => void;
  onSetGizmo: (m: GizmoMode) => void;
}

const CATEGORIES = [
  "missing-col",
  "missing-dff",
  "missing-txd",
  "inverted-normal",
  "col-limit",
  "general",
];

function ghostLabel(g: Ghost): string {
  if (g.removed) return "remove";
  if (g.kind === "added") return "add";
  return ghostIsEdited(g) ? "moved" : "placed";
}

export default function InspectorRail(props: InspectorRailProps) {
  const [modelQuery, setModelQuery] = useState("");
  const [modelResults, setModelResults] = useState<ModelMatch[]>([]);
  const sel = props.selected.value;
  const form = props.form.value;
  const editing = props.editing.value;
  const gizmo = props.gizmo.value;

  const setForm = (patch: Partial<typeof form>) => {
    props.form.value = { ...props.form.value, ...patch };
  };

  const copyText = (text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
  };

  const searchModels = async (q: string) => {
    setModelQuery(q);
    if (!q.trim()) {
      setModelResults([]);
      return;
    }
    try {
      const qs = new URLSearchParams({ source: props.sourceId.value, q });
      const res = await fetch(`/api/models?${qs.toString()}`);
      if (!res.ok) return;
      const data = await res.json() as { matches: ModelMatch[] };
      setModelResults(data.matches);
    } catch {
      // ignore search errors
    }
  };

  const colBytes = sel?.colBodyBytes ?? 0;
  const colPct = Math.min(100, (colBytes / HARD_COL_BODY_BYTES) * 100);
  const colTone = colBytes > HARD_COL_BODY_BYTES
    ? "#f85149"
    : colBytes > MAX_COL_BODY_BYTES
    ? "#d29922"
    : "#3fb950";

  const btn =
    "px-2 py-1 rounded bg-[#1f2834] border border-[#394658] hover:bg-[#27313f] text-[10px] disabled:opacity-40";
  const btnOn =
    "px-2 py-1 rounded bg-[#38bdf8]/20 border border-[#38bdf8]/50 text-[#7dd3fc] text-[10px]";

  return (
    <aside class="w-72 h-full border-l border-[#27313f] panel flex flex-col cad-scroll overflow-y-auto shrink-0">
      <div class="p-3 space-y-4">
        <section class="space-y-2">
          <h2 class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold">
            Selected Object ({props.selectedCount} selected)
          </h2>
          {sel
            ? (
              <div class="space-y-2 bg-[#171e27] border border-[#27313f] rounded p-2.5">
                <div class="flex items-start justify-between gap-2">
                  <div>
                    <div class="font-semibold text-xs text-[#e6edf3] mono">
                      {sel.name}
                    </div>
                    <div class="text-[10px] text-[#6e7b8c] mono">
                      ID {sel.id} | {sel.district} | {sel.sourceFile}
                    </div>
                  </div>
                  {sel.isLod && (
                    <span class="px-1.5 py-0.5 text-[10px] rounded bg-[#8b5cf6]/20 text-[#c4b5fd] border border-[#8b5cf6]/40">
                      LOD
                    </span>
                  )}
                </div>

                <div class="flex flex-wrap gap-1 text-[10px] mono">
                  <span
                    class={sel.hasIde ? "text-[#3fb950]" : "text-[#d29922]"}
                  >
                    IDE:{sel.hasIde ? "ok" : "miss"}
                  </span>
                  <span
                    class={sel.hasDff ? "text-[#3fb950]" : "text-[#f85149]"}
                  >
                    DFF:{sel.hasDff ? "ok" : "miss"}
                  </span>
                  <span
                    class={sel.hasCol ? "text-[#3fb950]" : "text-[#f85149]"}
                  >
                    COL:{sel.hasCol ? "ok" : "miss"}
                  </span>
                  <span
                    class={sel.hasTxd ? "text-[#3fb950]" : "text-[#d29922]"}
                  >
                    TXD:{sel.hasTxd ? "ok" : "miss"}
                  </span>
                </div>

                <div class="text-[11px] mono text-[#9aa7b8] space-y-0.5">
                  <div>
                    pos: {sel.pos.map((v) => v.toFixed(2)).join(", ")}
                  </div>
                  <div>
                    ground Z (~-1.04): {(sel.pos[2] - 1.04).toFixed(2)}
                  </div>
                  <div>
                    drawDist: {sel.drawDist.toFixed(0)} m | txd:{" "}
                    {sel.txd || "-"}
                  </div>
                  {sel.diffDetail && (
                    <div class="text-[#d29922]">diff: {sel.diffDetail}</div>
                  )}
                </div>

                {sel.colBodyBytes !== null && (
                  <div class="space-y-1 pt-1">
                    <div class="flex justify-between text-[10px] mono">
                      <span>COLL body</span>
                      <span style={{ color: colTone }}>
                        {colBytes.toLocaleString()} / 55,000 B
                      </span>
                    </div>
                    <div class="h-1.5 w-full rounded bg-[#0b0f14] overflow-hidden">
                      <div
                        class="h-full"
                        style={{ width: `${colPct}%`, background: colTone }}
                      />
                    </div>
                  </div>
                )}

                <div class="flex gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      copyText(sel.pos.map((v) => v.toFixed(3)).join(", "))}
                    class="flex-1 px-2 py-1 rounded bg-[#1f2834] border border-[#394658] hover:bg-[#27313f] text-[10px]"
                  >
                    Copy Coords
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText(JSON.stringify(sel, null, 2))}
                    class="flex-1 px-2 py-1 rounded bg-[#1f2834] border border-[#394658] hover:bg-[#27313f] text-[10px]"
                  >
                    Copy JSON
                  </button>
                </div>
              </div>
            )
            : (
              <p class="text-[11px] text-[#6e7b8c]">
                Click any marker or mesh in the 3D viewport to inspect it.
              </p>
            )}
        </section>

        <section class="space-y-2 border-t border-[#27313f] pt-3">
          <h2 class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold">
            Gestures ({props.ghosts.value.length} ghosts)
          </h2>
          <p class="text-[10px] text-[#6e7b8c]">
            Ghosts are copies; placed objects stay where they are.
          </p>
          <div class="flex flex-wrap gap-1">
            <button
              type="button"
              class={gizmo === "transform" ? btnOn : btn}
              aria-pressed={gizmo === "transform"}
              onClick={() =>
                props.onSetGizmo(gizmo === "off" ? "transform" : "off")}
            >
              Transform (G)
            </button>
          </div>
          <div class="flex flex-wrap gap-1">
            <button
              type="button"
              class={btn}
              disabled={!sel}
              onClick={props.onAddGhostCopy}
            >
              Add copy of selected
            </button>
            <button
              type="button"
              class={btn}
              disabled={props.selectedCount === 0 &&
                props.selectedGhostCount === 0}
              onClick={props.onMarkRemoved}
            >
              Mark selection removed
            </button>
          </div>
          <div class="space-y-1">
            <input
              type="text"
              placeholder="Add model by name..."
              value={modelQuery}
              onInput={(e) =>
                searchModels((e.target as HTMLInputElement).value)}
              class="w-full bg-[#0e131a] border border-[#27313f] rounded px-2 py-1 text-[11px]"
            />
            {modelResults.length > 0 && (
              <ul class="max-h-32 overflow-y-auto space-y-0.5">
                {modelResults.map((m) => (
                  <li key={`${m.id}:${m.name}`}>
                    <button
                      type="button"
                      onClick={() => {
                        props.onAddGhostModel(m);
                        setModelResults([]);
                        setModelQuery("");
                      }}
                      class="w-full text-left text-[10px] mono px-1.5 py-0.5 rounded hover:bg-[#1f2834] text-[#9aa7b8]"
                    >
                      {m.name}{" "}
                      <span class="text-[#6e7b8c]">
                        #{m.id} {m.sourceFile}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {props.ghosts.value.length > 0 && (
            <ul class="space-y-1">
              {props.ghosts.value.map((g) => (
                <li
                  key={g.id}
                  class="flex items-center justify-between gap-1 text-[10px] mono px-1.5 py-1 rounded bg-[#171e27] border border-[#27313f]"
                >
                  <span class="truncate">
                    {g.objectName}{" "}
                    <span
                      class={g.removed
                        ? "text-[#f85149]"
                        : g.kind === "added"
                        ? "text-[#3fb950]"
                        : "text-[#7dd3fc]"}
                    >
                      {ghostLabel(g)}
                    </span>
                  </span>
                  <span class="flex gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => props.onResetGhost(g.id)}
                      class="text-[#9aa7b8] hover:text-[#e6edf3]"
                    >
                      Reset
                    </button>
                    {g.kind === "added" && (
                      <button
                        type="button"
                        onClick={() => props.onRemoveGhost(g.id)}
                        class="text-[#f85149] hover:underline"
                      >
                        Drop
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {(props.missingChanges.value.length > 0 ||
          props.missingRelated.value.length > 0) && (
          <section class="space-y-1 border-t border-[#27313f] pt-3">
            <h2 class="text-[10px] uppercase tracking-wider text-[#d29922] font-semibold">
              Missing objects (kept in data)
            </h2>
            <ul class="space-y-0.5 text-[10px] mono text-[#d29922]">
              {props.missingChanges.value.map((c, i) => (
                <li key={`c${i}`}>
                  {c.op} {c.objectName} #{c.objectId}
                </li>
              ))}
              {props.missingRelated.value.map((r, i) => (
                <li key={`r${i}`}>
                  related {r.objectName} #{r.objectId}
                </li>
              ))}
            </ul>
          </section>
        )}

        <section class="space-y-2 border-t border-[#27313f] pt-3">
          <h2 class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold">
            {editing ? `Editing: ${editing.title}` : "New annotation"}
          </h2>

          <div class="space-y-1.5 bg-[#171e27] border border-[#27313f] rounded p-2">
            <input
              type="text"
              placeholder="Annotation title..."
              value={form.title}
              onInput={(e) =>
                setForm({ title: (e.target as HTMLInputElement).value })}
              class="w-full bg-[#0e131a] border border-[#27313f] rounded px-2 py-1 text-xs"
            />
            <select
              value={form.category}
              onChange={(e) =>
                setForm({ category: (e.target as HTMLSelectElement).value })}
              class="w-full bg-[#0e131a] border border-[#27313f] rounded px-2 py-1 text-[11px]"
            >
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <textarea
              rows={2}
              placeholder="Note saved to tools/mapper/annotations.json"
              value={form.note}
              onInput={(e) =>
                setForm({ note: (e.target as HTMLTextAreaElement).value })}
              class="w-full bg-[#0e131a] border border-[#27313f] rounded px-2 py-1 text-[11px] resize-y"
            />
            <div class="flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  void props.onSaveAnnotation();
                }}
                class="flex-1 px-2 py-1 rounded bg-[#38bdf8]/20 border border-[#38bdf8]/50 text-[#7dd3fc] hover:bg-[#38bdf8]/30 text-[11px]"
              >
                {editing ? "Save (overwrite)" : "Save annotation"}
              </button>
              {(editing || props.ghosts.value.length > 0) && (
                <button
                  type="button"
                  onClick={props.onCancelEdit}
                  class="px-2 py-1 rounded bg-[#1f2834] border border-[#394658] hover:bg-[#27313f] text-[11px]"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>

          <ul class="space-y-1.5">
            {props.annotations.value.map((ann) => {
              const isOpen = editing?.id === ann.id;
              const isLinked = Boolean(
                sel &&
                  ((ann.instanceKey && ann.instanceKey === sel.key) ||
                    (!ann.instanceKey &&
                      ann.objectName &&
                      ann.objectName.toLowerCase() === sel.name.toLowerCase())),
              );
              const changeCount = ann.changes?.length ?? 0;
              return (
                <li
                  key={ann.id}
                  class={`p-2 rounded bg-[#171e27] border space-y-1 ${
                    isOpen
                      ? "border-[#38bdf8]"
                      : isLinked
                      ? "border-[#38bdf8]/70"
                      : "border-[#27313f]"
                  }`}
                >
                  <div class="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => props.onEditAnnotation(ann)}
                      class="text-left font-medium text-[11px] text-[#7dd3fc] hover:underline truncate"
                      title="Open to edit"
                    >
                      {ann.title}
                    </button>
                    <span class="text-[9px] mono text-[#6e7b8c]">
                      {ann.status}
                    </span>
                  </div>
                  {(ann.objectName || ann.carPath || ann.sourceId ||
                    changeCount > 0) && (
                    <div class="flex flex-wrap gap-1 text-[9px] mono text-[#9aa7b8]">
                      {ann.objectName && (
                        <span class="px-1 rounded bg-[#0e131a] border border-[#27313f]">
                          {ann.objectName}
                          {ann.objectId !== undefined
                            ? ` #${ann.objectId}`
                            : ""}
                        </span>
                      )}
                      {changeCount > 0 && (
                        <span class="px-1 rounded bg-[#0e131a] border border-[#27313f]">
                          {changeCount} change{changeCount === 1 ? "" : "s"}
                        </span>
                      )}
                      {ann.sourceFile && (
                        <span class="px-1 rounded bg-[#0e131a] border border-[#27313f]">
                          {ann.sourceFile}
                        </span>
                      )}
                      {ann.carPath && (
                        <span
                          class="px-1 rounded bg-[#38bdf8]/10 border border-[#38bdf8]/30 text-[#7dd3fc]"
                          title={`${
                            ann.carPath.distance.toFixed(1)
                          } m from car path`}
                        >
                          car path: {ann.carPath.objectName}
                        </span>
                      )}
                      {ann.sourceId && (
                        <span class="px-1 rounded bg-[#0e131a] border border-[#27313f] text-[#6e7b8c]">
                          {ann.sourceId}
                        </span>
                      )}
                    </div>
                  )}
                  {ann.note && (
                    <p class="text-[10px] text-[#9aa7b8]">{ann.note}</p>
                  )}
                  <div class="flex justify-between items-center pt-0.5 text-[10px]">
                    <span class="mono text-[#6e7b8c]">
                      {ann.coords.map((v) => v.toFixed(0)).join(", ")}
                    </span>
                    <div class="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => props.onToggleAnnotation(ann)}
                        class="text-[#9aa7b8] hover:text-[#e6edf3]"
                      >
                        {ann.status === "open" ? "Resolve" : "Reopen"}
                      </button>
                      <button
                        type="button"
                        onClick={() => props.onDeleteAnnotation(ann.id)}
                        class="text-[#f85149] hover:underline"
                      >
                        Del
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </aside>
  );
}
