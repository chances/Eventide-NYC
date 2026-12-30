import { join } from "@std/path";
import { loadRepoEnv } from "@/lib/env.ts";
import {
  colMinZ,
  type PlacementFile,
  type SignModel,
  signModelNames,
} from "@/lib/placement.ts";
import { savePlacementFile } from "@/lib/placement_store.ts";
import { loadSource } from "@/lib/sources.ts";
import { define } from "@/utils/state.ts";

const EMPTY_FILE: PlacementFile = { version: 1, items: [] };

async function placementsPath(): Promise<string> {
  const env = await loadRepoEnv();
  return join(env.repoRoot, "src", "signs", "placements.json");
}

async function readSignNames(): Promise<string[]> {
  const env = await loadRepoEnv();
  const text = await Deno.readTextFile(
    join(env.repoRoot, "src", "signs", "signs.json"),
  );
  return signModelNames(JSON.parse(text));
}

async function readPlacements(): Promise<PlacementFile> {
  const path = await placementsPath();
  let text: string;
  try {
    text = await Deno.readTextFile(path);
  } catch {
    return EMPTY_FILE;
  }
  // The file is checked again on save; a bad file on disk still loads
  // as-is so the user can see and fix it.
  return JSON.parse(text) as PlacementFile;
}

export const handler = define.handlers({
  async GET() {
    const file = await readPlacements();
    const signNames = await readSignNames();
    const repo = await loadSource("repo");
    const models: SignModel[] = [];
    for (const name of signNames) {
      const entry = repo.ideByName.get(name);
      if (!entry) continue;
      const col = repo.colByName.get(name);
      models.push({
        id: entry.id,
        name: entry.name,
        txd: entry.txd,
        drawDist: entry.drawDist,
        flags: entry.flags,
        minZ: col ? (colMinZ(col.verts, col.boxes) ?? 0) : 0,
      });
    }
    return Response.json({ file, models, signNames });
  },

  async PUT(ctx) {
    let body: unknown;
    try {
      body = await ctx.req.json();
    } catch {
      return Response.json({ error: "Body is not JSON" }, { status: 400 });
    }
    try {
      const repo = await loadSource("repo");
      const ide = new Map<number, string>();
      for (const [id, entry] of repo.ideById) ide.set(id, entry.name);
      const signNames = new Set(await readSignNames());
      const file = await savePlacementFile(
        await placementsPath(),
        body,
        ide,
        signNames,
      );
      return Response.json({ file });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      return Response.json({ error: message }, { status: 400 });
    }
  },
});
