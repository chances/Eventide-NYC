// Browser helpers for the sign editor. They call the same renderer as
// `deno task build` (scripts/signs/render.ts), so the canvas shows the texture
// the game gets.
import { renderFace } from "../../../scripts/signs/render.ts";
import { type Fonts, loadFonts } from "../../../scripts/signs/text.ts";
import {
  exitNumbers,
  resolveFace,
  type Route,
} from "../../../scripts/signs/routes.ts";
import type { SignFace } from "../../../scripts/signs/spec.ts";

export async function fetchFonts(): Promise<Fonts> {
  const [bold, semibold] = await Promise.all(
    ["bold", "semibold"].map(async (weight) => {
      const res = await fetch(`/api/font?weight=${weight}`);
      if (!res.ok) throw new Error(`font ${weight}: HTTP ${res.status}`);
      return res.arrayBuffer();
    }),
  );
  return loadFonts(bold, semibold);
}

export interface Raster {
  canvas: HTMLCanvasElement;
  /** "faceId: panels[i].elements[j]" for each legend that overflows its panel. */
  overflows: string[];
}

/** Renders a face into its own canvas at texture size. */
export function rasterize(face: SignFace, fonts: Fonts): Raster {
  const { rgba, overflows } = renderFace(face, fonts);
  const canvas = document.createElement("canvas");
  canvas.width = face.width;
  canvas.height = face.height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) throw new Error("2D canvas unavailable");
  ctx.putImageData(
    new ImageData(new Uint8ClampedArray(rgba), face.width, face.height),
    0,
    0,
  );
  return { canvas, overflows };
}

/** Overflow entries for one face as "panel:element" keys. */
export function overflowKeys(overflows: string[]): Set<string> {
  const keys = new Set<string>();
  for (const entry of overflows) {
    const m = entry.match(/panels\[(\d+)\]\.elements\[(\d+)\]$/);
    if (m) keys.add(`${m[1]}:${m[2]}`);
  }
  return keys;
}

export function overflowsOf(face: SignFace, fonts: Fonts): string[] {
  return renderFace(face, fonts).overflows;
}

export interface ResolvedFaces {
  /** Same order as the input. A face whose {exit} cannot resolve stays unresolved. */
  faces: SignFace[];
  error: string | null;
}

/** Replaces {exit} in every face for display. The file keeps {exit}. */
export function resolveAll(faces: SignFace[], routes: Route[]): ResolvedFaces {
  let numbers: Map<string, string>;
  try {
    numbers = exitNumbers(routes, faces);
  } catch (err) {
    return {
      faces,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  let error: string | null = null;
  const out = faces.map((face) => {
    try {
      return resolveFace(face, numbers);
    } catch (err) {
      error ??= err instanceof Error ? err.message : String(err);
      return face;
    }
  });
  return { faces: out, error };
}
