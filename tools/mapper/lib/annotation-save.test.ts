import {
  assertAlmostEquals,
  assertEquals,
  assertStrictEquals,
} from "@std/assert";
import { buildSaveBody } from "./annotation-save.ts";
import { ghostFromInstance } from "./ghosts.ts";
import type { IplInstance } from "./types.ts";

function inst(over: Partial<IplInstance>): IplInstance {
  return {
    key: "landne.ipl:1:500:speedsign40",
    id: 500,
    name: "speedsign40",
    pos: [10, 20, 3],
    scale: [1, 1, 1],
    rot: [0, 0, 0, 1],
    sourceFile: "landne/landne.ipl",
    district: "landne",
    txd: "",
    drawDist: 300,
    flags: 0,
    hasIde: true,
    hasDff: true,
    hasCol: false,
    hasTxd: false,
    colBodyBytes: null,
    colFile: null,
    isLod: false,
    lodTarget: null,
    ...over,
  };
}

const CAMERA = {
  pos: [1, 2, 3] as [number, number, number],
  target: [4, 5, 6] as [number, number, number],
};

function base(over: Partial<Parameters<typeof buildSaveBody>[0]> = {}) {
  return {
    form: { title: "Sign", note: "", category: "general" },
    sourceId: "repo",
    selected: [] as IplInstance[],
    primary: null,
    ghosts: [],
    missing: [],
    missingRelated: [],
    camera: CAMERA,
    editing: false,
    cameraTarget: [7, 8, 9] as [number, number, number],
    ...over,
  };
}

Deno.test("saving an edit with nothing selected keeps object fields and coords", () => {
  const body = buildSaveBody(base({ editing: true }));
  for (
    const key of [
      "instanceKey",
      "objectId",
      "objectName",
      "sourceFile",
      "coords",
    ]
  ) {
    assertStrictEquals(
      key in body,
      false,
      `${key} should be omitted so PUT keeps it`,
    );
  }
  assertEquals(body.changes, []);
  assertEquals(body.camera, CAMERA);
});

Deno.test("a new annotation with nothing selected is placed at the view target", () => {
  const body = buildSaveBody(base({ editing: false }));
  assertEquals(body.coords, [7, 8, 9]);
  assertStrictEquals("objectName" in body, false);
});

Deno.test("with a primary selection the object fields come from it", () => {
  const sign = inst({});
  const body = buildSaveBody(
    base({ selected: [sign], primary: sign, editing: true }),
  );
  assertEquals(body.instanceKey, sign.key);
  assertEquals(body.objectId, 500);
  assertEquals(body.objectName, "speedsign40");
  assertEquals(body.sourceFile, "landne/landne.ipl");
  assertEquals(body.coords, [10, 20, 3]);
  assertEquals(body.title, "Sign");
});

Deno.test("with ghosts the coords are the ghost centroid", () => {
  const a = ghostFromInstance(inst({ key: "a", pos: [0, 0, 0] }), "g1");
  const b = ghostFromInstance(inst({ key: "b", pos: [10, 0, 0] }), "g2");
  const body = buildSaveBody(base({ ghosts: [a, b], editing: true }));
  const coords = body.coords as number[];
  assertAlmostEquals(coords[0], 5, 1e-9);
  assertAlmostEquals(coords[1], 0, 1e-9);
});

Deno.test("an empty title falls back to the object name, or Map bookmark", () => {
  const sign = inst({});
  assertEquals(
    buildSaveBody(
      base({
        form: { title: " ", note: "", category: "general" },
        primary: sign,
        selected: [sign],
      }),
    ).title,
    "speedsign40 issue",
  );
  assertEquals(
    buildSaveBody(base({ form: { title: "", note: "", category: "general" } }))
      .title,
    "Map bookmark",
  );
});
