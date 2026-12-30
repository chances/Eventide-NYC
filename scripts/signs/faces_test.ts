import {
  assert,
  assertAlmostEquals,
  assertEquals,
  assertThrows,
} from "@std/assert";
import { parseDff } from "../../tools/mapper/lib/parsers/dff.ts";
import type { DffMesh } from "../../tools/mapper/lib/types.ts";
import type { Panel, SignFace } from "./spec.ts";
import { analyzeFaces, needsReface } from "./faces.ts";
import {
  buildNewSignDff,
  buildQuadDff,
  type QuadSpec,
  refaceDff,
} from "./dff.ts";

function panel(
  uv: [number, number, number, number],
  background: Panel["background"] = "green",
): Panel {
  return {
    uv,
    widthM: 5 * (uv[2] - uv[0]),
    heightM: 2.5 * (uv[3] - uv[1]),
    background,
    border: "white",
    elements: [],
  };
}

function faceOf(
  texture: string,
  panels: Panel[],
  keepOutline = false,
): SignFace {
  return {
    id: texture,
    txds: [texture],
    texture,
    width: 256,
    height: 128,
    models: [texture],
    keepOutline,
    panels,
  };
}

/** A 5 x 2.5 m sign face, full texture, in the new-model layout. */
function plateFace(texture = "tabtest"): SignFace {
  return faceOf(texture, [{
    uv: [0, 0, 1, 1],
    widthM: 5,
    heightM: 2.5,
    background: "green",
    border: "white",
    elements: [],
  }]);
}

function parse(bytes: Uint8Array): DffMesh {
  const mesh = parseDff(bytes, "test", "test");
  assert(mesh !== null, "output must parse as a DFF");
  return mesh;
}

/** Positions of the triangles whose material is `name`, one [x,y,z] per corner. */
function trisWithMaterial(mesh: DffMesh, name: string): number[][][] {
  const out: number[][][] = [];
  const mat = mesh.materials.findIndex((m) => m.name.toLowerCase() === name);
  for (let t = 0; t < mesh.triMats.length; t++) {
    if (mesh.triMats[t] !== mat) continue;
    const corners: number[][] = [];
    for (let k = 0; k < 3; k++) {
      const vi = mesh.indices[t * 3 + k];
      corners.push([
        mesh.verts[vi * 3],
        mesh.verts[vi * 3 + 1],
        mesh.verts[vi * 3 + 2],
      ]);
    }
    out.push(corners);
  }
  return out;
}

Deno.test("analyzeFaces recovers size and uv mapping", () => {
  const mesh = parse(buildNewSignDff(plateFace()));
  const sets = analyzeFaces(mesh, ["tabtest"]);
  assertEquals(sets.length, 1);
  const set = sets[0];
  assertEquals(set.texture, "tabtest");
  assertAlmostEquals(set.widthM, 5, 0.01);
  assertAlmostEquals(set.heightM, 2.5, 0.01);
  assertEquals(set.uvBounds, [0, 0, 1, 1]);
  // v = 0 is the top edge, u = 0 the left edge as seen from the front.
  const topLeft = set.toModel(0, 0);
  assertAlmostEquals(topLeft[0], -2.5, 0.01);
  assertAlmostEquals(topLeft[2], 2.5, 0.01);
  const bottomRight = set.toModel(1, 1);
  assertAlmostEquals(bottomRight[0], 2.5, 0.01);
  assertAlmostEquals(bottomRight[2], 0, 0.01);
});

Deno.test("refaceDff moves a tab to the right edge", () => {
  const stock = buildNewSignDff(plateFace());
  const before = parse(stock);
  const tab = faceOf("tabtest", [panel([0.7, 0, 1, 0.2])]);
  const after = parse(refaceDff(stock, [tab]));

  const tabTris = trisWithMaterial(after, "tabtest");
  assertEquals(tabTris.length, 2);
  let maxX = -Infinity;
  for (const tri of tabTris) for (const c of tri) maxX = Math.max(maxX, c[0]);
  assertAlmostEquals(maxX, 2.5, 0.01);

  assertEquals(
    trisWithMaterial(after, "sign_post").length,
    trisWithMaterial(before, "sign_post").length,
  );
  assertEquals(
    trisWithMaterial(after, "signmetal").length,
    trisWithMaterial(before, "signmetal").length,
  );
});

Deno.test("refaceDff output has no degenerate triangles", () => {
  const stock = buildNewSignDff(plateFace());
  const out = parse(
    refaceDff(stock, [faceOf("tabtest", [panel([0.7, 0, 1, 0.2])])]),
  );
  assertEquals(out.degenerateCount, 0);
  assertEquals(out.nanCount, 0);
});

Deno.test("refaceDff keeps non-sign triangles in place with their colours", () => {
  const stock = buildNewSignDff(plateFace());
  const out = parse(
    refaceDff(stock, [faceOf("tabtest", [panel([0.2, 0.1, 0.8, 0.9])])]),
  );
  const posts = (mesh: DffMesh) => {
    const mat = mesh.materials.findIndex((m) =>
      m.name.toLowerCase() === "sign_post"
    );
    const keys: string[] = [];
    for (let t = 0; t < mesh.triMats.length; t++) {
      if (mesh.triMats[t] !== mat) continue;
      for (let k = 0; k < 3; k++) {
        const vi = mesh.indices[t * 3 + k];
        keys.push([
          mesh.verts[vi * 3],
          mesh.verts[vi * 3 + 1],
          mesh.verts[vi * 3 + 2],
          mesh.colors[vi * 4],
          mesh.colors[vi * 4 + 1],
          mesh.colors[vi * 4 + 2],
        ].join(","));
      }
    }
    return keys.sort();
  };
  assertEquals(posts(out), posts(parse(stock)));
});

Deno.test("refaceDff refuses a keepOutline face", () => {
  const stock = buildNewSignDff(plateFace());
  assertThrows(
    () => refaceDff(stock, [faceOf("tabtest", [panel([0, 0, 1, 1])], true)]),
    Error,
    "keepOutline",
  );
});

Deno.test("analyzeFaces throws when a vertex misses the affine map by more than 0.01 m", () => {
  const mesh = parse(buildNewSignDff(plateFace()));
  const bad: DffMesh = { ...mesh, verts: new Float32Array(mesh.verts) };
  // Lift one corner of the plate 0.05 m off its plane.
  const mat = bad.materials.findIndex((m) =>
    m.name.toLowerCase() === "tabtest"
  );
  const t = Array.from(bad.triMats).indexOf(mat);
  const vi = bad.indices[t * 3];
  bad.verts[vi * 3 + 1] += 0.05;
  assertThrows(() => analyzeFaces(bad, ["tabtest"]), Error, "affine");
});

Deno.test("analyzeFaces absorbs integer UV offsets and rounding noise", () => {
  // Stock sr_1 style: a full texture stored at u,v in [0.998, 2.001].
  const mesh = parse(buildNewSignDff(plateFace()));
  const shifted: DffMesh = { ...mesh, uvs: new Float32Array(mesh.uvs) };
  for (let i = 0; i < shifted.uvs.length; i++) {
    shifted.uvs[i] = shifted.uvs[i] + 1 + (i % 2 === 0 ? -0.002 : 0.001);
  }
  const sets = analyzeFaces(shifted, ["tabtest"]);
  assertEquals(sets.length, 1);
  assertEquals(sets[0].uvBounds, [0, 0, 1, 1]);
  assertAlmostEquals(sets[0].widthM, 5, 0.01);
});

Deno.test("needsReface: stock coverage fits, a tab past the edge does not", () => {
  const mesh = parse(buildNewSignDff(plateFace()));
  const sets = analyzeFaces(mesh, ["tabtest"]);
  assertEquals(needsReface(plateFace(), sets), false);
  assertEquals(
    needsReface(faceOf("tabtest", [panel([0.7, 0, 1.2, 0.2])]), sets),
    true,
  );
});

Deno.test("needsReface is false for keepOutline faces", () => {
  const mesh = parse(buildNewSignDff(plateFace()));
  const sets = analyzeFaces(mesh, ["tabtest"]);
  assertEquals(
    needsReface(faceOf("tabtest", [panel([0.7, 0, 1.2, 0.2])], true), sets),
    false,
  );
});

Deno.test("buildNewSignDff uses a blue back for blue panels and a green back otherwise", () => {
  const blue = faceOf("bluetest", [{ ...panel([0, 0, 1, 1], "blue") }]);
  const green = faceOf("greentest", [panel([0, 0, 1, 1], "green")]);
  const blueMesh = parse(buildNewSignDff(blue));
  const greenMesh = parse(buildNewSignDff(green));
  assert(
    blueMesh.materials.some((m) => m.name.toLowerCase() === "backblue_64"),
  );
  assert(
    greenMesh.materials.some((m) => m.name.toLowerCase() === "greenback_128"),
  );
});

Deno.test("refaceDff emits one quad per panel for a group of pieces sharing one map", () => {
  // A main panel and a centred tab are two stock pieces with one affine map.
  const stock = buildNewSignDff(faceOf("tabtest", [
    { ...panel([0, 0.2, 0.8, 1]) },
    { ...panel([0.35, 0, 0.65, 0.2]) },
  ]));
  assertEquals(trisWithMaterial(parse(stock), "tabtest").length, 4);

  // Move the tab to the right edge: one front quad and one back quad per panel.
  const moved = faceOf("tabtest", [
    panel([0, 0.2, 0.8, 1]),
    panel([0.8, 0, 1, 0.2]),
  ]);
  const after = parse(refaceDff(stock, [moved]));
  assertEquals(trisWithMaterial(after, "tabtest").length, 4);
  assertEquals(trisWithMaterial(after, "greenback_128").length, 4);

  let maxX = -Infinity;
  for (const tri of trisWithMaterial(after, "tabtest")) {
    for (const c of tri) maxX = Math.max(maxX, c[0]);
  }
  assertAlmostEquals(maxX, 2.5, 0.01);
  assertEquals(after.degenerateCount, 0);
  assertEquals(after.nanCount, 0);
});

type Map2 = (u: number, v: number) => [number, number, number];

/** Front corners of a stock piece region under its own map. */
function pieceCorners(map: Map2, r: [number, number, number, number]) {
  const [u0, v0, u1, v1] = r;
  return [
    { p: map(u0, v0), uv: [u0, v0] as [number, number] },
    { p: map(u1, v0), uv: [u1, v0] as [number, number] },
    { p: map(u1, v1), uv: [u1, v1] as [number, number] },
    { p: map(u0, v1), uv: [u0, v1] as [number, number] },
  ];
}

/** Mirrored back corners of the same region (u flipped, normal +Y). */
function pieceBackCorners(map: Map2, r: [number, number, number, number]) {
  const [u0, v0, u1, v1] = r;
  return [
    { p: map(u0, v0), uv: [u1, v0] as [number, number] },
    { p: map(u1, v0), uv: [u0, v0] as [number, number] },
    { p: map(u1, v1), uv: [u0, v1] as [number, number] },
    { p: map(u0, v1), uv: [u1, v1] as [number, number] },
  ];
}

// Main piece: 5.0 m per uv unit, top edge at z = 2.0. Tab: 4.4 m per uv unit,
// centred above the main piece and touching it at z = 2.0.
const MAIN_MAP: Map2 = (u, v) => [-2.5 + 5 * u, -0.03, 2.5 - 2.5 * v];
const TAB_MAP: Map2 = (u, v) => [-2.2 + 4.4 * u, -0.03, 2.88 - 4.4 * v];
const MAIN_UV: [number, number, number, number] = [0, 0.2, 1, 1];
const TAB_UV: [number, number, number, number] = [0.35, 0, 0.65, 0.2];

function twoPieceStock(extra: Map2 | null = null) {
  const quads: QuadSpec[] = [
    {
      material: "tabtest",
      corners: pieceCorners(MAIN_MAP, MAIN_UV),
      normal: [0, -1, 0],
    },
    {
      material: "tabtest",
      corners: pieceCorners(TAB_MAP, TAB_UV),
      normal: [0, -1, 0],
    },
    {
      material: "greenback_128",
      corners: pieceBackCorners(MAIN_MAP, MAIN_UV),
      normal: [0, 1, 0],
    },
    {
      material: "greenback_128",
      corners: pieceBackCorners(TAB_MAP, TAB_UV),
      normal: [0, 1, 0],
    },
  ];
  if (extra) {
    quads.push(
      {
        material: "tabtest",
        corners: pieceCorners(extra, MAIN_UV),
        normal: [0, -1, 0],
      },
      {
        material: "greenback_128",
        corners: pieceBackCorners(extra, MAIN_UV),
        normal: [0, 1, 0],
      },
    );
  }
  return buildQuadDff(quads, "tabtest");
}

Deno.test("a touching tab and panel with different scales form one cluster", () => {
  const stock = twoPieceStock();
  assertEquals(trisWithMaterial(parse(stock), "tabtest").length, 4);

  // Right-aligned tab above a full-width panel.
  const after = parse(refaceDff(stock, [faceOf("tabtest", [
    panel([0, 0.2, 1, 1]),
    panel([0.8, 0, 1, 0.2]),
  ])]));
  const front = trisWithMaterial(after, "tabtest");
  assertEquals(front.length, 4); // one quad per panel
  assertEquals(trisWithMaterial(after, "greenback_128").length, 4); // one back per panel

  const centroidZ = (tri: number[][]) =>
    (tri[0][2] + tri[1][2] + tri[2][2]) / 3;
  const maxX = (tris: number[][][]) =>
    Math.max(...tris.flatMap((t) => t.map((c) => c[0])));
  const tab = front.filter((t) => centroidZ(t) > 2.05);
  const panelTris = front.filter((t) => centroidZ(t) <= 2.05);
  assertEquals(tab.length, 2);
  assertEquals(panelTris.length, 2);
  assertAlmostEquals(maxX(tab), maxX(panelTris), 0.01);
  assertAlmostEquals(maxX(tab), 2.5, 0.01);
  assertEquals(after.degenerateCount, 0);
  assertEquals(after.nanCount, 0);
});

Deno.test("pieces with a gap over 0.15 m stay separate clusters", () => {
  const far: Map2 = (u, v) => [17.5 + 5 * u, -0.03, 2.5 - 2.5 * v];
  const stock = twoPieceStock(far);
  const after = parse(
    refaceDff(stock, [faceOf("tabtest", [panel([0, 0.2, 1, 1])])]),
  );
  // One panel per cluster: the touching main+tab cluster and the far piece.
  assertEquals(trisWithMaterial(after, "tabtest").length, 4);
  let maxX = -Infinity;
  for (const tri of trisWithMaterial(after, "tabtest")) {
    for (const c of tri) maxX = Math.max(maxX, c[0]);
  }
  assertAlmostEquals(maxX, 22.5, 0.01); // far map: 17.5 + 5 m
});

Deno.test("small detached plaques get no panels; only the main sign does", () => {
  const plaqueA: Map2 = (u, v) => [6 + 4.4 * u, -0.03, 2.0 - 4.4 * v];
  const plaqueB: Map2 = (u, v) => [-9 + 4.4 * u, -0.03, 2.0 - 4.4 * v];
  const plaqueUv: [number, number, number, number] = [0.25, 0, 0.75, 0.15];
  const stock = buildQuadDff([
    {
      material: "tabtest",
      corners: pieceCorners(MAIN_MAP, MAIN_UV),
      normal: [0, -1, 0],
    },
    {
      material: "greenback_128",
      corners: pieceBackCorners(MAIN_MAP, MAIN_UV),
      normal: [0, 1, 0],
    },
    {
      material: "tabtest",
      corners: pieceCorners(plaqueA, plaqueUv),
      normal: [0, -1, 0],
    },
    {
      material: "tabtest",
      corners: pieceCorners(plaqueB, plaqueUv),
      normal: [0, -1, 0],
    },
  ], "tabtest");
  const after = parse(
    refaceDff(stock, [faceOf("tabtest", [panel([0, 0.2, 1, 1])])]),
  );
  const front = trisWithMaterial(after, "tabtest");
  assertEquals(front.length, 2); // one quad for the main panel
  for (const tri of front) {
    const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3;
    assert(cx > -2.6 && cx < 2.6, `plaque triangle survived at x=${cx}`);
  }
  assertEquals(trisWithMaterial(after, "greenback_128").length, 2); // main back only
});

Deno.test("single-sided stock gets no back quad", () => {
  const stock = buildQuadDff([
    {
      material: "tabtest",
      corners: pieceCorners(MAIN_MAP, MAIN_UV),
      normal: [0, -1, 0],
    },
  ], "tabtest");
  const after = parse(
    refaceDff(stock, [faceOf("tabtest", [panel([0, 0.2, 1, 1])])]),
  );
  assertEquals(trisWithMaterial(after, "tabtest").length, 2);
  assertEquals(trisWithMaterial(after, "greenback_128").length, 0);
});

// Review fixes A: retired textures, stock back depth, stock prelit.

function shiftMap(map: Map2, dy: number): Map2 {
  return (u, v) => {
    const p = map(u, v);
    return [p[0], p[1] + dy, p[2]];
  };
}

const PLAQUE_MAP: Map2 = (u, v) => [-9 + 4.4 * u, -0.03, 2.0 - 4.4 * v];
const PLAQUE_UV: [number, number, number, number] = [0.25, 0, 0.75, 0.15];

Deno.test("a retired texture loses its triangles and back, and draws no panels", () => {
  // The plaque is a second stock piece, with its back 0.09 m behind it.
  const stock = buildQuadDff([
    {
      material: "tabtest",
      corners: pieceCorners(MAIN_MAP, MAIN_UV),
      normal: [0, -1, 0],
    },
    {
      material: "greenback_128",
      corners: pieceBackCorners(shiftMap(MAIN_MAP, 0.09), MAIN_UV),
      normal: [0, 1, 0],
    },
    {
      material: "plaquetest",
      corners: pieceCorners(PLAQUE_MAP, PLAQUE_UV),
      normal: [0, -1, 0],
    },
    {
      material: "greenback_128",
      corners: pieceBackCorners(shiftMap(PLAQUE_MAP, 0.09), PLAQUE_UV),
      normal: [0, 1, 0],
    },
  ], "tabtest");
  const after = parse(
    refaceDff(
      stock,
      [faceOf("tabtest", [panel([0, 0.2, 1, 1])])],
      [faceOf("plaquetest", [], true)],
    ),
  );
  assertEquals(trisWithMaterial(after, "plaquetest").length, 0);
  assertEquals(trisWithMaterial(after, "tabtest").length, 2);
  assertEquals(trisWithMaterial(after, "greenback_128").length, 2); // main back only
  assertEquals(after.nanCount, 0);
  assertEquals(after.degenerateCount, 0);
});

Deno.test("a rebuilt back quad sits at the stock back's depth", () => {
  const BACK_DEPTH = 0.09;
  const stock = buildQuadDff([
    {
      material: "tabtest",
      corners: pieceCorners(MAIN_MAP, MAIN_UV),
      normal: [0, -1, 0],
    },
    {
      material: "greenback_128",
      corners: pieceBackCorners(shiftMap(MAIN_MAP, BACK_DEPTH), MAIN_UV),
      normal: [0, 1, 0],
    },
  ], "tabtest");
  const after = parse(
    refaceDff(stock, [faceOf("tabtest", [panel([0, 0.2, 1, 1])])]),
  );
  const backs = trisWithMaterial(after, "greenback_128");
  assertEquals(backs.length, 2);
  for (const tri of backs) {
    for (const c of tri) {
      assertAlmostEquals(c[1], -0.03 + BACK_DEPTH, 0.005);
    }
  }
});

Deno.test("rebuilt faces take the stock piece's average prelit colour", () => {
  const stock = buildQuadDff([
    {
      material: "tabtest",
      corners: pieceCorners(MAIN_MAP, MAIN_UV),
      normal: [0, -1, 0],
      color: 0xff202020,
    },
  ], "tabtest");
  const after = parse(
    refaceDff(stock, [faceOf("tabtest", [panel([0, 0.2, 1, 1])])]),
  );
  const mat = after.materials.findIndex((m) =>
    m.name.toLowerCase() === "tabtest"
  );
  let corners = 0;
  for (let t = 0; t < after.triMats.length; t++) {
    if (after.triMats[t] !== mat) continue;
    for (let k = 0; k < 3; k++) {
      const vi = after.indices[t * 3 + k];
      corners++;
      assertEquals(
        [...after.colors.subarray(vi * 4, vi * 4 + 4)],
        [0x20, 0x20, 0x20, 0xff],
      );
    }
  }
  assertEquals(corners, 6);
});

// Review fix I2: deep stock backs, and opaque back windows on greenback_128.

/** Corners of a flat quad in the plane y = `y`, x in [x0, x1], z in [z0, z1]. */
function flatQuad(y: number, x0: number, z0: number, x1: number, z1: number) {
  return [
    {
      p: [x0, y, z0] as [number, number, number],
      uv: [0, 0] as [number, number],
    },
    {
      p: [x1, y, z0] as [number, number, number],
      uv: [1, 0] as [number, number],
    },
    {
      p: [x1, y, z1] as [number, number, number],
      uv: [1, 1] as [number, number],
    },
    {
      p: [x0, y, z1] as [number, number, number],
      uv: [0, 1] as [number, number],
    },
  ];
}

/** The main piece of twoPieceStock with its stock back `depth` m behind it. */
function stockWithBackAt(depth: number, extra: QuadSpec[] = []) {
  return buildQuadDff([
    {
      material: "tabtest",
      corners: pieceCorners(MAIN_MAP, MAIN_UV),
      normal: [0, -1, 0],
    },
    {
      material: "greenback_128",
      corners: pieceBackCorners(shiftMap(MAIN_MAP, depth), MAIN_UV),
      normal: [0, 1, 0],
    },
    ...extra,
  ], "tabtest");
}

// Opaque window of greenback_128 (pixels 3..124 x 19..107 of 128). A stub of the
// cut-out outline would miss the panel's lower corners.
const GREENBACK_WINDOW = {
  u0: 3 / 128,
  v0: 19 / 128,
  u1: 125 / 128,
  v1: 108 / 128,
};

/** Asserts every corner of the `name` triangles has its uv inside the window; returns the corner count. */
function assertUvsInWindow(mesh: DffMesh, name: string): number {
  const mat = mesh.materials.findIndex((m) => m.name.toLowerCase() === name);
  let seen = 0;
  for (let t = 0; t < mesh.triMats.length; t++) {
    if (mesh.triMats[t] !== mat) continue;
    for (let k = 0; k < 3; k++) {
      const vi = mesh.indices[t * 3 + k];
      const u = mesh.uvs[vi * 2];
      const v = mesh.uvs[vi * 2 + 1];
      seen++;
      const w = GREENBACK_WINDOW;
      assert(
        u >= w.u0 - 1e-5 && u <= w.u1 + 1e-5,
        `u ${u} outside the opaque window`,
      );
      assert(
        v >= w.v0 - 1e-5 && v <= w.v1 + 1e-5,
        `v ${v} outside the opaque window`,
      );
    }
  }
  return seen;
}

Deno.test("a stock back up to 0.7 m behind its front is rebuilt and removed", () => {
  const after = parse(
    refaceDff(stockWithBackAt(0.62), [
      faceOf("tabtest", [panel([0, 0.2, 1, 1])]),
    ]),
  );
  const backs = trisWithMaterial(after, "greenback_128");
  assertEquals(backs.length, 2); // the new back only; the stock back is gone
  for (const tri of backs) {
    for (const c of tri) assertAlmostEquals(c[1], -0.03 + 0.62, 0.005);
  }
  assertEquals(assertUvsInWindow(after, "greenback_128"), 6); // rebuilt uvs, not the stock ones
});

Deno.test("a back 0.9 m behind its front is not a back and stays", () => {
  const after = parse(
    refaceDff(stockWithBackAt(0.9), [
      faceOf("tabtest", [panel([0, 0.2, 1, 1])]),
    ]),
  );
  assertEquals(trisWithMaterial(after, "greenback_128").length, 2); // stock only, no new back
});

Deno.test("deep backs that leave the outline, and posts behind the sign, are kept", () => {
  const wall = flatQuad(-0.03 + 0.5, -4, -1, 4, 3); // wider and taller than the sign
  const post = flatQuad(-0.03 + 0.4, -0.05, -2, 0.05, 2); // runs below the sign's foot
  const stock = stockWithBackAt(0.62, [
    {
      material: "walltest",
      corners: wall.map((c) => ({ ...c, uv: c.uv })),
      normal: [0, 1, 0],
    },
    {
      material: "posttest",
      corners: post.map((c) => ({ ...c, uv: c.uv })),
      normal: [0, 1, 0],
    },
  ]);
  const after = parse(
    refaceDff(stock, [faceOf("tabtest", [panel([0, 0.2, 1, 1])])]),
  );
  assertEquals(trisWithMaterial(after, "walltest").length, 2);
  assertEquals(trisWithMaterial(after, "posttest").length, 2);
});

Deno.test("greenback_128 backs map into the opaque window of the texture", () => {
  const after = parse(
    refaceDff(stockWithBackAt(0.09), [
      faceOf("tabtest", [panel([0, 0.2, 1, 1])]),
    ]),
  );
  assertEquals(assertUvsInWindow(after, "greenback_128"), 6);
});

Deno.test("a deep back of a sign turned off the axes is rebuilt in the sign's own plane", () => {
  // suburbansigns4: the sign's plane normal is (0.91, 0.42, 0), so its back is a
  // translate along -normal that is outside the world-axis box of the front.
  const n = [0.91, 0.42, 0] as const;
  const len = Math.hypot(n[0], n[1]);
  const nu: [number, number, number] = [n[0] / len, n[1] / len, 0];
  const ax: [number, number, number] = [-nu[1], nu[0], 0]; // horizontal, along the plane
  const turned = (depth: number): Map2 => (u, v) => [
    -0.67 * 0 + (u - 0.5) * 5 * ax[0] + nu[0] * depth,
    (u - 0.5) * 5 * ax[1] + nu[1] * depth,
    2.5 - 2.5 * v,
  ];
  const front: Map2 = turned(0);
  const stock = buildQuadDff([
    {
      material: "tabtest",
      corners: pieceCorners(front, [0, 0, 1, 1]),
      normal: [nu[0], nu[1], 0],
    },
    {
      material: "greenback_128",
      corners: pieceBackCorners(turned(-0.28), [0, 0, 1, 1]),
      normal: [-nu[0], -nu[1], 0],
    },
  ], "tabtest");
  const after = parse(
    refaceDff(stock, [faceOf("tabtest", [panel([0, 0, 1, 1])])]),
  );
  assertEquals(assertUvsInWindow(after, "greenback_128"), 6); // the stock back is gone
});
