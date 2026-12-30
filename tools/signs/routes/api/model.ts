import { define } from "@/utils/state.ts";
import { stockModelBytes } from "@/lib/server.ts";

const NAME = /^[a-z0-9_]{1,24}$/i;

export const handler = define.handlers({
  /** Stock DFF bytes of model `name`. */
  async GET(ctx) {
    const name = ctx.url.searchParams.get("name") ?? "";
    if (!NAME.test(name)) {
      return Response.json({ error: "name must be a model name" }, {
        status: 400,
      });
    }
    const bytes = await stockModelBytes(name);
    if (bytes === null) {
      return Response.json({ error: `no stock model ${name}` }, {
        status: 404,
      });
    }
    return new Response(new Uint8Array(bytes), {
      headers: { "content-type": "application/octet-stream" },
    });
  },
});
