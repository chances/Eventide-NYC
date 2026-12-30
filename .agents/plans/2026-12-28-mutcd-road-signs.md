# MUTCD Road Signs Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Redraw every green, blue and brown wayfinding sign and the mod's own signs to US MUTCD style, with a WYSIWYG sign editor in `tools/signs/` and sign placement editing in `tools/mapper/`.

**Architecture:** Signs are data in `src/signs/*.json`. A pure TypeScript renderer in `scripts/signs/` turns that data into RGBA, and the browser editor and `deno task build` run the same code, so the preview is the game texture. `scripts/build-signs.ts` is the only writer of sign TXDs, rebuilds sign model faces when a layout does not fit the stock outline, and applies placement overrides to IPLs after the other builders.

**Tech Stack:** Deno, `npm:opentype.js@^1.3.4`, Overpass (OFL), Fresh 2 + Preact + Three.js (as in `tools/mapper`), RenderWare DFF/TXD.

**Spec:** the "Design decisions" section below (agreed with the user on 2026-12-28).

## Design decisions

- Scope: all green, blue, brown wayfinding signs on the three islands, the speed limit signs and the North Shoreside guide signs.
- Out of scope: airport terminal boards, industrial estate map, parking garage panels, fire exits, parking/bus/stop street signs, roadside route markers (future work).
- Welcome, Callahan Bridge, asylum and blue direction signs become green.
- Full redesign: slogans and "You are now leaving" lines are dropped, miles, MUTCD arrows, exit tabs on the side of the exit.
- Routes: Interstates I-87 and I-287. Two-lane roads are state highways. State shields appear on the wayfinding signs.
- Exit numbers by milepoint (1 game unit = 1 m, 1 mile = 1609.344 units). Exits sharing a mile get suffixes `A`, `B`.
- Lettering: Overpass Bold (destinations) and SemiBold (secondary lines).
- Textures: 256 px on the longest side.
- Keep stock models; rebuild a sign face only where the layout does not fit the stock outline.
- Editor: edit text and layout, create new signs, 3D model preview. Mapper: move and preview signs in the world.

## Global Constraints

- `main.scm` is not touched (savegame compatibility).
- Colors (sRGB): green `[0,103,71]`, white `[255,255,255]`, black `[0,0,0]`, red `[191,32,51]`, blue `[0,63,135]`, yellow `[255,205,0]`.
- Proportions, with `H` = capital height: lowercase loop height `0.75H` (use the font's own x-height), line gap `0.75H`, edge margin `H`, border width `max(0.12H, 1.5 px)`, border inset equals border width, corner radius `0.5H`. Panel margin and arrow sizes may be adjusted in the editor.
- Destination text is mixed case; `EXIT 1A`, `SPEED LIMIT` and `NORTH`-style cardinal words are capitals.
- Keep the game's spellings (`Witchita`, `Saint Marks`, `Harbour`).
- Never drive the mapper, the sign editor or the game. Verify with tests, type checks and builds, then list in-game checks.
- Check that `gta3.exe` is not running before `deno task install`.
- Always use vanilla `gta3.exe`. Keep `COLL` chunks `<= 54,000` bytes with no degenerate faces.
- Agents never run `git commit`. At each "Draft commit" step, give the message in an `md` block with the trailer `Co-Authored-By: Claude <noreply@anthropic.com>`.
- From Git Bash call Deno as `$HOME/.deno/bin/deno`.
- Signs stand on the sidewalk or shoulder, never in the roadway, and face oncoming traffic.

## Review Focus

- A legend too long for its panel: the build fails naming the sign and element, never clips silently (Task 2).
- Building twice, or after the other builders rerun: identical TXD bytes and no duplicate IPL lines (Tasks 6, 7).
- A texture that lives in several TXDs (`cr_1`, `cr_7`, `sr_6`): every copy changes, and no other texture in those TXDs changes (Task 4).
- A half-edited spec saved by an editor (NaN, missing field, unknown color): rejected, and the file on disk stays as it was (Task 1).
- A moved sign after its builder rewrites the IPL: the move survives (Task 7).

## File Structure

| Path | Holds |
|---|---|
| `src/signs/signs.json` | Sign faces: textures, panels, elements |
| `src/signs/routes.json` | Route shields and polylines |
| `src/signs/placements.json` | Moved and added sign placements |
| `src/signs/fonts/` | `Overpass-Bold.ttf`, `Overpass-SemiBold.ttf`, `OFL.txt` |
| `scripts/signs/spec.ts` | Types and validation |
| `scripts/signs/text.ts`, `raster.ts`, `render.ts`, `layout.ts` | Glyph outlines, polygon fill, face render, auto layout |
| `scripts/signs/routes.ts`, `placements.ts` | Exit numbers; IPL overrides |
| `scripts/signs/txd.ts`, `faces.ts`, `dff.ts` | Texture replacement; model face analysis; face rebuild |
| `scripts/build-signs.ts` | Orchestration |
| `tools/signs/` | Sign editor app (port 5174) |

`scripts/signs/{spec,text,raster,render,layout,routes}.ts` run in the browser too: no `Deno.*` calls in them.

---

### Task 1: Sign data model and validation

**Files:**
- Create: `scripts/signs/spec.ts`, `scripts/signs/spec_test.ts`
- Modify: `deno.jsonc` (add `scripts/signs/` to the `test` task's `deno test` list; add `"opentype.js": "npm:opentype.js@^1.3.4"` to imports)

**Interfaces:**
- Produces:

```ts
export type Color = "green" | "white" | "black" | "red" | "blue" | "yellow";
export const PALETTE: Record<Color, [number, number, number]>;
export type ArrowDir = "up" | "down" | "left" | "right" | "up-left" | "up-right";
export interface Shield { kind: "interstate" | "state"; number: string }
export type Element =
  | { type: "text"; text: string; x: number; y: number; capHeight: number;
      weight: "bold" | "semibold"; align: "left" | "center" | "right"; color: Color }
  | { type: "arrow"; dir: ArrowDir; x: number; y: number; length: number; color: Color }
  | { type: "shield"; shield: Shield; x: number; y: number; height: number }
  | { type: "line"; points: [number, number][]; width: number; color: Color };
export interface Panel {
  uv: [number, number, number, number]; // u0, v0, u1, v1 in the texture
  widthM: number; heightM: number;      // physical size on the model
  background: Color; border: Color;
  elements: Element[];                  // metres, origin top-left, x/y = centre
}
export interface SignFace {
  id: string; txds: string[]; texture: string;
  width: number; height: number;        // pixels
  models: string[];                     // sign models that may be rebuilt
  keepOutline: boolean;                 // true when a world mesh also uses the texture
  exit?: { route: string; at: [number, number] };
  newModel?: { modelId: number; postHeightM: number };
  panels: Panel[];
}
export interface SignFile { version: 1; faces: SignFace[] }
export function parseSignFile(json: unknown): SignFile; // throws SpecError
export class SpecError extends Error {}
```

- [ ] **Step 1: Write the failing tests** (`scripts/signs/spec_test.ts`), with a `validFace()` helper:

```ts
Deno.test("parseSignFile accepts a valid face", () => {
  assertEquals(parseSignFile({ version: 1, faces: [validFace()] }).faces.length, 1);
});
Deno.test("parseSignFile names the face and field on a NaN coordinate", () => {
  const f = validFace(); (f.panels[0].elements[0] as { x: number }).x = NaN;
  assertThrows(() => parseSignFile({ version: 1, faces: [f] }), SpecError, `${f.id}: panels[0].elements[0].x`);
});
Deno.test("parseSignFile rejects an unknown color", /* background: "teal" → SpecError containing "background" */);
Deno.test("parseSignFile rejects duplicate face ids", /* two validFace() → SpecError containing "duplicate" */);
Deno.test("parseSignFile rejects uv outside 0..1", /* uv: [0,0,1.2,1] → SpecError containing "uv" */);
```

- [ ] **Step 2: Run** `deno test scripts/signs/` — expected: FAIL, module not found.
- [ ] **Step 3: Implement** `spec.ts` with `@valibot/valibot` (already an import).
- [ ] **Step 4: Run** `deno test scripts/signs/` — expected: PASS.
- [ ] **Step 5: Draft commit** `Add the road sign data model`.

### Task 2: Renderer

**Files:**
- Create: `scripts/signs/text.ts`, `raster.ts`, `render.ts`, `render_test.ts`, `src/signs/fonts/{Overpass-Bold.ttf,Overpass-SemiBold.ttf,OFL.txt}`

**Interfaces:**
- Consumes: Task 1 types.
- Produces:

```ts
// text.ts
export type Poly = [number, number][];
export interface Fonts { bold: Font; semibold: Font }           // opentype.js Font
export function loadFonts(bold: ArrayBuffer, semibold: ArrayBuffer): Fonts;
export function textPolys(font: Font, text: string, capHeight: number): { polys: Poly[]; width: number };
// raster.ts
export function fillPolys(rgba: Uint8Array, w: number, h: number, polys: Poly[], rgb: [number, number, number]): void; // nonzero, 4x4 supersample
// render.ts
export function renderFace(face: SignFace, fonts: Fonts): { rgba: Uint8Array; overflows: string[] };
```

Fonts come from `https://raw.githubusercontent.com/RedHatOfficial/Overpass/HEAD/fonts/ttf/<name>.ttf` and `.../HEAD/OFL.txt`; download into a new empty temp directory, then copy the three files in.

`renderFace` draws each panel in metres and scales x and y separately into its `uv` pixel rect, so a square texture on a wide face does not distort letters. Pixels outside every panel are alpha 0. `overflows` lists `"<faceId>: panels[i].elements[j]"` for any element whose bounds leave the panel's inner border.

Shields: interstate = MUTCD M1-1 outline (red top band, blue body, white numerals, white edge); state = M1-5 (white circle on a black square, black numerals).

- [ ] **Step 1: Write the failing tests:**

```ts
Deno.test("background, border and outside pixels", /* 1x1 m green panel covering uv [0,0,1,0.5] on 64x64:
  pixel(32,16) == [0,103,71,255]; pixel(32,48)[3] == 0 */);
Deno.test("capital H is capHeight tall", /* textPolys(bold,"H",10): maxY - minY within 0.05 of 10 */);
Deno.test("letters keep their shape on a stretched face", /* widthM 4, heightM 2 on a 256x256 texture:
  a centred "O" with capHeight 1 covers white pixels with bbox width/height in pixels ≈ 0.5 * (its metre aspect), ±0.05 */);
Deno.test("an overlong legend is reported, not clipped silently", /* 40 "W"s in a 1 m panel → overflows == ["t: panels[0].elements[0]"] */);
Deno.test("renderFace is deterministic", /* two calls, byte-equal */);
```

- [ ] **Step 2: Run** `deno test --allow-read scripts/signs/` — expected: FAIL.
- [ ] **Step 3: Implement** the three modules. Flatten `Q`/`C` path commands into 8 segments each.
- [ ] **Step 4: Run** the tests — expected: PASS. Add `--allow-read` to the `test` task if missing.
- [ ] **Step 5: Draft commit** `Render road sign faces from data with Overpass`.

### Task 3: Auto layout, routes and exit numbers

**Files:**
- Create: `scripts/signs/layout.ts`, `routes.ts`, `layout_test.ts`, `routes_test.ts`, `src/signs/routes.json`

**Interfaces:**
- Produces:

```ts
// layout.ts
export interface Row { text?: string; arrow?: ArrowDir; shield?: Shield; weight?: "bold" | "semibold" }
export function autoLayout(rows: Row[], widthM: number, heightM: number, fonts: Fonts): Element[];
// largest capHeight <= 0.35 m at which every row fits inside the margins; rows centred; shield left of its text,
// left arrows at the row's left end, right arrows at its right end, up arrows right of the text
// routes.ts
export interface Route { id: string; shield: Shield; points: [number, number][] }
export function milepoint(route: Route, at: [number, number]): { meters: number; offset: number };
export function exitNumbers(routes: Route[], faces: SignFace[]): Map<string, string>; // face id → "3" | "3A"
export function resolveFace(face: SignFace, numbers: Map<string, string>): SignFace;   // replaces "{exit}" in text
```

`exitNumbers`: number = `max(1, round(meters / 1609.344))`. Faces within 100 m of each other along a route share one number and letter. Different exits with the same number get `A`, `B` in order of distance.

- [ ] **Step 1: Write the failing tests:**

```ts
// route: straight line (0,0)→(10000,0)
Deno.test("exit number is the nearest mile", /* at x=4900 → "3" */);
Deno.test("two exits in one mile get letters in route order", /* x=1500,x=2000 → "1A","1B" */);
Deno.test("two faces at one gantry share a number", /* x=1500,x=1550 → "1","1" */);
Deno.test("an exit more than 80 m from its route throws", /* at [500,200] → Error containing face id */);
Deno.test("autoLayout fits three destinations", /* renderFace of the result has overflows == [] */);
```

- [ ] **Step 2: Run** tests — expected: FAIL.
- [ ] **Step 3: Implement**, then trace `routes.json`:
  - `I-87`: Portland approach → Callahan Bridge → Staunton → Shoreside lift bridge → east Shoreside → Westchester, ending at the `nshore_signne` stub (882, 1246). Milepoint 0 is the Portland end.
  - `I-287`: Porter Tunnel → Cedar Grove tunnel → upland (`UPLAND_ROAD_KNOTS` / `scripts/north-routes.ts`) → `nshore_signnw` stub (-236, 812). Milepoint 0 is the south end.
  - State routes (shield only, no polyline needed): Portland `1`, Staunton `4`, Shoreside `5`.
  - Take points from the game's `data/paths` and the sign IPL positions, never by guessing.
- [ ] **Step 4: Run** tests — expected: PASS.
- [ ] **Step 5: Draft commit** `Add sign auto layout and exit numbering`.

### Task 4: TXD replacement with mipmaps

**Files:**
- Create: `scripts/signs/txd.ts`, `txd_test.ts`
- Modify: `scripts/build-menu-txd.ts` (`TxdTextureInput` gains `mipmaps?: boolean`)

**Interfaces:**
- Produces: `replaceTextures(txd: Uint8Array, repl: Map<string, TxdTextureInput>): Uint8Array` — case-insensitive names; throws on a name not in the TXD; all other chunks byte-identical and in order.

With `mipmaps: true`, `buildRwTextureNative` writes all box-filtered levels down to 1x1 (each prefixed by its `u32` size), sets `numLevels`, and sets `rasterFormat` `0x8500`. `opaque: false` sets `hasAlpha` 1. Output without the flag is unchanged.

- [ ] **Step 1: Write the failing tests:** build a two-texture TXD with `buildRw33Txd`; replace one; assert the other's chunk bytes are equal, `extractTxdTexture` returns the new pixels, a missing name throws, and a 256x256 mipmapped entry has `numLevels == 9`.
- [ ] **Step 2: Run** tests — expected: FAIL.
- [ ] **Step 3: Implement** (generalise the `sr_6` chunk-splicing code at `scripts/build-north-shoreside.ts:3297`).
- [ ] **Step 4: Run** tests — expected: PASS.
- [ ] **Step 5: Draft commit** `Replace sign textures inside existing TXDs`.

### Task 5: Model face analysis and rebuild

**Files:**
- Create: `scripts/signs/faces.ts`, `dff.ts`, `faces_test.ts`

**Interfaces:**
- Consumes: `parseDff` from `tools/mapper/lib/parsers/dff.ts`; chunk builders moved out of `scripts/build-speed-signs.ts:25-64,363-383,484-514`.
- Produces:

```ts
export interface FaceQuadSet {
  texture: string; widthM: number; heightM: number;
  uvBounds: [number, number, number, number];                 // integer offset removed
  toModel(u: number, v: number): [number, number, number];    // affine, from the stock triangles
  covers(uv: [number, number, number, number]): boolean;
}
export function analyzeFaces(mesh: DffMesh, textures: string[]): FaceQuadSet[]; // one per connected flat piece
export function needsReface(face: SignFace, sets: FaceQuadSet[]): boolean;      // union of panel rects != stock coverage
export function refaceDff(stock: Uint8Array, faces: SignFace[]): Uint8Array;
export function buildNewSignDff(face: SignFace): Uint8Array;                    // front, back, posts
```

`refaceDff` keeps every non-sign triangle (posts, gantry, frames) and prelit colors, and replaces the sign-face triangles with one quad per panel at `toModel(uv)`, plus a mirrored quad using the back material. Panels may extend past the stock UV coverage; that is how a right-aligned exit tab appears. `analyzeFaces` throws if a piece's vertices miss the affine map by more than 0.01 m.

World meshes (`com_cland127`, `kbunderpas2`) are never rebuilt. Any face whose texture one of them uses (`cr_1`, `cr_3`, `cr_7`, `cr_14`) has `keepOutline: true`: `needsReface` returns false, panels stay inside `covers()`, unused area is transparent, and its exit tab stays centred.

- [ ] **Step 1: Write the failing tests** on synthetic DFFs made with `buildNewSignDff` (no game files):

```ts
Deno.test("analyzeFaces recovers size and uv mapping", /* 5x2.5 m face → widthM 5, toModel(0,0) top-left ±0.01 */);
Deno.test("refaceDff moves a tab to the right edge", /* panel uv [0.7,0,1,0.2] → reparsed quad max x == 2.5 ±0.01, post triangle count unchanged */);
Deno.test("refaceDff output has no degenerate triangles", /* parseDff(...).degenerateCount == 0 and nanCount == 0 */);
```

- [ ] **Step 2: Run** tests — expected: FAIL.
- [ ] **Step 3: Implement.** Write `BinMeshPLG` and bounding sphere from the new vertices.
- [ ] **Step 4: Run** tests — expected: PASS.
- [ ] **Step 5: Draft commit** `Rebuild sign model faces to fit a layout`.

### Task 6: Sign content and build integration

**Files:**
- Create: `scripts/build-signs.ts`, `scripts/signs/seed.ts`, `src/signs/signs.json`, `scripts/build-signs_test.ts`
- Modify: `scripts/build.ts` (run after the North Shoreside builder, before Step 17, whenever `map` or `models` runs; drop `speedsigns.txd` from `speedSignOutputs`), `scripts/build-speed-signs.ts` (stop writing `speedsigns.txd`), `scripts/build-north-shoreside.ts` (delete the `FONT`, `renderGuideSign`, `nshoresigns.txd` and `sr_6` code; keep the guide sign DFFs)

**Interfaces:**
- Consumes: Tasks 1-5.
- Produces: `buildSigns(repoDir: string): Promise<{ changed: string[] }>`. For each TXD: start from the stock copy in `$GTA3/models/gta3.img` (mod-only TXDs `speedsigns`, `nshoresigns` are built whole, including `signmetal` and `sign_post`), replace every face texture, write `data/models/gta3.img/<txd>.txd` only if bytes differ. Refaced and new models go to `data/models/gta3.img/<model>.dff`; new models also get a `generic.IDE` line and a `generic.col` entry (export `buildSignColEntry`, `mergeIntoGenericCol`, `patchSectionLines` from `build-speed-signs.ts`). Fails on any `overflows`.

Sign content (rows top to bottom; `[S n]` = state shield, `[I n]` = interstate shield; arrows as written). Every stock face that has an exit tab (`2`, `1forw`, `1left`, `19and20`, `13left`, `cr_3`, `cr_4`, `cr_6`, `cr_7`, `cr_14`, `25`, `sr_1`, `sr_5`, `sr_6`) keeps one reading `EXIT {exit}`, with `exit` set to its route and sign position, and placed on the exit's side (right when there is no side arrow); stock bottom plaques are dropped, except "No industrial vehicles", which becomes a white regulatory panel `NO TRUCKS`.

| Face (`txds` : `texture`) | Model | Route | Rows |
|---|---|---|---|
| rdsign02bk:`2` | rdsign02bk | I-87 | [I 87] ↑ / Staunton Island / Shoreside Vale |
| rdsign02bk:`1forw` | rdsign02bk | I-87 | [S 1] Portland Harbour South & East ↑ / Portland Industrial Estate ↑ |
| rdsign02bk:`1left` | rdsign02bk | I-87 | ← Chinatown / Saint Marks / Harwood [S 1] |
| rdsign14,rdsign19bk:`19and20` | rdsign14, rdsign19 | I-87 | Hepburn Heights ↑ / Porter Tunnel [I 287] ↑ / Chinatown → ; NO TRUCKS |
| rdsign14:`13left` | rdsign14 | I-87 | ← Chinatown / Saint Marks / West Port Br ; NO TRUCKS |
| rdsign06,rdsign15:`5and6` (2 panels) | rdsign06, rdsign15 | — | [S 1] Portland Harbour S ↑ / ← Portland Harbour E / Waterfront Promenade →  ·  Industrial Estate ↑ / ← West Port Bridge / Portland Harbour E → |
| rdsign15,rdsign17:`16and17` (2 panels) | rdsign15, rdsign17 | — | [S 1] Waterfront Promenade ↑ / West Port Bridge → / Chinatown, St Marks → · intersection diagram: Chinatown, St Marks ahead; West Port Bridge left; Harbour East, Industrial Est right (`line` elements) |
| rdsign15:`12and15` (2 panels) | rdsign15 | — | West Port Bridge ↑ / ← Saint Marks, Harwood / Waterfront Promenade →  ·  Portland Harbour E ↑ / ← West Port Bridge / Portland Harbour S → |
| rdsign18bk:`18` | rdsign18bk | — | Welcome to / Portland Island |
| combridgesign:`callahan` | com_bridgesign | — | ← [I 87] / Callahan Bridge / Portland Island |
| comhospital,comseroadbits,comsigns:`cr_1` | sign2sub (+ world) | — | Welcome to / Staunton Island |
| comsigns:`cr_4` | sign2sub | I-87 | ← Fort Staunton [S 4] / Rockford / Aspatria / Liberty Campus / Bush Stadium |
| comseroadbits:`cr_3` | world | I-87 | Fort Staunton → [S 4] / Rockford / Aspatria / Liberty Campus / Bush Stadium |
| comsigns:`cr_6` | sign2sub | I-87 | [I 87] / Shoreside Vale / Mainland |
| comhospital,tunlentnew:`cr_7` | tunent3 (+ world) | I-287 | [I 287] / Shoreside Vale / Portland Island |
| comseroadbits:`cr_14` | world | I-287 | [I 287] / Portland Island |
| roadtunnelent:`25` | roadtun_entrance | I-287 | [I 287] / Staunton Island / Shoreside Vale |
| localsignsub:`suburban sign 7` | suburbansigns7 | — | ← [S 5] / Cochrane Dam / Cedar Grove / Witchita Gardens |
| localsignsub:`suburban sign 3` | suburbansigns3 | — | [S 5] ↑ / Cedar Grove / Witchita Gardens |
| localsignsub:`suburban sign 2` | suburbansigns2 | — | Cedar Grove ↑ / Witchita Gardens ↑ / ← Cochrane Dam |
| localsignsub,subsign1:`sr_6` | suburbansigns1,4,5,6, subsign1 | I-87 | Westchester ↑ / Cochrane Dam / Cedar Grove / Witchita Gardens |
| subsign1:`sr_5` | subsign1 | I-87 | ← Francis Intl Airport / Pike Creek ↑ |
| subsign1,tunlentnew:`sr_1` | subsign1, tunent3 | I-287 | [I 287] / Portland Island / Staunton Island |
| speedsigns:`speed25_64`…`speed70_64` | speedsign* | — | white, black border: SPEED / LIMIT / 25, 35, 40, 50, 55, 65 (`speed70_64` shows 65) |
| nshoresigns:`sign_exit18` | nshore_sign18 | I-287 | tab EXIT {exit} · Westchester / ½ MILE ↗ |
| nshoresigns:`sign_asylum` | nshore_signasy | — | State Asylum / AHEAD ↑ |
| nshoresigns:`sign_newark` | nshore_signnw | — | [I 287] NORTHWEST / Newark 24 / Philadelphia 98 |
| nshoresigns:`sign_albany` | nshore_signne | — | [I 87] NORTHEAST / Albany 135 / Boston 215 |

- [ ] **Step 1: Write the failing tests** (`build-signs_test.ts`):

```ts
Deno.test("every face in signs.json renders with no overflow", ...);
Deno.test("every exit face lies within 80 m of its route", /* exitNumbers over signs.json + routes.json does not throw */);
Deno.test("signs.json covers every table texture", /* set of "txd:texture" equals the list from the table above */);
```

- [ ] **Step 2: Run** tests — expected: FAIL.
- [ ] **Step 3: Write `seed.ts`** that holds the table as `Row[]` data, reads panel sizes with `analyzeFaces`, calls `autoLayout`, and writes `signs.json`. Run it once, then delete `seed.ts`; `signs.json` is now hand-edited.
  - Before writing rows, view each stock texture at full size and confirm the wording and arrows (`cr_14` and the diagram faces especially).
- [ ] **Step 4: Implement `build-signs.ts`** and the three builder edits.
- [ ] **Step 5: Run** `deno test --allow-read --allow-write scripts/` then `deno task build` twice. Expected: tests PASS, both builds succeed, the second reports no changed sign files, and `deno run --allow-read scripts/check-integrity.ts` passes.
- [ ] **Step 6: Draft commit** `Redraw the wayfinding and speed signs to MUTCD style`.

### Task 7: Placement overrides

**Files:**
- Create: `scripts/signs/placements.ts`, `placements_test.ts`, `src/signs/placements.json` (`{ "version": 1, "items": [] }`)
- Modify: `scripts/build-signs.ts` (apply after writing models)

**Interfaces:**
- Produces:

```ts
export interface Placement {
  modelId: number; model: string; ipl: string;             // "industnw/industNW.ipl"
  from: [number, number, number] | null;                   // stock position; null = new sign
  pos: [number, number, number]; heading: number;          // degrees CCW; 0 = face points south (-Y)
}
export function headingToIplQuat(deg: number): [number, number, number, number]; // [0,0,-sin(h/2),cos(h/2)]
export function applyPlacements(iplText: string, items: Placement[]): string;
```

A line matches when its id equals `modelId` and its position is within 1 m of `from` or of `pos`. `from` with no match throws. A repo IPL that does not exist yet is copied from `$GTA3`.

- [ ] **Step 1: Write the failing tests:** moved line gets new pos and quat; applying twice is identical; applying after the original line is restored (builder rerun) moves it again; `from: null` appends once; unmatched `from` throws; `headingToIplQuat(90)` equals `[0,0,-0.707107,0.707107]` ±1e-6. Keep existing LOD or multi-part lines that do not match untouched.
- [ ] **Step 2: Run** tests — expected: FAIL.
- [ ] **Step 3: Implement** and wire into `buildSigns`.
- [ ] **Step 4: Run** tests, then `deno run --allow-read scripts/verify-speed-signs.ts` — expected: PASS.
- [ ] **Step 5: Draft commit** `Apply sign placement overrides to IPLs`.

### Task 8: Sign editor app

**Files:**
- Create: `tools/signs/{deno.json,vite.config.ts,main.ts,client.ts}`, `routes/{_app.tsx,index.tsx}`, `routes/api/{signs.ts,stock.ts,model.ts,font.ts}`, `islands/{Editor.tsx,Canvas2D.tsx,Inspector.tsx,ModelPreview.tsx}`, `lib/{edit.ts,edit_test.ts}`
- Modify: `deno.jsonc` (`"signs": "deno task --cwd tools/signs dev"`)

**Interfaces:**
- Consumes: `parseSignFile`, `renderFace`, `autoLayout`, `resolveFace`, `refaceDff`, `needsReface`, mapper `lib/sources.ts` (`loadSource`, `readAssetBytes`).
- Produces:

```ts
// lib/edit.ts (pure)
export function moveElement(face: SignFace, panel: number, el: number, dxM: number, dyM: number): SignFace; // snaps to 0.05 m and to panel centre within 0.08 m
export function newFace(template: "guide" | "guide-exit" | "regulatory", id: string, modelId: number): SignFace;
export function nextFreeModelId(used: Set<number>): number;
// API
// GET  /api/signs → { file: SignFile, routes: Route[] }
// PUT  /api/signs ← SignFile → parseSignFile, then write; 400 with the SpecError message, file untouched
// GET  /api/stock?txd=&texture= → PNG of the stock texture
// GET  /api/model?name=        → stock DFF bytes
// GET  /api/font?weight=       → TTF bytes
```

Copy `tools/mapper/deno.json` and `vite.config.ts` (port 5174; `server.fs.allow: ["../.."]`).

Screen: sign list with thumbnails and search; canvas showing the face at its physical aspect with the stock texture beside it; click to select, drag or arrow keys to move; inspector for text, size, weight, alignment, color, arrow direction, shield; add and delete elements; "Auto layout"; "New sign" from the three templates; overflow elements outlined red and Save disabled; 3D preview that applies `refaceDff` in the browser when `needsReface`.

- [ ] **Step 1: Write the failing tests** (`lib/edit_test.ts`): move snaps to 0.05 m; move near centre snaps to centre; input face is not mutated; `newFace` output passes `parseSignFile`; `nextFreeModelId(new Set([3180,3181]))` returns the lowest unused id ≥ 3180.
- [ ] **Step 2: Run** `deno test tools/signs/lib/` — expected: FAIL.
- [ ] **Step 3: Implement** `lib/edit.ts`, then the API routes, then the islands.
- [ ] **Step 4: Run** `deno test tools/signs/lib/`, `deno check tools/signs/main.ts tools/signs/islands/*.tsx`, `deno task --cwd tools/signs build` — expected: all PASS.
- [ ] **Step 5: Draft commit** `Add the WYSIWYG road sign editor`, and list for the user what to check after `deno task signs`.

### Task 9: Sign placement in the mapper

**Files:**
- Create: `tools/mapper/routes/api/placements.ts`, `tools/mapper/islands/SignPlacement.tsx`, `tools/mapper/lib/placement.ts`, `placement.test.ts`
- Modify: `tools/mapper/islands/{InspectorRail.tsx,Workbench.tsx,Viewport3D.tsx}`, `AGENTS.md`

**Interfaces:**
- Consumes: `Placement`, `headingToIplQuat` (Task 7), `SignFile` (Task 1).
- Produces: `toPlacement(inst: IplInstance, pos: Vec3, heading: number, existing: Placement | null): Placement` (keeps the first `from`); `GET/PUT /api/placements`.

When the selected instance is a sign model (any `model` in `signs.json`), the inspector shows X, Y, Z, heading, nudge keys (0.25 m, 5°), a facing arrow in the viewport, "Reset" and "Save". A "Place sign" button adds a new sign (`from: null`) at the camera target on the terrain Z from COL. The viewport shows the moved instance at once; textured mode shows the built textures.

- [ ] **Step 1: Write the failing tests:** `toPlacement` sets `from` to the instance position on first move; keeps it on the second; `heading` normalised to 0..360.
- [ ] **Step 2: Run** `deno test tools/mapper/lib/` — expected: FAIL.
- [ ] **Step 3: Implement**, validating PUT bodies (finite numbers, known model id).
- [ ] **Step 4: Update `AGENTS.md`:** the mapper stays read-only for map and model files and writes only `annotations.json` and `src/signs/placements.json`; add the `deno task signs` line; note that sign textures are generated by `build-signs.ts` and must not be edited by hand.
- [ ] **Step 5: Run** `deno test tools/mapper/lib/`, `deno task --cwd tools/mapper build`, `deno task test` — expected: PASS.
- [ ] **Step 6: Check `gta3.exe` is closed, run `deno task install`,** and give the user the in-game checks: each island's signs read clearly and are not stretched or mirrored; exit tabs sit on the exit side; no leftover grey plaques or white corners; backs look right; no flicker at distance; speed signs face traffic; nothing crashes near the tunnels and bridges.
- [ ] **Step 7: Draft commit** `Move and place road signs in the mapper`.
