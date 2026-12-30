---
date: "2026-12-28T01:35:00Z"
status: completed
scope: tools/mapper
standards:
  - Fresh 2.x (jsr:@fresh/core@^2, @fresh/plugin-vite@^1)
  - Preact 10 + @preact/signals 2
  - Tailwind CSS v4 (@tailwindcss/vite)
  - Three.js 0.188.0 WebGPURenderer + OITPassNode
sources:
  - repo (data/ + src/models/ overlaid on $GTA3 base IDEs and generic.txd)
  - game ($GTA3 installed directory)
  - vanilla ($GTA3_VANILLA optional baseline)
metrics:
  ipl_instances_parsed: 20038
  non_lod_instances: 19146
  ide_matches_after_fix: 19146
  col_entries_parsed: 1328
  districts_loaded: 10
  tunnel_area_materials_verified: 2758
  tunnel_area_material_failures_after_fix: 0
---

# Eventide Mapper Implementation and Debugging Report

Built a standalone Fresh 2.x and Three.js WebGPU visual map inspection workbench under [tools/mapper](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper) based on the settled specification in [map-debugging-tool.md](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/.agents/plans/map-debugging-tool.md), enabling interactive 3D/2D diagnosis of GTA III `IDE`, `IPL`, `COL`, `DFF`, `TXD`, and `IMG` map geometry, including the North Shoreside tunnel portal non-render and fall-through defects.

> [!IMPORTANT]
> The workbench is strictly read-only against game and repository map assets. Only user-created bookmarks write to [annotations.json](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/annotations.json), preserving savegame compatibility and leaving `main.scm` and `$GTA3` untouched.
> `deno task build` applies annotation `changes` to `data/maps/` IPLs and marks them resolved (`scripts/apply-annotations.ts`).

## System Architecture

```mermaid
flowchart LR
  Env["Root .env (GTA3, SANNY, GTA3_VANILLA)"] --> Sources["Source Loader (sources.ts)"]
  Repo["Repo data/ + src/models/"] --> Sources
  Game["Installed $GTA3 + gta3.img"] --> Sources
  Sources --> Parsers["Binary Parsers (IDE, IPL, COL, DFF, TXD, IMG)"]
  Parsers --> Scanner["Anomaly Scanner + Two-Source Diff"]
  Parsers --> API["Fresh 2.x API Routes (/api/*)"]
  Scanner --> API
  API --> Workbench["Preact Signals Workbench"]
  Workbench --> WebGPU["Three.js 0.188 WebGPURenderer + OITPassNode"]
  Workbench --> Hybrid2D["2D Top-Down Minimap + Z-Slice Profile"]
  Workbench --> Annotations["Persistent Bookmarks (annotations.json)"]
```

## Delivered Components

| Layer | Files | Responsibilities |
|---|---|---|
| Entry & Config | [deno.jsonc](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/deno.jsonc), [deno.json](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/deno.json), [vite.config.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/vite.config.ts), [main.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/main.ts), [run.ps1](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/run.ps1), [tasks.json](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/.zed/tasks.json) | Root `deno task mapper` runner, Zed `Mapper` task launcher, Fresh 2.x `app.fsRoutes()` setup, Vite 7 bundler, and Tailwind CSS v4 integration. |
| Source & Env Loader | [env.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/env.ts), [sources.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/sources.ts), [types.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/types.ts) | Discovers `repo`, `game`, and `vanilla` sources from `.env`; merges base `$GTA3` `IDE` definitions and `generic.txd` underneath `repo` overrides; caches parsed sources in memory. |
| Binary Parsers | [ide.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/parsers/ide.ts), [ipl.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/parsers/ipl.ts), [col.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/parsers/col.ts), [dff.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/parsers/dff.ts), [txd.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/parsers/txd.ts), [img.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/parsers/img.ts) | Parses `objs`/`tobj` definitions, `inst` placements, multi-entry `COLL` chunks (with `54,000` B warning and `55,000` B `work_buff` crash checks), RenderWare `DFF` geometry (`prelit`, `UV`, `triMats`), `gta3.dir`/`gta3.img` sectors, and Direct3D 8 `TXD` rasters. |
| Diagnostics & Splines | [scanner.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/scanner.ts), [diff.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/diff.ts), [routes.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/routes.ts) | Automated 5-check Anomaly Scanner, two-source placement/collision diffing, and tunnel/road spline overlays imported from [north-tunnels.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/scripts/north-tunnels.ts) and [north-routes.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/scripts/north-routes.ts). |
| Fresh 2.x API Routes | [sources.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/routes/api/sources.ts), [world.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/routes/api/world.ts), [\[name\].ts (mesh)](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/routes/api/mesh/%5Bname%5D.ts), [\[name\].ts (col)](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/routes/api/col/%5Bname%5D.ts), [\[name\].ts (txd)](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/routes/api/txd/%5Bname%5D.ts), [splines.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/routes/api/splines.ts), [scan.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/routes/api/scan.ts), [annotations.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/routes/api/annotations.ts) | Serves JSON world indexes, binary aligned `DFF` bundles (`verts`, `normals`, `uvs`, `colors`, `indices`, `triMats`), decoded `RGBA` `TXD` buffers with RenderWare `filterAddressing` headers, scan reports, and `CRUD` operations on bookmarks. |
| Client Islands | [Workbench.tsx](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/islands/Workbench.tsx), [Viewport3D.tsx](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/islands/Viewport3D.tsx), [Minimap2D.tsx](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/islands/Minimap2D.tsx), [LayerRail.tsx](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/islands/LayerRail.tsx), [InspectorRail.tsx](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/islands/InspectorRail.tsx), [BottomDrawer.tsx](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/islands/BottomDrawer.tsx) | Dark CAD/GIS workbench UI, Z-up WebGPU 3D viewport, synced 2D minimap, Z-slice profile drawer, `COLL` byte-limit gauges, and annotation management. |

## Feature Summary

1. **WebGPU 3D Viewport and Weighted Blended OIT:**
   - Upgraded Three.js to `0.188.0` using `WebGPURenderer` (with automatic WebGL2 fallback) and `RenderPipeline` + `oitPass(scene, camera)` from `OITPassNode` for order-independent transparency on soft-alpha surfaces.
   - Always streams and renders all low-`LOD` meshes across Liberty City with shared `BufferGeometry` caching and `frustumCulled = true`.
   - Performs per-frame GTA III draw-distance `LOD` switching: loads and displays full-detail `DFF` meshes when within their `IDE` `drawDist` inside the camera `THREE.Frustum`, automatically hiding their linked `lodTarget` low-`LOD` mesh and restoring the low-`LOD` mesh when moving out of range.
2. **Authentic RenderWare `TXD` Texturing and Shading Modes:**
   - Offers 4 viewport shading modes as a 2x2 toggle group (persisted in `localStorage` under `eventide-mapper:shading`, defaulting to `Vertex Colors`): `Vertex Colors`, `Textured Prelit`, `Textured Unlit`, and `Normal Debug`.
   - In textured modes, textures full-detail `DFF` meshes, plus each low-`LOD` mesh once it enters the view frustum or is selected.
   - Stacks each model's textures into texture arrays ([merge.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/merge.ts)), with one draw per blend, filter, and wrap combination; loads textures off the frame and swaps a few meshes in per frame.
   - Decodes Direct3D 8 (`platformId = 8`) and Direct3D 9 (`platformId = 9`) `TXD` textures across `DXT1`, `DXT3`, `DXT5`, `PAL8`, `PAL4`, 32-bit, 24-bit, and 16-bit (`565`, `1555`, `4444`) formats.
   - Applies each texture's embedded RenderWare `filterAddressing` (`filterMode`, `addressU`, `addressV`) with `flipY = false`, auto-classifies alpha (`opaque`, binary `cutout` with `alphaTest = 0.5`, or `blend` routed through `OITPassNode`), and renders a bright magenta/black checkerboard for missing textures.
3. **Search, State Persistence, and Linked Annotations:**
   - Persists camera `{ pos, target }` in `localStorage` (`eventide-mapper:camera`) across reloads, presets, jumps, and `beforeunload`.
   - Syncs the search filter to the `?q=` `URL` query parameter (seeded during `SSR` in [index.tsx](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/routes/index.tsx)), treats space-separated terms as `OR` matches across model names and `IPL` paths, and provides an inline `x` clear button.
   - Stores annotations in `tools/mapper/annotations.json`: object identity, `coords`, `camera`, gesture `changes`, `related` objects and the nearest game `carPath` (30 m cutoff). Categories are `missing-col`, `missing-dff`, `missing-txd`, `inverted-normal`, `col-limit` and `general` (default). Opening one restores camera, selection, ghosts and form.
   - `G` toggles transform mode (move arrows and heading ring together) on ghost copies; placed objects never move. Ghosts slide on terrain, and objects can be added or marked removed. Shift-click and Ctrl-drag select several.
   - Selection is a yellow outline and fill; markers and annotation pins keep a near-constant screen size. Meshes render the conjugate of the stored IPL rotation.
   - Layer checkboxes, panel visibility and bottom panel height persist in `localStorage`.
   - Not covered: tilt editing, car path links for roads with no IDE car nodes, and box select over filtered-out objects.
4. **Automated Anomaly Scanner:**
   - Flags missing `IDE`/`DFF`/`COL`/`TXD` references, `COLL` chunks exceeding `54,000` B (warning) or `55,000` B (critical crash), `NaN`/degenerate/`OOB` collision faces, inverted floor normals, vertical raycast floor gaps along tunnel/road splines, and undersized bounding spheres.

## Bugs Root-Caused and Fixed During Development

| Issue Encountered | Root Cause | Fix Applied |
|---|---|---|
| Fresh 2.x `SSR` build failed on `fsRoutes` import | `@fresh/plugin-vite` `1.1.2` + `@fresh/core` `2.3.3` registers file routes via `new App().fsRoutes()` rather than a standalone `fsRoutes()` helper. | Updated [main.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/main.ts) to chain `.use(staticFiles()).fsRoutes()`. |
| Zed `Mapper` task failed with `deno` not recognized / quoting errors | Zed tasks bypass interactive `terminal.shell` startup hooks and evaluated inline `-Command` arguments in an outer PowerShell session. | Extracted `PATH` refresh + `deno task mapper` launch into [run.ps1](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/run.ps1) and invoked it via `-File tools/mapper/run.ps1` in [tasks.json](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/.zed/tasks.json). |
| WebGPU `Out of Memory` and invalid `bindingBuffer_object` cascade | Creating `20,037` individual `THREE.Mesh` marker instances allocated `20,037` separate WebGPU uniform buffers and bind groups. | Replaced individual marker meshes with a single `THREE.InstancedMesh` + `instanceId` picking, merged `colBoxes` per `COL` entry, and added `ResizeObserver` `>= 1px` size guards in [Viewport3D.tsx](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/islands/Viewport3D.tsx). |
| `TXD` parser misread PC GTA III textures | Initial `TXD` offsets assumed a 4-byte `FourCC` at `p+80`, whereas Direct3D 8 (`platformId = 8`) places `rasterFormat` at `p+72`, `hasAlpha` at `p+76`, `width`/`height` at `p+80`/`82`, `depth`/`mips`/`rasterType`/`compression` at `p+84..87`, and optional `PAL8`/`PAL4` palettes at `p+88`. | Rewrote [txd.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/parsers/txd.ts) against verified binary dumps of `wchospital.txd`, `nshore_tune.txd`, and `cliffstairs.txd`. |
| Widespread magenta missing textures in `repo` source (`136` misses near tunnel) | `repo` source loaded only the 4 modded `.ide` files in `data/maps/` (`1,725` vanilla placements lacked `IDE`/`TXD` mappings), skipped `$GTA3/models/` (missing `generic.txd`), and lacked GTA III's `CTxdStore` parent fallback to `generic.txd`. | Updated [sources.ts](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/lib/sources.ts) to merge base `$GTA3/data/maps/*.ide` beneath `repo` overrides, scan `$GTA3/models/`, and fall back to `generic.txd` in `loadTxdTexture()`. |

## Verification Evidence

- **Formatting & Linting:** `deno fmt --check tools/mapper` and `deno lint tools/mapper` pass with `0` errors across all source files.
- **Production Bundle:** `deno task --cwd tools/mapper build` succeeds for both client and `SSR` environments (`three.webgpu`, `OITPassNode`, Fresh 2.x islands, and Tailwind CSS v4).
- **World & Texture Coverage (`repo` source):**
  - `19,146 / 19,146` non-`LOD` `IPL` instances resolve valid `IDE` definitions (`0` empty `TXD` names).
  - `2,758 / 2,758` material slots within `250m` of the Eastern Tunnel portal (`[-310, 487]`) decode and resolve textures cleanly (`0` failures, down from `136`).
- **Texture Arrays:** `deno test lib` passes `4` merge tests. Rendering and rotation stutter with texture arrays are not yet checked in the running app.
- **Early Map Finding Recorded:** User inspection via the workbench already identified and bookmarked `LODl_tunnel2` / `hill_tunnel2` (`Missing high-LOD for port-hole`) in [annotations.json](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/tools/mapper/annotations.json).

## Deferred Future Work

> [!NOTE]
> The items below remain intentionally out of scope per [map-debugging-tool.md](file:///C:/Users/chances/Documents/GTA%203/Projects/The%20Eventide%20in%20NYC/.agents/plans/map-debugging-tool.md).

- Live in-game player coordinate and heading stream (`coords.cs` / telemetry).
- Persistent on-disk `SQLite` cache (`dist/*.db`) for parsed `IMG`/`DFF`/`COL` buffers across restarts.
- `timecyc.dat` time-of-day ambient, directional light, and fog simulation.
- Optional `deno desktop` native window wrapper.
