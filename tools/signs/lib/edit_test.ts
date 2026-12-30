import { assertEquals, assertThrows } from "@std/assert";
import { parseSignFile, type SignFace } from "../../../scripts/signs/spec.ts";
import {
  addElement,
  moveElement,
  newFace,
  nextFreeModelId,
  removeElement,
  replaceElement,
  replaceTextElements,
  TEMPLATES,
} from "./edit.ts";

function sampleFace(): SignFace {
  return {
    id: "sample_face",
    txds: ["nshoresigns"],
    texture: "sample_face",
    width: 256,
    height: 128,
    models: ["sample_face"],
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
          text: "Harwood",
          x: 1.0,
          y: 0.6,
          capHeight: 0.35,
          weight: "bold",
          align: "left",
          color: "white",
        },
        {
          type: "arrow",
          dir: "up",
          x: 3.0,
          y: 1.0,
          length: 0.35,
          color: "white",
        },
      ],
    }],
  };
}

Deno.test("moveElement snaps the anchor to 0.05 m", () => {
  const face = sampleFace();
  const out = moveElement(face, 0, 0, 0.12, 0.13);
  const el = out.panels[0].elements[0];
  if (el.type !== "text") throw new Error("expected text");
  assertEquals(el.x, 1.1);
  assertEquals(el.y, 0.75);
});

Deno.test("moveElement snaps to the panel centre within 0.08 m", () => {
  const face = sampleFace();
  // Start at x = 1.9 (panel centre x = 2); the raw target 1.97 is 0.03 m away.
  const near = replaceElement(face, 0, 0, {
    ...(face.panels[0].elements[0] as Extract<
      SignFace["panels"][0]["elements"][0],
      { type: "text" }
    >),
    x: 1.9,
  });
  const out = moveElement(near, 0, 0, 0.07, 0.45);
  const el = out.panels[0].elements[0];
  if (el.type !== "text") throw new Error("expected text");
  assertEquals(el.x, 2);
  // y raw target 1.05 is 0.05 m from the centre y = 1.
  assertEquals(el.y, 1);
});

Deno.test("moveElement does not snap to the centre when 0.08 m or more away", () => {
  const face = sampleFace();
  const out = moveElement(face, 0, 0, 0.0, 0.0);
  const el = out.panels[0].elements[0];
  if (el.type !== "text") throw new Error("expected text");
  assertEquals(el.x, 1.0);
  assertEquals(el.y, 0.6);
  const far = moveElement(face, 0, 0, 0.9, 0.0);
  const moved = far.panels[0].elements[0];
  if (moved.type !== "text") throw new Error("expected text");
  assertEquals(moved.x, 1.9);
});

Deno.test("moveElement does not mutate its input face", () => {
  const face = sampleFace();
  const before = structuredClone(face);
  const out = moveElement(face, 0, 1, 0.5, -0.3);
  assertEquals(face, before);
  assertEquals(out === face, false);
  assertEquals(out.panels[0] === face.panels[0], false);
  const arrow = out.panels[0].elements[1];
  if (arrow.type !== "arrow") throw new Error("expected arrow");
  assertEquals(arrow.x, 3.5);
  assertEquals(arrow.y, 0.7);
});

Deno.test("moveElement shifts every point of a line", () => {
  const face = sampleFace();
  face.panels[0].elements.push({
    type: "line",
    points: [[0.5, 0.5], [1.5, 0.5]],
    width: 0.05,
    color: "white",
  });
  const out = moveElement(face, 0, 2, 0.1, 0.1);
  const line = out.panels[0].elements[2];
  if (line.type !== "line") throw new Error("expected line");
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  assertEquals(near(line.points[0][0], 0.6), true);
  assertEquals(near(line.points[0][1], 0.6), true);
  assertEquals(near(line.points[1][0], 1.6), true);
  assertEquals(near(line.points[1][1], 0.6), true);
});

Deno.test("moveElement rejects a bad element index", () => {
  assertThrows(() => moveElement(sampleFace(), 0, 9, 0.1, 0.1), RangeError);
  assertThrows(() => moveElement(sampleFace(), 4, 0, 0.1, 0.1), RangeError);
});

Deno.test("newFace output passes parseSignFile for every template", () => {
  for (const template of TEMPLATES) {
    const face = newFace(template, "new_sign_1", 3182);
    parseSignFile({ version: 1, faces: [face] });
    assertEquals(face.newModel?.modelId, 3182);
    assertEquals(face.models, ["new_sign_1"]);
    assertEquals(face.texture, "new_sign_1");
  }
});

Deno.test("newFace guide-exit carries an exit and two panels", () => {
  const face = newFace("guide-exit", "new_exit", 3180);
  assertEquals(face.exit?.route, "I-87");
  assertEquals(face.panels.length, 2);
});

Deno.test("newFace rejects names the game cannot use", () => {
  assertThrows(() => newFace("guide", "Bad Id", 3180));
  assertThrows(() => newFace("guide", "x".repeat(25), 3180));
  assertThrows(() => newFace("guide", "ok_name", -1));
});

Deno.test("nextFreeModelId returns the lowest unused id from 3180", () => {
  assertEquals(nextFreeModelId(new Set([3180, 3181])), 3182);
  assertEquals(nextFreeModelId(new Set()), 3180);
  assertEquals(nextFreeModelId(new Set([3180, 3182])), 3181);
  assertEquals(nextFreeModelId(new Set([3179])), 3180);
});

Deno.test("addElement, replaceElement and removeElement edit one panel", () => {
  const face = sampleFace();
  const added = addElement(face, 0, {
    type: "shield",
    shield: { kind: "state", number: "9" },
    x: 0.5,
    y: 0.5,
    height: 0.4,
  });
  assertEquals(added.panels[0].elements.length, 3);
  assertEquals(face.panels[0].elements.length, 2);

  const removed = removeElement(added, 0, 0);
  assertEquals(removed.panels[0].elements.map((e) => e.type), [
    "arrow",
    "shield",
  ]);

  assertThrows(() => removeElement(face, 0, 5), RangeError);
});

Deno.test("replaceTextElements swaps text but keeps other elements", () => {
  const face = sampleFace();
  const out = replaceTextElements(face, 0, [{
    type: "text",
    text: "Staunton",
    x: 2,
    y: 1,
    capHeight: 0.3,
    weight: "semibold",
    align: "center",
    color: "white",
  }]);
  assertEquals(out.panels[0].elements.map((e) => e.type), ["arrow", "text"]);
  const text = out.panels[0].elements[1];
  if (text.type !== "text") throw new Error("expected text");
  assertEquals(text.text, "Staunton");
});

Deno.test("the regulatory template is a power-of-two texture", () => {
  const face = newFace("regulatory", "new_stop", 3180);
  assertEquals([face.width, face.height], [256, 256]);
});

Deno.test("a new sign name fits a gta3.img entry (20 characters)", () => {
  assertEquals(newFace("guide", "a".repeat(20), 3180).id.length, 20);
  assertThrows(
    () => newFace("guide", "a".repeat(21), 3180),
    Error,
    "20 characters",
  );
});
