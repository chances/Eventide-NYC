import { assertAlmostEquals, assertEquals } from "@std/assert";
import {
  centroid,
  headingDeltaBetween,
  headingOf,
  pointsInRect,
  quatFromHeading,
  quatRotateVec,
  rotateGroupAbout,
  rotatePoseAbout,
  toGameRot,
  toIplRot,
  translatePose,
  turnRotation,
} from "./pose-math.ts";

function near(a: number[], b: number[], eps = 1e-6) {
  assertEquals(a.length, b.length);
  for (let i = 0; i < a.length; i++) assertAlmostEquals(a[i], b[i], eps);
}

Deno.test("quatRotateVec turns +X to +Y for a 90 degree heading", () => {
  near(quatRotateVec(quatFromHeading(90), [1, 0, 0]), [0, 1, 0]);
  near(quatRotateVec(quatFromHeading(180), [1, 0, 0]), [-1, 0, 0]);
});

Deno.test("headingOf reads back the game-frame heading a quaternion was built from", () => {
  for (const deg of [-170, -90, 0, 30, 90, 179]) {
    assertAlmostEquals(headingOf(quatFromHeading(deg)), deg, 1e-6);
  }
});

Deno.test("stored IPL quaternion is the conjugate of the game rotation", () => {
  // scripts/build-cedar-garage-door.ts: qz = -0.382683, qw = 0.92388 is +45 degrees
  near(toGameRot([0, 0, -0.382683, 0.92388]), [0, 0, 0.382683, 0.92388]);
  assertAlmostEquals(
    headingOf(toGameRot([0, 0, -0.382683, 0.92388])),
    45,
    1e-4,
  );
  const game = quatFromHeading(70);
  near(toIplRot(game), [0, 0, -game[2], game[3]]);
  near(toGameRot(toIplRot(game)), game);
});

Deno.test("headingDeltaBetween gives the counter-clockwise change", () => {
  const from = quatFromHeading(10);
  const to = quatFromHeading(100);
  assertAlmostEquals(headingDeltaBetween(from, to), 90, 1e-6);
  assertAlmostEquals(headingDeltaBetween(to, from), -90, 1e-6);
  // Wraps across the 180 degree seam
  assertAlmostEquals(
    headingDeltaBetween(quatFromHeading(170), quatFromHeading(-170)),
    20,
    1e-6,
  );
});

Deno.test("turnRotation adds the heading delta in the game frame", () => {
  const rot = quatFromHeading(45);
  const turned = turnRotation(rot, 30);
  assertAlmostEquals(headingOf(turned), 75, 1e-6);
  assertAlmostEquals(headingDeltaBetween(rot, turned), 30, 1e-6);
});

Deno.test("object at (10,0,0) group-rotated +90 goes to (0,10,0) and faces West", () => {
  // Heading 0 (North, +Y) in IPL encoding is the identity quaternion
  const placed = {
    pos: [10, 0, 0] as [number, number, number],
    rot: [0, 0, 0, 1] as [number, number, number, number],
  };
  const r = rotatePoseAbout(placed, [0, 0, 0], 90);
  near(r.pos, [0, 10, 0]);
  const facing = quatRotateVec(toGameRot(r.rot), [0, 1, 0]);
  near(facing, [-1, 0, 0]); // heading 90 = -X West (AGENTS.md)
  assertAlmostEquals(headingOf(toGameRot(r.rot)), 90, 1e-6);
});

Deno.test("rotateGroupAbout keeps the centroid and turns each object", () => {
  const poses = [
    {
      pos: [10, 0, 5] as [number, number, number],
      rot: [0, 0, 0, 1] as [number, number, number, number],
    },
    {
      pos: [-10, 0, 5] as [number, number, number],
      rot: [0, 0, 0, 1] as [number, number, number, number],
    },
  ];
  const rotated = rotateGroupAbout(poses, 90);
  near(centroid(rotated), centroid(poses));
  // (10,0) about the origin, rotated 90 CCW, lands on (0,10)
  near(rotated[0].pos, [0, 10, 5]);
  near(rotated[1].pos, [0, -10, 5]);
  assertAlmostEquals(headingOf(toGameRot(rotated[0].rot)), 90, 1e-6);
});

Deno.test("rotatePoseAbout keeps height offset from the centre", () => {
  const p = {
    pos: [4, 0, 9] as [number, number, number],
    rot: [0, 0, 0, 1] as [number, number, number, number],
  };
  const r = rotatePoseAbout(p, [0, 0, 1], 180);
  near(r.pos, [-4, 0, 9]);
});

Deno.test("translatePose shifts origin and keeps rotation", () => {
  const rot = quatFromHeading(15);
  const p = translatePose({ pos: [1, 2, 3], rot }, [1, -1, 0.5]);
  near(p.pos, [2, 1, 3.5]);
  assertEquals(p.rot, rot);
});

Deno.test("pointsInRect ignores corner order and excludes outside points", () => {
  const keys = pointsInRect(
    [
      { key: "a", x: 10, y: 10 },
      { key: "b", x: 50, y: 50 },
      { key: "c", x: 200, y: 10 },
    ],
    { x0: 60, y0: 60, x1: 0, y1: 0 },
  );
  assertEquals(keys, ["a", "b"]);
});
