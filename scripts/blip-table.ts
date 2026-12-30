// Generates docs/blips.md from every sprite blip in main.txt and threads/.
//
// @remarks RULES states intended visibility and is the source of truth.
// GATES is checked against each contact script: a differing condition list
// fails the test, an unfindable block renders "?". Island comes from the blip's
// X coordinate (> 615 Portland, < -450 Shoreside, otherwise Staunton).
const OUT = "docs/blips.md";

// Sprites repainted by build-hud-txd.ts
const ICONS: Record<string, string> = {
  Luigi: "P (Pentor)",
  Kenji: "H (Hortic)",
  Asuka: "G (Galinda)",
  Catalina: "Y (Yuri)",
  Ray: "Army man (Corporal)",
};

// Intended visibility: [new game, after Callahan, after Lift Bridge, `/` on].
// `/` on means a completed game: no mission contacts, free-roam blips stay.
type Cells = [string, string, string, string];
const all = (cell: string): Cells => [cell, cell, cell, cell];
const RULES: Record<string, Cells> = {
  "Portland Joey": ["per story", "per story", "per story", "-"],
  "Portland Luigi": ["per story", "per story", "per story", "-"],
  "Portland Kenji": ["after smuggling", "after smuggling", "after smuggling", "-"],
  "Portland Love": all("yes"),
  "Portland Savehouse": all("yes"),
  "Portland Tony": all("per story"),
  "Portland Spray": all("wanted/damaged"),
  "Portland Weapon": all("yes"),
  "Portland Bomb": all("after smuggling"),
  "Staunton Asuka": ["-", "until A4", "-", "-"],
  "Staunton Kenji": ["-", "yes", "-", "-"],
  "Staunton Love": ["-", "after 1 G/H", "-", "-"],
  "Staunton Ray": ["-", "-", "until Corporal 3", "-"],
  "Staunton Savehouse": ["-", "yes", "yes", "yes"],
  "Staunton Spray": ["-", "wanted/damaged", "wanted/damaged", "wanted/damaged"],
  "Staunton Weapon": ["-", "yes", "yes", "yes"],
  "Shoreside Asuka": ["-", "-", "after A4", "-"],
  "Shoreside Catalina": ["-", "-", "yes", "-"],
  "Shoreside Savehouse": ["-", "-", "yes", "yes"],
  "Shoreside Spray": ["-", "-", "wanted/damaged", "wanted/damaged"],
  "Shoreside Weapon": ["-", "-", "yes", "yes"],
};

// Each contact script's "hide my blip" condition list (its first `if or` block
// that reads the debug flag).
export interface Gate {
  key: string;
  file: string;
  conditions: string[];
}

const OFF = "$ShoresideTestUnlock == 1";
export const GATES: Gate[] = [
  {
    key: "Staunton Asuka",
    file: "threads/galinda.txt",
    conditions: [
      "$BarrierIND == 1",
      "$StauntonContactsCreated < 2",
      "$GalindaMissionDone >= 4",
      "$OnGalindaMission == 1",
      OFF,
    ],
  },
  {
    key: "Staunton Kenji",
    file: "threads/hortic.txt",
    conditions: [
      "$BarrierIND == 1",
      "$StauntonContactsCreated < 2",
      "$HorticMissionDone >= 3",
      "$OnHorticMission == 1",
      OFF,
    ],
  },
  {
    key: "Staunton Love",
    file: "threads/cult.txt",
    conditions: [
      "$BarrierIND == 1",
      "$StauntonContactsCreated < 2",
      "$CultMissionDone >= 4",
      "$OnCultMission == 1",
      OFF,
    ],
  },
  {
    key: "Staunton Ray",
    file: "threads/phil.txt",
    conditions: [
      "$BarrierCOM == 1",
      "$PhilMissionDone >= 3",
      "$OnPhilMission == 1",
      OFF,
    ],
  },
];

export function checkGate(
  sources: Record<string, string>,
  gate: Gate,
): "match" | "differs" | "unreadable" {
  const blocks = (sources[gate.file] ?? "").matchAll(
    /if or\s*\n([\s\S]*?)\n\s*then\b/g,
  );
  for (const [, body] of blocks) {
    const found = body.split("\n").map((line) => line.trim()).filter(Boolean);
    if (!found.some((line) => line.includes("$ShoresideTestUnlock"))) continue;
    return found.sort().join() === [...gate.conditions].sort().join()
      ? "match"
      : "differs";
  }
  return "unreadable";
}

export async function readSources(): Promise<Record<string, string>> {
  const files = ["main.txt"];
  for await (const entry of Deno.readDir("threads")) {
    if (entry.name.endsWith(".txt")) files.push(`threads/${entry.name}`);
  }
  const sources: Record<string, string> = {};
  for (const file of files.sort()) {
    sources[file] = await Deno.readTextFile(file);
  }
  return sources;
}

export function renderBlipTable(sources: Record<string, string>): string {
  const blip =
    /Blip\.AddSpriteFor\w+\(\s*([^,]+),[^)]*?RadarSprite\.(\w+)\)/g;
  const rows = new Map<string, Set<string>>();
  // Galinda passes her position in variables
  const variables: Record<string, number> = {};
  for (const [file, text] of Object.entries(sources)) {
    for (const [, first, sprite] of text.matchAll(blip)) {
      const x = variables[first] ?? Number(first);
      const xs = Number.isNaN(x)
        ? [...text.matchAll(new RegExp(`${first.trim()} = (-?[\\d.]+)`, "g"))]
          .map((m) => Number(m[1]))
        : [x];
      if (xs.length === 0) throw new Error(`${file}: unknown position ${first}`);
      for (const value of xs) {
        const island = value > 615
          ? "Portland"
          : value < -450
          ? "Shoreside"
          : "Staunton";
        const key = `${island} ${sprite}`;
        rows.set(key, (rows.get(key) ?? new Set()).add(file));
      }
    }
  }
  const order = ["Portland", "Staunton", "Shoreside"];
  const lines = [...rows].sort(([a], [b]) =>
    order.indexOf(a.split(" ")[0]) - order.indexOf(b.split(" ")[0]) ||
    a.localeCompare(b)
  ).map(([key, files]) => {
    const [island, sprite] = key.split(" ");
    const rule = RULES[key];
    if (!rule) throw new Error(`Add a RULES entry for "${key}"`);
    const unknown = GATES.some((gate) =>
      gate.key === key && checkGate(sources, gate) === "unreadable"
    );
    const cells = unknown ? all("?") : rule;
    return `| ${island} | ${ICONS[sprite] ?? sprite} | ${cells.join(" | ")} | ${
      [...files].map((file) => `[${file}](../${file})`).join(", ")
    } |`;
  });
  return [
    "# Radar blips: debug vs. story",
    "",
    "Report generated by `deno task blips` from `scripts/blip-table.ts`.",
    "",
    "| Island | Icon | New game | After Callahan | After Lift Bridge | `/` on | Script |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...lines,
    "",
  ].join("\n");
}

if (import.meta.main) {
  await Deno.writeTextFile(OUT, renderBlipTable(await readSources()));
}
