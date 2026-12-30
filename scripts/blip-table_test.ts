// @remarks Covers the generated report, the script gates and the `/` off
// bridge conditions. It does not run the game.
import { assert, assertEquals } from "@std/assert";
import { checkGate, GATES, readSources, renderBlipTable } from "./blip-table.ts";

Deno.test("docs/blips.md matches the rules and scripts", async () => {
  const doc = await Deno.readTextFile("docs/blips.md");
  assertEquals(
    doc.replaceAll("\r\n", "\n"),
    renderBlipTable(await readSources()),
    "run: deno task blips",
  );
});

Deno.test("script gates agree with the declared rules", async () => {
  const sources = await readSources();
  for (const gate of GATES) {
    assert(
      checkGate(sources, gate) !== "differs",
      `${gate.file}: ${gate.key} gate differs from blip-table.ts`,
    );
  }
});

Deno.test("an unreadable gate is not a failure", () => {
  assertEquals(checkGate({ "a.txt": "" }, {
    key: "x", file: "a.txt", conditions: ["$A == 1"],
  }), "unreadable");
});

Deno.test("`/` lock keeps story-opened bridges", async () => {
  const world = (await readSources())["threads/world.txt"];
  assert(/if \$BleedMissionDone == 0\s+then\s+\$BarrierIND = 1/.test(world));
  assert(/if \$HorticMissionDone < 3\s+then\s+\$BarrierCOM = 1/.test(world));
});
