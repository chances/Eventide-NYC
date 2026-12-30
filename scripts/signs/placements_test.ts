import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  applyPlacements,
  headingFromQuat,
  headingToIplQuat,
  parsePlacementFile,
  type Placement,
} from "./placements.ts";

const IPL = [
  "inst",
  "3196, speedsign50, 100.000, 200.000, 10.000, 1, 1, 1, 0, 0, 0, 1",
  "3196, speedsign50, 500.000, 500.000, 10.000, 1, 1, 1, 0, 0, 0, 1",
  "7, other, 1.000, 2.000, 3.000, 1, 1, 1, 0, 0, 0, 1",
  "end",
  "",
].join("\n");

const MOVE: Placement = {
  modelId: 3196,
  model: "speedsign50",
  ipl: "industnw/industNW.ipl",
  from: [100, 200, 10],
  pos: [150, 200, 10],
  heading: 90,
};

function linesWithId(text: string, id: number): string[] {
  return text.split("\n").filter((ln) => ln.startsWith(`${id},`));
}

Deno.test("headingToIplQuat(90) is a CCW quarter turn in the IPL convention", () => {
  const [x, y, z, w] = headingToIplQuat(90);
  assert(Math.abs(x) < 1e-6);
  assert(Math.abs(y) < 1e-6);
  assert(Math.abs(z - -0.707107) < 1e-6);
  assert(Math.abs(w - 0.707107) < 1e-6);
});

Deno.test("headingToIplQuat(0) is the identity quaternion", () => {
  assertEquals(headingToIplQuat(0).map((v) => Math.abs(v)), [0, 0, 0, 1]);
});

Deno.test("a moved line takes the new position and quaternion", () => {
  const out = applyPlacements(IPL, [MOVE]);
  assertEquals(linesWithId(out, 3196), [
    "3196, speedsign50, 150.000, 200.000, 10.000, 1, 1, 1, 0.000000, 0.000000, -0.707107, 0.707107",
    "3196, speedsign50, 500.000, 500.000, 10.000, 1, 1, 1, 0, 0, 0, 1",
  ]);
});

Deno.test("non-matching lines are left byte-for-byte untouched", () => {
  const out = applyPlacements(IPL, [MOVE]);
  assertEquals(linesWithId(out, 7), [
    "7, other, 1.000, 2.000, 3.000, 1, 1, 1, 0, 0, 0, 1",
  ]);
  assertEquals(
    linesWithId(out, 3196)[1],
    "3196, speedsign50, 500.000, 500.000, 10.000, 1, 1, 1, 0, 0, 0, 1",
  );
});

Deno.test("applying twice gives identical text", () => {
  const once = applyPlacements(IPL, [MOVE]);
  assertEquals(applyPlacements(once, [MOVE]), once);
});

Deno.test("a builder rerun that restores the original line moves it again", () => {
  const once = applyPlacements(IPL, [MOVE]);
  // The speed-sign builder strips and re-adds its own lines, giving back IPL.
  const rerun = applyPlacements(IPL, [MOVE]);
  assertEquals(rerun, once);
  assertEquals(
    linesWithId(rerun, 3196).filter((ln) => ln.includes("150.000")).length,
    1,
  );
});

Deno.test("from null appends the sign once", () => {
  const added: Placement = {
    modelId: 3500,
    model: "newsign",
    ipl: "industnw/industNW.ipl",
    from: null,
    pos: [10, 20, 30],
    heading: 0,
  };
  const once = applyPlacements(IPL, [added]);
  assertEquals(linesWithId(once, 3500), [
    "3500, newsign, 10.000, 20.000, 30.000, 1, 1, 1, 0.000000, 0.000000, 0.000000, 1.000000",
  ]);
  assertEquals(applyPlacements(once, [added]), once);
  // The new line sits inside the inst section, before "end".
  const endIdx = once.split("\n").indexOf("end");
  assert(
    once.split("\n").indexOf(
      "3500, newsign, 10.000, 20.000, 30.000, 1, 1, 1, 0.000000, 0.000000, 0.000000, 1.000000",
    ) < endIdx,
  );
});

Deno.test("a from with no matching line throws", () => {
  const missing: Placement = { ...MOVE, from: [0, 0, 0] };
  assertThrows(() => applyPlacements(IPL, [missing]), Error, "3196");
});

Deno.test("a line within 1 m of from matches; one 2 m away does not", () => {
  const near: Placement = { ...MOVE, from: [100.5, 200.5, 10] };
  const out = applyPlacements(IPL, [near]);
  assert(linesWithId(out, 3196)[0].includes("150.000"));
  const far: Placement = { ...MOVE, from: [102, 200, 10] };
  assertThrows(() => applyPlacements(IPL, [far]));
});

Deno.test("line endings are preserved", () => {
  const crlf = IPL.replace(/\n/g, "\r\n");
  const out = applyPlacements(crlf, [MOVE]);
  assertEquals(out.split("\r\n").length, crlf.split("\r\n").length);
  assert(!/[^\r]\n/.test(out));
});

Deno.test("parsePlacementFile accepts a valid file", () => {
  const file = parsePlacementFile({ version: 1, items: [MOVE] });
  assertEquals(file.items.length, 1);
  assertEquals(parsePlacementFile({ version: 1, items: [] }).items, []);
});

Deno.test("parsePlacementFile rejects bad values by name", () => {
  const bad = (patch: Record<string, unknown>) =>
    parsePlacementFile({ version: 1, items: [{ ...MOVE, ...patch }] });
  assertThrows(() => bad({ pos: [NaN, 0, 0] }), Error, "pos");
  assertThrows(() => bad({ heading: Infinity }), Error, "heading");
  assertThrows(() => bad({ from: [1, 2] }), Error, "from");
  assertThrows(() => bad({ model: "" }), Error, "model");
  assertThrows(() => bad({ modelId: 1.5 }), Error, "modelId");
  assertThrows(() => bad({ ipl: "industnw/industNW.txt" }), Error, "ipl");
  assertThrows(
    () => parsePlacementFile({ version: 2, items: [] }),
    Error,
    "version",
  );
  assertThrows(() => parsePlacementFile({ version: 1 }), Error, "items");
});

// ---------------------------------------------------------------------------
// Move history, stock rotation and removal. Each step runs applyPlacements on
// the text the previous step produced, as the builders do on each build, and
// also on the stock IPL, as a builder rerun does. Both must agree.

const STOCK = [
  "inst",
  "3196, speedsign50, 100.000, 200.000, 10.000, 1, 1, 1, 0, 0, 0, 1",
  "end",
  "",
].join("\n");

const F: [number, number, number] = [100, 200, 10];
const P1: [number, number, number] = [150, 200, 10];
const P2: [number, number, number] = [150, 260, 10];
const STOCK_LINE =
  "3196, speedsign50, 100.000, 200.000, 10.000, 1, 1, 1, 0, 0, 0, 1";

function stepsAgree(items: Placement[], text: string): string {
  const applied = applyPlacements(text, items);
  assertEquals(applyPlacements(STOCK, items), applied);
  assertEquals(applyPlacements(applied, items), applied);
  return applied;
}

Deno.test("second move: the line found at the first build moves again, no duplicate", () => {
  const first: Placement = {
    modelId: 3196,
    model: "speedsign50",
    ipl: "industnw/industNW.ipl",
    from: F,
    pos: P1,
    heading: 0,
    history: [],
  };
  const built1 = stepsAgree([first], STOCK);
  assertEquals(linesWithId(built1, 3196).length, 1);
  assert(linesWithId(built1, 3196)[0].includes("150.000, 200.000"));

  const second: Placement = { ...first, pos: P2, history: [P1] };
  const built2 = stepsAgree([second], built1);
  assertEquals(linesWithId(built2, 3196).length, 1);
  assert(linesWithId(built2, 3196)[0].includes("150.000, 260.000"));
});

Deno.test("reset after a second move restores the stock line and rotation", () => {
  const fromQuat: [number, number, number, number] = [0.05, 0, -0.7071, 0.7071];
  const heading = headingFromQuat(fromQuat);
  const moved: Placement = {
    modelId: 3196,
    model: "speedsign50",
    ipl: "industnw/industNW.ipl",
    from: F,
    pos: P2,
    heading: 0,
    fromQuat: undefined,
    history: [P1],
  };
  const built = stepsAgree([moved], STOCK);
  const reset: Placement = {
    ...moved,
    pos: F,
    heading,
    fromQuat,
    history: [P1, P2],
  };
  const restored = stepsAgree([reset], built);
  assertEquals(linesWithId(restored, 3196), [
    "3196, speedsign50, 100.000, 200.000, 10.000, 1, 1, 1, 0.050000, 0.000000, -0.707100, 0.707100",
  ]);
});

Deno.test("a stock sign that keeps its heading keeps its stock tilt when moved", () => {
  const fromQuat: [number, number, number, number] = [0.05, 0, -0.7071, 0.7071];
  const tilted = STOCK.replace(
    STOCK_LINE,
    "3196, speedsign50, 100.000, 200.000, 10.000, 1, 1, 1, 0.05, 0, -0.7071, 0.7071",
  );
  const item: Placement = {
    modelId: 3196,
    model: "speedsign50",
    ipl: "industnw/industNW.ipl",
    from: F,
    pos: P1,
    heading: headingFromQuat(fromQuat),
    fromQuat,
    history: [],
  };
  const out = stepsAgree([item], tilted);
  assertEquals(linesWithId(out, 3196), [
    "3196, speedsign50, 150.000, 200.000, 10.000, 1, 1, 1, 0.050000, 0.000000, -0.707100, 0.707100",
  ]);
  // A turned sign gets the heading's own quaternion, so the tilt is dropped.
  assertEquals(headingFromQuat(fromQuat), 90);
  const turned = stepsAgree([{ ...item, heading: 180 }], tilted);
  assertEquals(linesWithId(turned, 3196), [
    "3196, speedsign50, 150.000, 200.000, 10.000, 1, 1, 1, 0.000000, 0.000000, -1.000000, 0.000000",
  ]);
});

Deno.test("a new sign: placed, moved, removed, each build agreeing", () => {
  const N1: [number, number, number] = [10, 20, 30];
  const N2: [number, number, number] = [10, 50, 30];
  const placed: Placement = {
    modelId: 3500,
    model: "newsign",
    ipl: "industnw/industNW.ipl",
    from: null,
    pos: N1,
    heading: 0,
  };
  const built1 = stepsAgree([placed], STOCK);
  assertEquals(linesWithId(built1, 3500).length, 1);

  const moved: Placement = { ...placed, pos: N2, history: [N1] };
  const built2 = stepsAgree([moved], built1);
  assertEquals(linesWithId(built2, 3500).length, 1);
  assert(linesWithId(built2, 3500)[0].includes("10.000, 50.000"));

  const removed: Placement = { ...moved, removed: true };
  const built3 = stepsAgree([removed], built2);
  assertEquals(linesWithId(built3, 3500), []);
  assertEquals(built3, STOCK);
  assertEquals(applyPlacements(built3, [removed]), built3);
});

Deno.test("a removed new sign with no line in the IPL is a no-op", () => {
  const gone: Placement = {
    modelId: 3500,
    model: "newsign",
    ipl: "industnw/industNW.ipl",
    from: null,
    pos: [1, 2, 3],
    heading: 0,
    removed: true,
  };
  assertEquals(applyPlacements(STOCK, [gone]), STOCK);
});

Deno.test("removed is only allowed on a new sign", () => {
  const bad = {
    modelId: 3196,
    model: "speedsign50",
    ipl: "industnw/industNW.ipl",
    from: F,
    pos: P1,
    heading: 0,
    removed: true,
  };
  assertThrows(
    () => parsePlacementFile({ version: 1, items: [bad] }),
    Error,
    "removed",
  );
});

Deno.test("parsePlacementFile keeps history, fromQuat and removed", () => {
  const item = {
    modelId: 3196,
    model: "speedsign50",
    ipl: "industnw/industNW.ipl",
    from: F,
    pos: P2,
    heading: 0,
    history: [P1],
    fromQuat: [0, 0, 0, 1],
  };
  const parsed = parsePlacementFile({ version: 1, items: [item] }).items[0];
  assertEquals(parsed.history, [P1]);
  assertEquals(parsed.fromQuat, [0, 0, 0, 1]);
  assertThrows(
    () =>
      parsePlacementFile({
        version: 1,
        items: [{ ...item, history: [[NaN, 0, 0]] }],
      }),
    Error,
    "history",
  );
});
