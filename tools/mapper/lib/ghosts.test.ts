import { assertAlmostEquals, assertEquals } from "@std/assert";
import {
  changesForSave,
  changesToGhosts,
  ensureGhostsForKeys,
  ghostFromInstance,
  ghostIsEdited,
  ghostsToChanges,
  relatedForSave,
  resetGhost,
  searchModelNames,
} from "./ghosts.ts";
import { matchInstance } from "./instance-match.ts";
import {
  quatFromHeading,
  rotatePoseAbout,
  translatePose,
} from "./pose-math.ts";
import type { AnnotationChange, IdeEntry, IplInstance } from "./types.ts";

const ID = [0, 0, 0, 1] as [number, number, number, number];

function inst(over: Partial<IplInstance>): IplInstance {
  return {
    key: "landne.ipl:1:500:speedsign40",
    id: 500,
    name: "speedsign40",
    pos: [10, 20, 3],
    scale: [1, 1, 1],
    rot: ID,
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

function counter(prefix = "g"): () => string {
  let n = 0;
  return () => `${prefix}${++n}`;
}

Deno.test("matchInstance uses the stored key when it still names the same object", () => {
  const a = inst({});
  const hit = matchInstance(
    {
      instanceKey: a.key,
      objectId: 500,
      objectName: "speedsign40",
      pos: [0, 0, 0],
    },
    [a],
  );
  assertEquals(hit?.via, "key");
});

Deno.test("matchInstance falls back to the nearest same-object instance by position", () => {
  const near = inst({ key: "k-new", pos: [10.4, 20, 3] });
  const far = inst({ key: "k-far", pos: [50, 50, 3] });
  const other = inst({
    key: "k-other",
    id: 501,
    name: "streetlight",
    pos: [10, 20, 3],
  });
  const hit = matchInstance(
    {
      instanceKey: "k-stale",
      objectId: 500,
      objectName: "speedsign40",
      pos: [10, 20, 3],
    },
    [other, far, near],
  );
  assertEquals(hit?.instance.key, "k-new");
  assertEquals(hit?.via, "position");
});

Deno.test("matchInstance returns null beyond the tolerance or for a different object", () => {
  const a = inst({ pos: [10, 20, 3] });
  assertEquals(
    matchInstance({
      objectId: 500,
      objectName: "speedsign40",
      pos: [13, 20, 3],
    }, [a]),
    null,
  );
  assertEquals(
    matchInstance({
      objectId: 999,
      objectName: "speedsign40",
      pos: [10, 20, 3],
    }, [a]),
    null,
  );
});

Deno.test("ghost move becomes a move change with a heading delta", () => {
  const g = ghostFromInstance(inst({}), "a");
  g.current = rotatePoseAbout(
    translatePose(g.current, [0, 4, 0]),
    [10, 20, 3],
    90,
  );
  const [change] = ghostsToChanges([g]);
  assertEquals(change.op, "move");
  assertEquals(change.instanceKey, "landne.ipl:1:500:speedsign40");
  assertEquals(change.from?.pos, [10, 20, 3]);
  assertAlmostEquals(change.headingDelta!, 90, 1e-6);
  // Moved +4 in Y, then turned 90 CCW about the origin: (0, 4) relative becomes (-4, 0)
  assertAlmostEquals(change.to!.pos[0], 6, 1e-6);
  assertAlmostEquals(change.to!.pos[1], 20, 1e-6);
});

Deno.test("an untouched existing ghost produces no change", () => {
  const g = ghostFromInstance(inst({}), "a");
  assertEquals(ghostIsEdited(g), false);
  assertEquals(ghostsToChanges([g]), []);
});

Deno.test("resetGhost restores the placed pose and clears removal", () => {
  const g = { ...ghostFromInstance(inst({}), "a"), removed: true };
  g.current = translatePose(g.current, [1, 1, 1]);
  const r = resetGhost(g);
  assertEquals(r.current.pos, [10, 20, 3]);
  assertEquals(r.removed, false);
});

Deno.test("removed existing ghost becomes a remove change with no to", () => {
  const g = { ...ghostFromInstance(inst({}), "a"), removed: true };
  const [change] = ghostsToChanges([g]);
  assertEquals(change.op, "remove");
  assertEquals(change.to, undefined);
  assertEquals(change.from?.pos, [10, 20, 3]);
});

Deno.test("added ghost becomes an add change with no from or instanceKey", () => {
  const add: AnnotationChange = {
    op: "add",
    objectId: 600,
    objectName: "streetlight",
    to: { pos: [1, 2, 3], rot: quatFromHeading(0) },
  };
  const { ghosts, missing } = changesToGhosts([add], [], counter());
  assertEquals(missing, []);
  const [out] = ghostsToChanges(ghosts);
  assertEquals(out.op, "add");
  assertEquals(out.from, undefined);
  assertEquals(out.instanceKey, undefined);
  assertEquals(out.to?.pos, [1, 2, 3]);
});

Deno.test("round trip keeps the edit and lists unmatched objects as missing", () => {
  const live = inst({});
  const saved: AnnotationChange[] = [
    {
      op: "move",
      instanceKey: "old-key",
      objectId: 500,
      objectName: "speedsign40",
      from: { pos: [10, 20, 3], rot: ID },
      to: { pos: [10, 25, 3], rot: ID },
      headingDelta: 0,
    },
    {
      op: "remove",
      instanceKey: "gone",
      objectId: 777,
      objectName: "nshore_gnd03",
      from: { pos: [900, 900, 9], rot: ID },
    },
  ];
  const restored = changesToGhosts(saved, [live], counter());
  assertEquals(restored.ghosts.length, 1);
  assertEquals(restored.ghosts[0].instanceKey, live.key);
  assertEquals(restored.missing.length, 1);
  assertEquals(restored.missing[0].objectName, "nshore_gnd03");

  const out = changesForSave(restored.ghosts, restored.missing);
  assertEquals(out.length, 2);
  assertEquals(out[0].op, "move");
  assertEquals(out[0].to?.pos, [10, 25, 3]);
  assertEquals(out[1].objectName, "nshore_gnd03");
});

Deno.test("related keeps selected objects with untouched ghosts and drops edited ones", () => {
  const a = inst({ key: "a" });
  const b = inst({ key: "b", id: 501, name: "streetlight", pos: [0, 0, 0] });
  const c = inst({ key: "c", id: 502, name: "tree", pos: [4, 4, 0] });
  const untouched = ghostFromInstance(a, "g1");
  const edited = {
    ...ghostFromInstance(c, "g2"),
    current: translatePose(ghostFromInstance(c, "unused").current, [1, 0, 0]),
  };
  const rel = relatedForSave([a, b, c], [untouched, edited]);
  assertEquals(rel.map((r) => r.instanceKey), ["a", "b"]);
  assertEquals(rel[1].pos, [0, 0, 0]);
});

Deno.test("ensureGhostsForKeys reuses existing ghosts and creates the rest", () => {
  const a = inst({ key: "a" });
  const b = inst({ key: "b", pos: [5, 5, 5] });
  const existing = ghostFromInstance(a, "g-a");
  const { ghosts, forKeys } = ensureGhostsForKeys(
    [existing],
    ["b", "a", "missing-key"],
    [a, b],
    counter("n"),
  );
  assertEquals(ghosts.length, 2);
  assertEquals(forKeys.map((g) => g.instanceKey), ["b", "a"]);
  assertEquals(forKeys[1], existing);
  assertEquals(forKeys[0].id, "n1");
});

Deno.test("searchModelNames ranks exact, prefix, then contains", () => {
  const entries: IdeEntry[] = [
    entry(1, "lamp_big"),
    entry(2, "lamp"),
    entry(3, "streetlamp"),
    entry(4, "lampost"),
    entry(5, "tree"),
  ];
  const names = searchModelNames(entries, "LAMP").map((m) => m.name);
  assertEquals(names, ["lamp", "lamp_big", "lampost", "streetlamp"]);
  assertEquals(searchModelNames(entries, "   "), []);
  assertEquals(searchModelNames(entries, "lamp", 2).length, 2);
});

function entry(id: number, name: string): IdeEntry {
  return {
    id,
    name,
    txd: "generic",
    meshCount: 1,
    drawDist: 100,
    flags: 0,
    sourceFile: "generic.ide",
    isTimed: false,
  };
}
