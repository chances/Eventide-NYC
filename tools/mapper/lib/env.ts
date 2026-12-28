import { dirname, join, resolve } from "@std/path";

export interface RepoEnv {
  repoRoot: string;
  gta3Dir: string | null;
  sannyDir: string | null;
  vanillaDir: string | null;
}

let cachedEnv: RepoEnv | null = null;

function parseDotEnv(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export async function findRepoRoot(): Promise<string> {
  let cur = resolve(Deno.cwd());
  for (let i = 0; i < 6; i++) {
    try {
      await Deno.stat(join(cur, "deno.jsonc"));
      await Deno.stat(join(cur, "data", "maps"));
      return cur;
    } catch {
      const parent = dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  }
  return resolve(Deno.cwd(), "..", "..");
}

export async function loadRepoEnv(): Promise<RepoEnv> {
  if (cachedEnv) return cachedEnv;
  const repoRoot = await findRepoRoot();
  let fileVars: Record<string, string> = {};
  try {
    const text = await Deno.readTextFile(join(repoRoot, ".env"));
    fileVars = parseDotEnv(text);
  } catch {
    // .env is optional
  }

  const pick = (key: string): string | null => {
    const val = Deno.env.get(key) ?? fileVars[key];
    return val && val.trim().length > 0 ? val.trim() : null;
  };

  cachedEnv = {
    repoRoot,
    gta3Dir: pick("GTA3"),
    sannyDir: pick("SANNY"),
    vanillaDir: pick("GTA3_VANILLA"),
  };
  return cachedEnv;
}
