import { assertAlmostEquals, assertEquals } from "@std/assert";
import { quatFromHeading } from "./pose-math.ts";
import {
  carPathSegments,
  closestPointOnSegment,
  nearestCarPathSegment,
  type PlacedInstance,
} from "./car-paths.ts";
import { parseIdePaths } from "./parsers/ide-path.ts";
import type { CarPathGroup, CarPathNode } from "./types.ts";

const IDENTITY: [number, number, number, number] = [0, 0, 0, 1];

function node(over: Partial<CarPathNode>): CarPathNode {
  return {
    type: 0,
    next: -1,
    cross: false,
    pos: [0, 0, 0],
    width: 160,
    numLeft: 1,
    numRight: 1,
    ...over,
  };
}

/** A two-node road piece: node 0 at local -10 on X, node 1 at +10, linked both ways. */
function roadGroup(id = 1100): CarPathGroup {
  const nodes: CarPathNode[] = [
    node({ type: 2, next: 1, pos: [-10, 0, 0] }),
    node({ type: 2, next: 0, pos: [10, 0, 0] }),
  ];
  while (nodes.length < 12) nodes.push(node({}));
  return { id, modelName: "rd_test", sourceFile: "test.ide", nodes };
}

function inst(over: Partial<PlacedInstance>): PlacedInstance {
  return {
    key: "k1",
    id: 1100,
    name: "rd_test",
    pos: [100, 100, 0],
    rot: IDENTITY,
    scale: [1, 1, 1],
    ...over,
  };
}

const PATH_TEXT = `
# sample
objs
1100, rd_Corner1, txd, 1, 300
end
path
ped, 1100, rd_Corner1
	2, -1, 0, -40, 40, 2, 160, 1, 1
	2, 2, 0, -258, 107, 2, 160, 1, 1
	2, 3, 0, -197, 197, 2, 160, 1, 1
	2, -1, 0, -107, 258, 2, 160, 1, 1
	1, 3, 0, 0, 280, 2, 160, 1, 1
	1, 0, 0, -40, 0, 2, 160, 1, 1
	1, 1, 0, -280, 0, 2, 160, 1, 1
	1, 0, 0, 0, 40, 2, 160, 1, 1
	0, -1, 0, 0, 0, 0, 0, 120, -48
	0, -1, 0, 0, 0, 0, 0, -24, 18
	0, -1, 0, 0, 0, 0, 0, 0, 52
	0, -1, 0, 0, 0, 0, 0, 16, -42
car, 1100, rd_Corner1
	2, -1, 0, -61, 147, 0, 160, 1, 1
	2, 2, 0, -147, 61, 0, 160, 1, 1
	2, 0, 0, -113, 113, 0, 160, 1, 1
	1, 1, 0, -160, 0, 0, 160, 1, 1
	1, 0, 0, 0, 160, 0, 160, 1, 1
	0, -1, 0, 0, 0, 0, 0, 1, 1
	0, -1, 0, 0, 0, 0, 0, 1, 1
	0, -1, 0, 0, 0, 0, 0, 1, 1
	0, -1, 0, 0, 0, 0, 0, 120, -48
	0, -1, 0, 0, 0, 0, 0, -24, 18
	0, -1, 0, 0, 0, 0, 0, 0, 52
	0, -1, 0, 0, 0, 0, 0, 16, -42
end
`;

Deno.test("parseIdePaths keeps car groups only, 12 nodes, positions divided by 16", () => {
  const groups = parseIdePaths(PATH_TEXT, "test.ide");
  assertEquals(groups.length, 1);
  const g = groups[0];
  assertEquals(g.id, 1100);
  assertEquals(g.modelName, "rd_Corner1");
  assertEquals(g.nodes.length, 12);
  assertEquals(g.nodes[0].type, 2);
  assertEquals(g.nodes[0].next, -1);
  assertEquals(g.nodes[0].pos, [-61 / 16, 147 / 16, 0]);
  assertEquals(g.nodes[0].numLeft, 1);
  assertEquals(g.nodes[0].width, 10); // 160 / 16
  assertEquals(g.nodes[1].next, 2);
  assertEquals(g.nodes[8].type, 0);
  assertEquals(g.nodes[8].numLeft, 120);
  assertEquals(g.nodes[8].numRight, -48);
});

Deno.test("parseIdePaths returns nothing when there is no path section", () => {
  assertEquals(parseIdePaths("objs\n1, a, b, 1, 10\nend\n", "x.ide"), []);
});

Deno.test("placeCarPathNodes applies the instance position and stored heading", () => {
  // Stored heading 90 means the game turns the other way: local +X goes to -Y
  const segs = carPathSegments(
    roadGroup(),
    inst({ rot: quatFromHeading(90) }),
  );
  assertEquals(segs.length, 2);
  const [a, b] = segs[0];
  assertAlmostEquals(a[0], 100, 1e-6);
  assertAlmostEquals(a[1], 110, 1e-6);
  assertAlmostEquals(b[1], 90, 1e-6);
});

Deno.test("placeCarPathNodes uses identity for an unrotated instance", () => {
  const [[a, b]] = carPathSegments(roadGroup(), inst({})).slice(0, 1);
  assertAlmostEquals(a[0], 90, 1e-6);
  assertAlmostEquals(b[0], 110, 1e-6);
});

Deno.test("closestPointOnSegment clamps to the segment ends", () => {
  const mid = closestPointOnSegment([5, 3, 0], [0, 0, 0], [10, 0, 0]);
  assertAlmostEquals(mid.distance, 3, 1e-9);
  const end = closestPointOnSegment([14, 0, 0], [0, 0, 0], [10, 0, 0]);
  assertAlmostEquals(end.distance, 4, 1e-9);
  assertEquals(end.point, [10, 0, 0]);
});

Deno.test("nearestCarPathSegment finds the closest link within the cutoff", () => {
  const groups = new Map([[1100, roadGroup()]]);
  const hit = nearestCarPathSegment(
    [100, 104, 0],
    [inst({ key: "road-a" }), inst({ key: "road-b", pos: [400, 400, 0] })],
    groups,
    30,
  );
  assertEquals(hit?.instanceKey, "road-a");
  assertEquals(hit?.objectName, "rd_test");
  assertAlmostEquals(hit!.distance, 4, 1e-9);
  assertEquals(hit!.point, [100, 100, 0]);
});

Deno.test("nearestCarPathSegment stores nothing beyond the cutoff", () => {
  const groups = new Map([[1100, roadGroup()]]);
  const far = nearestCarPathSegment(
    [100, 140, 0],
    [inst({})],
    groups,
    30,
  );
  assertEquals(far, undefined);
});

Deno.test("nearestCarPathSegment ignores instances without a car group", () => {
  const hit = nearestCarPathSegment(
    [100, 100, 0],
    [inst({ id: 999 })],
    new Map([[1100, roadGroup()]]),
    30,
  );
  assertEquals(hit, undefined);
});

Deno.test("nearestCarPathSegment prunes by the scaled node reach, not the unscaled one", () => {
  // Nodes sit at +-10 local; the instance scale of 3 pushes them to +-30.
  // (160, 100) is 30 m from the scaled node at (130, 100) and 60 m from the centre.
  const groups = new Map([[1100, roadGroup()]]);
  const hit = nearestCarPathSegment(
    [160, 100, 0],
    [inst({ scale: [3, 3, 3] })],
    groups,
    30,
  );
  assertEquals(hit?.instanceKey, "k1");
  assertAlmostEquals(hit!.distance, 30, 1e-9);
});
