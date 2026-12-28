import type { Signal } from "@preact/signals";
import type { CameraPreset, ShadingMode, SourceInfo } from "@/lib/types.ts";
import type { LayerFlags } from "./Viewport3D.tsx";

interface LayerRailProps {
  sources: Signal<SourceInfo[]>;
  sourceId: Signal<string>;
  compareId: Signal<string>;
  districts: Signal<string[]>;
  districtFilter: Signal<string>;
  searchQuery: Signal<string>;
  shadingMode: Signal<ShadingMode>;
  layers: Signal<LayerFlags>;
  presets: CameraPreset[];
  onPreset: (p: CameraPreset) => void;
  onReload: () => void;
}

const SHADING_OPTIONS: [ShadingMode, string][] = [
  ["vertex", "Vertex Colors"],
  ["textured-prelit", "Textured Prelit"],
  ["textured-unlit", "Textured Unlit"],
  ["normal", "Normal Debug"],
];

export default function LayerRail(props: LayerRailProps) {
  const toggleLayer = (key: keyof LayerFlags) => {
    props.layers.value = {
      ...props.layers.value,
      [key]: !props.layers.value[key],
    };
  };

  const l = props.layers.value;

  return (
    <aside class="w-64 h-full border-r border-[#27313f] panel flex flex-col cad-scroll overflow-y-auto shrink-0">
      <div class="p-3 space-y-4">
        <section class="space-y-1.5">
          <h2 class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold">
            Data Source
          </h2>
          <select
            class="w-full bg-[#171e27] border border-[#27313f] rounded px-2 py-1.5 text-xs"
            value={props.sourceId.value}
            onChange={(e) => {
              props.sourceId.value = (e.target as HTMLSelectElement).value;
            }}
          >
            {props.sources.value.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>

          <label class="block text-[10px] text-[#6e7b8c] pt-1">
            Compare baseline (diff)
          </label>
          <select
            class="w-full bg-[#171e27] border border-[#27313f] rounded px-2 py-1.5 text-xs"
            value={props.compareId.value}
            onChange={(e) => {
              props.compareId.value = (e.target as HTMLSelectElement).value;
            }}
          >
            <option value="">None (no diff)</option>
            {props.sources.value.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={props.onReload}
            class="w-full mt-1 px-2 py-1 rounded bg-[#1f2834] border border-[#394658] hover:bg-[#27313f] text-[11px]"
          >
            Reload Sources
          </button>
        </section>

        <section class="space-y-1.5">
          <h2 class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold">
            District / Filter
          </h2>
          <select
            class="w-full bg-[#171e27] border border-[#27313f] rounded px-2 py-1.5 text-xs"
            value={props.districtFilter.value}
            onChange={(e) => {
              props.districtFilter.value =
                (e.target as HTMLSelectElement).value;
            }}
          >
            <option value="all">All Districts</option>
            {props.districts.value.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
          <div class="relative">
            <input
              type="text"
              placeholder="Search model or IPL..."
              value={props.searchQuery.value}
              onInput={(e) => {
                props.searchQuery.value = (e.target as HTMLInputElement).value;
              }}
              class="w-full bg-[#171e27] border border-[#27313f] rounded pl-2 pr-7 py-1.5 text-xs"
            />
            {props.searchQuery.value && (
              <button
                type="button"
                aria-label="Clear search query"
                onClick={() => {
                  props.searchQuery.value = "";
                }}
                class="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-[#6e7b8c] hover:text-[#e6edf3] hover:bg-[#27313f]"
              >
                <svg
                  width="12"
                  height="12"
                  viewBox="0 0 12 12"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.6"
                  stroke-linecap="round"
                  aria-hidden="true"
                >
                  <path d="M2.5 2.5l7 7M9.5 2.5l-7 7" />
                </svg>
              </button>
            )}
          </div>
        </section>

        <section class="space-y-1.5">
          <h2
            id="shading-mode-heading"
            class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold"
          >
            Shading Mode
          </h2>
          <div
            role="radiogroup"
            aria-labelledby="shading-mode-heading"
            class="grid grid-cols-2 gap-px bg-[#27313f] border border-[#27313f] rounded overflow-hidden has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[#38bdf8]"
          >
            {SHADING_OPTIONS.map(([mode, label]) => (
              <label
                key={mode}
                class="flex items-center justify-center px-1 py-1.5 text-[11px] text-center cursor-pointer select-none bg-[#171e27] text-[#9aa7b8] hover:bg-[#1f2834] hover:text-[#e6edf3] has-[:checked]:bg-[#38bdf8] has-[:checked]:text-[#0b0f14] has-[:checked]:font-semibold"
              >
                <input
                  type="radio"
                  name="shading-mode"
                  class="sr-only"
                  value={mode}
                  checked={props.shadingMode.value === mode}
                  onChange={() => {
                    props.shadingMode.value = mode;
                  }}
                />
                {label}
              </label>
            ))}
          </div>
        </section>

        <section class="space-y-1">
          <h2 class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold mb-1">
            Layers
          </h2>
          {([
            ["showDff", "DFF Visual Meshes"],
            ["showWireframe", "DFF Wireframe"],
            ["doubleSided", "Double-Sided (ignore backface)"],
            ["showCol", "COL Faces (normal colored)"],
            ["showColBoxes", "COL Bounding Boxes"],
            ["showSplines", "Tunnel / Road Splines"],
            ["showMarkers", "IPL Placement Markers"],
            ["showLodLinks", "LOD Link Lines"],
            ["diffOverlay", "Diff Coloring Overlay"],
          ] as [keyof LayerFlags, string][]).map(([key, label]) => (
            <label
              key={key}
              class="flex items-center gap-2 py-0.5 text-xs text-[#c9d1d9] cursor-pointer select-none"
            >
              <input
                type="checkbox"
                checked={l[key]}
                onChange={() => toggleLayer(key)}
                class="accent-[#38bdf8]"
              />
              <span>{label}</span>
            </label>
          ))}
        </section>

        <section class="space-y-1">
          <h2 class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold mb-1">
            Camera Presets
          </h2>
          {props.presets.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => props.onPreset(p)}
              class="w-full text-left px-2 py-1.5 rounded bg-[#171e27] border border-[#27313f] hover:border-[#38bdf8]/60 hover:bg-[#1f2834] text-[11px]"
            >
              {p.label}
            </button>
          ))}
        </section>
      </div>
    </aside>
  );
}
