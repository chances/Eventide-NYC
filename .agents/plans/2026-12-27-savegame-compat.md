# Savegame compatibility check Implementation Plan

> **For agentic workers:** Executing inline in this session (native). Steps use checkbox (`- [ ]`) syntax for tracking. No commits: AGENTS.md says commit only when asked.

**Goal:** Dev builds never block on `main.scm`. A break in playtest save compatibility is reported loudly by `deno task run`, and only `deno task savegame:accept` moves the baseline.

**Architecture:** A pure classifier (`classifySavegame`) compares the current `main.scm` fingerprint (SHA-256, size, highest pinned global slot) with a baseline stored under key `savegame` in `dist/.build-cache.json`. Break = size or highest slot changed. Same-size byte change = note. A shared read-merge-write helper for the cache replaces the stale in-memory copy in `build.ts`.

**Tech Stack:** Deno, TypeScript, `@std/path`, `@std/assert`.

**Spec:** `docs/superpowers/specs/2026-12-27-savegame-compat-design.md`

## Global Constraints

- Baselines live in `dist/.build-cache.json`, never hardcoded in source (AGENTS.md).
- `--allow-main-scm-change` is removed everywhere, not renamed.
- Dev builds never fail on `main.scm`; only the `run` banner reports a break, and it never blocks launch.
- Nothing advances the baseline except `deno task savegame:accept`.
- Use `~w~`, never `~s~`, in any text (not applicable here; listed for completeness).

## Review Focus

1. No baseline (fresh clone, cache missing or corrupt): status is `none`, the build succeeds, and no crash.
2. `main.scm` missing: status is `none` with a message; `savegame:accept` exits 1.
3. Same size, different bytes: status is `note`, not `break`.
4. Build's cache writes do not erase the `savegame` key or each other's script hashes.
5. `run` prints the banner before launching, and still launches when the status is `break`.

---

### Task 1: Shared build cache helper

**Files:**
- Create: `scripts/build-cache.ts`
- Create: `scripts/build-cache_test.ts`

**Interfaces:**
- Produces: `readBuildCache(root: string): Promise<Record<string, unknown>>` (returns `{}` when missing or unparseable); `updateBuildCache(root: string, key: string, value: unknown): Promise<void>` (reads fresh, sets one key, writes with 2-space indent, creates `dist/`).

- [ ] **Step 1: Write the failing test** in `scripts/build-cache_test.ts`:
  - `updateBuildCache` keeps other keys when a second process-level write happens (write A, write B, read: both present).
  - `readBuildCache` on a missing file returns `{}`.
  - `readBuildCache` on a file containing `not json` returns `{}`.

- [ ] **Step 2: Run** `deno test scripts/build-cache_test.ts` → Expected: FAIL (module not found).

- [ ] **Step 3: Implement** `scripts/build-cache.ts` with the two functions. Path: `join(root, "dist", ".build-cache.json")`.

- [ ] **Step 4: Run** `deno test scripts/build-cache_test.ts` → Expected: PASS.

---

### Task 2: Savegame classifier and baseline I/O

**Files:**
- Modify: `scripts/lint-scripts.ts` (export a shared source reader and max-slot helper)
- Create: `scripts/savegame-compat.ts`
- Create: `scripts/savegame-compat_test.ts`

**Interfaces:**
- Consumes: `readBuildCache`, `updateBuildCache` (Task 1); `parseAllocs` (existing in lint-scripts.ts).
- Produces:
  - `lint-scripts.ts`: `readProjectSources(root): Promise<{pins, utils, threads, main, stringsFxt?}>` (lintProject refactored to use it, behavior unchanged); `loadMaxPinnedSlot(root: string): Promise<number>` (max index over all `Alloc` calls in pins, utils, threads, main; 0 if none).
  - `savegame-compat.ts`:
    - `export interface SavegameFingerprint { sha256: string; size: number; maxSlot: number }`
    - `export interface SavegameStatus { kind: "none" | "ok" | "note" | "break"; reasons: string[] }`
    - `export function classifySavegame(current: SavegameFingerprint | null, baseline: SavegameFingerprint | null): SavegameStatus`
      - current null → `none`, reason "main.scm is missing".
      - baseline null → `none`, reason "no savegame baseline; run `deno task savegame:accept` after a playtest drop".
      - size differs → `break` (reason names both sizes); maxSlot differs → `break` (reason names both slots); both may add reasons.
      - sha differs only → `note` ("same size and slot count; same-size edits are not checked").
      - all equal → `ok`.
    - `export async function fingerprintMainScm(root: string): Promise<SavegameFingerprint | null>` (null when `main.scm` missing).
    - `export async function readSavegameBaseline(root: string): Promise<SavegameFingerprint | null>` (reads key `savegame`; validates the shape; null otherwise).
    - `export async function currentSavegameStatus(root: string): Promise<SavegameStatus>` (fingerprint + baseline + classify).
    - `export async function acceptSavegameBaseline(root: string): Promise<SavegameFingerprint>` (throws if main.scm missing; writes key `savegame`).

- [ ] **Step 1: Write failing tests** in `scripts/savegame-compat_test.ts`:
  - `classifySavegame(null, base)` → kind `none`.
  - `classifySavegame(cur, null)` → kind `none`.
  - Equal fingerprints → `ok`.
  - Same sha but a different size → `break`.
  - Different sha, same size, same slot → `note`.
  - Same sha and size, different maxSlot → `break`.
  - Different size and slot → `break` with two reasons.
  - `readSavegameBaseline` on a cache containing `savegame: "bad"` → null (use a temp dir with `dist/.build-cache.json`).
  - `acceptSavegameBaseline` then `readSavegameBaseline` round-trips (temp dir with `main.scm` bytes and a `utils/globals.txt` containing `Alloc($a, 5000)`); `loadMaxPinnedSlot` returns 5000 for that temp root. Note: `loadMaxPinnedSlot` needs `main.txt` to exist; create an empty one in the temp dir.

- [ ] **Step 2: Run** `deno test scripts/savegame-compat_test.ts` → Expected: FAIL (module not found).

- [ ] **Step 3: Implement.** Refactor `lintProject` to call `readProjectSources` (same results). Implement `loadMaxPinnedSlot` with `parseAllocs` over the combined sources (`main` keyed as `main.txt`). Implement the functions above. SHA-256 via `crypto.subtle.digest` (copy bytes first, as `check-integrity.ts` does now).

- [ ] **Step 4: Run** `deno test scripts/savegame-compat_test.ts scripts/lint-scripts_test.ts` (if the lint test file exists; otherwise only the first) → Expected: PASS.

---

### Task 3: Build stops enforcing `main.scm`, prints status, and stops clobbering the cache

**Files:**
- Modify: `scripts/build.ts`

**Interfaces:**
- Consumes: `readBuildCache`, `updateBuildCache` (Task 1); `currentSavegameStatus` (Task 2).

- [ ] **Step 1: Implementation** (no new unit test: this file runs the full Sanny pipeline; behavior is covered by Task 2 and Task 4 tests and by the verification step below):
  - Delete the `allowMainScmChange` constant (line 68) and remove `{ allowMainScmChange }` from both `checkIntegrityOrExit` calls, passing `cwd` only.
  - Remove the module-level `cachePath` and `hashCache` load (lines ~386–392).
  - `compileIfChanged`: read `const cache = await readBuildCache(cwd)` and compare `cache[inputPath] === hash`.
  - `saveHash(key, hash)`: `await updateBuildCache(Deno.cwd(), key, hash)`.
  - After the post-build integrity check, print the savegame status: `const status = await currentSavegameStatus(cwd)`; for `break` use `say.error` with the reasons and "playtesters: start a new game from the intro", for `note`/`none` use `say.skip`, for `ok` use `say.pass`. Never exit non-zero for these.

- [ ] **Step 2: Verify compile-free:** `deno check scripts/build.ts` → Expected: no type errors.

---

### Task 4: Integrity check drops the `main.scm` step

**Files:**
- Modify: `scripts/check-integrity.ts`
- Modify: `scripts/check-integrity_test.ts`
- Modify: `deno.jsonc` (add the new test files to the `test` task)

- [ ] **Step 1: Update the test first:** in `scripts/check-integrity_test.ts`, delete the `checkMainScmFreeze` test and its import.

- [ ] **Step 2: Run** `deno test scripts/check-integrity_test.ts` → Expected: PASS (the import is gone; remaining tests unchanged).

- [ ] **Step 3: Implement:**
  - Remove `checkMainScmFreeze`, `sha256Hex`, `BUILD_CACHE_REL`, and the step-3 block in `checkAllIntegrity`.
  - Remove `allowMainScmChange` from `IntegrityOptions` and from the `Deno.args` line in the `import.meta.main` block; call `checkIntegrityOrExit(Deno.cwd())`.
  - Update the header comment (item 3) to say `main.scm` is reported by `savegame-compat.ts`, not here.

- [ ] **Step 4: Update `deno.jsonc`:** add `scripts/build-cache_test.ts scripts/savegame-compat_test.ts` to the `test` task's `deno test` list (after `scripts/check-integrity_test.ts`).

- [ ] **Step 5: Run** `deno test scripts/check-integrity_test.ts scripts/build-cache_test.ts scripts/savegame-compat_test.ts` → Expected: PASS.

---

### Task 5: `run` banner on a savegame break

**Files:**
- Modify: `scripts/run.ts`

**Interfaces:**
- Consumes: `currentSavegameStatus` (Task 2).

- [ ] **Step 1: Implement:** after the executable check and before `command.spawn()`, call `const status = await currentSavegameStatus(Deno.cwd())`. If `status.kind === "break"`, print a banner with `say.error` lines: a line of `=` characters, `SAVEGAME BREAK: saves from the last playtest drop will not load`, each reason, then `Playtesters: start a new game from the intro.`, then a line of `=`. If `none`, print one `say.skip` line with the reason. Never exit or skip the launch.

- [ ] **Step 2: Verify:** `deno check scripts/run.ts` → Expected: no type errors.

---

### Task 6: `savegame:accept` task and docs

**Files:**
- Create: `scripts/savegame-accept.ts`
- Modify: `deno.jsonc` (add task `savegame:accept`)
- Modify: `AGENTS.md` (task list)
- Modify: `.agents/skills/split-commits/SKILL.md` (line 34)
- Modify: `docs/superpowers/specs/2026-12-27-savegame-compat-design.md` (status line)

**Interfaces:**
- Consumes: `acceptSavegameBaseline` (Task 2).

- [ ] **Step 1: Implement** `scripts/savegame-accept.ts`: `if (import.meta.main)` calls `acceptSavegameBaseline(Deno.cwd())`, prints the recorded sha, size, and slot via `say.pass`; on a thrown error, `say.error` and `Deno.exit(1)`.

- [ ] **Step 2: Add task** `"savegame:accept": "deno run --allow-read --allow-write=dist scripts/savegame-accept.ts"` in `deno.jsonc`.

- [ ] **Step 3: Docs:**
  - `AGENTS.md`: add a `deno task savegame:accept` line; note in the `run` line that it prints a savegame break banner.
  - `split-commits/SKILL.md` line 34: replace `(FROZEN_MAIN_SCM_BYTES)` with `(savegame status in scripts/savegame-compat.ts)`.
  - Design doc: change Status to "approved, implemented".

- [ ] **Step 4: Verify:** `deno check scripts/savegame-accept.ts` → Expected: no type errors.

---

### Task 7: Full verification

- [ ] **Step 1:** `deno test scripts/build-cache_test.ts scripts/savegame-compat_test.ts scripts/check-integrity_test.ts scripts/ns/geom_test.ts` → Expected: all PASS.
- [ ] **Step 2:** `deno check scripts/build.ts scripts/run.ts scripts/check-integrity.ts scripts/savegame-accept.ts scripts/savegame-compat.ts` → Expected: no errors.
- [ ] **Step 3:** `deno run --allow-read scripts/check-integrity.ts` → Expected: no `main.scm` line. Other pre-existing failures, if any, are reported as they are.
- [ ] **Step 4:** Grep the repo (excluding `research_notes/` and `main.old.txt`) for `allow-main-scm-change` and `FROZEN_MAIN_SCM_BYTES` → Expected: only the design and plan docs mention them.
- [ ] **Step 5:** Do not run `deno task build`, `install`, or `run` as part of verification unless asked: build writes the playtest zip, and `run` launches the game. Report that these were not run.
