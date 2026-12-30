import { useState } from "preact/hooks";
import type { Signal } from "@preact/signals";
import {
  type AnnotationItem,
  HARD_COL_BODY_BYTES,
  type IplInstance,
  MAX_COL_BODY_BYTES,
  type SplinePath,
  type Vec3,
} from "@/lib/types.ts";
import SignPlacement, { type SignPlacementProps } from "./SignPlacement.tsx";

interface InspectorRailProps {
  sourceId: Signal<string>;
  selected: Signal<IplInstance | null>;
  splines: Signal<SplinePath[]>;
  annotations: Signal<AnnotationItem[]>;
  cameraLive: Signal<{ pos: Vec3; target: Vec3 }>;
  placement: Omit<SignPlacementProps, "sourceId" | "selected">;
  onSelectAnnotation: (a: AnnotationItem) => void;
  onAddAnnotation: (a: Partial<AnnotationItem>) => Promise<void>;
  onToggleAnnotation: (a: AnnotationItem) => Promise<void>;
  onDeleteAnnotation: (id: string) => Promise<void>;
}

export default function InspectorRail(props: InspectorRailProps) {
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [category, setCategory] = useState("missing-col");
  const [splineId, setSplineId] = useState("");
  const sel = props.selected.value;

  const copyText = (text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
  };

  const colBytes = sel?.colBodyBytes ?? 0;
  const colPct = Math.min(100, (colBytes / HARD_COL_BODY_BYTES) * 100);
  const colTone = colBytes > HARD_COL_BODY_BYTES
    ? "#f85149"
    : colBytes > MAX_COL_BODY_BYTES
    ? "#d29922"
    : "#3fb950";

  const submitAnnotation = async () => {
    const coords = sel ? sel.pos : props.cameraLive.value.target;
    await props.onAddAnnotation({
      title: title.trim() || (sel ? `${sel.name} issue` : "Map bookmark"),
      note: note.trim(),
      category,
      sourceId: props.sourceId.value,
      instanceKey: sel?.key,
      objectId: sel?.id,
      objectName: sel?.name ?? "",
      sourceFile: sel?.sourceFile,
      splineId: splineId || undefined,
      coords,
      camera: props.cameraLive.value,
      status: "open",
    });
    setTitle("");
    setNote("");
  };

  return (
    <aside class="w-72 h-full border-l border-[#27313f] panel flex flex-col cad-scroll overflow-y-auto shrink-0">
      <div class="p-3 space-y-4">
        <SignPlacement
          sourceId={props.sourceId.value}
          selected={sel}
          {...props.placement}
        />
        <section class="space-y-2">
          <h2 class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold">
            Selected Object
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
            Annotations ({props.annotations.value.length})
          </h2>

          <div class="space-y-1.5 bg-[#171e27] border border-[#27313f] rounded p-2">
            <input
              type="text"
              placeholder="Bookmark title..."
              value={title}
              onInput={(e) => setTitle((e.target as HTMLInputElement).value)}
              class="w-full bg-[#0e131a] border border-[#27313f] rounded px-2 py-1 text-xs"
            />
            <select
              value={category}
              onChange={(e) =>
                setCategory((e.target as HTMLSelectElement).value)}
              class="w-full bg-[#0e131a] border border-[#27313f] rounded px-2 py-1 text-[11px]"
            >
              <option value="missing-col">missing-col</option>
              <option value="missing-dff">missing-dff</option>
              <option value="missing-txd">missing-txd</option>
              <option value="inverted-normal">inverted-normal</option>
              <option value="col-limit">col-limit</option>
              <option value="general">general</option>
            </select>
            <select
              value={splineId}
              onChange={(e) =>
                setSplineId((e.target as HTMLSelectElement).value)}
              class="w-full bg-[#0e131a] border border-[#27313f] rounded px-2 py-1 text-[11px]"
            >
              <option value="">No linked spline/path</option>
              {props.splines.value.map((sp) => (
                <option key={sp.id} value={sp.id}>{sp.label}</option>
              ))}
            </select>
            <textarea
              rows={2}
              placeholder="Note saved to tools/mapper/annotations.json"
              value={note}
              onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)}
              class="w-full bg-[#0e131a] border border-[#27313f] rounded px-2 py-1 text-[11px] resize-y"
            />
            <button
              type="button"
              onClick={submitAnnotation}
              class="w-full px-2 py-1 rounded bg-[#38bdf8]/20 border border-[#38bdf8]/50 text-[#7dd3fc] hover:bg-[#38bdf8]/30 text-[11px]"
            >
              Save Bookmark Here
            </button>
          </div>

          <ul class="space-y-1.5">
            {props.annotations.value.map((ann) => {
              const isLinked = Boolean(
                sel &&
                  ((ann.instanceKey && ann.instanceKey === sel.key) ||
                    (!ann.instanceKey &&
                      ann.objectName &&
                      ann.objectName.toLowerCase() === sel.name.toLowerCase())),
              );
              const splineLabel = ann.splineId
                ? (props.splines.value.find((s) => s.id === ann.splineId)
                  ?.label ?? ann.splineId)
                : null;
              return (
                <li
                  key={ann.id}
                  class={`p-2 rounded bg-[#171e27] border space-y-1 ${
                    isLinked ? "border-[#38bdf8]/70" : "border-[#27313f]"
                  }`}
                >
                  <div class="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => props.onSelectAnnotation(ann)}
                      class="text-left font-medium text-[11px] text-[#7dd3fc] hover:underline truncate"
                    >
                      {ann.title}
                    </button>
                    <span class="text-[9px] mono text-[#6e7b8c]">
                      {ann.status}
                    </span>
                  </div>
                  {(ann.objectName || splineLabel || ann.sourceId) && (
                    <div class="flex flex-wrap gap-1 text-[9px] mono text-[#9aa7b8]">
                      {ann.objectName && (
                        <span class="px-1 rounded bg-[#0e131a] border border-[#27313f]">
                          {ann.objectName}
                          {ann.objectId !== undefined
                            ? ` #${ann.objectId}`
                            : ""}
                        </span>
                      )}
                      {ann.sourceFile && (
                        <span class="px-1 rounded bg-[#0e131a] border border-[#27313f]">
                          {ann.sourceFile}
                        </span>
                      )}
                      {splineLabel && (
                        <span class="px-1 rounded bg-[#38bdf8]/10 border border-[#38bdf8]/30 text-[#7dd3fc]">
                          {splineLabel}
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
