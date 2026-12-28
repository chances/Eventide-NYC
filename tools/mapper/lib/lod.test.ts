import { assertEquals } from "@std/assert";
import { lodCounterpartName } from "./lod.ts";

Deno.test("lodCounterpartName replaces the first three characters with LOD", () => {
  assertEquals(lodCounterpartName("hill_tunnel2"), "lodl_tunnel2");
  assertEquals(lodCounterpartName("hill_tunnel1"), "lodl_tunnel1");
  assertEquals(lodCounterpartName("newtreepatch_sub"), "lodtreepatch_sub");
  assertEquals(lodCounterpartName("round_bit"), "lodnd_bit");
  assertEquals(lodCounterpartName("wchospital"), "lodospital");
  assertEquals(lodCounterpartName("Hospital_ind"), "lodpital_ind");
});

Deno.test("lodCounterpartName ignores LOD names and very short names", () => {
  assertEquals(lodCounterpartName("LODl_tunnel2"), null);
  assertEquals(lodCounterpartName("lodf2"), null);
  assertEquals(lodCounterpartName("abc"), null);
});
