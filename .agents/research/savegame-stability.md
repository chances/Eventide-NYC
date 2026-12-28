# GTA III Savegame Break Factors: Edit Types

Scope: GTA III PC v1.0, Sanny Builder-compiled `main.scm`, CLEO script changes (`.cs`/`.cm`).
Evidence tags used below:
- **[VERIFIED: source]** checked in a source file I read (URL or path given).
- **[VERIFIED: fetch]** read in a web page extraction (not a raw source file; re-check verbatim before relying on it).
- **[PROJECT: file]** a project assertion. The file is cited. The claim is unverified unless a source is also listed.
- **[UNVERIFIED]** no source found.

Key limit: the reference implementation (re3) was **not reachable**. `github.com/GTAmodding/re3` returns HTTP 451, and the GitHub API returns "Repository access blocked" (DMCA). Codeberg and GitLab searches found no mirror. So nothing below shows what the **game itself** does when it loads a save. What is verified is the **save file layout** (from a third-party parser) and **CLEO's own save-state code** (for CLEO5, see the applicability caveat).

## Edit classification (summary)

| Edit type | Classification | Basis |
|---|---|---|
| Same-size `main.scm` change, code shifted (bytes differ, size equal) | **Unknown (structural risk)** | Saved threads store instruction pointers ([VERIFIED: source] whampson `RunningScript.cs`). Whether the game validates them is unverified. |
| Same-size `main.scm` change, code not shifted, only data bytes differ | **Unknown** | No game-level evidence either way. |
| `main.scm` size change (`MainScriptSize` / `LargestMissionScriptSize` change) | **Unknown (project says break; no evidence)** | These two fields are stored in the save ([VERIFIED: source] `ScriptData.cs`). Game-side check unverified. |
| `varSpace` (global array length) change | **Likely break at the format level; game behavior unknown** | `varSpace` is a length prefix for the saved global array ([VERIFIED: source] `ScriptData.cs`). The parser asserts a fixed total save size ([VERIFIED: source] `SaveFileGTA3.cs`). |
| Using a global slot that already exists in `varSpace` (add use, unused slot) | **Unknown (likely safe)** | Globals are saved as a raw byte array ([VERIFIED: source] `ScriptData.cs`); a never-used slot should hold its prior value. Not tested. |
| Moving or reusing a global slot (meaning change) | **Break risk, unverified at game level** | Raw index-addressed storage means old values are read back under the new meaning (inference from the storage layout). |
| Changing `.cs`/`.cm` CLEO script code only | **Verified safe for the game save file; CLEO-side state effects differ by CLEO build** | The game save has no CLEO block ([VERIFIED: source] block list). CLEO5 keeps its own sidecar, keyed by code checksum ([VERIFIED: source] `CScriptEngine.cpp`). CLEO Redux does not save script status ([VERIFIED: fetch] re.cleo.li). |
| CLEO-band globals (`4900..4999`) | **Persist in the game save** | They sit in the same game global array ([VERIFIED: source] `ScriptData.cs`). "CLEO-only" in the project refers to allocation, not persistence. |
| IDE/IPL/COL/DFF/TXD content change, IDs unchanged | **Likely safe (structural); unverified in game** | Saves store model *indices* and positions, not model geometry ([VERIFIED: source] `Pickup.cs`, `Vehicle.cs`, `CarGenerator.cs`, `Garage.cs`). |
| IDE change that renumbers or inserts model IDs | **Unknown (structural risk)** | Saves store `ModelIndex` values in pickups, vehicles, car generators, garages ([VERIFIED: source]). |
| strings.fxt / text edits | **Verified safe (structural)** | No FXT key is referenced by any save field I found; only a literal mission-name string and short thread names are stored ([VERIFIED: source] `SimpleVariables.cs`, `RunningScript.cs`). |
| Adding pickups via `main.scm` | **Unknown; adds a `MainScriptSize` change** | Pickups are saved as pool records ([VERIFIED: source] `PickupData.cs`). |
| Adding pickups/vehicles via CLEO | **Unknown; avoids the `main.scm` size field** | Same pool is saved ([VERIFIED: source]). That CLEO-created pool entries persist is an inference. |

---

## 1. Does a same-size `main.scm` change break saves? Why or why not?

### Takeaway
Nothing I found proves or disproves that a same-size `main.scm` change breaks saves in GTA III 1.0. The save format stores running-thread instruction pointers and global variable values. So a change that shifts code while keeping the size is a structural risk. The CLEO5 source's own validation only catches instruction pointers that land on invalid opcodes, which is weaker than a semantic check.

### Cited Findings
- The save's script block (`SCR`) holds: a length-prefixed global array (`varSpace`), `MainScriptSize`, `LargestMissionScriptSize`, `NumberOfMissionScripts`, and a list of running threads (name, instruction pointer, stack, 16 locals). — [VERIFIED: source] [ScriptData.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/ScriptData.cs), [RunningScript.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/RunningScript.cs). Checked by reading `ReadData` and `WriteData`.
- The `main.scm` code bytes are **not** stored in the save. Only the global array, the sizes, and the thread state are. — [VERIFIED: source] same files. The block list in `SaveFileGTA3.cs` has no code block.
- The thread's `m_ip` is a plain `int`. The parser does not document whether it is absolute or relative. — [VERIFIED: source] `RunningScript.cs` (no comment on `m_ip`).
- CLEO5's save validation says a restored thread's offset is "absolute offsets into the script space" and checks whether the opcode at that offset is supported by CLEO's opcode table. If not, it shows a `SAVE_FILE_MISMATCH` error. — [VERIFIED: source] [CScriptEngine.cpp](https://github.com/cleolibrary/CLEO5/blob/master/source/CScriptEngine.cpp) `ValidateScriptsAfterSaveLoad` (lines ~402–457). This check only catches instruction pointers that land on invalid opcodes. It does not catch a valid opcode at the wrong place. It is also a CLEO check, and its applicability to GTA III 1.0 is not established (see Gaps).
- SCFIX-Liberty (third-party, replaces `main.scm`) states: "At this point it's incompatible with old save files made with original scm." No mechanism is given. — [VERIFIED: fetch] [SCFIX-Liberty page](https://libertycity.net/files/gta-3/239531-scfix-liberty-script-fixes-content.html). This is a community author's claim, not a test.
- Project: `AGENTS.md` says changing the byte size of `main.scm` "invalidates existing savegames." No evidence cited. — [PROJECT: AGENTS.md]. Unverified.
- Project: `scripts/check-integrity.ts` enforces a `main.scm` SHA-256 baseline in `dist/.build-cache.json`. This is a build-time guard. It is not evidence about save behavior. — [PROJECT: scripts/check-integrity.ts].

### Inferences
- A same-size change that moves code can leave a saved instruction pointer pointing into the middle of an instruction. Whether the game then fails, misbehaves, or silently continues is unknown.
- A same-size change that leaves code positions unchanged (for example only data bytes or a changed constant) should not change the save layout. This is an inference from the layout; not tested.

### Gaps
- What the game does on load with a mismatched `MainScriptSize` or `varSpace`: **unknown**. re3 is unreachable. No GTA III wiki page on this was found. The GTAModding wiki page for saves covers GTA III only by reference to a separate article, and does not describe script sizes ([VERIFIED: fetch] [gtamods.com/wiki/Savegame](https://gtamods.com/wiki/Savegame)).
- Whether the game checks thread instruction pointers on load: **unknown**.
- A GTAForums thread about a mission script corrupting saves was found (forums.gtaforums.com topic 1005069). Fetch returned HTTP 403. Not read.

---

## 2. Do CLEO script changes (`.cs`/`.cm`) break saves? Do they add state to saves?

### Takeaway
Editing CLEO script code does not change the game's `.b` save layout, because the layout has no CLEO block ([VERIFIED: source]). CLEO can keep its own state, but where it stores it depends on the CLEO build. CLEO5 writes a sidecar file per save slot, matched to scripts by code checksum. The project targets `III.CLEO` and `CLEO Redux`. The CLEO Redux docs say it does **not** save script status.

### Cited Findings
- **Game save layout, no CLEO block.** The GTA III block list is: SimpleVars, Scripts (`SCR`), PedPool, Garages, VehiclePool, ObjectPool, Paths, Cranes, Pickups, PhoneInfo, RestartPoints, RadarBlips, Zones, Gangs, CarGenerators, ParticleObjects, AudioScriptObjects, PlayerInfo, Stats, Streaming, PedTypeInfo. — [VERIFIED: source] [SaveFileGTA3.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/SaveFileGTA3.cs) (`ReadData` and `WriteData`).
- **CLEO5 writes a separate sidecar file** `cleo_saves\cs<slot>.sav` on each game save, through a hook on the game's `SaveScmData` call. It stores a header, 1024 CLEO variables (`CleoVariables[0x400]`), per-thread info for threads with `save_this_custom_script` enabled, and a list of stopped script hashes. — [VERIFIED: source] [CScriptEngine.cpp](https://github.com/cleolibrary/CLEO5/blob/master/source/CScriptEngine.cpp) (`SaveState`, `LoadState`, `HOOK_SaveScmData`).
- **Restore is keyed by code checksum.** A saved thread is re-applied only if `safe_info[i].hash == cs->GetCodeChecksum()`. A changed script (different checksum) does not get its saved state back. — [VERIFIED: source] same file, custom-script load path (~lines 540–560).
- **CLEO5 changelog** documents the `save_this_custom_script` feature and the `BeforeSave` / `AfterSave` callbacks. — [VERIFIED: source] [CHANGELOG.md](https://github.com/cleolibrary/CLEO5/blob/master/CHANGELOG.md) (5.5.1 and 5.5.0 entries).
- **CLEO5 applicability to GTA III 1.0 is not established.** Its `CGameVersionManager.cpp` address table has `MA_CALL_SAVE_SCM_DATA` at `0x005D14D5` for `GV_US10`. The CLEO5 README and CHANGELOG do not mention GTA III. I did not confirm which game that table row belongs to. — [VERIFIED: source] [CGameVersionManager.cpp](https://github.com/cleolibrary/CLEO5/blob/master/source/CGameVersionManager.cpp); applicability [UNVERIFIED].
- **CLEO Redux does not save script status.** Quote (WebFetch extraction): "CLEO Redux does not support saving the script status (a feature of CLEO Library)." — [VERIFIED: fetch] [re.cleo.li docs](https://re.cleo.li/docs/en/print.html), Compiled Scripts section. Verbatim wording should be re-checked in a browser.
- **CLEO Redux guidance:** "Minimize the usage of global variables as they might conflict with other scripts." — [VERIFIED: fetch] same page. No persistence claim.
- **CLEO4 readme:** individual third-party scripts "cannot be guaranteed to work." — [VERIFIED: fetch] (search extract; CLEO4 readme not read in full).
- Project: `docs/car_sales_side_mission.md` says CLEO-only globals in `4978..4984` keep "existing savegames 100% compatible." — [PROJECT: docs/car_sales_side_mission.md]. Unverified.

### Inferences
- A CLEO script file edit is safe for the game `.b` file in any CLEO build, because CLEO state is not in that file. This is inferred from the layout; CLEO's own sidecar is a separate concern.
- Under CLEO5, editing a CLEO script that uses `save_this_custom_script` will drop its saved thread state (checksum mismatch). Under CLEO Redux, there is no saved script status at all, per its docs.
- Under the project's stated CLEO globals, the **game** save is affected whenever those globals change meaning (see section 3).

### Gaps
- Whether `III.CLEO` (classic) stores any sidecar state: **not checked**.
- Whether the `cleo_saves` sidecar is written for GTA III builds: **not verified**.

---

## 3. Do changes to global variable slots (add, move, reuse) break saves?

### Takeaway
Global values are saved as a raw byte array. A slot's saved value comes back under whatever meaning the slot has in the new `main.scm`. So moving or reusing a slot changes what the old value means. Adding a previously unused slot inside the existing `varSpace` is probably safe. Changing `varSpace` itself changes the save's block size.

### Cited Findings
- Globals are stored as `ScriptSpace`, a byte array whose length is `varSpace` (written as a length prefix, then the raw bytes). Values are read by byte offset (`index * 4`). — [VERIFIED: source] [ScriptData.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/ScriptData.cs) (`ReadData`, `WriteData`, `GetGlobal`, `SetGlobal`).
- The parser's save layout hard-codes `DataSize = 0x31400` and asserts that the sum of block sizes equals it. `SizeOfGameInBytes` is written into SimpleVars as this constant. A change to `varSpace` would change the `SCR` block length, so the parser's own assertion would fail. — [VERIFIED: source] [SaveFileGTA3.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/SaveFileGTA3.cs) (`DataSize`, `expectedDataSize`, `Debug.Assert`) and [SimpleVariables.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/SimpleVariables.cs). Whether the **game** rejects such saves: unverified.
- Sanny Builder's GTA III limits page lists a main script size of 131072 bytes and a global variable limit of 16381. — [VERIFIED: fetch] [gta-limits](https://docs.sannybuilder.com/scm-documentation/gta-limits). The page says nothing about saves.
- Project: `utils/globals.txt` says "Updating slots above 5172 updates main.scm's varSpace." — [PROJECT: utils/globals.txt]. No citation. Consistent with the layout above.
- Project: `docs/property_template.md` says a flag should use "main.scm's saved global range (`< 5202`)". — [PROJECT: docs/property_template.md]. No citation. Does not match the 16381 limit on the Sanny page; the project's number may be a self-imposed band. Not explained by any source.
- Project: `AGENTS.md` says the CLEO-only band `4900..4999` lives "inside threads/*.txt" and keeps `main.scm` frozen. — [PROJECT: utils/globals.txt, AGENTS.md]. The slots are in the same saved global array, so they **do** persist in the game save.
- Project: `docs/seasonal_changes.md` says CLEO globals in `4906..4999` keep saves compatible. — [PROJECT: docs/seasonal_changes.md]. Unverified.

### Inferences
- "CLEO-only" in the project means "allocated by CLEO," not "not saved." The `4900..4999` band is saved with the game.
- Reusing a slot that a saved game already wrote to will read back the old value under the new meaning.

### Gaps
- Whether the game validates `varSpace` on load: **unknown**.
- Whether the 5202 / 5172 numbers in the project correspond to a real limit: **no source found**.

---

## 4. Do IDE/IPL/COL/DFF/TXD asset changes break saves?

### Takeaway
Saves do not store model geometry, textures, or collision. They store **model indices** (for pickups, vehicles, car generators, garages) and **positions**. So changing a model's content without changing its ID is structurally safe. Renumbering or inserting IDs is a structural risk. Static IPL placements are not, as far as the save layout shows, stored per object.

### Cited Findings
- Pickup save record: `Type`, `HasBeenPickedUp`, `Value`, `ObjectIndex`, `RegenerationTime`, `ModelIndex` (`int16`), `PoolIndex`, `Position`. — [VERIFIED: source] [Pickup.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/Pickup.cs). Pool max: `MaxNumPickups = 336`; collected list of 20. — [VERIFIED: source] [PickupData.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/PickupData.cs).
- Vehicle save record: `ModelIndex` (`short`). — [VERIFIED: source] [Vehicle.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/Vehicle.cs).
- Car generator: `Model` (`int32`). Garage: `TargetModelIndex` (`int32`). — [VERIFIED: source] [CarGenerator.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/CarGenerator.cs), [Garage.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/Garage.cs).
- Streaming state: `ModelFlags` array of 200 entries. — [VERIFIED: source] [Streaming.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/Streaming.cs). The parser does not say what index means which model.
- Project: `AGENTS.md` says new freeroam pickups, blips, garages, car generators go via CLEO to keep `main.scm` frozen. — [PROJECT: AGENTS.md]. Does not address model IDs.
- Project: `docs/map_references/` and `docs/*_map_reference.md` contain IDE/IPL/COL extracts. No save-related claim found in them.

### Inferences
- Changing `.dff`, `.txd`, or `.col` contents without changing IDs or positions: structurally safe.
- Inserting or renumbering model IDs in IDE (shifting later IDs): saved `ModelIndex` values would point at different models. Likely break for pickups/vehicles that were saved with the old IDs.
- Static IPL placements are probably not in the save (they are not in the pool records above), so IPL edits are probably safe. Not verified.

### Gaps
- Whether the game validates a saved `ModelIndex` against the loaded model table: **unknown**.
- Whether IPL-placed objects are ever written to `ObjectPool`: **not verified**.

---

## 5. Do changes to `strings.fxt` or other text data break saves?

### Takeaway
No save field I found references FXT keys. The only text stored is a fixed-length mission-name string, plus short thread names. So `strings.fxt` text edits are structurally safe. Changing a literal string stored in a save (the last mission name) can change how an old save reads.

### Cited Findings
- `LastMissionPassedName`: a Unicode string of fixed maximum length, written in the `SimpleVars` block. — [VERIFIED: source] [SimpleVariables.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/SimpleVariables.cs).
- Running thread names: `MaxNameLength = 8`. — [VERIFIED: source] [RunningScript.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/RunningScript.cs).
- Zone names are read as a fixed-length string. — [VERIFIED: source] [Zone.cs](https://github.com/whampson/gta-save-data/blob/master/GTASaveData.GTA3/Zone.cs).
- Project: `AGENTS.md` says never write `~s~` in `strings.fxt`. — [PROJECT: AGENTS.md]. Not a save claim.

### Inferences
- Editing `strings.fxt` values or adding keys does not change any save field I found.

### Gaps
- Whether the game reads any saved text back through `strings.fxt`: **not found**.

---

## 6. Do new pickups or vehicles added through `main.scm` vs CLEO change save compatibility?

### Takeaway
Pickups and vehicles are saved as pool records, so new ones created at runtime (by either route) end up in later saves. The difference is that `main.scm` changes `MainScriptSize`, which is a saved field whose effect is unknown. CLEO avoids that change. Whether CLEO-created pool entries persist in saves is an inference from the pool layout.

### Cited Findings
- Pickups and vehicles are in saved pools (`PickupData`, `VehiclePool`, `CarGenerators`, `Garages`). — [VERIFIED: source] `SaveFileGTA3.cs`, `PickupData.cs`, `VehiclePool.cs`.
- `MainScriptSize` and `LargestMissionScriptSize` are saved integers. — [VERIFIED: source] `ScriptData.cs`.
- Project: `AGENTS.md` says new pickups, blips, garages, car generators must go through CLEO so that `main.scm` stays frozen. — [PROJECT: AGENTS.md]. No evidence cited.
- Project: `AGENTS.md` pickup ceiling "`PACKAGE_COUNT` `100`" and "`336`-slot pool limit." — [PROJECT: AGENTS.md]. The `336` matches the parser's `MaxNumPickups` constant. — [VERIFIED: source] `PickupData.cs`.

### Inferences
- A pickup or vehicle created by CLEO at runtime goes into the same pool, so it should be written into a later save. The project's one-time global guard then prevents duplicates. This should be tested in-game by the user; agents do not drive the game (per `AGENTS.md`).
- A `main.scm` pickup adds a code-size change to the save. This is the main structural difference.

### Gaps
- Whether the game refuses to load saves with a changed `MainScriptSize`: **unknown**.
- Whether a CLEO-spawned pickup persists in a save: **not verified**.

---

## Project assertions and their evidence status

| Assertion | File | Evidence cited | Status |
|---|---|---|---|
| Changing `main.scm` byte size invalidates saves | `AGENTS.md` | none | Unverified |
| CLEO-only spawns keep saves "100% compatible" | `AGENTS.md`, `docs/car_sales_side_mission.md` | none | Unverified |
| Updating slots above 5172 updates `varSpace` | `utils/globals.txt` | none | Structurally consistent (`varSpace` is a saved length); not a game-behavior claim |
| Saved global range `< 5202` | `docs/property_template.md` | none | No source found |
| CLEO globals `4906..4999` keep saves compatible | `docs/seasonal_changes.md` | none | Unverified |
| `main.scm` SHA-256 freeze | `scripts/check-integrity.ts` | n/a (build guard) | Enforced by the project; not evidence about saves |

## Sources

Verified in source (read raw files):
- [whampson/gta-save-data, GTA III save parser](https://github.com/whampson/gta-save-data) (files linked inline above)
- [cleolibrary/CLEO5](https://github.com/cleolibrary/CLEO5): `source/CScriptEngine.cpp`, `source/CGameVersionManager.cpp`, `CHANGELOG.md`, `README.md`

Verified by web fetch (not raw source; re-check):
- [re.cleo.li docs](https://re.cleo.li/docs/en/print.html)
- [Sanny Builder GTA limits](https://docs.sannybuilder.com/scm-documentation/gta-limits)
- [GTAModding wiki, Savegame](https://gtamods.com/wiki/Savegame)
- [SCFIX-Liberty](https://libertycity.net/files/gta-3/239531-scfix-liberty-script-fixes-content.html)

Not reachable:
- re3 (`github.com/GTAmodding/re3`): HTTP 451 on github.com; API "Repository access blocked" (DMCA). No mirror found on Codeberg or GitLab.
- GTAForums save-corruption thread (topic 1005069): HTTP 403.
- Sanny Builder help (`D:/Applications/GTA/SannyBuilder/help`): only `.chm` files, not read.

## Gaps summary (all questions)
1. The game's own load-time checks (`MainScriptSize`, `varSpace`, `SizeOfGameInBytes`, thread instruction pointers, `ModelIndex` validity). Blocked by re3 being unreachable.
2. Whether CLEO5's sidecar mechanism applies to GTA III 1.0. The CLEO5 README and changelog do not mention GTA III.
3. Whether `III.CLEO` or CLEO Redux writes any sidecar state for GTA III.
4. Whether IPL-placed objects are stored in the save.
5. The origin of the project's `5172`, `5202`, and `4900..4999` numbers.
