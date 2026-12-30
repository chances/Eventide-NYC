import { useEffect, useRef, useState } from "preact/hooks";
import type { Signal } from "@preact/signals";
import type {
  AnomalyItem,
  IplInstance,
  SplinePath,
  Vec3,
  WorldPayload,
} from "@/lib/types.ts";

interface BottomDrawerProps {
  open: Signal<boolean>;
  tab: Signal<"slice" | "scan" | "diff">;
  zSliceEnabled: Signal<boolean>;
  zSliceValue: Signal<number>;
  zSliceThickness: Signal<number>;
  instances: Signal<IplInstance[]>;
  splines: Signal<SplinePath[]>;
  anomalies: Signal<AnomalyItem[]>;
  scanning: Signal<boolean>;
  world: Signal<WorldPayload | null>;
  onRunScan: () => void;
  onJump: (target: Vec3, label?: string) => void;
}

const HEIGHT_STORAGE_KEY = "eventide-mapper:drawer-height";
const DEFAULT_HEIGHT = 224;
const MIN_HEIGHT = 120;

// Leaves room for the header and a usable 3D viewport
const clampHeight = (h: number) =>
  Math.round(
    Math.max(
      MIN_HEIGHT,
      Math.min(h, (globalThis.innerHeight || 900) * 0.7),
    ),
  );

export default function BottomDrawer(props: BottomDrawerProps) {
  const sliceCanvas = useRef<HTMLCanvasElement>(null);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const drag = useRef<{ y: number; height: number } | null>(null);

  useEffect(() => {
    try {
      const saved = Number(
        globalThis.localStorage?.getItem(HEIGHT_STORAGE_KEY),
      );
      if (saved > 0) setHeight(clampHeight(saved));
    } catch {
      // ignore storage errors
    }
  }, []);

  const resize = (next: number) => {
    const h = clampHeight(next);
    setHeight(h);
    try {
      globalThis.localStorage?.setItem(HEIGHT_STORAGE_KEY, String(h));
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    if (!props.open.value || props.tab.value !== "slice") return;
    const canvas = sliceCanvas.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // Match the backing store to the laid-out size so resizing never stretches
    const w = canvas.width = canvas.clientWidth;
    const h = canvas.height = canvas.clientHeight;
    ctx.fillStyle = "#0e131a";
    ctx.fillRect(0, 0, w, h);

    const minX = -1200, maxX = 1800, minZ = -40, maxZ = 220;
    const mapX = (x: number) => ((x - minX) / (maxX - minX)) * w;
    const mapZ = (z: number) => (1 - (z - minZ) / (maxZ - minZ)) * h;

    // Z-slice band
    const zTop = mapZ(props.zSliceValue.value + props.zSliceThickness.value);
    const zBot = mapZ(props.zSliceValue.value - props.zSliceThickness.value);
    if (props.zSliceEnabled.value) {
      ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
      ctx.fillRect(0, zTop, w, Math.max(2, zBot - zTop));
      ctx.strokeStyle = "#38bdf8";
      ctx.beginPath();
      const ym = mapZ(props.zSliceValue.value);
      ctx.moveTo(0, ym);
      ctx.lineTo(w, ym);
      ctx.stroke();
    }

    // Spline X-Z profile
    for (const sp of props.splines.value) {
      ctx.strokeStyle = sp.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      sp.points.forEach((p, idx) => {
        const px = mapX(p[0]);
        const py = mapZ(p[2]);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    // Instance dots
    for (const inst of props.instances.value) {
      ctx.fillStyle = !inst.isLod && !inst.hasCol ? "#f85149" : "#6e7b8c";
      ctx.fillRect(mapX(inst.pos[0]) - 1, mapZ(inst.pos[2]) - 1, 2, 2);
    }
  }, [
    props.open.value,
    props.tab.value,
    props.zSliceEnabled.value,
    props.zSliceValue.value,
    props.zSliceThickness.value,
    props.instances.value,
    props.splines.value,
    height,
  ]);

  const counts = { critical: 0, warning: 0, info: 0 };
  for (const a of props.anomalies.value) counts[a.severity]++;

  return (
    <section
      class="relative border-t border-[#27313f] panel shrink-0 flex flex-col"
      style={{ height: props.open.value ? `${height}px` : "2rem" }}
    >
      {props.open.value && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize bottom panel"
          aria-valuenow={height}
          aria-valuemin={MIN_HEIGHT}
          tabIndex={0}
          title="Drag to resize. Double-click to reset."
          class="absolute -top-1 inset-x-0 h-2 z-20 cursor-row-resize touch-none hover:bg-[#38bdf8]/40 focus-visible:bg-[#38bdf8]/60 outline-none"
          onPointerDown={(e) => {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { y: e.clientY, height };
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d) resize(d.height + d.y - e.clientY);
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onDblClick={() => resize(DEFAULT_HEIGHT)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
            e.preventDefault();
            e.stopPropagation();
            resize(height + (e.key === "ArrowUp" ? 16 : -16));
          }}
        />
      )}
      <header class="h-8 px-3 flex items-center justify-between border-b border-[#27313f] bg-[#11161d]">
        <div class="flex items-center gap-1">
          {([
            ["slice", "Z-Slice Profile"],
            ["scan", `Anomaly Scanner (${props.anomalies.value.length})`],
            ["diff", "COLL Limits & Diff"],
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                props.tab.value = id;
                props.open.value = true;
              }}
              class={`px-2 py-0.5 rounded text-[11px] ${
                props.tab.value === id && props.open.value
                  ? "bg-[#1f2834] text-[#e6edf3] border border-[#394658]"
                  : "text-[#9aa7b8] hover:text-[#e6edf3]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => {
            props.open.value = !props.open.value;
          }}
          class="text-[11px] text-[#9aa7b8] hover:text-[#e6edf3] px-2"
        >
          {props.open.value ? "Collapse" : "Expand"}
        </button>
      </header>

      {props.open.value && (
        <div class="flex-1 overflow-auto cad-scroll p-2.5">
          {props.tab.value === "slice" && (
            <div class="flex gap-4 h-full items-center">
              <div class="w-56 shrink-0 space-y-2 text-[11px]">
                <label class="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={props.zSliceEnabled.value}
                    onChange={() => {
                      props.zSliceEnabled.value = !props.zSliceEnabled.value;
                    }}
                    class="accent-[#38bdf8]"
                  />
                  <span>Enable Z-Slice Filter</span>
                </label>
                <label class="block">
                  <div class="flex justify-between mono text-[10px]">
                    <span>Slice Z</span>
                    <span>{props.zSliceValue.value.toFixed(0)} m</span>
                  </div>
                  <input
                    type="range"
                    min={-40}
                    max={220}
                    value={props.zSliceValue.value}
                    onInput={(e) => {
                      props.zSliceValue.value = Number(
                        (e.target as HTMLInputElement).value,
                      );
                    }}
                    class="w-full accent-[#38bdf8]"
                  />
                </label>
                <label class="block">
                  <div class="flex justify-between mono text-[10px]">
                    <span>Half-Thickness</span>
                    <span>+/- {props.zSliceThickness.value.toFixed(0)} m</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={120}
                    value={props.zSliceThickness.value}
                    onInput={(e) => {
                      props.zSliceThickness.value = Number(
                        (e.target as HTMLInputElement).value,
                      );
                    }}
                    class="w-full accent-[#38bdf8]"
                  />
                </label>
              </div>
              <canvas
                ref={sliceCanvas}
                class="flex-1 min-w-0 w-0 h-full border border-[#27313f] rounded bg-[#0e131a]"
              />
            </div>
          )}

          {props.tab.value === "scan" && (
            <div class="space-y-2">
              <div class="flex items-center justify-between gap-2">
                <div class="flex gap-2 text-[11px] mono">
                  <span class="text-[#f85149]">
                    critical: {counts.critical}
                  </span>
                  <span class="text-[#d29922]">warning: {counts.warning}</span>
                  <span class="text-[#38bdf8]">info: {counts.info}</span>
                </div>
                <button
                  type="button"
                  disabled={props.scanning.value}
                  onClick={props.onRunScan}
                  class="px-2.5 py-1 rounded bg-[#38bdf8]/20 border border-[#38bdf8]/50 text-[#7dd3fc] text-[11px] hover:bg-[#38bdf8]/30"
                >
                  {props.scanning.value ? "Scanning..." : "Run Anomaly Scan"}
                </button>
              </div>

              <div class="divide-y divide-[#27313f]/60 border border-[#27313f] rounded bg-[#171e27]">
                {props.anomalies.value.length === 0
                  ? (
                    <p class="p-3 text-[11px] text-[#6e7b8c]">
                      Click Run Anomaly Scan to check missing assets, COLL
                      limits, degenerate faces, inverted normals, and tunnel
                      spline gaps.
                    </p>
                  )
                  : (
                    props.anomalies.value.slice(0, 200).map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() =>
                          props.onJump(item.coords, item.objectName)}
                        class="w-full text-left px-2.5 py-1.5 hover:bg-[#1f2834] flex items-center justify-between gap-3"
                      >
                        <div class="min-w-0">
                          <div class="flex items-center gap-2">
                            <span
                              class={`text-[9px] uppercase mono px-1 rounded border ${
                                item.severity === "critical"
                                  ? "text-[#f85149] border-[#f85149]/50"
                                  : item.severity === "warning"
                                  ? "text-[#d29922] border-[#d29922]/50"
                                  : "text-[#38bdf8] border-[#38bdf8]/50"
                              }`}
                            >
                              {item.severity}
                            </span>
                            <span class="text-xs text-[#e6edf3] truncate">
                              {item.title}
                            </span>
                          </div>
                          <div class="text-[10px] text-[#9aa7b8] truncate">
                            {item.detail}
                          </div>
                        </div>
                        <span class="text-[10px] mono text-[#6e7b8c] shrink-0">
                          {item.coords.map((v) => v.toFixed(0)).join(", ")}
                        </span>
                      </button>
                    ))
                  )}
              </div>
            </div>
          )}

          {props.tab.value === "diff" && (
            <div class="grid grid-cols-2 gap-4 text-[11px]">
              <div class="space-y-2">
                <h3 class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold">
                  Diff Summary
                </h3>
                {props.world.value?.diffSummary
                  ? (
                    <div class="grid grid-cols-4 gap-2 mono">
                      <div class="p-2 rounded bg-[#2ea043]/10 border border-[#2ea043]/30">
                        <div class="text-[#2ea043] text-sm font-semibold">
                          +{props.world.value.diffSummary.added}
                        </div>
                        <div class="text-[10px]">Added</div>
                      </div>
                      <div class="p-2 rounded bg-[#f85149]/10 border border-[#f85149]/30">
                        <div class="text-[#f85149] text-sm font-semibold">
                          -{props.world.value.diffSummary.removed}
                        </div>
                        <div class="text-[10px]">Removed</div>
                      </div>
                      <div class="p-2 rounded bg-[#d29922]/10 border border-[#d29922]/30">
                        <div class="text-[#d29922] text-sm font-semibold">
                          {props.world.value.diffSummary.moved}
                        </div>
                        <div class="text-[10px]">Moved</div>
                      </div>
                      <div class="p-2 rounded bg-[#38bdf8]/10 border border-[#38bdf8]/30">
                        <div class="text-[#38bdf8] text-sm font-semibold">
                          {props.world.value.diffSummary.changed}
                        </div>
                        <div class="text-[10px]">Changed</div>
                      </div>
                    </div>
                  )
                  : (
                    <p class="text-[#6e7b8c]">
                      Select a Compare Baseline in the left rail to view diffs.
                    </p>
                  )}
              </div>

              <div class="space-y-1.5">
                <h3 class="text-[10px] uppercase tracking-wider text-[#6e7b8c] font-semibold">
                  Largest COLL Entries (54 KB warn / 55 KB crash)
                </h3>
                <div class="border border-[#27313f] rounded overflow-hidden">
                  <table class="w-full text-[10px] mono">
                    <thead class="bg-[#171e27] text-[#6e7b8c]">
                      <tr>
                        <th class="text-left px-2 py-1">Model</th>
                        <th class="text-left px-2 py-1">File</th>
                        <th class="text-right px-2 py-1">Bytes</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-[#27313f]/60">
                      {props.world.value?.colStats.largest.map((c) => (
                        <tr key={`${c.file}:${c.name}`}>
                          <td class="px-2 py-1">{c.name}</td>
                          <td class="px-2 py-1 text-[#9aa7b8]">{c.file}</td>
                          <td
                            class={`px-2 py-1 text-right ${
                              c.bytes > 55000
                                ? "text-[#f85149]"
                                : c.bytes > 54000
                                ? "text-[#d29922]"
                                : "text-[#3fb950]"
                            }`}
                          >
                            {c.bytes.toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
