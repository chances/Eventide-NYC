import { assert, assertEquals, assertThrows } from "@std/assert";
import type { SignFace } from "./spec.ts";
import { exitNumbers, milepoint, resolveFace, type Route } from "./routes.ts";

const I87: Route = {
  id: "I-87",
  shield: { kind: "interstate", number: "87" },
  points: [[0, 0], [10000, 0]],
};

function exitFace(id: string, x: number, y: number, route = "I-87"): SignFace {
  return {
    id,
    txds: ["t"],
    texture: id,
    width: 64,
    height: 32,
    models: ["m"],
    keepOutline: false,
    exit: { route, at: [x, y] },
    panels: [{
      uv: [0, 0, 1, 1],
      widthM: 1,
      heightM: 0.5,
      background: "green",
      border: "white",
      elements: [{
        type: "text",
        text: "EXIT {exit}",
        x: 0,
        y: -0.1,
        capHeight: 0.1,
        weight: "bold",
        align: "left",
        color: "white",
      }],
    }],
  };
}

Deno.test("exit number is the nearest mile", () => {
  const numbers = exitNumbers([I87], [exitFace("a", 4900, 0)]);
  assertEquals(numbers.get("a"), "3");
});

Deno.test("two exits in one mile get letters in route order", () => {
  const numbers = exitNumbers(
    [I87],
    [exitFace("b", 2000, 0), exitFace("a", 1500, 0)],
  );
  assertEquals(numbers.get("a"), "1A");
  assertEquals(numbers.get("b"), "1B");
});

Deno.test("two faces at one gantry share a number", () => {
  const numbers = exitNumbers(
    [I87],
    [exitFace("a", 1500, 0), exitFace("b", 1550, 0)],
  );
  assertEquals(numbers.get("a"), "1");
  assertEquals(numbers.get("b"), "1");
});

Deno.test("an exit more than 80 m from its route throws", () => {
  assertThrows(
    () => exitNumbers([I87], [exitFace("far", 500, 200)]),
    Error,
    "far",
  );
});

Deno.test("an exit on an unknown route throws", () => {
  assertThrows(
    () => exitNumbers([I87], [exitFace("lost", 500, 0, "I-99")]),
    Error,
    "lost",
  );
});

Deno.test("milepoint reports metres along the route and the offset", () => {
  const { meters, offset } = milepoint(I87, [3000, 30]);
  assertEquals(meters, 3000);
  assertEquals(offset, 30);
});

Deno.test("milepoint follows a bend in the route", () => {
  const bent: Route = {
    id: "bent",
    shield: { kind: "state", number: "1" },
    points: [[0, 0], [100, 0], [100, 100]],
  };
  const { meters, offset } = milepoint(bent, [102, 50]);
  assertEquals(meters, 150);
  assert(offset < 2.1);
});

Deno.test("resolveFace replaces {exit} with the face's number", () => {
  const face = exitFace("a", 4900, 0);
  const numbers = exitNumbers([I87], [face]);
  const out = resolveFace(face, numbers);
  const el = out.panels[0].elements[0];
  assert(el.type === "text");
  assertEquals(el.text, "EXIT 3");
  assertEquals(
    face.panels[0].elements[0].type === "text" &&
      face.panels[0].elements[0].text,
    "EXIT {exit}",
  );
});

Deno.test("resolveFace throws when {exit} has no number", () => {
  const face = exitFace("orphan", 4900, 0);
  assertThrows(() => resolveFace(face, new Map()), Error, "orphan");
});

Deno.test("resolveFace leaves faces without {exit} alone", () => {
  const face = exitFace("plain", 4900, 0);
  const plain: SignFace = {
    ...face,
    exit: undefined,
    panels: [{
      ...face.panels[0],
      elements: [{
        type: "text",
        text: "Portland",
        x: 0,
        y: 0,
        capHeight: 0.1,
        weight: "bold",
        align: "left",
        color: "white",
      }],
    }],
  };
  assertEquals(resolveFace(plain, new Map()), plain);
});

// Known mismatches, kept on purpose: the route follows the realistic road and
// the sign stays where the map puts it. See the Task 3 report.
// Empty: I-87 was extended up the Portland avenue and through the Shoreside
// spur so that rdsign14, rdsign19 and suburbansigns5 lie within 80 m.
const KNOWN_OFF_ROUTE = new Set<string>();

const SIGN_CHECKS: [string, string, number, number][] = [
  ["I-87", "rdsign02bk", 1023.47, -918.8],
  ["I-87", "rdsign14", 817.85, -510.79],
  ["I-87", "rdsign19", 835.71, -776.89],
  ["I-87", "sign2sub", -72.6, -658.3],
  ["I-87", "subsign1", -655.5, -438.2],
  ["I-87", "suburbansigns1", -966.5, -238.2],
  ["I-87", "suburbansigns7", -675.5, -421.3],
  ["I-87", "suburbansigns4", -855.1, 195.3],
  ["I-87", "suburbansigns6", -850.6, 371.4],
  ["I-87", "suburbansigns5", -718.0, 218.9],
  ["I-87", "nshore_signne", 882.0, 1246.0],
  ["I-287", "roadtun_entrance", 764.7, 174.6],
  ["I-287", "tunent3", -722.27, 47.43],
  ["I-287", "nshore_signnw", -236.0, 812.0],
  ["I-287", "nshore_sign18", -225.66, 753.17],
];

async function loadRoutesJson(): Promise<Route[]> {
  const url = new URL("../../src/signs/routes.json", import.meta.url);
  const data = JSON.parse(await Deno.readTextFile(url)) as {
    version: number;
    routes: Route[];
  };
  assertEquals(data.version, 1);
  return data.routes;
}

Deno.test("routes.json: unique ids and usable polylines", async () => {
  const routes = await loadRoutesJson();
  assertEquals(new Set(routes.map((r) => r.id)).size, routes.length);
  for (const r of routes) {
    if (r.shield.kind === "interstate") {
      assert(r.points.length >= 2, `${r.id} needs a polyline`);
    }
    for (const [x, y] of r.points) {
      assert(Number.isFinite(x) && Number.isFinite(y), `${r.id} NaN point`);
    }
  }
});

Deno.test("routes.json: listed sign positions lie within 80 m, except known mismatches", async () => {
  const routes = await loadRoutesJson();
  for (const [rid, name, x, y] of SIGN_CHECKS) {
    const route = routes.find((r) => r.id === rid);
    assert(route, `${rid} missing`);
    const { offset } = milepoint(route, [x, y]);
    const key = `${rid} ${name}`;
    if (KNOWN_OFF_ROUTE.has(key)) {
      assert(
        offset > 80,
        `${key} is listed as off-route but is ${offset.toFixed(1)} m away`,
      );
    } else {
      assert(offset <= 80, `${key} is ${offset.toFixed(1)} m from ${rid}`);
    }
  }
});
