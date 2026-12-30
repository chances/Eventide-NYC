import { assertEquals, assertThrows } from "@std/assert";
import { parseSignFile, SpecError } from "./spec.ts";

// Loose on purpose: the tests mutate fields to bad values on purpose.
// deno-lint-ignore no-explicit-any
function validFace(): any {
  return {
    id: "welcome_portland",
    txds: ["rdsign18"],
    texture: "rdsign18bk",
    width: 256,
    height: 128,
    models: ["rdsign18"],
    keepOutline: false,
    panels: [{
      uv: [0, 0, 1, 1],
      widthM: 4,
      heightM: 2,
      background: "green",
      border: "white",
      elements: [
        {
          type: "text",
          text: "Welcome to",
          x: 2,
          y: 0.5,
          capHeight: 0.3,
          weight: "semibold",
          align: "center",
          color: "white",
        },
        {
          type: "arrow",
          dir: "left",
          x: 0.2,
          y: 1,
          length: 0.5,
          color: "white",
        },
        {
          type: "shield",
          shield: { kind: "state", number: "9" },
          x: 3.5,
          y: 1.5,
          height: 0.4,
        },
        { type: "line", points: [[0, 0], [1, 1]], width: 0.05, color: "white" },
      ],
    }],
  };
}

Deno.test("parseSignFile accepts a valid face", () => {
  assertEquals(
    parseSignFile({ version: 1, faces: [validFace()] }).faces.length,
    1,
  );
});

Deno.test("parseSignFile names the face and field on a NaN coordinate", () => {
  const f = validFace();
  (f.panels[0].elements[0] as { x: number }).x = NaN;
  assertThrows(
    () => parseSignFile({ version: 1, faces: [f] }),
    SpecError,
    `${f.id}: panels[0].elements[0].x`,
  );
});

Deno.test("parseSignFile rejects an unknown color", () => {
  const f = validFace();
  f.panels[0].background = "teal";
  assertThrows(
    () => parseSignFile({ version: 1, faces: [f] }),
    SpecError,
    "background",
  );
});

Deno.test("parseSignFile rejects duplicate face ids", () => {
  assertThrows(
    () => parseSignFile({ version: 1, faces: [validFace(), validFace()] }),
    SpecError,
    "duplicate",
  );
});

Deno.test("parseSignFile rejects uv outside 0..1", () => {
  const f = validFace();
  f.panels[0].uv = [0, 0, 1.2, 1];
  assertThrows(
    () => parseSignFile({ version: 1, faces: [f] }),
    SpecError,
    "uv",
  );
});

Deno.test("parseSignFile rejects an unknown element type", () => {
  const f = validFace();
  f.panels[0].elements[0].type = "hologram";
  assertThrows(
    () => parseSignFile({ version: 1, faces: [f] }),
    SpecError,
    `${f.id}: panels[0].elements[0]`,
  );
});

Deno.test("parseSignFile rejects a file that is not version 1", () => {
  assertThrows(
    () => parseSignFile({ version: 2, faces: [validFace()] }),
    SpecError,
    "version",
  );
});

Deno.test("parseSignFile accepts optional exit and newModel", () => {
  const f = validFace();
  f.exit = { route: "I-87", at: [1200, -400] };
  f.newModel = { modelId: 1234, postHeightM: 5.5 };
  const out = parseSignFile({ version: 1, faces: [f] });
  assertEquals(out.faces[0].exit, { route: "I-87", at: [1200, -400] });
  assertEquals(out.faces[0].newModel, { modelId: 1234, postHeightM: 5.5 });
});

Deno.test("parseSignFile rejects a panel uv that is reversed or has no area", () => {
  const reversed = validFace();
  reversed.panels[0].uv = [1, 0, 0, 1];
  assertThrows(
    () => parseSignFile({ version: 1, faces: [reversed] }),
    SpecError,
    "panels[0].uv",
  );
  const flat = validFace();
  flat.panels[0].uv = [0, 0.5, 1, 0.5];
  assertThrows(
    () => parseSignFile({ version: 1, faces: [flat] }),
    SpecError,
    "no area",
  );
});

Deno.test("parseSignFile rejects a new model name too long for a gta3.img entry", () => {
  const f = validFace();
  f.models = ["abcdefghijklmnopqrstu"]; // 21 characters: 21 + ".dff" > 24 bytes
  f.newModel = { modelId: 3180, postHeightM: 2.5 };
  assertThrows(
    () => parseSignFile({ version: 1, faces: [f] }),
    SpecError,
    "20 characters",
  );
  f.models = ["abcdefghijklmnopqrst"]; // 20 characters is the limit
  assertEquals(parseSignFile({ version: 1, faces: [f] }).faces.length, 1);
});
