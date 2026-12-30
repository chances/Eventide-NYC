import { useEffect, useState } from "preact/hooks";
import type { IplInstance, Vec3 } from "@/lib/types.ts";
import {
  applyNudge,
  facingLabel,
  findPlacement,
  headingFromQuat,
  nudgeForKey,
  type Placement,
  type SignModel,
} from "@/lib/placement.ts";

export interface SignPlacementProps {
  sourceId: string;
  selected: IplInstance | null;
  signNames: ReadonlySet<string>;
  models: readonly SignModel[];
  items: Placement[];
  dirty: boolean;
  status: string | null;
  onMove: (inst: IplInstance, pos: Vec3, heading: number) => void;
  onReset: (inst: IplInstance) => void;
  onPlace: (model: SignModel) => void;
  onSave: () => void;
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement;
}

export default function SignPlacement(props: SignPlacementProps) {
  const [modelId, setModelId] = useState<number | null>(null);
  const sel = props.selected;
  const isSign = sel !== null && props.signNames.has(sel.name.toLowerCase());
  const editable = props.sourceId === "repo";
  const placedIndex = sel !== null && isSign
    ? findPlacement(sel, props.items)
    : -1;
  const placed = placedIndex >= 0 ? props.items[placedIndex] : null;
  const isNew = placed !== null && placed.from === null;
  const heading = sel !== null ? headingFromQuat(sel.rot) : 0;

  // Arrow keys, PageUp/PageDown and brackets nudge the selected sign.
  useEffect(() => {
    if (!sel || !isSign || !editable) return;
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const n = nudgeForKey(e.key);
      if (!n) return;
      e.preventDefault();
      const next = applyNudge(sel.pos, heading, n);
      props.onMove(sel, next.pos, next.heading);
    };
    globalThis.addEventListener("keydown", onKey);
    return () => globalThis.removeEventListener("keydown", onKey);
  });

  const models = props.models;
  const chosen = models.find((m) => m.id === modelId) ?? models[0] ?? null;

  const setAxis = (axis: 0 | 1 | 2, raw: string) => {
    if (!sel) return;
    const v = Number.parseFloat(raw);
    if (!Number.isFinite(v)) return;
    const pos: Vec3 = [sel.pos[0], sel.pos[1], sel.pos[2]];
    pos[axis] = v;
    props.onMove(sel, pos, heading);
  };

  const setHeading = (raw: string) => {
    if (!sel) return;
    const v = Number.parseFloat(raw);
    if (!Number.isFinite(v)) return;
    props.onMove(sel, sel.pos, v);
  };

  const fieldKey = sel
    ? `${sel.key}|${sel.pos.join(",")}|${heading.toFixed(3)}`
    : "none";

  return (
    <section class="space-y-2">
      <h2 class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold">
        Sign Placement
      </h2>
      <div class="space-y-2 bg-[#171e27] border border-[#27313f] rounded p-2.5 text-[11px]">
        {!editable && (
          <p class="text-[#d29922]">
            Switch to the repo source to place signs.
          </p>
        )}

        <div class="space-y-1">
          <label class="block text-[10px] text-[#6e7b8c]" for="sign-model">
            New sign model
          </label>
          <div class="flex gap-1">
            <select
              id="sign-model"
              class="flex-1 min-w-0 bg-[#0b0f14] border border-[#394658] rounded px-1 py-0.5 mono"
              value={chosen ? String(chosen.id) : ""}
              onChange={(e) =>
                setModelId(Number((e.target as HTMLSelectElement).value))}
              disabled={!editable || models.length === 0}
            >
              {models.map((m) => (
                <option key={m.id} value={String(m.id)}>
                  {m.name} ({m.id})
                </option>
              ))}
            </select>
            <button
              type="button"
              class="px-2 py-0.5 rounded border border-[#394658] bg-[#1f2834] hover:bg-[#27313f] disabled:opacity-40"
              disabled={!editable || chosen === null}
              onClick={() => chosen && props.onPlace(chosen)}
            >
              Place sign
            </button>
          </div>
          <p class="text-[10px] text-[#6e7b8c]">
            Placed at the camera target on the COL ground under it. The COL
            layer must be on.
          </p>
        </div>

        {sel && isSign && (
          <div class="space-y-2 pt-2 border-t border-[#27313f]" key={fieldKey}>
            <div class="mono text-[#e6edf3]">
              {sel.name} | ID {sel.id}
            </div>
            <div class="grid grid-cols-2 gap-1 mono">
              {(["X", "Y", "Z"] as const).map((label, axis) => (
                <label key={label} class="flex items-center gap-1">
                  <span class="text-[#6e7b8c] w-3">{label}</span>
                  <input
                    type="number"
                    step="0.25"
                    defaultValue={sel.pos[axis].toFixed(2)}
                    disabled={!editable}
                    class="w-full min-w-0 bg-[#0b0f14] border border-[#394658] rounded px-1 py-0.5"
                    onChange={(e) =>
                      setAxis(axis as 0 | 1 | 2, e.currentTarget.value)}
                  />
                </label>
              ))}
              <label class="flex items-center gap-1">
                <span class="text-[#6e7b8c] w-3">H</span>
                <input
                  type="number"
                  step="5"
                  defaultValue={heading.toFixed(1)}
                  disabled={!editable}
                  class="w-full min-w-0 bg-[#0b0f14] border border-[#394658] rounded px-1 py-0.5"
                  onChange={(e) =>
                    setHeading(e.currentTarget.value)}
                />
              </label>
            </div>
            <div class="mono text-[#9aa7b8]">
              faces {facingLabel(heading)} ({heading.toFixed(1)}°)
            </div>
            {placed && (
              <div class="text-[#c4b5fd]">
                {isNew
                  ? "New sign, not in the IPL until the next build."
                  : `Moved from ${
                    (placed.from ?? [0, 0, 0]).map((v) => v.toFixed(2)).join(
                      ", ",
                    )
                  }.`}
              </div>
            )}
            <div class="text-[10px] text-[#6e7b8c]">
              Arrows move X and Y, PageUp/PageDown move Z, [ and ] turn 5°.
            </div>
            <div class="flex gap-1">
              <button
                type="button"
                class="px-2 py-0.5 rounded border border-[#394658] bg-[#1f2834] hover:bg-[#27313f] disabled:opacity-40"
                disabled={!editable || placed === null}
                onClick={() =>
                  props.onReset(sel)}
              >
                {isNew ? "Remove sign" : "Reset"}
              </button>
            </div>
          </div>
        )}

        <div class="flex items-center gap-2 pt-2 border-t border-[#27313f]">
          <button
            type="button"
            class="px-2 py-0.5 rounded border border-[#2ea043] bg-[#238636]/30 hover:bg-[#238636]/50 disabled:opacity-40"
            disabled={!editable || !props.dirty}
            onClick={() => props.onSave()}
          >
            Save
          </button>
          <span class="text-[10px] text-[#6e7b8c]">
            {props.dirty ? "Unsaved changes" : `${props.items.length} saved`}
          </span>
        </div>
        {props.status && (
          <p class="text-[10px] text-[#9aa7b8]">{props.status}</p>
        )}
        <p class="text-[10px] text-[#6e7b8c]">
          Saved moves reach the game on the next build (deno task install).
        </p>
      </div>
    </section>
  );
}
