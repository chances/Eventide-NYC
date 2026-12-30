import { useEffect, useMemo, useRef } from "preact/hooks";
import { type Bounds, elementBounds } from "../../../scripts/signs/render.ts";
import type { Fonts } from "../../../scripts/signs/text.ts";
import type { SignFace } from "../../../scripts/signs/spec.ts";
import { moveElement } from "../lib/edit.ts";
import { overflowKeys, rasterize } from "../lib/browser.ts";

/** Gap between panels on the canvas, in metres. Display only. */
const PANEL_GAP_M = 0.3;
/** Arrow-key nudge, in metres. The snap grid is 0.05 m, so 0.1 m always moves. */
const NUDGE_M = 0.1;
const HIT_TOLERANCE_M = 0.02;
const DRAG_START_PX = 3;

export interface Selection {
  panel: number;
  el: number;
}

interface Props {
  /** The face as saved in the file. Edits go here. */
  face: SignFace;
  /** The same face with {exit} resolved, for drawing. */
  shown: SignFace;
  fonts: Fonts;
  selection: Selection | null;
  onSelect: (sel: Selection | null) => void;
  onFaceChange: (face: SignFace) => void;
}

interface Layout {
  scale: number;
  /** Left edge of each panel, in metres from the canvas origin. */
  panelX: number[];
  widthM: number;
  heightM: number;
}

function layoutOf(face: SignFace): Layout {
  const panelX: number[] = [];
  let x = 0;
  for (const p of face.panels) {
    panelX.push(x);
    x += p.widthM + PANEL_GAP_M;
  }
  const widthM = x - PANEL_GAP_M;
  const heightM = Math.max(...face.panels.map((p) => p.heightM));
  // Fit the sign into about the space beside the sidebars, with a floor and a ceiling.
  const avail = Math.max(320, globalThis.innerWidth - 640);
  const scale = Math.min(180, Math.max(30, avail / widthM));
  return { scale, panelX, widthM, heightM };
}

export default function Canvas2D(
  { face, shown, fonts, selection, onSelect, onFaceChange }: Props,
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drag = useRef<
    | {
      pointerId: number;
      startPx: number;
      startPy: number;
      startMx: number;
      startMy: number;
      source: SignFace;
      panel: number;
      el: number;
      moved: boolean;
    }
    | null
  >(null);

  const raster = useMemo(() => rasterize(shown, fonts), [shown, fonts]);
  const layout = useMemo(() => layoutOf(shown), [shown]);
  const bounds: Bounds[][] = useMemo(
    () =>
      shown.panels.map((p) => p.elements.map((el) => elementBounds(el, fonts))),
    [shown, fonts],
  );
  const bad = useMemo(() => overflowKeys(raster.overflows), [raster]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const { scale, panelX, widthM, heightM } = layout;
    const w = Math.ceil(widthM * scale) + 2;
    const h = Math.ceil(heightM * scale) + 2;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (ctx === null) return;
    ctx.fillStyle = "#11161d";
    ctx.fillRect(0, 0, w, h);
    const tw = shown.width;
    const th = shown.height;
    shown.panels.forEach((p, pi) => {
      const [u0, v0, u1, v1] = p.uv;
      const dx = panelX[pi] * scale;
      ctx.drawImage(
        raster.canvas,
        u0 * tw,
        v0 * th,
        (u1 - u0) * tw,
        (v1 - v0) * th,
        dx,
        0,
        p.widthM * scale,
        p.heightM * scale,
      );
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = "#394658";
      ctx.lineWidth = 1;
      ctx.strokeRect(dx, 0, p.widthM * scale, p.heightM * scale);
      ctx.setLineDash([]);
      p.elements.forEach((_el, ej) => {
        const b = bounds[pi][ej];
        const x = (panelX[pi] + b[0]) * scale;
        const y = b[1] * scale;
        const bw = (b[2] - b[0]) * scale;
        const bh = (b[3] - b[1]) * scale;
        const isBad = bad.has(`${pi}:${ej}`);
        const isSel = selection?.panel === pi && selection.el === ej;
        if (isBad || isSel) {
          ctx.strokeStyle = isBad ? "#f85149" : "#38bdf8";
          ctx.lineWidth = isBad ? 2 : 1.5;
          ctx.strokeRect(x, y, bw, bh);
        }
      });
    });
  }, [layout, raster, shown, bounds, bad, selection]);

  /** Metres from the canvas origin for a pointer event. */
  function pointToMetres(e: PointerEvent | MouseEvent) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      mx: (e.clientX - rect.left) / layout.scale,
      my: (e.clientY - rect.top) / layout.scale,
    };
  }

  /** Topmost element under a point, as panel and element index. */
  function hit(mx: number, my: number): Selection | null {
    for (let pi = shown.panels.length - 1; pi >= 0; pi--) {
      const ox = layout.panelX[pi];
      const list = bounds[pi];
      for (let ej = list.length - 1; ej >= 0; ej--) {
        const b = list[ej];
        if (
          mx >= ox + b[0] - HIT_TOLERANCE_M &&
          mx <= ox + b[2] + HIT_TOLERANCE_M &&
          my >= b[1] - HIT_TOLERANCE_M && my <= b[3] + HIT_TOLERANCE_M
        ) {
          return { panel: pi, el: ej };
        }
      }
    }
    return null;
  }

  function onPointerDown(e: PointerEvent) {
    const { mx, my } = pointToMetres(e);
    const sel = hit(mx, my);
    if (sel === null) {
      onSelect(null);
      return;
    }
    onSelect(sel);
    const canvas = canvasRef.current!;
    canvas.setPointerCapture(e.pointerId);
    drag.current = {
      pointerId: e.pointerId,
      startPx: e.clientX,
      startPy: e.clientY,
      startMx: mx,
      startMy: my,
      source: face,
      panel: sel.panel,
      el: sel.el,
      moved: false,
    };
  }

  function onPointerMove(e: PointerEvent) {
    const d = drag.current;
    if (d === null || d.pointerId !== e.pointerId) return;
    if (!d.moved) {
      const dist = Math.hypot(e.clientX - d.startPx, e.clientY - d.startPy);
      if (dist < DRAG_START_PX) return;
      d.moved = true;
    }
    const { mx, my } = pointToMetres(e);
    onFaceChange(
      moveElement(d.source, d.panel, d.el, mx - d.startMx, my - d.startMy),
    );
  }

  function onPointerUp(e: PointerEvent) {
    if (drag.current?.pointerId === e.pointerId) drag.current = null;
  }

  function onKeyDown(e: KeyboardEvent) {
    if (selection === null) return;
    const step: Record<string, [number, number]> = {
      ArrowLeft: [-NUDGE_M, 0],
      ArrowRight: [NUDGE_M, 0],
      ArrowUp: [0, -NUDGE_M],
      ArrowDown: [0, NUDGE_M],
    };
    const d = step[e.key];
    if (d === undefined) return;
    e.preventDefault();
    onFaceChange(
      moveElement(face, selection.panel, selection.el, d[0], d[1]),
    );
  }

  return (
    <canvas
      ref={canvasRef}
      tabIndex={0}
      aria-label="Sign face canvas. Click to select, drag or use arrow keys to move."
      class="cursor-crosshair rounded border border-[#27313f] outline-none focus:border-[#38bdf8]"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
    />
  );
}
