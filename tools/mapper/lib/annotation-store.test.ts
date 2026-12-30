import {
  assertEquals,
  assertNotEquals,
  assertRejects,
  assertStrictEquals,
} from "@std/assert";
import { join } from "@std/path";
import {
  type CarPathResolver,
  createAnnotation,
  deleteAnnotation,
  readAnnotationsFile,
  sanitizeChanges,
  updateAnnotation,
  writeAnnotationsFile,
} from "./annotation-store.ts";

const noLink: CarPathResolver = () => Promise.resolve(undefined);
const fixedLink: CarPathResolver = (_src, coords) =>
  Promise.resolve({
    objectName: "rd_Corner1",
    instanceKey: "k1",
    distance: 3.5,
    point: coords,
  });

async function withTempFile(
  fn: (path: string) => Promise<void>,
  initial?: unknown,
): Promise<void> {
  const dir = await Deno.makeTempDir();
  const path = join(dir, "annotations.json");
  try {
    if (initial !== undefined) {
      await Deno.writeTextFile(path, JSON.stringify(initial, null, 2));
    }
    await fn(path);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const LEGACY_ITEM: Record<string, unknown> = {
  id: "ann-old",
  title: "Old sign",
  coords: [10, 20, 30],
  camera: { pos: [1, 2, 3], target: [4, 5, 6] },
  sourceId: "repo",
  instanceKey: "data/maps/landne/landne.ipl:12:3:speedsign40",
  objectId: 3,
  objectName: "speedsign40",
  sourceFile: "landne/landne.ipl",
  splineId: "nshore-gen-03",
  category: "missing-col",
  status: "open",
  note: "old note",
  createdAt: "2026-12-01T00:00:00.000Z",
};

Deno.test("POST stores editable fields, links a car path and drops splineId", async () => {
  await withTempFile(async (path) => {
    const { item } = await createAnnotation(
      path,
      {
        title: "Nudge",
        coords: [1, 2, 3],
        camera: { pos: [0, 0, 1], target: [0, 0, 0] },
        objectName: "speedsign40",
        objectId: 7,
        instanceKey: "k9",
        sourceFile: "landne/landne.ipl",
        splineId: "gone",
        category: "general",
        changes: [{
          op: "move",
          instanceKey: "k9",
          objectId: 7,
          objectName: "speedsign40",
          from: { pos: [1, 2, 3], rot: [0, 0, 0, 1] },
          to: { pos: [1, 4, 3], rot: [0, 0, 0, 1] },
          headingDelta: 90,
        }],
        related: [{
          instanceKey: "k10",
          objectId: 8,
          objectName: "streetlight",
          pos: [5, 5, 5],
        }],
      },
      fixedLink,
      () => "2026-12-29T00:00:00.000Z",
    );
    assertEquals(item.category, "general");
    assertEquals(item.changes?.length, 1);
    assertEquals(item.related?.[0].objectName, "streetlight");
    assertEquals(item.carPath?.objectName, "rd_Corner1");
    assertStrictEquals("splineId" in item, false);
    const file = await readAnnotationsFile(path);
    assertEquals(file.items.length, 1);
  });
});

Deno.test("POST defaults category to general and creates a note without gestures", async () => {
  await withTempFile(async (path) => {
    const { item } = await createAnnotation(
      path,
      { title: "Just a note" },
      noLink,
    );
    assertEquals(item.category, "general");
    assertStrictEquals(item.changes, undefined);
    assertStrictEquals(item.carPath, undefined);
  });
});

Deno.test("old items load unchanged and keep a stored splineId", async () => {
  await withTempFile(async (path) => {
    const before = await readAnnotationsFile(path);
    assertEquals(before.items[0] as unknown, LEGACY_ITEM);
    // Status-only PUT must not drop fields or relink
    const res = await updateAnnotation(
      path,
      { id: "ann-old", status: "resolved" },
      fixedLink,
    );
    assertNotEquals(res, null);
    const item = res!.item;
    assertEquals(item.status, "resolved");
    assertEquals(item.coords, [10, 20, 30]);
    assertEquals(item.note, "old note");
    assertStrictEquals(item.carPath, undefined);
    assertEquals(
      (item as unknown as Record<string, unknown>).splineId,
      "nshore-gen-03",
    );
  }, { version: 1, items: [LEGACY_ITEM] });
});

Deno.test("PUT accepts every editable field and relinks when coords move", async () => {
  await withTempFile(async (path) => {
    const res = await updateAnnotation(
      path,
      {
        id: "ann-old",
        title: "Renamed",
        note: "new note",
        category: "col-limit",
        coords: [100, 200, 300],
        camera: { pos: [9, 9, 9], target: [8, 8, 8] },
        sourceId: "game",
        instanceKey: "k2",
        objectId: 4,
        objectName: "rd_Corner2",
        sourceFile: "landsw/landsw.ipl",
        changes: [{
          op: "remove",
          instanceKey: "k2",
          objectId: 4,
          objectName: "rd_Corner2",
        }],
        related: [],
      },
      fixedLink,
    );
    assertNotEquals(res, null);
    const item = res!.item;
    assertEquals(item.title, "Renamed");
    assertEquals(item.note, "new note");
    assertEquals(item.category, "col-limit");
    assertEquals(item.coords, [100, 200, 300]);
    assertEquals(item.camera, { pos: [9, 9, 9], target: [8, 8, 8] });
    assertEquals(item.sourceId, "game");
    assertEquals(item.instanceKey, "k2");
    assertEquals(item.objectId, 4);
    assertEquals(item.objectName, "rd_Corner2");
    assertEquals(item.sourceFile, "landsw/landsw.ipl");
    assertEquals(item.changes?.[0].op, "remove");
    assertEquals(item.related, []);
    assertEquals(item.carPath?.instanceKey, "k1");
  }, { version: 1, items: [LEGACY_ITEM] });
});

Deno.test("PUT returns null for an unknown id and leaves the file alone", async () => {
  await withTempFile(async (path) => {
    const res = await updateAnnotation(
      path,
      { id: "nope", title: "x" },
      noLink,
    );
    assertStrictEquals(res, null);
    const file = await readAnnotationsFile(path);
    assertEquals(file.items.length, 1);
    assertEquals(file.items[0].title, "Old sign");
  }, { version: 1, items: [LEGACY_ITEM] });
});

Deno.test("DELETE removes by id", async () => {
  await withTempFile(async (path) => {
    await writeAnnotationsFile(
      path,
      { version: 1, items: [LEGACY_ITEM] } as never,
    );
    const items = await deleteAnnotation(path, "ann-old");
    assertEquals(items.length, 0);
  });
});

Deno.test("sanitizeChanges drops malformed entries", () => {
  const out = sanitizeChanges([
    {
      op: "move",
      instanceKey: "a",
      objectId: 1,
      objectName: "x",
      from: {
        pos: [0, 0, 0],
        rot: [0, 0, 0, 1],
      },
      to: { pos: [1, 0, 0], rot: [0, 0, 0, 1] },
    },
    { op: "move", objectId: 1, objectName: "no key" }, // move needs instanceKey
    {
      op: "add",
      objectId: 2,
      objectName: "y",
      to: { pos: [NaN, 0, 0], rot: [0, 0, 0, 1] },
    },
    {
      op: "add",
      objectId: 2,
      objectName: "y",
      to: { pos: [1, 1, 1], rot: [0, 0, 0, 1] },
    },
    { op: "spin", instanceKey: "b", objectId: 1, objectName: "z" },
    null,
  ]);
  assertEquals(out?.length, 2);
  assertEquals(out?.[1].op, "add");
  assertEquals(sanitizeChanges("nope"), undefined);
});

Deno.test("sanitizeChanges rejects a move without a destination", () => {
  const out = sanitizeChanges([
    {
      op: "move",
      instanceKey: "a",
      objectId: 1,
      objectName: "x",
      from: { pos: [0, 0, 0], rot: [0, 0, 0, 1] },
    },
  ]);
  assertEquals(out, []);
});

Deno.test("a missing annotations file reads as empty, but a malformed one throws", async () => {
  await withTempFile(async (path) => {
    const empty = await readAnnotationsFile(path);
    assertEquals(empty.items, []);
    await Deno.writeTextFile(path, "{ not json");
    await assertRejects(() => readAnnotationsFile(path));
  });
});

Deno.test("an annotations file with no items array throws", async () => {
  await withTempFile(async (path) => {
    await Deno.writeTextFile(path, JSON.stringify({ version: 1 }));
    await assertRejects(() => readAnnotationsFile(path));
  });
});

Deno.test("writes are atomic: the file is replaced and no temp file is left behind", async () => {
  const dir = await Deno.makeTempDir();
  const path = join(dir, "annotations.json");
  try {
    await writeAnnotationsFile(path, {
      version: 1,
      items: [LEGACY_ITEM as never],
    });
    await writeAnnotationsFile(path, { version: 1, items: [] });
    const back = await readAnnotationsFile(path);
    assertEquals(back.items, []);
    const names = [];
    for await (const e of Deno.readDir(dir)) names.push(e.name);
    assertEquals(names, ["annotations.json"]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
