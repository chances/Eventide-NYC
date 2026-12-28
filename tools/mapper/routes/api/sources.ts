import { listSources } from "@/lib/sources.ts";
import { define } from "@/utils/state.ts";

export const handler = define.handlers({
  async GET() {
    const sources = await listSources();
    return Response.json({ sources });
  },
});
