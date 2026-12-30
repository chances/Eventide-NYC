import { walk } from "@std/fs/walk";

/**
 * Orders an IPL's `inst` lines by object id. Lines sharing an id keep their
 * relative order, and comment or blank lines stay with the line below them.
 */
export function sortInstById(text: string): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === "inst");
  if (start < 0) return text;
  const end = lines.findIndex((l, i) => i > start && l.trim() === "end");
  if (end < 0) return text;

  const entries: { id: number; lines: string[] }[] = [];
  let pending: string[] = [];
  for (const line of lines.slice(start + 1, end)) {
    pending.push(line);
    const id = line.match(/^\s*(\d+)\s*,/);
    if (!id) continue;
    entries.push({ id: Number(id[1]), lines: pending });
    pending = [];
  }
  entries.sort((a, b) => a.id - b.id);

  return [
    ...lines.slice(0, start + 1),
    ...entries.flatMap((e) => e.lines),
    ...pending,
    ...lines.slice(end),
  ].join(eol);
}

/** Sorts every IPL under `mapsDir` and returns the relative paths it rewrote. */
export async function sortIplFiles(mapsDir: string): Promise<string[]> {
  const written: string[] = [];
  for await (const entry of walk(mapsDir, { includeDirs: false, match: [/\.ipl$/i] })) {
    const text = await Deno.readTextFile(entry.path);
    const sorted = sortInstById(text);
    if (sorted === text) continue;
    await Deno.writeTextFile(entry.path, sorted);
    written.push(entry.path.slice(mapsDir.length + 1).replaceAll("\\", "/"));
  }
  return written;
}
