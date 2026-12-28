import type { IdeEntry } from "../types.ts";

export function parseIde(text: string, sourceFile: string): IdeEntry[] {
  const out: IdeEntry[] = [];
  let section: "" | "objs" | "tobj" = "";

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const lower = line.toLowerCase();
    if (lower === "objs") {
      section = "objs";
      continue;
    }
    if (lower === "tobj") {
      section = "tobj";
      continue;
    }
    if (lower === "end") {
      section = "";
      continue;
    }
    if (!section) continue;

    const parts = line.split(/[,\s]+/).filter(Boolean);
    if (parts.length < 5) continue;

    const id = Number.parseInt(parts[0], 10);
    if (!Number.isFinite(id)) continue;
    const name = parts[1];
    const txd = parts[2];
    const meshCount = Number.parseInt(parts[3], 10) || 1;
    const drawDist = Number.parseFloat(parts[4]) || 0;
    const flags = parts.length >= 6 ? Number.parseInt(parts[5], 10) || 0 : 0;

    out.push({
      id,
      name,
      txd,
      meshCount,
      drawDist,
      flags,
      sourceFile,
      isTimed: section === "tobj",
    });
  }

  return out;
}
