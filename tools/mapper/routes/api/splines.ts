import { getMapSplines } from "@/lib/routes.ts";
import { define } from "@/utils/state.ts";

export const handler = define.handlers({
  GET() {
    return Response.json({ splines: getMapSplines() });
  },
});
