Make the Skelington more defensive
Skellingtons _never_ run away, they fuck you up
They fight you, and they rob you

But what about (Benny)[https://www.youtube.com/watch?v=z6FLzjhxudQ]? He just wants to drive a Taxi! 

Build a Work mechanic for King of the Frosties that advances time by 6 hours.

Move anything unrelated to traffic outside of TrafficLaw.

Confirm whether or not the speedometer is physically accurate.

## Police Scanner Implementation Plan

### Design Summary
- **Lore & Acquisition:** A personal, modified/stolen handheld scanner that patches into any car's stereo. First acquired after Pentor mentions the cops will be sniffing around, directing the player to the **Pawn Shop near Ammu-Nation in Portland**.
- **Radio Integration (`Radio.asi`):** Selectable station in the car radio cycle when owned; **hidden** from the cycle when unowned or confiscated. Obeys `Radio.asi` terrain/tunnel signal static.
- **Audio & Intel:** Hybrid audio (vanilla GTA III police dispatch clips for routine/wanted chatter + custom Eventide III clips for story, tactical, and jamming cues). Provides audio callouts (district, roadblocks, incoming patrols, nearby crimes/gang fights) plus a brief temporary radar blip/flash while tuned in.
- **Lockouts & Recovery:**
  - **Busted:** Confiscated on any Busted (first bust triggers a Help Message explaining confiscation and rebuy). Rebuy at the Portland Pawn Shop for a modest cash fee.
  - **Tactical/Story:** At **5–6 stars** or during story crackdowns, plays a brief *"switching to encrypted/tactical channel"* cue followed by garbled/static interference until heat drops or the crackdown ends.
- **Bad Faith Actors Jamming:** Localized jamming zones around their turf, convoys, or missions. Jams the Police Scanner (and weak FM) with heavy static and delays/blocks LCPD dispatch inside the jam radius. Jammers are physical objects/vans that can be destroyed or disabled to clear the interference and restore LCPD dispatch.

### Implementation Phases

1. **State, Acquisition & Busted Confiscation (CLEO + `data/CLEO/strings.fxt`)**
   - Add CLEO-managed state (scanner owned, first-bust help shown, story tactical-lockout active) in `threads/` without modifying `main.scm` (preserving savegame compatibility).
   - Add Pentor story hook directing the player to the Portland Pawn Shop near Ammu-Nation.
   - Add Pawn Shop purchase/rebuy trigger using a persistent sphere (`Sphere.Create` / `Sphere.Remove`, coords/ground `Z` verified against IDE/IPL/COL) for initial pickup and post-Busted rebuy.
   - Monitor Busted state (`OFF_PLAYERINFO_WB_STATE == 2` / CLEO busted check) to confiscate the scanner and display a one-time `strings.fxt` Help Message (using `~w~` color resets).

2. **`Radio.asi` Station Cycle & Tactical Lockout (`plugins/Radio/`)**
   - Expose the Police Scanner in the car radio cycle (`Radio.cpp` / `ADDR_MUSIC_GET_CAR_TUNING` / `ADDR_MUSIC_GET_NEXT_CAR_TUNING`) only when the player owns the scanner.
   - Route scanner audio through `RadioSignal.hpp` / `RadioDsp.hpp` so it inherits terrain, building, and tunnel static attenuation.
   - Add 5–6 star and story-crackdown tactical lockout state: play the *"switching to encrypted/tactical channel"* cue, then loop garbled/static interference until cleared.

3. **Hybrid Dispatch Audio & Live Intel (`plugins/Radio/` + CLEO)**
   - Wire vanilla GTA III dispatch clips for ambient chatter and wanted-level callouts, alongside custom Eventide III audio assets for story, tactical, and jamming cues.
   - Detect nearby police patrols, roadblocks, and active crimes/gang fights; trigger matching district/event audio callouts and a brief temporary radar blip/flash when tuned to the Police Scanner.

4. **Bad Faith Actors Jamming & Counterplay (`plugins/Radio/` + CLEO)**
   - Support dynamic jamming zone coordinates/radii (shared between CLEO mission/turf scripts and `Radio.asi`).
   - Inside a jam radius: apply heavy static/interference to the Police Scanner (and weak FM stations), suppress scanner intel/blips, and delay/block LCPD dispatch response.
   - Spawn physical jammer props/vans for Bad Faith Actors; destroying or disabling the jammer removes its zone, clears the static, and restores LCPD dispatch.

### Verification
- Compile CLEO scripts and `Radio.asi`, run `deno task build`, verify `gta3.exe` is not running, then run `deno task install`.
- Verify in-game: hidden before Pawn Shop pickup, tunable in any car once owned, tunnel/terrain static works, 5-star tactical lockout plays cue + garbled static, Busted confiscates + shows Help Message + allows Pawn Shop rebuy, and destroying a Bad Faith Actors jammer clears interference and restores dispatch.
