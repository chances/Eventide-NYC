import { assert, assertEquals } from "@std/assert";
import { headingToIplQuat } from "../../../scripts/signs/placements.ts";
import {
  boxEdges,
  iplToWorldQuat,
  placeLocal,
  placeVerts,
  rotateQuat,
} from "./rotation.ts";

Deno.test("iplToWorldQuat negates the vector part of an IPL quaternion", () => {
  assertEquals(iplToWorldQuat([0.1, -0.2, 0.3, 0.9]), [-0.1, 0.2, -0.3, 0.9]);
});

Deno.test("iplToWorldQuat leaves the identity unchanged", () => {
  const q = iplToWorldQuat([0, 0, 0, 1]);
  assertEquals(q.map((v) => Math.abs(v)), [0, 0, 0, 1]);
  assertEquals(q[3], 1);
});

Deno.test("iplToWorldQuat turns a heading-90 IPL quaternion into a CCW 90 degree turn", () => {
  // headingToIplQuat(90) is a -90 degree IPL turn; the world turn is +90 about Z.
  const q = iplToWorldQuat(headingToIplQuat(90));
  const half = Math.PI / 4;
  assertEquals(Math.abs(q[2] - Math.sin(half)) < 1e-9, true);
  assertEquals(Math.abs(q[3] - Math.cos(half)) < 1e-9, true);
  assertEquals(Math.abs(q[0]) < 1e-9 && Math.abs(q[1]) < 1e-9, true);
});

Deno.test("rotateQuat turns (1,0,0) a quarter turn CCW about Z", () => {
  const h = Math.SQRT1_2;
  const [x, y, z] = rotateQuat([0, 0, h, h], [1, 0, 0]);
  assert(Math.abs(x) < 1e-9);
  assert(Math.abs(y - 1) < 1e-9);
  assert(Math.abs(z) < 1e-9);
});

Deno.test("placeLocal applies the world rotation of an IPL quaternion, then the position", () => {
  // Heading 90 IPL quaternion (as headingToIplQuat writes it): CCW quarter turn.
  const rot = [0, 0, -Math.SQRT1_2, Math.SQRT1_2];
  const [x, y, z] = placeLocal([1, 0, 0], [10, 0, 0], rot);
  assert(Math.abs(x - 10) < 1e-6);
  assert(Math.abs(y - 1) < 1e-6);
  assert(Math.abs(z) < 1e-6);
});

Deno.test("boxEdges gives the 12 edges of the box, rotated with the instance", () => {
  const min = [-1, -2, 0] as const;
  const max = [1, 2, 3] as const;
  const identity = [0, 0, 0, 1];
  const plain = boxEdges(min, max, [0, 0, 0], identity);
  assertEquals(plain.length, 12);
  const rot = [0, 0, -Math.SQRT1_2, Math.SQRT1_2];
  const turned = boxEdges(min, max, [0, 0, 0], rot);
  assertEquals(turned.length, 12);
  // The corner (min x, min y) turns to (2, -1): every endpoint is a rotated corner.
  const corners = turned.flat();
  const near = (p: number[], q: number[]) =>
    p.every((v, i) => Math.abs(v - q[i]) < 1e-6);
  assert(corners.some((p) => near(p, [2, -1, 0])));
  assert(corners.some((p) => near(p, [-2, 1, 3])));
});

Deno.test("placeVerts places every vertex of a flat xyz list", () => {
  const rot = [0, 0, -Math.SQRT1_2, Math.SQRT1_2];
  const out = placeVerts([1, 0, 0, 0, 2, 0], [10, 0, 0], rot);
  assertEquals(out.length, 6);
  assert(Math.abs(out[0] - 10) < 1e-6 && Math.abs(out[1] - 1) < 1e-6);
  assert(Math.abs(out[3] - 8) < 1e-6 && Math.abs(out[4]) < 1e-6);
});
