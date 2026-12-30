import { assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import type {
  AnnotationChange,
  AnnotationItem,
} from "../tools/mapper/lib/types.ts";
import { applyAnnotations, applyChanges } from "./apply-annotations.ts";

const FILE = "landne/landne.ipl";
const SIGN = "3195, speedsign40, -901.8, 581.0, 78.48, 1, 1, 1, 0, 0, 1, 0";
const IPL = `inst\n${SIGN}\nend\ncull\nend\n`;

const A = { pos: [-901.8, 581, 78.48], rot: [0, 0, 1, 0] };
const B = { pos: [-900.5, 570, 76.25], rot: [0, 0, 0.99, -0.11] };
const C = { pos: [-899, 560, 76], rot: [0, 0, 0, 1] };

function change(
  op: AnnotationChange["op"],
  from?: typeof A,
  to?: typeof A,
): AnnotationChange {
  return {
    op,
    objectId: 3195,
    objectName: "speedsign40",
    sourceFile: FILE,
    instanceKey: op === "add" ? undefined : `${FILE}:99:3195:speedsign40`,
    from: from as AnnotationChange["from"],
    to: to as AnnotationChange["to"],
  };
}

function item(
  id: string,
  changes: AnnotationChange[],
  createdAt = "2026-01-01",
): AnnotationItem {
  return {
    id,
    title: id,
    coords: [0, 0, 0],
    camera: { pos: [0, 0, 0], target: [0, 0, 0] },
    sourceId: "repo",
    objectName: "speedsign40",
    category: "general",
    status: "open",
    note: "",
    createdAt,
    changes,
  };
}

function run(items: AnnotationItem[], text = IPL) {
  const maps = new Map([[FILE, text]]);
  const result = applyChanges(maps, items);
  return { ...result, text: maps.get(FILE)! };
}

Deno.test("move rewrites the placement, and a repeat run changes nothing", () => {
  const items = [item("m", [change("move", A, B)])];
  const first = run(items);
  assertStringIncludes(
    first.text,
    "3195, speedsign40, -900.5, 570, 76.25, 1, 1, 1, 0, 0, 0.99, -0.11",
  );
  assertEquals(first.done, ["m"]);
  const second = run(items, first.text);
  assertEquals(second.text, first.text);
  assertEquals(second.done, ["m"]);
  assertEquals(second.warnings, []);
});

Deno.test("add appends to inst once", () => {
  const items = [item("a", [change("add", undefined, B)])];
  const first = run(items);
  assertStringIncludes(first.text, `${SIGN}\n3195, speedsign40, -900.5`);
  assertEquals(run(items, first.text).text, first.text);
});

Deno.test("remove deletes the placement", () => {
  const items = [item("r", [change("remove", A)])];
  const first = run(items);
  assertEquals(first.text, "inst\nend\ncull\nend\n");
  assertEquals(first.done, ["r"]);
});

Deno.test("an unmatched move warns and stays open", () => {
  const result = run([item("x", [change("move", C, B)])]);
  assertEquals(result.text, IPL);
  assertEquals(result.done, []);
  assertEquals(result.warnings.length, 1);
});

Deno.test("chained moves apply oldest first and stay quiet on repeat", () => {
  const items = [
    item("new", [change("move", B, C)], "2026-02-01"),
    item("old", [change("move", A, B)], "2026-01-01"),
  ];
  const first = run(items);
  assertStringIncludes(first.text, "-899, 560, 76");
  const second = run(items, first.text);
  assertEquals(second.text, first.text);
  assertEquals(second.warnings, []);
});

Deno.test("an added object moved later is not added again", () => {
  const items = [
    item("add", [change("add", undefined, B)], "2026-01-01"),
    item("mv", [change("move", B, C)], "2026-02-01"),
  ];
  const first = run(items, "inst\nend\n");
  assertEquals(run(items, first.text).text, first.text);
});

Deno.test("non-repo and note-only annotations are ignored", () => {
  const other = { ...item("g", [change("move", A, B)]), sourceId: "game" };
  const result = run([other, item("note", [])]);
  assertEquals(result.text, IPL);
  assertEquals(result.done, []);
});

Deno.test("applyAnnotations seeds a missing IPL and resolves the annotation", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const gameMapsDir = join(dir, "game");
    const mapsDir = join(dir, "repo");
    await Deno.mkdir(join(gameMapsDir, "landne"), { recursive: true });
    await Deno.writeTextFile(join(gameMapsDir, FILE), IPL);
    const annotationsPath = join(dir, "annotations.json");
    await Deno.writeTextFile(
      annotationsPath,
      JSON.stringify({
        version: 1,
        items: [item("m", [change("move", A, B)])],
      }),
    );

    const result = await applyAnnotations({
      annotationsPath,
      mapsDir,
      gameMapsDir,
    });

    assertEquals(result.written, [FILE]);
    assertEquals(result.resolved, ["m"]);
    assertStringIncludes(
      await Deno.readTextFile(join(mapsDir, FILE)),
      "-900.5",
    );
    const saved = JSON.parse(await Deno.readTextFile(annotationsPath));
    assertEquals(saved.items[0].status, "resolved");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
