// Glyph outlines for sign legends. Pure TypeScript: no Deno.* calls, so the
// browser sign editor can import it too.
import * as opentype from "opentype.js";
import type { Font } from "opentype.js";

type Parse = (buffer: ArrayBuffer) => Font;

/**
 * The browser gets opentype.js's ES module build, which has only named exports.
 * Deno gets the CommonJS build, whose functions sit under `default`.
 */
export function resolveParse(module: unknown): Parse {
  const m = module as { parse?: Parse; default?: { parse: Parse } };
  return m.parse ?? m.default!.parse;
}

// Read at run time: a static named import would fail to link in one build.
const parse = resolveParse(opentype);

/** A closed contour as [x, y] points. */
export type Poly = [number, number][];

export interface Fonts {
  bold: Font;
  semibold: Font;
}

const SEGMENTS = 8;

export function loadFonts(bold: ArrayBuffer, semibold: ArrayBuffer): Fonts {
  return {
    bold: parse(bold),
    semibold: parse(semibold),
  };
}

/**
 * Outlines `text` with its baseline at y = 0 and its left origin at x = 0, in
 * metres. The font is scaled so that a capital H is `capHeight` tall. Y grows
 * downwards, as in panel space, so capitals sit at negative y.
 * `width` is the advance width, used for alignment.
 */
export function textPolys(
  font: Font,
  text: string,
  capHeight: number,
): { polys: Poly[]; width: number } {
  const capGlyph = font.charToGlyph("H").getBoundingBox();
  const capUnits = capGlyph.y2 - capGlyph.y1;
  if (!(capUnits > 0)) throw new Error("font has no measurable capital H");
  const fontSize = (capHeight * font.unitsPerEm) / capUnits;
  const path = font.getPath(text, 0, 0, fontSize);
  return {
    polys: flattenCommands(path.commands),
    width: font.getAdvanceWidth(text, fontSize),
  };
}

interface PathCommand {
  type: string;
  x?: number;
  y?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

function flattenCommands(commands: readonly PathCommand[]): Poly[] {
  const polys: Poly[] = [];
  let current: Poly | null = null;
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;

  const finish = () => {
    if (current !== null && current.length > 0) polys.push(current);
    current = null;
  };

  for (const cmd of commands) {
    switch (cmd.type) {
      case "M": {
        finish();
        cx = cmd.x ?? 0;
        cy = cmd.y ?? 0;
        startX = cx;
        startY = cy;
        current = [[cx, cy]];
        break;
      }
      case "L": {
        if (current === null) current = [[cx, cy]];
        cx = cmd.x ?? cx;
        cy = cmd.y ?? cy;
        current.push([cx, cy]);
        break;
      }
      case "Q": {
        const x1 = cmd.x1 ?? cx;
        const y1 = cmd.y1 ?? cy;
        const ex = cmd.x ?? cx;
        const ey = cmd.y ?? cy;
        if (current === null) current = [[cx, cy]];
        for (let i = 1; i <= SEGMENTS; i++) {
          const t = i / SEGMENTS;
          const mt = 1 - t;
          current.push([
            mt * mt * cx + 2 * mt * t * x1 + t * t * ex,
            mt * mt * cy + 2 * mt * t * y1 + t * t * ey,
          ]);
        }
        cx = ex;
        cy = ey;
        break;
      }
      case "C": {
        const x1 = cmd.x1 ?? cx;
        const y1 = cmd.y1 ?? cy;
        const x2 = cmd.x2 ?? cx;
        const y2 = cmd.y2 ?? cy;
        const ex = cmd.x ?? cx;
        const ey = cmd.y ?? cy;
        if (current === null) current = [[cx, cy]];
        for (let i = 1; i <= SEGMENTS; i++) {
          const t = i / SEGMENTS;
          const mt = 1 - t;
          current.push([
            mt * mt * mt * cx + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 +
            t * t * t * ex,
            mt * mt * mt * cy + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 +
            t * t * t * ey,
          ]);
        }
        cx = ex;
        cy = ey;
        break;
      }
      case "Z": {
        finish();
        cx = startX;
        cy = startY;
        break;
      }
      default:
        break;
    }
  }
  finish();
  return polys;
}
