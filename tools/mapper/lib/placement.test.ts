import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  applyPlacements,
  headingToIplQuat,
  type Placement,
} from "../../../scripts/signs/placements.ts";
import {
  applyNudge,
  checkPlacementFile,
  colMinZ,
  facingBearing,
  findPlacement,
  groundZFromTriangles,
  headingFromQuat,
  normaliseHeading,
  nudgeForKey,
  overlayPlacements,
  resetPlacement,
  seatZ,
  type SignModel,
  signModelNames,
  toPlacement,
} from "./placement.ts";
import type { IplInstance } from "./types.ts";

function inst(over: Partial<IplInstance> = {}): IplInstance {
  return {
    key: "industnw/industNW.ipl:0:1395:rdsign18bk",
    id: 1395,
    name: "rdsign18bk",
    pos: [100, 200, 10],
    scale: [1, 1, 1],
    rot: [0, 0, 0, 1],
    sourceFile: "industnw/industNW.ipl",
    district: "industnw",
    txd: "rdsign18bk",
    drawDist: 300,
    flags: 0,
    hasIde: true,
    hasDff: true,
    hasCol: false,
    hasTxd: true,
    colBodyBytes: null,
    colFile: null,
    isLod: false,
    lodTarget: null,
    ...over,
  };
}

const SIGN: SignModel = {
  id: 1395,
  name: "rdsign18bk",
  txd: "rdsign18bk",
  drawDist: 300,
  flags: 0,
  minZ: 0,
};

Deno.test("toPlacement keeps the stock position as from on the first move", () => {
  const p = toPlacement(inst(), [101, 200, 10], 0, null, []);
  assertEquals(p.from, [100, 200, 10]);
  assertEquals(p.pos, [101, 200, 10]);
  assertEquals(p.modelId, 1395);
  assertEquals(p.model, "rdsign18bk");
  assertEquals(p.ipl, "industnw/industNW.ipl");
});

Deno.test("toPlacement keeps the first from on a second move", () => {
  const first = toPlacement(inst(), [101, 200, 10], 0, null, []);
  const moved = inst({ pos: [101, 200, 10] });
  const second = toPlacement(moved, [105, 204, 10], 45, first, []);
  assertEquals(second.from, [100, 200, 10]);
  assertEquals(second.pos, [105, 204, 10]);
  assertEquals(second.heading, 45);
});

Deno.test("toPlacement keeps from null for a new sign", () => {
  const added: Placement = {
    modelId: 1395,
    model: "rdsign18bk",
    ipl: "industnw/industNW.ipl",
    from: null,
    pos: [1, 2, 3],
    heading: 0,
  };
  const p = toPlacement(inst({ pos: [1, 2, 3] }), [4, 5, 3], 0, added, []);
  assertEquals(p.from, null);
  assertEquals(p.pos, [4, 5, 3]);
});

Deno.test("normaliseHeading wraps headings into 0..360", () => {
  assertEquals(normaliseHeading(-90), 270);
  assertEquals(normaliseHeading(370), 10);
  assertEquals(normaliseHeading(360), 0);
  assertEquals(normaliseHeading(-720), 0);
  assertEquals(normaliseHeading(-0), 0);
  assertEquals(toPlacement(inst(), [0, 0, 0], -5, null, []).heading, 355);
});

Deno.test("overlayPlacements shows a saved move on the stock instance", () => {
  const items: Placement[] = [{
    modelId: 1395,
    model: "rdsign18bk",
    ipl: "industnw/industNW.ipl",
    from: [100, 200, 10],
    pos: [110, 200, 10],
    heading: 90,
  }];
  const other = inst({ key: "other", pos: [500, 500, 10], id: 1395 });
  const out = overlayPlacements([inst(), other], items, [SIGN]);
  assertEquals(out.length, 2);
  assertEquals(out[0].key, "industnw/industNW.ipl:0:1395:rdsign18bk");
  assertEquals(out[0].pos, [110, 200, 10]);
  assertEquals(out[0].placedFrom, [100, 200, 10]);
  const q = out[0].rot;
  assertEquals(Math.abs(q[2] + Math.SQRT1_2) < 1e-9, true);
  assertEquals(Math.abs(q[3] - Math.SQRT1_2) < 1e-9, true);
  assertEquals(out[1].pos, [500, 500, 10]);
  assertEquals(out[1].placedFrom, undefined);
});

Deno.test("overlayPlacements does not change instances for an unknown file", () => {
  const items: Placement[] = [{
    modelId: 1395,
    model: "rdsign18bk",
    ipl: "landne/landne.ipl",
    from: [100, 200, 10],
    pos: [110, 200, 10],
    heading: 0,
  }];
  const out = overlayPlacements([inst()], items, [SIGN]);
  assertEquals(out[0].pos, [100, 200, 10]);
});

Deno.test("overlayPlacements adds a new sign as a synthetic instance", () => {
  const items: Placement[] = [{
    modelId: 1395,
    model: "rdsign18bk",
    ipl: "industnw/industNW.ipl",
    from: null,
    pos: [300, 300, 12],
    heading: 180,
  }];
  const out = overlayPlacements([inst()], items, [SIGN]);
  assertEquals(out.length, 2);
  const added = out[1];
  assertEquals(added.key, "placement:0");
  assertEquals(added.name, "rdsign18bk");
  assertEquals(added.id, 1395);
  assertEquals(added.pos, [300, 300, 12]);
  assertEquals(added.sourceFile, "industnw/industNW.ipl");
  assertEquals(added.district, "industnw");
  assertEquals(added.drawDist, 300);
});

Deno.test("overlayPlacements does not duplicate a new sign already in the IPL", () => {
  const items: Placement[] = [{
    modelId: 1395,
    model: "rdsign18bk",
    ipl: "industnw/industNW.ipl",
    from: null,
    pos: [100.4, 200, 10],
    heading: 0,
  }];
  const out = overlayPlacements([inst()], items, [SIGN]);
  assertEquals(out.length, 1);
  assertEquals(out[0].key, "industnw/industNW.ipl:0:1395:rdsign18bk");
});

Deno.test("overlayPlacements matches a moved line already written to the IPL", () => {
  const items: Placement[] = [{
    modelId: 1395,
    model: "rdsign18bk",
    ipl: "industnw/industNW.ipl",
    from: [100, 200, 10],
    pos: [110, 200, 10],
    heading: 0,
  }];
  const built = inst({ pos: [110, 200, 10] });
  const out = overlayPlacements([built], items, [SIGN]);
  assertEquals(out.length, 1);
  assertEquals(out[0].pos, [110, 200, 10]);
  assertEquals(out[0].placedFrom, [100, 200, 10]);
});

Deno.test("findPlacement finds the item for a moved or added instance", () => {
  const items: Placement[] = [
    {
      modelId: 1395,
      model: "rdsign18bk",
      ipl: "industnw/industNW.ipl",
      from: [100, 200, 10],
      pos: [110, 200, 10],
      heading: 0,
    },
    {
      modelId: 1395,
      model: "rdsign18bk",
      ipl: "industnw/industNW.ipl",
      from: null,
      pos: [300, 300, 12],
      heading: 0,
    },
  ];
  assertEquals(findPlacement(inst({ pos: [110, 200, 10] }), items), 0);
  assertEquals(findPlacement(inst({ pos: [100, 200, 10] }), items), 0);
  assertEquals(findPlacement(inst({ pos: [300, 300, 12] }), items), 1);
  assertEquals(findPlacement(inst({ pos: [900, 900, 0] }), items), -1);
});

Deno.test("checkPlacementFile accepts a valid sign placement", () => {
  const ide = new Map([[1395, "rdsign18bk"]]);
  const file = checkPlacementFile(
    {
      version: 1,
      items: [{
        modelId: 1395,
        model: "rdsign18bk",
        ipl: "industnw/industNW.ipl",
        from: [100, 200, 10],
        pos: [110, 200, 10],
        heading: -90,
      }],
    },
    ide,
    new Set(["rdsign18bk"]),
  );
  assertEquals(file.items[0].heading, 270);
});

Deno.test("checkPlacementFile rejects an unknown model id", () => {
  assertThrows(
    () =>
      checkPlacementFile(
        {
          version: 1,
          items: [{
            modelId: 9999,
            model: "rdsign18bk",
            ipl: "industnw/industNW.ipl",
            from: null,
            pos: [1, 2, 3],
            heading: 0,
          }],
        },
        new Map([[1395, "rdsign18bk"]]),
        new Set(["rdsign18bk"]),
      ),
    Error,
    "modelId 9999",
  );
});

Deno.test("checkPlacementFile rejects a name that does not match the id", () => {
  assertThrows(
    () =>
      checkPlacementFile(
        {
          version: 1,
          items: [{
            modelId: 1395,
            model: "rdsign19",
            ipl: "industnw/industNW.ipl",
            from: null,
            pos: [1, 2, 3],
            heading: 0,
          }],
        },
        new Map([[1395, "rdsign18bk"]]),
        new Set(["rdsign18bk", "rdsign19"]),
      ),
    Error,
    "does not match",
  );
});

Deno.test("checkPlacementFile rejects a model that is not a sign", () => {
  assertThrows(
    () =>
      checkPlacementFile(
        {
          version: 1,
          items: [{
            modelId: 1395,
            model: "rdsign18bk",
            ipl: "industnw/industNW.ipl",
            from: null,
            pos: [1, 2, 3],
            heading: 0,
          }],
        },
        new Map([[1395, "rdsign18bk"]]),
        new Set(),
      ),
    Error,
    "not a sign model",
  );
});

Deno.test("checkPlacementFile rejects a non-finite position, naming the field", () => {
  assertThrows(
    () =>
      checkPlacementFile(
        {
          version: 1,
          items: [{
            modelId: 1395,
            model: "rdsign18bk",
            ipl: "industnw/industNW.ipl",
            from: null,
            pos: [NaN, 2, 3],
            heading: 0,
          }],
        },
        new Map([[1395, "rdsign18bk"]]),
        new Set(["rdsign18bk"]),
      ),
    Error,
    "pos",
  );
});

Deno.test("signModelNames lists lowercase sign model names once, sorted", () => {
  const names = signModelNames({
    version: 1,
    faces: [
      { id: "a", models: ["RdSign18bk", "rdsign19"] },
      { id: "b", models: ["rdsign18bk"] },
      { id: "c", models: [] },
    ],
  });
  assertEquals(names, ["rdsign18bk", "rdsign19"]);
});

Deno.test("nudgeForKey maps arrows, page keys and brackets", () => {
  assertEquals(nudgeForKey("ArrowLeft"), { dx: -0.25, dy: 0, dz: 0, dh: 0 });
  assertEquals(nudgeForKey("ArrowUp"), { dx: 0, dy: 0.25, dz: 0, dh: 0 });
  assertEquals(nudgeForKey("PageDown"), { dx: 0, dy: 0, dz: -0.25, dh: 0 });
  assertEquals(nudgeForKey("]"), { dx: 0, dy: 0, dz: 0, dh: 5 });
  assertEquals(nudgeForKey("["), { dx: 0, dy: 0, dz: 0, dh: -5 });
  assertEquals(nudgeForKey("w"), null);
});

Deno.test("applyNudge moves the position and wraps the heading", () => {
  const out = applyNudge([1, 2, 3], 355, { dx: 0.25, dy: 0, dz: 0, dh: 5 });
  assertEquals(out.pos, [1.25, 2, 3]);
  assertEquals(out.heading, 0);
});

Deno.test("facingBearing reports the compass bearing the sign faces", () => {
  // Heading 0 faces south (-Y); the world turn is CCW, so 90 faces east.
  assertEquals(Math.round(facingBearing(0)), 180);
  assertEquals(Math.round(facingBearing(90)), 90);
  assertEquals(Math.round(facingBearing(270)), 270);
});

Deno.test("groundZFromTriangles returns the height of the triangle under a point", () => {
  // One flat triangle at z = 5 covering the origin area
  const flat = [-10, -10, 5, 10, -10, 5, 0, 10, 5];
  assertEquals(groundZFromTriangles(flat, [0, 0, 0], 0, 0), 5);
  assertEquals(groundZFromTriangles(flat, [0, 0, 0], 50, 50), null);
});

Deno.test("groundZFromTriangles interpolates a sloped triangle and offsets it", () => {
  // Height rises with x: z = x on the triangle
  const slope = [0, 0, 0, 10, 0, 10, 0, 10, 0];
  const z = groundZFromTriangles(slope, [0, 0, 2], 5, 2);
  assertEquals(z !== null && Math.abs(z - 7) < 1e-9, true);
});

Deno.test("groundZFromTriangles returns the highest hit", () => {
  const tris = [
    -10,
    -10,
    1,
    10,
    -10,
    1,
    0,
    10,
    1,
    -10,
    -10,
    4,
    10,
    -10,
    4,
    0,
    10,
    4,
  ];
  assertEquals(groundZFromTriangles(tris, [0, 0, 0], 0, 0), 4);
});

Deno.test("headingFromQuat reads back the heading that headingToIplQuat wrote", () => {
  for (const h of [0, 45, 90, 270, 359]) {
    const q = headingToIplQuat(h);
    assertEquals(Math.round(headingFromQuat(q)), h);
  }
  assertEquals(headingFromQuat([0, 0, 0, 1]), 0);
});

// ---------------------------------------------------------------------------
// Second moves, reset and removal, chained through the same functions the
// mapper calls, with applyPlacements standing in for each build.

const STOCK_IPL = [
  "inst",
  "3196, speedsign50, 100.000, 200.000, 10.000, 1, 1, 1, 0, 0, 0, 1",
  "end",
  "",
].join("\n");

const SPEED: SignModel = {
  id: 3196,
  name: "speedsign50",
  txd: "speedsigns",
  drawDist: 300,
  flags: 0,
  minZ: -1.56,
};

/** The instance for the first inst line with this id in an IPL text. */
function instFromText(text: string, id: number): IplInstance {
  const line = text.split("\n").find((ln) => ln.startsWith(`${id},`));
  if (line === undefined) throw new Error(`no line for ${id}`);
  const f = line.split(",").map((s) => s.trim());
  return inst({
    id,
    name: f[1],
    pos: [Number(f[2]), Number(f[3]), Number(f[4])],
    rot: [Number(f[8]), Number(f[9]), Number(f[10]), Number(f[11])],
    key: `k:${id}`,
  });
}

/** The instance the mapper shows for an IPL text, with saved placements overlaid. */
function shownAt(items: Placement[], built: string, id: number) {
  const base = instFromText(built, id);
  const [shown] = overlayPlacements([base], items, [SPEED]);
  return shown;
}

/** Every inst line of an IPL text as an instance: the built lines the mapper loads. */
function builtInstances(text: string): IplInstance[] {
  return text.split("\n").filter((ln) => /^\d+,/.test(ln)).map((ln) => {
    const f = ln.split(",").map((s) => s.trim());
    return inst({
      id: Number(f[0]),
      name: f[1],
      pos: [Number(f[2]), Number(f[3]), Number(f[4])],
      rot: [Number(f[8]), Number(f[9]), Number(f[10]), Number(f[11])],
      key: `k:${f[0]}:${f[2]}:${f[3]}`,
    });
  });
}

/** One mapper move of the sign with id `id` to `pos`, heading `heading`. */
function moveSign(
  items: Placement[],
  built: string,
  id: number,
  pos: [number, number, number],
  heading: number,
): Placement[] {
  const shown = shownAt(items, built, id);
  const idx = findPlacement(shown, items);
  const next = toPlacement(
    shown,
    pos,
    heading,
    idx >= 0 ? items[idx] : null,
    builtInstances(built),
  );
  const out = items.slice();
  if (idx >= 0) out[idx] = next;
  else out.push(next);
  return out;
}

/** A builder run: restore the stock IPL, then apply the placements. */
function build(stock: string, items: Placement[]): string {
  return applyPlacements(stock, items);
}

Deno.test("a second move pushes the old position and keeps from", () => {
  const first = toPlacement(inst(), [101, 200, 10], 0, null, []);
  assertEquals(first.history, []);
  assertEquals(first.fromQuat, [0, 0, 0, 1]);
  const second = toPlacement(
    inst({ pos: [101, 200, 10] }),
    [105, 204, 10],
    0,
    first,
    [inst({ pos: [101, 200, 10] })], // a build wrote the first position
  );
  assertEquals(second.from, [100, 200, 10]);
  assertEquals(second.history, [[101, 200, 10]]);
  assertEquals(second.fromQuat, [0, 0, 0, 1]);
});

Deno.test("a heading-only move does not add history", () => {
  const first = toPlacement(inst(), [101, 200, 10], 0, null, []);
  const turned = toPlacement(
    inst({ pos: [101, 200, 10] }),
    [101, 200, 10],
    90,
    first,
    [],
  );
  assertEquals(turned.history, []);
});

Deno.test("a move from a position no build wrote records no history", () => {
  const first = toPlacement(inst(), [101, 200, 10], 0, null, []);
  const second = toPlacement(
    inst({ pos: [101, 200, 10] }),
    [105, 204, 10],
    0,
    first,
    [inst({ pos: [150, 200, 10] })], // a built line elsewhere
  );
  assertEquals(second.history, []);
});

Deno.test("a drag that was never built does not take a neighbour's line", () => {
  const TWO = [
    "inst",
    "3196, speedsign50, 100.000, 200.000, 10.000, 1, 1, 1, 0, 0, 0, 1",
    "3196, speedsign50, 110.000, 200.000, 10.000, 1, 1, 1, 0, 0, 0, 1",
    "end",
    "",
  ].join("\n");
  const at = (pos: [number, number, number]) =>
    inst({ id: 3196, name: "speedsign50", pos, key: "a" });

  // Build 1: A (stock 100, 200) moves to (100, 210).
  let items: Placement[] = [
    toPlacement(
      at([100, 200, 10]),
      [100, 210, 10],
      0,
      null,
      builtInstances(TWO),
    ),
  ];
  let built = applyPlacements(TWO, items);
  assert(
    linesWithIdOf(built, 3196).some((ln) => ln.includes("100.000, 210.000")),
  );

  // Drag A next to B (110, 200) without a build, then on to (100, 220), and build.
  items = [
    toPlacement(
      at([100, 210, 10]),
      [110.5, 200, 10],
      0,
      items[0],
      builtInstances(built),
    ),
  ];
  items = [
    toPlacement(
      at([110.5, 200, 10]),
      [100, 220, 10],
      0,
      items[0],
      builtInstances(built),
    ),
  ];
  built = applyPlacements(built, items);
  const lines = linesWithIdOf(built, 3196);
  assertEquals(lines.length, 2);
  assert(lines.some((ln) => ln.includes("100.000, 220.000")), "A moved");
  assert(
    lines.some((ln) => ln.includes("110.000, 200.000")),
    "B kept its line",
  );
});

Deno.test("move, build, move, build, reset, build: one line each time", () => {
  let items: Placement[] = [];
  let built = build(STOCK_IPL, items);

  items = moveSign(items, built, 3196, [150, 200, 10], 0);
  built = build(STOCK_IPL, items);
  assertEquals(linesWithIdOf(built, 3196).length, 1);
  assert(linesWithIdOf(built, 3196)[0].includes("150.000, 200.000"));

  items = moveSign(items, built, 3196, [150, 260, 10], 0);
  built = build(STOCK_IPL, items);
  assertEquals(linesWithIdOf(built, 3196).length, 1);
  assert(linesWithIdOf(built, 3196)[0].includes("150.000, 260.000"));
  // A build on top of the built text, as a second deno task build does, agrees.
  assertEquals(applyPlacements(built, items), built);

  items = resetPlacement(
    items,
    shownAt(items, built, 3196),
    builtInstances(built),
  );
  built = build(STOCK_IPL, items);
  assertEquals(linesWithIdOf(built, 3196), [
    "3196, speedsign50, 100.000, 200.000, 10.000, 1, 1, 1, 0.000000, 0.000000, 0.000000, 1.000000",
  ]);
});

Deno.test("new sign: place, build, move, build, remove, build", () => {
  const placed: Placement = {
    modelId: 3500,
    model: "newsign",
    ipl: "industnw/industNW.ipl",
    from: null,
    pos: [10, 20, 30],
    heading: 0,
  };
  let items: Placement[] = [placed];
  let built = build(STOCK_IPL, items);
  assertEquals(linesWithIdOf(built, 3500).length, 1);

  items = moveSign(items, built, 3500, [10, 50, 30], 0);
  assertEquals(items[0].history, [[10, 20, 30]]);
  built = build(STOCK_IPL, items);
  assertEquals(linesWithIdOf(built, 3500).length, 1);
  assert(linesWithIdOf(built, 3500)[0].includes("10.000, 50.000"));

  items = resetPlacement(
    items,
    shownAt(items, built, 3500),
    builtInstances(built),
  );
  assertEquals(items[0].removed, true);
  built = build(STOCK_IPL, items);
  assertEquals(linesWithIdOf(built, 3500), []);
  assertEquals(built, STOCK_IPL);
});

Deno.test("resetPlacement on a stock sign keeps the item at from with its stock rotation", () => {
  const tilt: [number, number, number, number] = [0.05, 0, -0.7071, 0.7071];
  const stock = STOCK_IPL.replace(
    "1, 1, 1, 0, 0, 0, 1",
    "1, 1, 1, 0.05, 0, -0.7071, 0.7071",
  );
  let items = moveSign([], stock, 3196, [150, 200, 10], 0);
  items[0] = { ...items[0], fromQuat: tilt, heading: headingFromQuat(tilt) };
  const shown = shownAt(items, stock, 3196);
  items = resetPlacement(items, shown, [
    inst({ id: 3196, name: "speedsign50", pos: [150, 200, 10] }),
  ]);
  assertEquals(items.length, 1);
  assertEquals(items[0].pos, [100, 200, 10]);
  assertEquals(items[0].heading, headingFromQuat(tilt));
  assertEquals(items[0].fromQuat, tilt);
  assertEquals(items[0].history, [[150, 200, 10]]);
});

Deno.test("a removed sign is hidden and not chosen by findPlacement", () => {
  const removed: Placement = {
    modelId: 3500,
    model: "newsign",
    ipl: "industnw/industNW.ipl",
    from: null,
    pos: [10, 20, 30],
    heading: 0,
    removed: true,
  };
  const built = applyPlacements(STOCK_IPL, [{ ...removed, removed: false }]);
  const base = instFromText(built, 3500);
  assertEquals(overlayPlacements([base], [removed], [SPEED]), []);
  assertEquals(findPlacement(base, [removed]), -1);
});

Deno.test("overlay uses the stock quaternion while the heading is unchanged", () => {
  const tilt: [number, number, number, number] = [0.05, 0, -0.7071, 0.7071];
  const item: Placement = {
    modelId: 1395,
    model: "rdsign18bk",
    ipl: "industnw/industNW.ipl",
    from: [100, 200, 10],
    pos: [110, 200, 10],
    heading: headingFromQuat(tilt),
    fromQuat: tilt,
  };
  const [out] = overlayPlacements([inst({ pos: [110, 200, 10] })], [item], [
    SIGN,
  ]);
  assertEquals(out.rot, tilt);
});

Deno.test("colMinZ is the lowest vertex or box floor; null when empty", () => {
  assertEquals(colMinZ([0, 0, 1, 0, 0, -2.5], []), -2.5);
  assertEquals(colMinZ([], [{ min: [0, 0, -1.56] }]), -1.56);
  assertEquals(colMinZ([], []), null);
});

Deno.test("seatZ puts the lowest point of a sign on the ground", () => {
  assertEquals(seatZ(10, -2.5), 12.5);
});

function linesWithIdOf(text: string, id: number): string[] {
  return text.split("\n").filter((ln) => ln.startsWith(`${id},`));
}
