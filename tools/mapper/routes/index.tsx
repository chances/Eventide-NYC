import Workbench from "@/islands/Workbench.tsx";
import { listSources } from "@/lib/sources.ts";
import { define } from "@/utils/state.ts";

export const handler = define.handlers(async (ctx) => {
  const sources = await listSources();
  const initialQuery = ctx.url.searchParams.get("q") ?? "";
  return { data: { sources, initialQuery } };
});

export default define.page<typeof handler>(({ data }) => {
  return (
    <Workbench
      initialSources={data.sources}
      initialQuery={data.initialQuery}
    />
  );
});
