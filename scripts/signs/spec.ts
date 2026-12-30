// Sign face data model and validation. Pure TypeScript: no Deno.* calls, so
// the browser sign editor can import it too.
import * as v from "@valibot/valibot";

const COLORS = ["green", "white", "black", "red", "blue", "yellow"] as const;
export type Color = (typeof COLORS)[number];

// sRGB values from the MUTCD colour set used by the sign project.
export const PALETTE: Record<Color, [number, number, number]> = {
  green: [0, 103, 71],
  white: [255, 255, 255],
  black: [0, 0, 0],
  red: [191, 32, 51],
  blue: [0, 63, 135],
  yellow: [255, 205, 0],
};

const ARROW_DIRS = [
  "up",
  "down",
  "left",
  "right",
  "up-left",
  "up-right",
] as const;
export type ArrowDir = (typeof ARROW_DIRS)[number];

const WEIGHTS = ["bold", "semibold"] as const;
const ALIGNS = ["left", "center", "right"] as const;
const SHIELD_KINDS = ["interstate", "state"] as const;

export class SpecError extends Error {}

const finite = v.pipe(
  v.number(),
  v.check((n: number) => Number.isFinite(n), "expected a finite number"),
);
const positive = v.pipe(finite, v.gtValue(0));
const unit = v.pipe(finite, v.minValue(0), v.maxValue(1));
const nonEmptyString = v.pipe(v.string(), v.nonEmpty());
const colorSchema = v.picklist(COLORS);

const shieldSchema = v.object({
  kind: v.picklist(SHIELD_KINDS),
  number: nonEmptyString,
});

const textSchema = v.object({
  type: v.literal("text"),
  text: v.string(),
  x: finite,
  y: finite,
  capHeight: positive,
  weight: v.picklist(WEIGHTS),
  align: v.picklist(ALIGNS),
  color: colorSchema,
});

const arrowSchema = v.object({
  type: v.literal("arrow"),
  dir: v.picklist(ARROW_DIRS),
  x: finite,
  y: finite,
  length: positive,
  color: colorSchema,
});

const shieldElementSchema = v.object({
  type: v.literal("shield"),
  shield: shieldSchema,
  x: finite,
  y: finite,
  height: positive,
});

const lineSchema = v.object({
  type: v.literal("line"),
  points: v.pipe(v.array(v.tuple([finite, finite])), v.minLength(2)),
  width: positive,
  color: colorSchema,
});

const elementSchema = v.variant("type", [
  textSchema,
  arrowSchema,
  shieldElementSchema,
  lineSchema,
]);

const panelSchema = v.object({
  uv: v.tuple([unit, unit, unit, unit]),
  widthM: positive,
  heightM: positive,
  background: colorSchema,
  border: colorSchema,
  elements: v.array(elementSchema),
});

const faceSchema = v.object({
  id: nonEmptyString,
  txds: v.pipe(v.array(nonEmptyString), v.minLength(1)),
  texture: nonEmptyString,
  width: v.pipe(v.number(), v.integer(), v.gtValue(0)),
  height: v.pipe(v.number(), v.integer(), v.gtValue(0)),
  models: v.array(nonEmptyString),
  keepOutline: v.boolean(),
  // Models from `models` whose stock triangles of this texture are deleted when the
  // model is rebuilt, with no panels drawn in their place (e.g. a plaque under a larger sign).
  retireFrom: v.optional(v.array(nonEmptyString)),
  exit: v.optional(v.object({
    route: nonEmptyString,
    at: v.tuple([finite, finite]),
  })),
  newModel: v.optional(v.object({
    modelId: v.pipe(v.number(), v.integer(), v.minValue(0)),
    postHeightM: positive,
  })),
  panels: v.pipe(v.array(panelSchema), v.minLength(1)),
});

const signFileSchema = v.object({
  version: v.literal(1),
  faces: v.array(faceSchema),
});

export type Shield = v.InferOutput<typeof shieldSchema>;
export type Element = v.InferOutput<typeof elementSchema>;
export type Panel = v.InferOutput<typeof panelSchema>;
export type SignFace = v.InferOutput<typeof faceSchema>;
export type SignFile = v.InferOutput<typeof signFileSchema>;

function formatPath(path: readonly { readonly key: unknown }[]): string {
  let out = "";
  for (const item of path) {
    const key = item.key;
    if (typeof key === "number") out += `[${key}]`;
    else out += out === "" ? String(key) : `.${String(key)}`;
  }
  return out;
}

function describeIssue(json: unknown, issue: v.BaseIssue<unknown>): string {
  const path = issue.path ?? [];
  let label = "";
  let rest: readonly { readonly key: unknown }[] = path;
  if (path[0]?.key === "faces" && typeof path[1]?.key === "number") {
    const idx = path[1].key;
    const faces = (json as { faces?: unknown }).faces;
    const raw = Array.isArray(faces)
      ? faces[idx] as { id?: unknown } | undefined
      : undefined;
    label = typeof raw?.id === "string" ? raw.id : `faces[${idx}]`;
    rest = path.slice(2);
  }
  const where = formatPath(rest);
  return [label, where, issue.message].filter((part) => part !== "").join(": ");
}

/**
 * Validates a parsed sign file. Throws SpecError naming the face and the
 * field path for each problem. Never returns a partial result.
 */
export function parseSignFile(json: unknown): SignFile {
  const result = v.safeParse(signFileSchema, json);
  if (!result.success) {
    throw new SpecError(
      result.issues.map((issue) => describeIssue(json, issue)).join("; "),
    );
  }
  const seen = new Set<string>();
  for (const face of result.output.faces) {
    if (seen.has(face.id)) throw new SpecError(`${face.id}: duplicate face id`);
    seen.add(face.id);
    face.panels.forEach((panel, i) => {
      const [u0, v0, u1, v1] = panel.uv;
      if (!(u1 > u0 && v1 > v0)) {
        throw new SpecError(
          `${face.id}: panels[${i}].uv [${panel.uv.join(", ")}] has no area ` +
            "(need u0 < u1 and v0 < v1)",
        );
      }
    });
    if (face.newModel !== undefined) {
      for (const name of face.models) {
        if (name.length > MAX_MODEL_NAME) {
          throw new SpecError(
            `${face.id}: model name "${name}" is longer than ${MAX_MODEL_NAME} ` +
              "characters (a gta3.img entry holds 24 bytes with .dff)",
          );
        }
      }
    }
  }
  return result.output;
}

/** A gta3.img entry name is 24 bytes including ".dff", so a model name has 20. */
export const MAX_MODEL_NAME = 20;

/** TXDs that exist only in this mod: built whole, with every sign texture they need. */
export const WHOLE_TXDS = ["speedsigns", "nshoresigns"] as const;
