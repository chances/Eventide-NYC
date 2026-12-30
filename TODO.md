## Upstate Insane Asylum

Model and swap out the temporary Portland hospital for a one that fits the area, e.g. a community hospital.

## Driving

New ASI plugin or a buncha sprite magic for a graphical speedometer, with a dial, a needle, a check-engine light (car health below 25%) to kill the uggo text-based speed and car health indicators.

### Traffic

- Confirm whether the speedometer is physically accurate
- Move anything unrelated to traffic outside of `TrafficLaw`

### Skelton Taxi Driver

Make the Skelington more defensive
Skellingtons _never_ run away, they fuck you up
They fight you, and they rob you

But what about (Benny)[https://www.youtube.com/watch?v=z6FLzjhxudQ]? He just wants to drive a Taxi! 

Build a Work mechanic for King of the Frosties that advances time by 6 hours.

## Police Scanner

See [Police Scanner Implementation Plan](.agents/plans/police-scanner.md).

## Build Artifacts

- Generate the `data/maps/**/*.col` archives the generators still patch in place
- Stop generators rewriting tracked IDE and IPL files
- Make `build-carlist-signs.ts` produce the same TXD bytes on every run

## Debug Mode (`/`)

- [ ] Portland mission triggers stay live while `/` hides their blips. Blocking them needs a `main.scm` change, which breaks savegames.
- [ ] Confirm whether global slot 5224 (`$ShoresideTestUnlock`) survives a save reload.
- [ ] In-game check: `/` on hides mission blips and opens bridges and the north tunnel; `/` off keeps story-opened bridges.
