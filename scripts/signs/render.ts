// Renders sign face data into RGBA. Pure TypeScript: no Deno.* calls, so the
// browser sign editor and `deno task build` produce the same pixels.
//
// Coordinate conventions (decisions for this renderer):
// - Panel space is in metres: origin at the panel's top-left, x to the right,
//   y down.
// - text: (x, y) is the baseline anchor; `align` decides whether x is the left
//   edge, the centre or the right edge of the advance width.
// - arrow: (x, y) is the centre of the arrow; `length` is tail to tip.
// - shield: (x, y) is the centre; `height` is the full height.
// - line: `points` are panel metres; `width` is the stroke width.
// - Border width is max(0.12 H, 1.5 px), where H is the largest legend cap
//   height in the panel; the corner radius is 0.5 H.
import {
  type ArrowDir,
  type Element,
  PALETTE,
  type Panel,
  type SignFace,
} from "./spec.ts";
import { fillPolys } from "./raster.ts";
import { type Fonts, type Poly, textPolys } from "./text.ts";

type RGB = [number, number, number];
export type Bounds = [number, number, number, number]; // minX, minY, maxX, maxY (metres)

interface Layer {
  polys: Poly[];
  color: RGB;
}

interface Built {
  layers: Layer[];
  bounds: Bounds;
}

const ARC_SEGMENTS = 8;
const CIRCLE_SEGMENTS = 48;
const QUAD_SEGMENTS = 8;
const EPS = 1e-9;

const ARROW_VECTORS: Record<ArrowDir, [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
  "up-left": [-Math.SQRT1_2, -Math.SQRT1_2],
  "up-right": [Math.SQRT1_2, -Math.SQRT1_2],
};

export function renderFace(
  face: SignFace,
  fonts: Fonts,
): { rgba: Uint8Array; overflows: string[] } {
  const w = face.width;
  const h = face.height;
  const rgba = new Uint8Array(w * h * 4);
  const overflows: string[] = [];
  face.panels.forEach((panel, pi) => {
    renderPanel(rgba, w, h, panel, pi, face.id, fonts, overflows);
  });
  return { rgba, overflows };
}

function renderPanel(
  rgba: Uint8Array,
  w: number,
  h: number,
  panel: Panel,
  pi: number,
  faceId: string,
  fonts: Fonts,
  overflows: string[],
): void {
  const x0 = panel.uv[0] * w;
  const y0 = panel.uv[1] * h;
  const x1 = panel.uv[2] * w;
  const y1 = panel.uv[3] * h;
  const sx = (x1 - x0) / panel.widthM;
  const sy = (y1 - y0) / panel.heightM;
  const toPx = (polys: Poly[]): Poly[] =>
    polys.map((poly) =>
      poly.map(([x, y]): [number, number] => [x0 + x * sx, y0 + y * sy])
    );

  let legend = 0;
  for (const el of panel.elements) {
    if (el.type === "text") legend = Math.max(legend, el.capHeight);
  }
  // 1.5 px on the coarser pixel axis, so the border is never thinner than that.
  const border = Math.max(0.12 * legend, 1.5 / Math.min(sx, sy));
  const radius = 0.5 * legend;

  fillPolys(
    rgba,
    w,
    h,
    toPx([roundedRect(0, 0, panel.widthM, panel.heightM, radius)]),
    PALETTE[panel.border],
  );
  if (panel.widthM - 2 * border > 0 && panel.heightM - 2 * border > 0) {
    fillPolys(
      rgba,
      w,
      h,
      toPx([
        roundedRect(
          border,
          border,
          panel.widthM - border,
          panel.heightM - border,
          Math.max(0, radius - border),
        ),
      ]),
      PALETTE[panel.background],
    );
  }

  const inner: Bounds = [
    border,
    border,
    panel.widthM - border,
    panel.heightM - border,
  ];
  panel.elements.forEach((el: Element, ej: number) => {
    const built = buildElement(el, fonts);
    if (!insideBounds(built.bounds, inner)) {
      overflows.push(`${faceId}: panels[${pi}].elements[${ej}]`);
    }
    for (const layer of built.layers) {
      fillPolys(rgba, w, h, toPx(layer.polys), layer.color);
    }
  });
}

/** Bounds of one element in panel metres, exactly as the renderer draws it. */
export function elementBounds(el: Element, fonts: Fonts): Bounds {
  return buildElement(el, fonts).bounds;
}

function buildElement(el: Element, fonts: Fonts): Built {
  switch (el.type) {
    case "text": {
      const font = el.weight === "bold" ? fonts.bold : fonts.semibold;
      const { polys, width } = textPolys(font, el.text, el.capHeight);
      const ax = alignedX(el.x, width, el.align);
      const placed = translate(polys, ax, el.y);
      return {
        layers: [{ polys: placed, color: PALETTE[el.color] }],
        bounds: boundsOf(placed) ?? [ax, el.y, ax + width, el.y],
      };
    }
    case "arrow": {
      const [dx, dy] = ARROW_VECTORS[el.dir];
      const [px, py] = [-dy, dx];
      const half = el.length / 2;
      const base = half - 0.45 * el.length;
      const shaft = 0.1 * el.length;
      const head = 0.3 * el.length;
      const at = (u: number, v: number): [number, number] => [
        el.x + u * dx + v * px,
        el.y + u * dy + v * py,
      ];
      const poly = orient([
        at(-half, -shaft),
        at(base, -shaft),
        at(base, -head),
        at(half, 0),
        at(base, head),
        at(base, shaft),
        at(-half, shaft),
      ]);
      const polys = [poly];
      return {
        layers: [{ polys, color: PALETTE[el.color] }],
        bounds: boundsOf(polys)!,
      };
    }
    case "shield":
      return buildShield(el, fonts);
    case "line": {
      const hw = el.width / 2;
      const pts = el.points;
      const polys: Poly[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, ay] = pts[i];
        const [bx, by] = pts[i + 1];
        const len = Math.hypot(bx - ax, by - ay);
        if (len === 0) continue;
        const nx = (-(by - ay) / len) * hw;
        const ny = ((bx - ax) / len) * hw;
        polys.push(orient([
          [ax + nx, ay + ny],
          [bx + nx, by + ny],
          [bx - nx, by - ny],
          [ax - nx, ay - ny],
        ]));
      }
      // Square caps at every vertex close the joins without a stroke join rule.
      for (const [x, y] of pts) {
        polys.push(orient(rectPoly(x - hw, y - hw, x + hw, y + hw)));
      }
      return {
        layers: [{ polys, color: PALETTE[el.color] }],
        bounds: boundsOf(polys)!,
      };
    }
  }
}

function buildShield(
  el: Extract<Element, { type: "shield" }>,
  fonts: Fonts,
): Built {
  const { x: cx, y: cy, height: h, shield } = el;
  if (shield.kind === "interstate") {
    // M1-1: white edge, blue body, red top band, white numerals.
    const w = 0.8 * h;
    const edge = 0.06 * h;
    const outer = interstateOutline(cx, cy, w, h);
    const innerW = w - 2 * edge;
    const innerH = h - 2 * edge;
    const innerTop = cy - innerH / 2;
    const inner = interstateOutline(cx, cy, innerW, innerH);
    const band = orient(
      rectPoly(cx - innerW / 2, innerTop, cx + innerW / 2, innerTop + 0.28 * h),
    );
    const numerals = placeText(
      fonts,
      shield.number,
      fitCap(fonts, shield.number, 0.42 * h, 0.7 * w),
      "bold",
      cx,
      cy + 0.08 * h,
    );
    return {
      layers: [
        { polys: [outer], color: PALETTE.white },
        { polys: [inner], color: PALETTE.blue },
        { polys: [band], color: PALETTE.red },
        { polys: numerals, color: PALETTE.white },
      ],
      bounds: boundsOf([outer])!,
    };
  }
  // M1-5 state route: black square, white disc, black numerals.
  const square = orient(
    rectPoly(cx - h / 2, cy - h / 2, cx + h / 2, cy + h / 2),
  );
  const disc = circlePoly(cx, cy, 0.4 * h);
  const numerals = placeText(
    fonts,
    shield.number,
    fitCap(fonts, shield.number, 0.4 * h, 0.7 * h),
    "bold",
    cx,
    cy,
  );
  return {
    layers: [
      { polys: [square], color: PALETTE.black },
      { polys: [disc], color: PALETTE.white },
      { polys: numerals, color: PALETTE.black },
    ],
    bounds: boundsOf([square])!,
  };
}

/** Cap height that keeps `text` no wider than `maxW`, never above `cap`. */
function fitCap(fonts: Fonts, text: string, cap: number, maxW: number): number {
  const { width } = textPolys(fonts.bold, text, cap);
  return width > maxW ? cap * (maxW / width) : cap;
}

/** Centred text whose cap-height centre sits at (cx, cy). */
function placeText(
  fonts: Fonts,
  text: string,
  capHeight: number,
  weight: "bold" | "semibold",
  cx: number,
  cy: number,
): Poly[] {
  const font = weight === "bold" ? fonts.bold : fonts.semibold;
  const { polys, width } = textPolys(font, text, capHeight);
  return translate(polys, cx - width / 2, cy + capHeight / 2);
}

// ---- geometry helpers (metres in, metres out; orientation normalised) ----

function alignedX(
  x: number,
  width: number,
  align: "left" | "center" | "right",
): number {
  if (align === "left") return x;
  if (align === "center") return x - width / 2;
  return x - width;
}

function translate(polys: Poly[], dx: number, dy: number): Poly[] {
  return polys.map((poly) =>
    poly.map(([x, y]): [number, number] => [x + dx, y + dy])
  );
}

function boundsOf(polys: Poly[]): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const poly of polys) {
    for (const [x, y] of poly) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (minX === Infinity) return null;
  return [minX, minY, maxX, maxY];
}

function insideBounds(b: Bounds, box: Bounds): boolean {
  return b[0] >= box[0] - EPS && b[1] >= box[1] - EPS &&
    b[2] <= box[2] + EPS && b[3] <= box[3] + EPS;
}

/**
 * Makes a primitive's signed area positive so that overlapping primitives in
 * one fill call add up under the nonzero rule instead of cancelling.
 * Not for glyph outlines: their holes rely on the font's own winding.
 */
function orient(poly: Poly): Poly {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i];
    const [x2, y2] = poly[(i + 1) % poly.length];
    area += x1 * y2 - x2 * y1;
  }
  return area < 0 ? [...poly].reverse() : poly;
}

function rectPoly(x0: number, y0: number, x1: number, y1: number): Poly {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

function arcPoints(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  n: number,
): Poly {
  const out: Poly = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

function roundedRect(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
): Poly {
  if (r <= 0) return rectPoly(x0, y0, x1, y1);
  const k = Math.PI / 2;
  return orient([
    ...arcPoints(x0 + r, y0 + r, r, 2 * k, 3 * k, ARC_SEGMENTS),
    ...arcPoints(x1 - r, y0 + r, r, 3 * k, 4 * k, ARC_SEGMENTS),
    ...arcPoints(x1 - r, y1 - r, r, 0, k, ARC_SEGMENTS),
    ...arcPoints(x0 + r, y1 - r, r, k, 2 * k, ARC_SEGMENTS),
  ]);
}

function circlePoly(cx: number, cy: number, r: number): Poly {
  return orient(
    arcPoints(cx, cy, r, 0, 2 * Math.PI, CIRCLE_SEGMENTS).slice(0, -1),
  );
}

/** Points of a quadratic curve from p0 to p2, excluding p0. */
function quadPoints(
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
): Poly {
  const out: Poly = [];
  for (let i = 1; i <= QUAD_SEGMENTS; i++) {
    const t = i / QUAD_SEGMENTS;
    const mt = 1 - t;
    out.push([
      mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0],
      mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1],
    ]);
  }
  return out;
}

/** Interstate (M1-1) outline: square top, straight sides, curved to a point. */
function interstateOutline(cx: number, cy: number, w: number, h: number): Poly {
  const hw = w / 2;
  const hh = h / 2;
  const shoulder = cy + 0.05 * h;
  const flare = cy + 0.5 * h;
  return orient([
    [cx - hw, cy - hh],
    [cx + hw, cy - hh],
    [cx + hw, shoulder],
    ...quadPoints([cx + hw, shoulder], [cx + hw, flare], [cx, cy + hh]),
    ...quadPoints([cx, cy + hh], [cx - hw, flare], [cx - hw, shoulder]),
  ]);
}
