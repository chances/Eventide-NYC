# Savegame compatibility check (design)

Date: 2026-12-27
Status: approved and implemented (plan: `docs/superpowers/plans/2026-12-27-savegame-compat.md`)

## Intent

Dev builds must never block on `main.scm`. Playtesters must learn loudly when a save from the last drop will not load.

## Goals

- `deno task build` never fails because `main.scm` changed. It prints the compatibility status.
- `--allow-main-scm-change` is removed.
- `deno task run` prints a heavy banner before launch when a break is detected: playtesters must start a new game from the intro.

## Non-goals

- Proving a save loads. Only the break rule below is checked.
- Changing `main.txt` or any existing `main.scm` behavior.

## Break rule (chosen by you)

A break is either:
- the highest pinned global slot changed (computed from `Alloc(...)` pins in `utils/globals.txt` and included files), or
- `main.scm` size changed.

Any other byte change to `main.scm` is reported as a non-break note ("same-size edits are not checked"), not a break.

## Baseline

- Stored in `dist/.build-cache.json` (gitignored, local), as you chose.
- Holds `main.scm` SHA-256, size, and highest pinned slot.
- Advance rule: explicit `deno task savegame:accept` after each playtest drop (your choice). Builds never advance it.

## Parts

1. `scripts/check-integrity.ts`: replace the hash-equality failure with the break rule. Output: `break` or `note`.
2. `scripts/build.ts`: remove the flag. Print the status. Fix the stale-cache overwrite: `saveHash` writes a copy loaded at startup, which can erase the baseline written earlier in the same run. Use read-merge-write.
3. `scripts/run.ts`: before launch, print the banner when the status is `break`. Do not block launch.
4. Remove `--allow-main-scm-change` from docs and `split-commits` SKILL.md (`FROZEN_MAIN_SCM_BYTES` is stale).

## Unverified (stated, not assumed)

- The main.scm header layout, and whether the game validates size, global count, or thread pointers on load. re3 was unreachable; the research subagents were blocked by the auto-mode classifier.
- Repo sources disagree on the frozen `varSpace`: `utils/globals.txt` says slots above 5172 change it, `utils/act2_globals.txt` says frozen at 5166. The implementation must resolve this against the compiled file.
- CLEO script edits: the edit-types note says safe, but CLEO5's sidecar behavior for GTA III 1.0 is unverified.

## Decisions

- Baseline location: `dist/.build-cache.json` (you chose).
- Break rule: highest pinned slot or main.scm size (you chose).
- Baseline advance: explicit `deno task savegame:accept` (you chose).
