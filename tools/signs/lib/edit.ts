// Pure edits for the sign editor. Every function returns a new face and leaves
// its input alone, so the editor can keep the previous face for undo.
import type { Element, Panel, SignFace } from "../../../scripts/signs/spec.ts";

export type Template = "guide" | "guide-exit" | "regulatory";
export const TEMPLATES: readonly Template[] = [
  "guide",
  "guide-exit",
  "regulatory",
];

/** Anchor snap grid: 0.05 m, so 20 steps per metre. Dividing by 20 keeps grid values exact. */
const GRID_PER_M = 20;
/** An anchor this close to a panel's centre line snaps onto it, in metres. */
const CENTRE_SNAP_M = 0.08;

/** First model id the mod hands out for new signs. */
export const FIRST_NEW_MODEL_ID = 3180;

/** TXD that holds the mod-only sign textures (built whole by build-signs.ts). */
const NEW_TXD = "nshoresigns";
const NEW_POST_HEIGHT_M = 2.5;
/** Route and point for new exit signs: the first point of I-87 in routes.json. */
const NEW_EXIT_ROUTE = "I-87";
const NEW_EXIT_AT: [number, number] = [826.0, -460.0];
/** Face ids are also the texture and model names, so they follow DFF naming. */
const NAME_PATTERN = /^[a-z0-9_]{1,20}$/;

function snapAxis(raw: number, centre: number): number {
  if (Math.abs(raw - centre) < CENTRE_SNAP_M) return centre;
  return Math.round(raw * GRID_PER_M) / GRID_PER_M;
}

function checkPanel(face: SignFace, panel: number): Panel {
  const p = face.panels[panel];
  if (p === undefined) throw new RangeError(`${face.id}: no panel ${panel}`);
  return p;
}

function checkElement(face: SignFace, panel: number, el: number): Element {
  const e = checkPanel(face, panel).elements[el];
  if (e === undefined) {
    throw new RangeError(`${face.id}: no element ${el} in panel ${panel}`);
  }
  return e;
}

/**
 * Moves one element by (dxM, dyM) from its current position. The anchor (x, y
 * for text, arrows and shields; the first point for lines) snaps to the 0.05 m
 * grid, and onto the panel's centre line when within 0.08 m of it.
 */
export function moveElement(
  face: SignFace,
  panel: number,
  el: number,
  dxM: number,
  dyM: number,
): SignFace {
  const p = checkPanel(face, panel);
  const target = checkElement(face, panel, el);
  let moved: Element;
  if (target.type === "line") {
    const [ax, ay] = target.points[0];
    const nx = snapAxis(ax + dxM, p.widthM / 2);
    const ny = snapAxis(ay + dyM, p.heightM / 2);
    const sx = nx - ax;
    const sy = ny - ay;
    moved = {
      ...target,
      points: target.points.map(([x, y]): [number, number] => [x + sx, y + sy]),
    };
  } else {
    moved = {
      ...target,
      x: snapAxis(target.x + dxM, p.widthM / 2),
      y: snapAxis(target.y + dyM, p.heightM / 2),
    };
  }
  return replaceElement(face, panel, el, moved);
}

export function replaceElement(
  face: SignFace,
  panel: number,
  el: number,
  next: Element,
): SignFace {
  checkElement(face, panel, el);
  return mapPanel(face, panel, (p) => ({
    ...p,
    elements: p.elements.map((e, i) => (i === el ? next : e)),
  }));
}

export function addElement(
  face: SignFace,
  panel: number,
  next: Element,
): SignFace {
  return mapPanel(face, panel, (p) => ({
    ...p,
    elements: [...p.elements, next],
  }));
}

export function removeElement(
  face: SignFace,
  panel: number,
  el: number,
): SignFace {
  checkElement(face, panel, el);
  return mapPanel(face, panel, (p) => ({
    ...p,
    elements: p.elements.filter((_, i) => i !== el),
  }));
}

/**
 * Drops every text element of one panel and appends `texts`. Shields, arrows
 * and lines stay where they are. Used by "Auto layout".
 */
export function replaceTextElements(
  face: SignFace,
  panel: number,
  texts: Element[],
): SignFace {
  checkPanel(face, panel);
  return mapPanel(face, panel, (p) => ({
    ...p,
    elements: [
      ...p.elements.filter((e) => e.type !== "text"),
      ...texts,
    ],
  }));
}

function mapPanel(
  face: SignFace,
  panel: number,
  fn: (p: Panel) => Panel,
): SignFace {
  return {
    ...face,
    panels: face.panels.map((p, i) => (i === panel ? fn(p) : p)),
  };
}

/** Lowest model id at or above FIRST_NEW_MODEL_ID that `used` does not hold. */
export function nextFreeModelId(used: Set<number>): number {
  let id = FIRST_NEW_MODEL_ID;
  while (used.has(id)) id++;
  return id;
}

function legend(
  text: string,
  x: number,
  y: number,
  capHeight: number,
  weight: "bold" | "semibold",
  color: "white" | "black",
): Element {
  return {
    type: "text",
    text,
    x,
    y,
    capHeight,
    weight,
    align: "center",
    color,
  };
}

/**
 * A sign face for a new model. The id names the face, its texture and its
 * model. Sizes keep 64 px per metre (guide, exit) or 256 px on the longest
 * side (regulatory). The caller picks an id no other face uses and a model id
 * from nextFreeModelId.
 */
export function newFace(
  template: Template,
  id: string,
  modelId: number,
): SignFace {
  if (!NAME_PATTERN.test(id)) {
    throw new Error(
      `${id}: sign ids use a-z, 0-9 and _ (up to 20 characters)`,
    );
  }
  if (!Number.isInteger(modelId) || modelId < 0) {
    throw new Error(`${id}: model id must be a whole number of 0 or more`);
  }
  const common = {
    id,
    txds: [NEW_TXD],
    texture: id,
    models: [id],
    keepOutline: false,
    newModel: { modelId, postHeightM: NEW_POST_HEIGHT_M },
  };
  if (template === "guide") {
    return {
      ...common,
      width: 256,
      height: 128,
      panels: [{
        uv: [0, 0, 1, 1],
        widthM: 4,
        heightM: 2,
        background: "green",
        border: "white",
        elements: [legend("Destination", 2, 1.175, 0.35, "bold", "white")],
      }],
    };
  }
  if (template === "guide-exit") {
    return {
      ...common,
      width: 256,
      height: 256,
      exit: { route: NEW_EXIT_ROUTE, at: NEW_EXIT_AT },
      panels: [
        {
          uv: [0, 0, 1, 0.5],
          widthM: 4,
          heightM: 2,
          background: "green",
          border: "white",
          elements: [legend("Destination", 2, 1.175, 0.35, "bold", "white")],
        },
        {
          uv: [0, 0.5, 0.3, 0.65],
          widthM: 1.2,
          heightM: 0.6,
          background: "green",
          border: "white",
          elements: [legend("EXIT {exit}", 0.6, 0.37, 0.14, "bold", "white")],
        },
      ],
    };
  }
  return {
    ...common,
    width: 256,
    height: 256,
    panels: [{
      uv: [0, 0, 1, 1],
      widthM: 1.2,
      heightM: 1.5,
      background: "white",
      border: "black",
      elements: [legend("STOP", 0.6, 0.875, 0.25, "bold", "black")],
    }],
  };
}
