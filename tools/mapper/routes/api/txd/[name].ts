import { HttpError } from "fresh";
import {
  getTxdTextureList,
  loadSource,
  loadTxdTexture,
} from "@/lib/sources.ts";
import { define } from "@/utils/state.ts";

export const handler = define.handlers({
  async GET(ctx) {
    const txdName = ctx.params.name;
    const sourceId = ctx.url.searchParams.get("source") ?? "repo";
    const texName = ctx.url.searchParams.get("tex");
    const source = await loadSource(sourceId);

    if (!texName) {
      const textures = await getTxdTextureList(source, txdName);
      return Response.json({ txd: txdName, textures });
    }

    const decoded = await loadTxdTexture(source, txdName, texName);
    if (!decoded) {
      throw new HttpError(
        404,
        `Texture ${texName} not found in ${txdName}.txd`,
      );
    }

    return new Response(new Uint8Array(decoded.rgba), {
      headers: {
        "content-type": "application/octet-stream",
        "cache-control": "public, max-age=300",
        "x-tex-width": String(decoded.width),
        "x-tex-height": String(decoded.height),
        "x-tex-name": decoded.name,
        "x-tex-filter": String(decoded.filterMode),
        "x-tex-addr-u": String(decoded.addressU),
        "x-tex-addr-v": String(decoded.addressV),
        "x-tex-alpha-mode": decoded.alphaMode,
      },
    });
  },
});
