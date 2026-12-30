import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { SpecError } from "../../../scripts/signs/spec.ts";
import { loadFonts } from "../../../scripts/signs/text.ts";
import { newFace } from "./edit.ts";
import {
  checkSignFile,
  encodeSignBody,
  type SignCheckContext,
  writeSignFile,
} from "./api.ts";

const routes = [{
  id: "I-87",
  shield: { kind: "interstate" as const, number: "87" },
  points: [[0, 0], [0, 1000]] as [number, number][],
}];

const FONTS_DIR = new URL("../../../src/signs/fonts/", import.meta.url);

function fontBuffer(name: string): ArrayBuffer {
  const bytes = Deno.readFileSync(new URL(name, FONTS_DIR));
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

const FONTS = loadFonts(
  fontBuffer("Overpass-Bold.ttf"),
  fontBuffer("Overpass-SemiBold.ttf"),
);

/** A context for the common case: no IDE entries, one stock texture per TXD. */
function ctx(over: Partial<SignCheckContext> = {}): SignCheckContext {
  return {
    routes,
    ideModels: new Map(),
    stockTextures: new Map([["rdsign18", new Set(["rdsign18bk"])]]),
    fonts: FONTS,
    ...over,
  };
}

function body(faces: unknown[]): unknown {
  return { version: 1, faces };
}

Deno.test("encodeSignBody returns the body as 2-space JSON with a final newline", () => {
  const face = newFace("guide", "new_a", 3180);
  const b = body([face]);
  const text = encodeSignBody(b, ctx());
  assertEquals(text, `${JSON.stringify(b, null, 2)}\n`);
});

Deno.test("encodeSignBody rejects NaN and names the face", () => {
  const face = newFace("guide", "new_a", 3180);
  face.panels[0].widthM = Number.NaN;
  const err = assertThrows(
    () => encodeSignBody(body([face]), ctx()),
    SpecError,
  );
  assertEquals(err.message.includes("new_a"), true);
});

Deno.test("encodeSignBody rejects an unknown colour", () => {
  const face = newFace("guide", "new_a", 3180) as unknown as {
    panels: { background: string }[];
  };
  face.panels[0].background = "pink";
  assertThrows(() => encodeSignBody(body([face]), ctx()), SpecError);
});

Deno.test("encodeSignBody rejects a model id that an IDE entry of another name uses", () => {
  const face = newFace("guide", "new_a", 3180);
  assertThrows(
    () =>
      encodeSignBody(
        body([face]),
        ctx({
          ideModels: new Map([[3180, "some_other_model"]]),
        }),
      ),
    SpecError,
    "already used by an IDE",
  );
});

Deno.test("encodeSignBody accepts the id of the sign's own IDE entry (a built new sign)", () => {
  const face = newFace("guide", "new_a", 3180);
  const text = encodeSignBody(
    body([face]),
    ctx({
      ideModels: new Map([[3180, "NEW_A"]]),
    }),
  );
  assertEquals(text.includes('"new_a"'), true);
});

Deno.test("encodeSignBody rejects two new faces with one model id", () => {
  const a = newFace("guide", "new_a", 3180);
  const b = newFace("regulatory", "new_b", 3180);
  assertThrows(
    () => encodeSignBody(body([a, b]), ctx()),
    SpecError,
    "also used by new_a",
  );
});

Deno.test("encodeSignBody rejects an exit on a route that does not exist", () => {
  const face = newFace("guide-exit", "new_exit", 3180);
  face.exit = { route: "I-99", at: [0, 0] };
  assertThrows(
    () => encodeSignBody(body([face]), ctx()),
    SpecError,
    "unknown route I-99",
  );
});

Deno.test("encodeSignBody rejects a legend that overflows its panel", () => {
  const face = newFace("guide", "new_a", 3180);
  (face.panels[0].elements[0] as { text: string }).text = "W".repeat(60);
  assertThrows(
    () => encodeSignBody(body([face]), ctx()),
    SpecError,
    "overflow",
  );
});

Deno.test("encodeSignBody rejects a reversed panel uv, naming the face", () => {
  const face = newFace("guide", "new_a", 3180);
  face.panels[0].uv = [1, 0, 0, 1];
  assertThrows(
    () => encodeSignBody(body([face]), ctx()),
    SpecError,
    "new_a: panels[0].uv",
  );
});

Deno.test("encodeSignBody rejects a texture that the stock TXD does not have", () => {
  const face = {
    ...newFace("guide", "rdsign18bk", 3181),
    txds: ["rdsign18"],
    texture: "no_such_texture",
    models: ["rdsign18"],
    newModel: undefined,
  };
  assertThrows(
    () => encodeSignBody(body([face]), ctx()),
    SpecError,
    "no_such_texture",
  );
});

Deno.test("encodeSignBody accepts a texture from a mod-only TXD, which the build creates", () => {
  const face = newFace("guide", "new_a", 3180);
  assertEquals(typeof encodeSignBody(body([face]), ctx()), "string");
});

Deno.test("writeSignFile leaves the file on disk as it was when the save is rejected", async () => {
  const dir = await Deno.makeTempDir();
  try {
    const path = join(dir, "signs.json");
    const good = body([newFace("guide", "new_a", 3180)]);
    await writeSignFile(path, good, ctx());
    const before = await Deno.readTextFile(path);

    const bad = newFace("guide", "new_b", 3181);
    bad.panels[0].widthM = Number.NaN;
    await assertRejects(
      () => writeSignFile(path, body([bad]), ctx()),
      SpecError,
      "new_b",
    );
    assertEquals(await Deno.readTextFile(path), before);
    await assertRejects(() => Deno.stat(`${path}.tmp`), Deno.errors.NotFound);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("checkSignFile is the same check the save runs", () => {
  const face = newFace("guide", "new_a", 3180);
  face.panels[0].uv = [0.5, 0, 0.5, 1];
  assertThrows(() => checkSignFile(body([face]), ctx()), SpecError);
});
