import { assertEquals } from "@std/assert";
import { sortInstById } from "./sort-ipl.ts";

Deno.test("sortInstById orders inst lines by id and keeps same-id order", () => {
  const text = "inst\r\n20, b, 1\r\n3, a, 2\r\n20, b, 0\r\nend\r\ncull\r\n9\r\n1\r\nend\r\n";
  assertEquals(
    sortInstById(text),
    "inst\r\n3, a, 2\r\n20, b, 1\r\n20, b, 0\r\nend\r\ncull\r\n9\r\n1\r\nend\r\n",
  );
});

Deno.test("sortInstById keeps a comment with the line that follows it", () => {
  const text = "inst\n5, e\n# note\n2, b\n# tail\nend\n";
  assertEquals(sortInstById(text), "inst\n# note\n2, b\n5, e\n# tail\nend\n");
});

Deno.test("sortInstById leaves an empty inst section alone", () => {
  assertEquals(sortInstById("inst\nend\n"), "inst\nend\n");
});
