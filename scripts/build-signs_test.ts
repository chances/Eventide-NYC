import { join } from "@std/path";
import { applyIplPlacements, buildSigns } from "./build-signs.ts";
import { buildPlateColEntry, buildSignColEntry } from "./build-speed-signs.ts";
import {
  assert,
  assertAlmostEquals,
  assertEquals,
  assertThrows,
} from "@std/assert";
import { parseSignFile, type SignFile } from "./signs/spec.ts";
import { exitNumbers, resolveFace, type Route } from "./signs/routes.ts";
import { elementBounds, renderFace } from "./signs/render.ts";
import { loadFonts } from "./signs/text.ts";
import { buildRw33Txd } from "./build-menu-txd.ts";
import {
  extractTxdTexture,
  listTxdTextures,
} from "../tools/mapper/lib/parsers/txd.ts";
import { parseDff } from "../tools/mapper/lib/parsers/dff.ts";
import { buildQuadDff, type QuadSpec } from "./signs/dff.ts";
import type { SignFace } from "./signs/spec.ts";

const ROOT = new URL("../", import.meta.url);

async function loadSigns(): Promise<SignFile> {
  const text = await Deno.readTextFile(new URL("src/signs/signs.json", ROOT));
  return parseSignFile(JSON.parse(text));
}

async function loadRoutes(): Promise<Route[]> {
  const json = JSON.parse(
    await Deno.readTextFile(new URL("src/signs/routes.json", ROOT)),
  ) as { routes: Route[] };
  return json.routes;
}

async function loadTestFonts() {
  const read = async (name: string) => {
    const bytes = await Deno.readFile(new URL(`src/signs/fonts/${name}`, ROOT));
    return bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    );
  };
  return loadFonts(
    await read("Overpass-Bold.ttf"),
    await read("Overpass-SemiBold.ttf"),
  );
}

// Every "txd:texture" pair the sign project covers, from the Task 6 table.
const TABLE_TEXTURES = [
  "rdsign02bk:2",
  "rdsign02bk:1forw",
  "rdsign02bk:1left",
  "rdsign14:19and20",
  "rdsign19bk:19and20",
  "rdsign14:13left",
  "rdsign06:5and6",
  "rdsign15:5and6",
  "rdsign15:16and17",
  "rdsign17:16and17",
  "rdsign15:12and15",
  "rdsign18bk:18",
  "combridgesign:callahan",
  "comhospital:cr_1",
  "comseroadbits:cr_1",
  "comsigns:cr_1",
  "comsigns:cr_4",
  "comseroadbits:cr_3",
  "comsigns:cr_6",
  "comhospital:cr_7",
  "tunlentnew:cr_7",
  "comseroadbits:cr_14",
  "roadtunnelent:25",
  "localsignsub:suburban sign 7",
  "localsignsub:suburban sign 3",
  "localsignsub:suburban sign 2",
  "localsignsub:sr_6",
  "subsign1:sr_6",
  "subsign1:sr_5",
  "subsign1:sr_1",
  "tunlentnew:sr_1",
  "speedsigns:speed25_64",
  "speedsigns:speed35_64",
  "speedsigns:speed40_64",
  "speedsigns:speed50_64",
  "speedsigns:speed55_64",
  "speedsigns:speed70_64",
  "nshoresigns:sign_exit18",
  "nshoresigns:sign_asylum",
  "nshoresigns:sign_newark",
  "nshoresigns:sign_albany",
  // Review fix A: Porter Tunnel, Cochrane Dam and Pike Creek direction and welcome signs.
  "roadtunnel:tun_12",
  "roadtunnel:tun_34",
  "roadtunnel:tun_56",
  "dam:sr_2",
  "damfence:sr_2",
  "damissionfence:sr_2",
  "subind2:sr_3",
];

Deno.test("every face in signs.json renders with no overflow", async () => {
  const file = await loadSigns();
  const routes = await loadRoutes();
  const fonts = await loadTestFonts();
  const numbers = exitNumbers(routes, file.faces);
  const problems: string[] = [];
  for (const face of file.faces) {
    const { overflows } = renderFace(resolveFace(face, numbers), fonts);
    problems.push(...overflows);
  }
  assertEquals(problems, []);
});

Deno.test("every exit face lies within 80 m of its route", async () => {
  const file = await loadSigns();
  const routes = await loadRoutes();
  const numbers = exitNumbers(routes, file.faces);
  for (const face of file.faces) {
    if (face.exit !== undefined) assert(numbers.has(face.id), face.id);
  }
  // A face whose exit is far from its route is rejected by exitNumbers.
  const far: SignFile["faces"] = [
    {
      ...file.faces[0],
      exit: { route: "I-87", at: [0, 5000] },
    },
  ];
  assertThrows(() => exitNumbers(routes, far), Error, "limit 80 m");
});

Deno.test("signs.json covers every table texture", async () => {
  const file = await loadSigns();
  const have = new Set<string>();
  for (const face of file.faces) {
    for (const txd of face.txds) have.add(`${txd}:${face.texture}`);
  }
  assertEquals([...have].sort(), [...new Set(TABLE_TEXTURES)].sort());
});

// A texture whose two halves belong to two different models: each model keeps its
// stock geometry, so the face is keepOutline (never rebuilt) and each panel is one exact half.
Deno.test("split two-panel textures are keepOutline with exact half panels", async () => {
  const file = await loadSigns();
  for (
    const id of [
      "rdsign06-5and6",
      "rdsign15-16and17",
      "rdsign15-12and15",
      "roadtunnel-tun_12",
      "roadtunnel-tun_34",
      "roadtunnel-tun_56",
      "dam-sr_2",
      "subind2-sr_3",
    ]
  ) {
    const face = file.faces.find((f) => f.id === id);
    assert(face !== undefined, `${id} missing`);
    assertEquals(face.keepOutline, true, `${id} must keep stock geometry`);
    assertEquals(
      face.panels.map((p) => p.uv),
      [[0, 0, 1, 0.5], [0, 0.5, 1, 1]],
      `${id} panels must be the exact texture halves`,
    );
  }
});

Deno.test("placement overrides survive a builder rerun and are idempotent", async () => {
  const vanilla = [
    "inst",
    "3196, speedsign50, 100.000, 200.000, 10.000, 1, 1, 1, 0, 0, 0, 1",
    "3196, speedsign50, 500.000, 500.000, 10.000, 1, 1, 1, 0, 0, 0, 1",
    "end",
    "",
  ].join("\n");
  const repo = await Deno.makeTempDir({ prefix: "signs-repo-" });
  const gta3 = await Deno.makeTempDir({ prefix: "signs-gta3-" });
  try {
    await Deno.mkdir(join(repo, "src", "signs"), { recursive: true });
    await Deno.writeTextFile(
      join(repo, "src", "signs", "placements.json"),
      JSON.stringify({
        version: 1,
        items: [{
          modelId: 3196,
          model: "speedsign50",
          ipl: "industnw/industNW.ipl",
          from: [100, 200, 10],
          pos: [150, 200, 10],
          heading: 90,
        }],
      }),
    );
    await Deno.mkdir(join(gta3, "data", "maps", "industnw"), {
      recursive: true,
    });
    await Deno.writeTextFile(
      join(gta3, "data", "maps", "industnw", "industNW.ipl"),
      vanilla,
    );
    const repoIpl = join(repo, "data", "maps", "industnw", "industNW.ipl");

    // First build: copies the vanilla IPL from $GTA3 and applies the move.
    const first: string[] = [];
    await applyIplPlacements(repo, gta3, first);
    assertEquals(first, [repoIpl]);
    const moved = await Deno.readTextFile(repoIpl);
    assert(moved.includes("3196, speedsign50, 150.000, 200.000, 10.000"));

    // Second build with nothing new: no writes.
    const second: string[] = [];
    await applyIplPlacements(repo, gta3, second);
    assertEquals(second, []);

    // The speed-sign builder rewrites the IPL from its stock lines: the move is reapplied.
    await Deno.writeTextFile(repoIpl, vanilla);
    const third: string[] = [];
    await applyIplPlacements(repo, gta3, third);
    assertEquals(third, [repoIpl]);
    assertEquals(await Deno.readTextFile(repoIpl), moved);
  } finally {
    await Deno.remove(repo, { recursive: true });
    await Deno.remove(gta3, { recursive: true });
  }
});

Deno.test("an empty placements file touches no IPL", async () => {
  const repo = await Deno.makeTempDir({ prefix: "signs-repo-" });
  const gta3 = await Deno.makeTempDir({ prefix: "signs-gta3-" });
  try {
    await Deno.mkdir(join(repo, "src", "signs"), { recursive: true });
    await Deno.writeTextFile(
      join(repo, "src", "signs", "placements.json"),
      JSON.stringify({ version: 1, items: [] }),
    );
    const changed: string[] = [];
    await applyIplPlacements(repo, gta3, changed);
    assertEquals(changed, []);
    assertEquals(
      await Deno.stat(join(repo, "data")).then(() => true, () => false),
      false,
    );
  } finally {
    await Deno.remove(repo, { recursive: true });
    await Deno.remove(gta3, { recursive: true });
  }
});

// ---------------------------------------------------------------------------
// Review fixes: real-data checks on signs.json and hermetic builder fixtures.
// ---------------------------------------------------------------------------

Deno.test("the new welcome and tunnel faces are green with white borders", async () => {
  const file = await loadSigns();
  for (
    const id of [
      "roadtunnel-tun_12",
      "roadtunnel-tun_34",
      "roadtunnel-tun_56",
      "dam-sr_2",
      "subind2-sr_3",
    ]
  ) {
    const face = file.faces.find((f) => f.id === id);
    assert(face !== undefined, `${id} missing`);
    for (const p of face.panels) {
      assertEquals(p.background, "green", `${id} background`);
      assertEquals(p.border, "white", `${id} border`);
    }
  }
});

Deno.test("the 16and17 diagram lines stay clear of their labels", async () => {
  const file = await loadSigns();
  const fonts = await loadTestFonts();
  const face = file.faces.find((f) => f.id === "rdsign15-16and17");
  assert(face !== undefined);
  const diagram = face.panels[1];
  const lines = diagram.elements.filter((e) => e.type === "line");
  const texts = diagram.elements.filter((e) => e.type === "text");
  const GAP = 0.03;
  for (const line of lines) {
    const a = elementBounds(line, fonts);
    for (const text of texts) {
      const b = elementBounds(text, fonts);
      const clear = a[0] > b[2] + GAP || a[2] + GAP < b[0] ||
        a[1] > b[3] + GAP || a[3] + GAP < b[1];
      assert(
        clear,
        `line at ${JSON.stringify(line)} touches "${
          (text as { text: string }).text
        }"`,
      );
    }
  }
});

// Review fix N3: the stock top arrow served both Staunton and Portland rows. Each
// town row of the top panel needs its own arrow, in the same band under the text
// as the stock arrow, and no arrow may touch a legend.
Deno.test("tun_34 and tun_56 top panels give the Staunton row its own arrow", async () => {
  const file = await loadSigns();
  const fonts = await loadTestFonts();
  const cases: [string, string, string][] = [
    ["roadtunnel-tun_34", "up", "Staunton Island"],
    ["roadtunnel-tun_56", "right", "Staunton Island"],
  ];
  for (const [id, dir, town] of cases) {
    const face = file.faces.find((f) => f.id === id);
    assert(face !== undefined, `${id} missing`);
    const top = face.panels[0];
    const row = top.elements.find((e) => e.type === "text" && e.text === town);
    assert(row?.type === "text", `${id} has no ${town} row`);
    const arrows = top.elements.filter((
      e,
    ): e is Extract<typeof e, { type: "arrow" }> => e.type === "arrow");
    const own = arrows.filter((a) =>
      a.dir === dir && a.y <= row.y && row.y - a.y < 0.12
    );
    assertEquals(
      own.length,
      1,
      `${id}: ${town} row needs one ${dir} arrow below its text`,
    );
    const arrow = own[0];
    const stock = arrows.find((a) => a !== arrow && a.dir === dir);
    assert(stock !== undefined, `${id}: no stock ${dir} arrow to match`);
    assertAlmostEquals(arrow.length, stock.length, 1e-9);
    assert(
      arrow.x > 0 && arrow.x < top.widthM,
      `${id}: arrow x ${arrow.x} is off the panel`,
    );
    const legends = top.elements.filter((e) =>
      e.type === "text" || e.type === "shield"
    );
    const GAP = 0.03;
    const a = elementBounds(arrow, fonts);
    for (const other of legends) {
      const b = elementBounds(other, fonts);
      const clear = a[0] > b[2] + GAP || a[2] + GAP < b[0] ||
        a[1] > b[3] + GAP || a[3] + GAP < b[1];
      assert(
        clear,
        `${id}: arrow at (${arrow.x}, ${arrow.y}) touches ${other.type}`,
      );
    }
  }
});

Deno.test("speed numerals are at least 2.5 times the height of SPEED and LIMIT", async () => {
  const file = await loadSigns();
  const speeds = file.faces.filter((f) => f.id.startsWith("speed-"));
  assertEquals(speeds.length, 6);
  for (const face of speeds) {
    const els = face.panels[0].elements.filter((e) => e.type === "text");
    const word = els.find((e) => e.type === "text" && e.text === "SPEED");
    assert(word !== undefined, `${face.id}: SPEED missing`);
    const numerals = els.filter((e) =>
      e.type === "text" && /^\d+$/.test(e.text)
    );
    assertEquals(numerals.length, 1, `${face.id}: one numeral`);
    assert(
      numerals[0].capHeight >= 2.5 * word.capHeight,
      `${face.id}: numeral ${
        numerals[0].capHeight
      } m vs word ${word.capHeight} m`,
    );
  }
});

// A stock TXD fixture: one texture per name, solid gradients so bytes are distinct.
function fixtureRgba(w: number, h: number, seed: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    out[i * 4] = (i * 7 + seed) & 255;
    out[i * 4 + 1] = (i * 3 + seed * 5) & 255;
    out[i * 4 + 2] = (seed * 11) & 255;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** Packs entries into a gta3.dir / gta3.img pair in the layout Gta3ImgReader reads. */
function packImg(
  entries: Map<string, Uint8Array>,
): { dir: Uint8Array; img: Uint8Array } {
  const sectors = [...entries.values()].map((b) =>
    Math.max(1, Math.ceil(b.length / 2048))
  );
  const img = new Uint8Array(sectors.reduce((a, s) => a + s * 2048, 0));
  const dir = new Uint8Array(entries.size * 32);
  const dv = new DataView(dir.buffer);
  let sector = 0;
  let i = 0;
  for (const [name, bytes] of entries) {
    img.set(bytes, sector * 2048);
    dv.setUint32(i * 32, sector, true);
    dv.setUint32(i * 32 + 4, sectors[i], true);
    new TextEncoder().encodeInto(name, dir.subarray(i * 32 + 8, i * 32 + 32));
    sector += sectors[i];
    i++;
  }
  return { dir, img };
}

interface Fixture {
  repo: string;
  gta3: string;
  writeFaces(faces: unknown[]): Promise<void>;
  cleanup(): Promise<void>;
}

/** A repo with real fonts and a synthetic $GTA3 holding the given stock entries. */
async function makeFixture(
  stock: Map<string, Uint8Array>,
  faces: unknown[],
): Promise<Fixture> {
  const repo = await Deno.makeTempDir({ prefix: "signs-build-repo-" });
  const gta3 = await Deno.makeTempDir({ prefix: "signs-build-gta3-" });
  await Deno.writeTextFile(join(repo, ".env"), `GTA3=${gta3}\n`);
  await Deno.mkdir(join(repo, "src", "signs", "fonts"), { recursive: true });
  for (const f of ["Overpass-Bold.ttf", "Overpass-SemiBold.ttf"]) {
    await Deno.copyFile(
      new URL(`src/signs/fonts/${f}`, ROOT),
      join(repo, "src", "signs", "fonts", f),
    );
  }
  await Deno.writeTextFile(
    join(repo, "src", "signs", "routes.json"),
    JSON.stringify({ version: 1, routes: [] }),
  );
  await Deno.writeTextFile(
    join(repo, "src", "signs", "placements.json"),
    JSON.stringify({ version: 1, items: [] }),
  );
  const { dir, img } = packImg(stock);
  await Deno.mkdir(join(gta3, "models"), { recursive: true });
  await Deno.writeFile(join(gta3, "models", "gta3.dir"), dir);
  await Deno.writeFile(join(gta3, "models", "gta3.img"), img);
  await Deno.mkdir(join(gta3, "data", "maps"), { recursive: true });
  await Deno.writeTextFile(
    join(gta3, "data", "maps", "generic.IDE"),
    "objs\n\nend\n",
  );
  await Deno.mkdir(join(gta3, "models", "coll"), { recursive: true });
  await Deno.writeFile(
    join(gta3, "models", "coll", "generic.col"),
    new Uint8Array(0),
  );
  const writeFaces = (list: unknown[]) =>
    Deno.writeTextFile(
      join(repo, "src", "signs", "signs.json"),
      JSON.stringify({ version: 1, faces: list }),
    );
  await writeFaces(faces);
  return {
    repo,
    gta3,
    writeFaces,
    cleanup: async () => {
      await Deno.remove(repo, { recursive: true });
      await Deno.remove(gta3, { recursive: true });
    },
  };
}

function panelOf(
  uv: [number, number, number, number],
  text: string,
  widthM = 4,
  heightM = 2,
) {
  return {
    uv,
    widthM,
    heightM,
    background: "green",
    border: "white",
    elements: [{
      type: "text",
      text,
      x: widthM / 2,
      y: heightM / 2,
      capHeight: 0.3,
      weight: "bold",
      align: "center",
      color: "white",
    }],
  };
}

const TWO_HALVES = (_tex: string, a: string, b: string) => [
  panelOf([0, 0, 1, 0.5], a),
  panelOf([0, 0.5, 1, 1], b),
];

Deno.test("a second build rewrites no TXD, and every copy of a face texture is replaced", async () => {
  const rgbaA = fixtureRgba(64, 64, 1);
  const rgbaB = fixtureRgba(64, 64, 2);
  const stock = new Map<string, Uint8Array>([
    [
      "tsa.txd",
      buildRw33Txd([
        { name: "sgn", width: 64, height: 64, rgba: rgbaA, opaque: true },
        { name: "keep", width: 64, height: 64, rgba: rgbaB, opaque: true },
      ]),
    ],
    [
      "tsb.txd",
      buildRw33Txd([
        { name: "sgn", width: 64, height: 64, rgba: rgbaB, opaque: true },
        { name: "keep2", width: 64, height: 64, rgba: rgbaA, opaque: true },
      ]),
    ],
  ]);
  const face = {
    id: "sgn-face",
    txds: ["tsa", "tsb"],
    texture: "sgn",
    width: 256,
    height: 256,
    models: [],
    keepOutline: true,
    panels: TWO_HALVES("sgn", "Welcome To", "Cedar Grove"),
  };
  const fx = await makeFixture(stock, [face]);
  try {
    const first = await buildSigns(fx.repo);
    const txdPaths = first.changed.filter((p) => p.endsWith(".txd"));
    assertEquals(txdPaths.length, 2);

    const outDir = join(fx.repo, "data", "models", "gta3.img");
    const before = new Map<string, Uint8Array>();
    for (const t of ["tsa", "tsb"]) {
      before.set(t, await Deno.readFile(join(outDir, `${t}.txd`)));
    }

    const second = await buildSigns(fx.repo);
    assertEquals(second.changed, []);
    for (const t of ["tsa", "tsb"]) {
      assertEquals(
        await Deno.readFile(join(outDir, `${t}.txd`)),
        before.get(t)!,
      );
    }

    const fonts = await loadTestFonts();
    const expected = renderFace(face as unknown as SignFace, fonts).rgba;
    for (const t of ["tsa", "tsb"]) {
      const bytes = await Deno.readFile(join(outDir, `${t}.txd`));
      const sgn = extractTxdTexture(bytes, "sgn");
      assert(sgn !== null, `${t}: sgn missing`);
      assertEquals(sgn.rgba, expected, `${t}: sgn is the rendered face`);
    }
    const tsaOut = await Deno.readFile(join(outDir, "tsa.txd"));
    assertEquals(extractTxdTexture(tsaOut, "keep")!.rgba, rgbaB);
    const tsbOut = await Deno.readFile(join(outDir, "tsb.txd"));
    assertEquals(extractTxdTexture(tsbOut, "keep2")!.rgba, rgbaA);
    assertEquals(
      listTxdTextures(tsbOut),
      listTxdTextures(stock.get("tsb.txd")!),
    );
  } finally {
    await fx.cleanup();
  }
});

Deno.test("a new sign model: DFF, IDE and COL are registered once and the COL box reaches the post foot", async () => {
  const stock = new Map<string, Uint8Array>();
  const faces = [
    {
      id: "new-a",
      txds: ["nshoresigns"],
      texture: "newa",
      width: 256,
      height: 128,
      models: ["newa_model"],
      keepOutline: false,
      newModel: { modelId: 3190, postHeightM: 1.5 },
      panels: [panelOf([0, 0, 1, 1], "Newark", 4, 2)],
    },
    {
      id: "new-b",
      txds: ["nshoresigns"],
      texture: "newb",
      width: 256,
      height: 128,
      models: ["newb_model"],
      keepOutline: false,
      newModel: { modelId: 3191, postHeightM: 1.5 },
      panels: [panelOf([0, 0, 1, 1], "Albany", 4, 2)],
    },
  ];
  const fx = await makeFixture(stock, faces);
  try {
    const first = await buildSigns(fx.repo);
    const cols = first.changed.filter((p) => p.endsWith("generic.col"));
    assertEquals(
      cols.length,
      1,
      "generic.col is written once for two new signs",
    );
    const ides = first.changed.filter((p) => p.endsWith("generic.IDE"));
    assertEquals(ides.length, 1);

    const ide = await Deno.readTextFile(
      join(fx.repo, "data", "maps", "generic.IDE"),
    );
    assert(ide.includes("3190, newa_model, nshoresigns, 1, 120, 0"), ide);
    assert(ide.includes("3191, newb_model, nshoresigns, 1, 120, 0"), ide);

    const imgDir = join(fx.repo, "data", "models", "gta3.img");
    const dff = parseDff(
      await Deno.readFile(join(imgDir, "newa_model.dff")),
      "newa_model",
      "newa_model",
    );
    assert(dff !== null);
    const matNames = dff.materials.map((m) => m.name.toLowerCase());
    for (const n of ["newa", "greenback_128", "sign_post", "signmetal"]) {
      assert(matNames.includes(n), `material ${n} missing: ${matNames}`);
    }

    const txd = await Deno.readFile(join(imgDir, "nshoresigns.txd"));
    const names = listTxdTextures(txd).map((n) => n.toLowerCase());
    // Green panels take the green back; a blue back is only added for blue panels.
    for (
      const n of ["newa", "newb", "greenback_128", "sign_post", "signmetal"]
    ) {
      assert(names.includes(n), `nshoresigns.txd lacks ${n}`);
    }

    const col = await Deno.readFile(
      join(fx.repo, "data", "models", "coll", "generic.col"),
    );
    const bounds = collBounds(col, "newa_model");
    assert(bounds !== null, "newa_model has a COL entry");
    assert(
      bounds.minZ <= -1.5 + 0.01,
      `COL min z ${bounds.minZ} must reach the post foot at -1.5`,
    );
    assert(
      bounds.maxZ >= 2 - 0.01,
      `COL max z ${bounds.maxZ} must reach the plate top at 2`,
    );

    const second = await buildSigns(fx.repo);
    assertEquals(second.changed, []);
  } finally {
    await fx.cleanup();
  }
});

/** Bounds of the COLL entry named `name` in a generic.col byte image. */
function collBounds(
  col: Uint8Array,
  name: string,
): { minZ: number; maxZ: number } | null {
  const dv = new DataView(col.buffer, col.byteOffset, col.byteLength);
  let p = 0;
  while (p + 8 <= col.length) {
    const size = dv.getUint32(p + 4, true);
    const body = p + 8;
    const n = new TextDecoder().decode(col.subarray(body, body + 22)).replace(
      /\0.*/,
      "",
    ).toLowerCase();
    if (n === name.toLowerCase()) {
      return {
        minZ: dv.getFloat32(body + 48, true),
        maxZ: dv.getFloat32(body + 60, true),
      };
    }
    p = body + size;
  }
  return null;
}

Deno.test("a stale rebuilt DFF is removed once its face no longer needs a rebuild", async () => {
  const plate = (w: number, h: number): QuadSpec => ({
    material: "sgn",
    corners: [
      { p: [-w / 2, -0.03, h], uv: [0, 0] },
      { p: [w / 2, -0.03, h], uv: [1, 0] },
      { p: [w / 2, -0.03, 0], uv: [1, 1] },
      { p: [-w / 2, -0.03, 0], uv: [0, 1] },
    ],
    normal: [0, -1, 0],
  });
  const stock = new Map<string, Uint8Array>([
    [
      "tsa.txd",
      buildRw33Txd([{
        name: "sgn",
        width: 64,
        height: 64,
        rgba: fixtureRgba(64, 64, 3),
        opaque: true,
      }]),
    ],
    ["stale_model.dff", buildQuadDff([plate(5, 2.5)], "stale_model")],
  ]);
  const withFace = (uv: [number, number, number, number]) => [{
    id: "stale-face",
    txds: ["tsa"],
    texture: "sgn",
    width: 256,
    height: 128,
    models: ["stale_model"],
    keepOutline: false,
    panels: [panelOf(uv, "Stale", 5, 2.5)],
  }];
  const fx = await makeFixture(stock, withFace([0, 0.2, 1, 1]));
  const dffPath = join(
    fx.repo,
    "data",
    "models",
    "gta3.img",
    "stale_model.dff",
  );
  try {
    const first = await buildSigns(fx.repo);
    assert(
      first.changed.includes(dffPath),
      "the rebuild writes stale_model.dff",
    );
    await Deno.stat(dffPath);

    await fx.writeFaces(withFace([0, 0, 1, 1]));
    const second = await buildSigns(fx.repo);
    assert(
      second.changed.includes(dffPath),
      "the stale DFF is reported as removed",
    );
    await Deno.stat(dffPath).then(
      () => assert(false, "stale_model.dff is still in the repo"),
      (e) => assert(e instanceof Deno.errors.NotFound, String(e)),
    );
  } finally {
    await fx.cleanup();
  }
});

// Review fix N1: a new sign's COL is one thin post box and one thin plate box.
// Large spheres would give players and cars collision where the sign is not.
Deno.test("a new sign COL is a thin post box and a thin plate box, with no spheres", () => {
  const w = 4;
  const h = 2;
  const postH = 2.5;
  const bytes = buildPlateColEntry("nshore_signasy", 9999, {
    widthM: w,
    heightM: h,
    postHeightM: postH,
  });
  const dv = new DataView(bytes.buffer);
  const body = dv.getUint32(4, true);
  assertEquals(bytes.length, 8 + body);
  assertEquals(dv.getUint32(72, true), 0, "no spheres");
  assertEquals(dv.getUint32(80, true), 2, "two boxes");
  const box = (at: number) =>
    [0, 1, 2, 3, 4, 5].map((i) => dv.getFloat32(at + i * 4, true));
  const plate = box(84);
  const post = box(112);
  const near = (got: number[], want: number[]) =>
    want.forEach((v, i) => assertAlmostEquals(got[i], v, 1e-6));
  near(plate, [-w / 2, -0.05, 0, w / 2, -0.01, h]);
  near(post, [-0.025, -0.025, -postH, 0.025, 0.03, h]);
  // Both boxes are thin: the plate under 0.1 m deep, the post under 0.1 m wide.
  assert(plate[4] - plate[1] <= 0.1);
  assert(post[3] - post[0] <= 0.1 && post[4] - post[1] <= 0.1);
  // Bounds cover both boxes.
  near([dv.getFloat32(56, true), dv.getFloat32(68, true)], [-postH, h]);
  assertEquals(dv.getUint32(bytes.length - 8, true), 0, "no vertices");
  assertEquals(dv.getUint32(bytes.length - 4, true), 0, "no faces");
});

// Review fix N1: the speed-sign COL stays byte-identical (SHA-256 before the fix).
Deno.test("speed-sign COL entries are byte-identical", async () => {
  const want: [string, number, string][] = [
    [
      "speedsign35",
      9001,
      "82edc4f4b1f6b0bfabc3592c0f23c6d3f9681cb26f056504cf9602c073a1a0c3",
    ],
    [
      "speedsign55",
      9002,
      "b743550099e4fddd0974bdb3b496ba39541c227bd1a88d8847c27a7e04919c55",
    ],
    [
      "bussign1",
      1234,
      "0fa1fa98baf6a1184bc07f70b79cdc1c73cb251da72713b727b7afe56e410ec0",
    ],
  ];
  for (const [name, id, hash] of want) {
    const bytes = buildSignColEntry(name, id);
    assertEquals(bytes.length, 160);
    const digest = await crypto.subtle.digest(
      "SHA-256",
      bytes.slice().buffer as ArrayBuffer,
    );
    const hex = [...new Uint8Array(digest)].map((b) =>
      b.toString(16).padStart(2, "0")
    ).join("");
    assertEquals(hex, hash, `${name} COL changed`);
  }
});
