import { define } from "@/utils/state.ts";
import { stockTexturePng } from "@/lib/server.ts";

export const handler = define.handlers({
  /** PNG of the stock texture `texture` in `txd`. */
  async GET(ctx) {
    const txd = ctx.url.searchParams.get("txd");
    const texture = ctx.url.searchParams.get("texture");
    if (!txd || !texture) {
      return Response.json({ error: "txd and texture are required" }, {
        status: 400,
      });
    }
    const png = await stockTexturePng(txd, texture);
    if (png === null) {
      return Response.json({ error: `no stock texture ${texture} in ${txd}` }, {
        status: 404,
      });
    }
    return new Response(new Uint8Array(png), {
      headers: { "content-type": "image/png", "cache-control": "no-cache" },
    });
  },
});
