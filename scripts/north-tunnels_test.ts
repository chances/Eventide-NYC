import { assertEquals } from "@std/assert";
import { EASTERN_BLEND_COLLECTIONS, HILL_TUNNEL_DFFS } from "./north-tunnels.ts";

Deno.test("every hill tunnel is exported from Eastern Tunnel.blend", () => {
  const missing = HILL_TUNNEL_DFFS.filter((f) => !EASTERN_BLEND_COLLECTIONS.includes(f));
  assertEquals(missing, []);
});
