// Auto layout for sign legends: picks the largest capital height that fits
// every row inside the panel's edge margin, then stacks and centers the rows.
// Pure TypeScript: no Deno.* calls, so the browser sign editor can import it.
import type { ArrowDir, Element, Shield } from "./spec.ts";
import { type Bounds, elementBounds } from "./render.ts";
import type { Fonts } from "./text.ts";

export interface Row {
  text?: string;
  arrow?: ArrowDir;
  shield?: Shield;
  weight?: "bold" | "semibold";
  /** Puts the shield after the text ("Harwood [S 1]") instead of before it. */
  shieldAfter?: boolean;
}

const MAX_CAP = 0.35;
const MIN_CAP = 0.02;
const CAP_STEP = 0.001;
/** Gap between items in a row, in capital heights. */
const ITEM_GAP = 0.5;
/** Gap between rows (bounds to bounds), in capital heights. */
const LINE_GAP = 0.75;
/** Shield height, in capital heights. */
const SHIELD_SCALE = 1.6;
/** Arrow tail-to-tip length, in capital heights. */
const ARROW_SCALE = 1.0;
const LEGEND_COLOR = "white";
const EPS = 1e-9;

type Pieces = {
  left?: Element;
  shield?: Element;
  text?: Element;
  after?: Element;
  right?: Element;
};

interface RowBuild {
  elements: Element[];
  bounds: Bounds;
}

/**
 * Lays out `rows` on a `widthM` x `heightM` panel. The edge margin is the
 * capital height H, and the largest H <= 0.35 m at which every row fits is
 * used. Rows are centered. Within a row: a left arrow comes first, then the
 * shield, the text, an up/down arrow after the text, and a right arrow last.
 * Throws when no capital height down to 0.02 m fits.
 */
export function autoLayout(
  rows: Row[],
  widthM: number,
  heightM: number,
  fonts: Fonts,
): Element[] {
  const steps = Math.round((MAX_CAP - MIN_CAP) / CAP_STEP);
  for (let i = 0; i <= steps; i++) {
    const cap = MAX_CAP - i * CAP_STEP;
    const out = layoutAt(rows, widthM, heightM, cap, fonts);
    if (out !== null) return out;
  }
  throw new Error(
    `autoLayout: rows do not fit a ${widthM} x ${heightM} m panel`,
  );
}

function layoutAt(
  rows: Row[],
  widthM: number,
  heightM: number,
  cap: number,
  fonts: Fonts,
): Element[] | null {
  const contentW = widthM - 2 * cap;
  const contentH = heightM - 2 * cap;
  if (contentW <= 0 || contentH <= 0) return null;

  const built: RowBuild[] = [];
  for (const row of rows) {
    const b = buildRow(row, cap, fonts);
    if (b !== null) built.push(b);
  }
  if (built.length === 0) return [];

  for (const b of built) {
    if (b.bounds[2] - b.bounds[0] > contentW + EPS) return null;
  }
  const gap = LINE_GAP * cap;
  const heights = built.map((b) => b.bounds[3] - b.bounds[1]);
  const totalH = heights.reduce((sum, h) => sum + h, 0) +
    gap * (built.length - 1);
  if (totalH > contentH + EPS) return null;

  const out: Element[] = [];
  let y = cap + (contentH - totalH) / 2;
  built.forEach((b, i) => {
    const rowW = b.bounds[2] - b.bounds[0];
    const x = cap + (contentW - rowW) / 2;
    const dx = x - b.bounds[0];
    const dy = y - b.bounds[1];
    for (const el of b.elements) out.push(shift(el, dx, dy));
    y += heights[i] + gap;
  });
  return out;
}

/** One row in row-local meters: its left edge at x = 0 and its elements' union starting at 0. */
function buildRow(row: Row, cap: number, fonts: Fonts): RowBuild | null {
  const pieces: Pieces = {};
  if (row.text) {
    pieces.text = {
      type: "text",
      text: row.text,
      x: 0,
      y: cap / 2,
      capHeight: cap,
      weight: row.weight ?? "bold",
      align: "left",
      color: LEGEND_COLOR,
    };
  }
  if (row.shield) {
    pieces.shield = {
      type: "shield",
      shield: row.shield,
      x: 0,
      y: 0,
      height: SHIELD_SCALE * cap,
    };
  }
  if (row.arrow) {
    const arrow: Element = {
      type: "arrow",
      dir: row.arrow,
      x: 0,
      y: 0,
      length: ARROW_SCALE * cap,
      color: LEGEND_COLOR,
    };
    const slot = arrowSlot(row.arrow);
    if (slot === "left") pieces.left = arrow;
    else if (slot === "right") pieces.right = arrow;
    else pieces.after = arrow;
  }

  const order: (Element | undefined)[] = row.shieldAfter
    ? [pieces.left, pieces.text, pieces.shield, pieces.after, pieces.right]
    : [pieces.left, pieces.shield, pieces.text, pieces.after, pieces.right];
  const elements: Element[] = [];
  let bounds: Bounds | null = null;
  let cursor = 0;
  for (const piece of order) {
    if (piece === undefined) continue;
    const b = elementBounds(piece, fonts);
    const placed = shift(piece, cursor - b[0], 0);
    const pb: Bounds = [cursor, b[1], cursor + (b[2] - b[0]), b[3]];
    elements.push(placed);
    bounds = bounds === null ? pb : union(bounds, pb);
    cursor = pb[2] + ITEM_GAP * cap;
  }
  if (bounds === null) return null;
  return { elements, bounds };
}

/** Left and right ends go to the row's ends; up and down arrows follow the text. */
function arrowSlot(dir: ArrowDir): "left" | "right" | "after" {
  if (dir === "left" || dir === "up-left") return "left";
  if (dir === "right" || dir === "up-right") return "right";
  return "after";
}

function union(a: Bounds, b: Bounds): Bounds {
  return [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
  ];
}

function shift(el: Element, dx: number, dy: number): Element {
  switch (el.type) {
    case "text":
    case "arrow":
    case "shield":
      return { ...el, x: el.x + dx, y: el.y + dy };
    case "line":
      return {
        ...el,
        points: el.points.map(([x, y]): [number, number] => [x + dx, y + dy]),
      };
  }
}
