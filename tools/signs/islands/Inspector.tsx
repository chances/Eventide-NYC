import type { JSX } from "preact";
import {
  type Color,
  type Element,
  type SignFace,
} from "../../../scripts/signs/spec.ts";
import { replaceElement } from "../lib/edit.ts";

const COLORS: Color[] = ["green", "white", "black", "red", "blue", "yellow"];
const ARROW_DIRS = [
  "up",
  "down",
  "left",
  "right",
  "up-left",
  "up-right",
] as const;

interface Props {
  face: SignFace;
  panel: number;
  /** Index of the selected element, or -1 for none. */
  el: number;
  onChange: (face: SignFace) => void;
}

function Field({ label, children }: { label: string; children: JSX.Element }) {
  return (
    <label class="mb-2 flex flex-col gap-1 text-xs text-[#9aa7b8]">
      <span>{label}</span>
      {children}
    </label>
  );
}

const input =
  "rounded border border-[#27313f] bg-[#0b0f14] px-2 py-1 text-sm text-[#e6edf3]";

function NumberField(
  { label, value, onValue, min }: {
    label: string;
    value: number;
    onValue: (n: number) => void;
    min?: number;
  },
) {
  return (
    <Field label={label}>
      <input
        type="number"
        step="0.01"
        class={input}
        value={value}
        onInput={(e) => {
          const n = e.currentTarget.valueAsNumber;
          if (Number.isFinite(n) && (min === undefined || n >= min)) onValue(n);
        }}
      />
    </Field>
  );
}

function Select<T extends string>(
  { label, value, options, onValue }: {
    label: string;
    value: T;
    options: readonly T[];
    onValue: (v: T) => void;
  },
) {
  return (
    <Field label={label}>
      <select
        class={input}
        value={value}
        onChange={(e) => onValue(e.currentTarget.value as T)}
      >
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </Field>
  );
}

export default function Inspector({ face, panel, el, onChange }: Props) {
  const p = face.panels[panel];
  const target: Element | undefined = el >= 0 ? p.elements[el] : undefined;

  const setPanel = (patch: Partial<typeof p>) => {
    onChange({
      ...face,
      panels: face.panels.map((q, i) => (i === panel ? { ...q, ...patch } : q)),
    });
  };
  const setEl = (next: Element) =>
    onChange(replaceElement(face, panel, el, next));

  return (
    <div class="text-sm">
      <h2 class="mb-2 font-semibold text-[#e6edf3]">Panel {panel + 1}</h2>
      <NumberField
        label="Width (m)"
        value={p.widthM}
        min={0.01}
        onValue={(n) => setPanel({ widthM: n })}
      />
      <NumberField
        label="Height (m)"
        value={p.heightM}
        min={0.01}
        onValue={(n) => setPanel({ heightM: n })}
      />
      <Select
        label="Background"
        value={p.background}
        options={COLORS}
        onValue={(v) => setPanel({ background: v })}
      />
      <Select
        label="Border"
        value={p.border}
        options={COLORS}
        onValue={(v) => setPanel({ border: v })}
      />

      <h2 class="mb-2 mt-4 font-semibold text-[#e6edf3]">
        {target === undefined
          ? "No element selected"
          : `Element ${el + 1}: ${target.type}`}
      </h2>
      {target !== undefined && (
        <>
          {target.type !== "line" && (
            <>
              <NumberField
                label="x (m)"
                value={target.x}
                onValue={(n) => setEl({ ...target, x: n })}
              />
              <NumberField
                label="y (m)"
                value={target.y}
                onValue={(n) => setEl({ ...target, y: n })}
              />
            </>
          )}
          {target.type === "text" && (
            <>
              <Field label="Text (use {exit} for the exit number)">
                <input
                  type="text"
                  class={input}
                  value={target.text}
                  onInput={(e) =>
                    setEl({ ...target, text: e.currentTarget.value })}
                />
              </Field>
              <NumberField
                label="Cap height (m)"
                value={target.capHeight}
                min={0.001}
                onValue={(n) => setEl({ ...target, capHeight: n })}
              />
              <Select
                label="Weight"
                value={target.weight}
                options={["bold", "semibold"] as const}
                onValue={(v) => setEl({ ...target, weight: v })}
              />
              <Select
                label="Alignment"
                value={target.align}
                options={["left", "center", "right"] as const}
                onValue={(v) => setEl({ ...target, align: v })}
              />
              <Select
                label="Colour"
                value={target.color}
                options={COLORS}
                onValue={(v) => setEl({ ...target, color: v })}
              />
            </>
          )}
          {target.type === "arrow" && (
            <>
              <Select
                label="Direction"
                value={target.dir}
                options={ARROW_DIRS}
                onValue={(v) => setEl({ ...target, dir: v })}
              />
              <NumberField
                label="Length (m)"
                value={target.length}
                min={0.001}
                onValue={(n) => setEl({ ...target, length: n })}
              />
              <Select
                label="Colour"
                value={target.color}
                options={COLORS}
                onValue={(v) => setEl({ ...target, color: v })}
              />
            </>
          )}
          {target.type === "shield" && (
            <>
              <Select
                label="Shield"
                value={target.shield.kind}
                options={["interstate", "state"] as const}
                onValue={(v) =>
                  setEl({ ...target, shield: { ...target.shield, kind: v } })}
              />
              <Field label="Route number">
                <input
                  type="text"
                  class={input}
                  value={target.shield.number}
                  onInput={(e) =>
                    setEl({
                      ...target,
                      shield: {
                        ...target.shield,
                        number: e.currentTarget.value,
                      },
                    })}
                />
              </Field>
              <NumberField
                label="Height (m)"
                value={target.height}
                min={0.001}
                onValue={(n) => setEl({ ...target, height: n })}
              />
            </>
          )}
          {target.type === "line" && (
            <>
              <NumberField
                label="Width (m)"
                value={target.width}
                min={0.001}
                onValue={(n) => setEl({ ...target, width: n })}
              />
              <Select
                label="Colour"
                value={target.color}
                options={COLORS}
                onValue={(v) => setEl({ ...target, color: v })}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
