# Garbage Collection Side-Mission Plan — "Night Shift" (_Eventide III_)

Design blueprint for a **Trashmaster (`#TRASH`)** shady disposal & Eventide debris-clearing side-mission, created after removing `#TRASH` from the Pike Creek Import/Export garage (where the truck's roof height exceeds the `impexpsubgrgdoor` clearance).

> [!NOTE]
> **Status:** Concept / Design Blueprint (Pending Implementation)  
> **Vehicle:** Trashmaster (`#TRASH`, model ID `98`)  
> **Architecture:** Pure CLEO (`threads/garbage.txt` -> `garbage.cs` + `threads/garbage_m.txt` -> `garbage_m.cm`) using CLEO-band globals (`utils/globals.txt`) so `main.scm` stays frozen and existing savegames remain 100% compatible.

---

## 1. Premise & Lore Fit

Between gang turf hits, AmCo. off-the-books freight leaks, and unstable _Eventide_ / _Enbenite_ bleed-through debris washing into Liberty City's alleys after the bridge barrier breaches, somebody has to haul the mess away before LCPD forensics, City Hall auditors, or panicked civilians stumble onto it.

Instead of a sterile daytime municipal route, hopping into a **Trashmaster** opens an underground **"Night Shift"** disposal hustle: picking up shady gang/corporate drops and volatile Eventide debris across unlocked boroughs and hauling compacted loads to industrial dump sites.

---

## 2. Trigger, Availability & Time-of-Day Hook

- **Entry Trigger:**
  - **Sub-Mission Key (`Caps Lock` / `R3`)** inside any `#TRASH` while `$Intro_Passed == 1` and `$onmission == 0`.
  - Add a CLEO-spawned `#TRASH` CarGenerator (one-time global check in `threads/world.txt` or `threads/garbage.txt`) at **Harwood Junkyard** (Portland) and **Pike Creek Industrial Yard** (Shoreside) so players do not have to hunt random traffic for one.
- **Late-Night Theme (`20:00 – 05:00`):**
  - Standard disposal shifts can run at any hour, while **Night Shift (`20:00 – 05:00`)** pays a **1.5×–2× hazard multiplier** and unlocks the high-pay **Hot Drop** and **Eventide Containment** contracts. _(Open decision: optionally gate the entire side-mission to `20:00 – 05:00` or let the depot advance the clock to `21:00` on start.)_
- **Island-Aware Routing:**
  - Routes stay strictly within currently unlocked islands (`$BarrierIND`, `$BarrierCOM`) so the truck never routes across sealed bridges or tunnels.

---

## 3. Core Gameplay Loop (3 Pickup Archetypes + Final Dump)

Each shift assigns **3–5 pickup sites** across the active borough (scaling with tier), followed by a **Final Disposal Run** to the island's dump site.

### Archetype A — Shady Alley Drops (Gang / AmCo. Evidence)
- Pull the Trashmaster into a tight back-alley dumpster bay or loading dock (e.g. Chinatown/Red Light alleys, Bedford Point/Torrington docks, Pike Creek warehouses) and hold stopped inside a persistent `Sphere.Create(...)` marker for **3 seconds** while the compactor cycles (audio cue + truck shake/brake lock).
- **Complications:**
  - **Hot Drop:** A 1★–2★ LCPD patrol check or rival gang lookout spawns nearby while compacting; either fight them off on foot or use the Trashmaster's mass to smash clear.
  - **Quiet Drop:** Bonus payout if you clear the drop without alerting police or damaging the truck below `700` HP.

### Archetype B — Eventide / Bleed-Through Debris Clearing
- Volatile _Enbenite_-tainted crates, charred shards, or miasma-soaked rubble spawn at bleed-through pockets (rendered with custom prop/debris objects and subtle dark-violet/amber particle/corona cues).
- **Containment Mechanic:**
  - Once you compact an Eventide debris pile into the hopper, a **Containment Stability** timer/meter starts ticking down (or vents miasma smoke behind the truck).
  - Collecting multiple Eventide piles in one load stacks the payout multiplier, rewarding players who chain risky pickups before racing to the disposal site.
  - Letting containment hit `0` (or flipping/destroying the truck) fails the run.

### Archetype C — Final Disposal / Incineration Cash-In
- Once all pickups in the shift are loaded (or whenever the player cashes in early after at least 1 Eventide load), haul the Trashmaster to the borough's drop zone and stop inside the dump sphere to clear the hopper and collect pay:

| Borough | Disposal Site | Approximate Area (Verify COL/IPL Before Implementation) |
| --- | --- | --- |
| **Portland (Act 1)** | **Harwood Junkyard / Crusher** | `ind_land054` / `crushercrush` yard (`~1139.5, 50.0–60.4`, verify flat approach `Z`) |
| **Staunton Island (Act 2)** | **Fort Staunton Construction Pit** or **Newport Docks Slip** | Open yard with wide turning clearance for `#TRASH` |
| **Shoreside Vale (Act 3)** | **Pike Creek Industrial Yard** or **Cochrane Dam Outflow** | `sub_indland08` / Pike Creek yard (`~-1164, 92`) with wide open apron |

---

## 4. Progression & Rewards

| Milestone | Unlock / Reward |
| --- | --- |
| **Per Shift Completed** | Escalating cash payout (`$1,500` -> `$8,000+`) × Night Shift bonus × Eventide debris multiplier × clean-truck bonus |
| **Shift Tier 5 (Portland Cleared)** | Guaranteed parked `#TRASH` generator at Harwood Junkyard + free Body Armor pickup by the crusher office |
| **Shift Tier 10 (Staunton Cleared)** | Reinforced shift Trashmaster (higher collision/bullet durability during disposal runs) |
| **Shift Tier 15 (All Boroughs / Mastery)** | **No-Questions-Asked Disposal Perk:** Delivering a shady/Eventide load automatically clears up to 2★ wanted level upon dumping at any disposal site, plus repeatable endless high-stakes Night Shifts |

---

## 5. Technical Notes & Repo Rules Compliance

- **Savegame Compatibility (CLEO-Only):** Keep `main.scm` frozen; allocate pinned CLEO globals in `utils/globals.txt` (e.g. `$GarbageShiftsDone`, `$OnGarbageMission`, `$TrashGenSpawned`).
- **Persistent Spheres Only:** Never pass `True` to `Player.LocateInCar3D` / `Player.LocateOnFoot3D`; spawn/remove visible markers exclusively via `Sphere.Create(...)` and `Sphere.Remove(...)` on trigger, pass, and fail cleanup.
- **Verify All Drop & Dump Coordinates:** Check every alley clearance (Trashmaster width/height/turning radius) and ground `Z` against `docs/{portland,staunton,shoreside}_map_reference.md` and `.ipl`/`.col` files before scripting—avoid tight dead-end alleys where `#TRASH` can wedge.
- **Strings (`data/CLEO/strings.fxt`):** Use `~w~` (never `~s~`) for white text resets, and generic terms (`truck` / `garbage truck`) in mission prompts unless naming the Trashmaster explicitly.
- **`TrafficLaw.asi` Compatibility:** Setting `$onmission = 1` automatically suspends endgame traffic citations during timed containment runs.

---

## 6. Open Design Questions (Before Implementation)

1. **Time Window:** Should Night Shift be strictly playable between `20:00` and `05:00`, or playable anytime with a Night Shift payout/event bonus?
2. **Pickup Interaction:** Should loading happen automatically by holding stopped in the sphere for 3 seconds (staying in the cab), or should the player step out on foot to toss bags/debris into the rear hopper?
3. **Structure:** Continuous escalating levels in one session (like Paramedic/Vigilante, Levels 1–12), or discrete selectable shifts/contracts with saved progress (like [`car_sales_side_mission.md`](car_sales_side_mission.md))?
