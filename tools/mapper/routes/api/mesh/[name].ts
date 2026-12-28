import { HttpError } from "fresh";
import { loadDffMesh, loadSource } from "@/lib/sources.ts";
import { define } from "@/utils/state.ts";

const enc = new TextEncoder();

export const handler = define.handlers({
  async GET(ctx) {
    const name = ctx.params.name;
    const sourceId = ctx.url.searchParams.get("source") ?? "repo";
    const source = await loadSource(sourceId);
    const mesh = await loadDffMesh(source, name);
    if (!mesh) {
      throw new HttpError(404, `DFF not found: ${name}`);
    }

    const header = JSON.stringify({
      name: mesh.name,
      vertCount: mesh.verts.length / 3,
      indexCount: mesh.indices.length,
      triMatCount: mesh.triMats.length,
      materials: mesh.materials,
      boundSphere: mesh.boundSphere,
      nanCount: mesh.nanCount,
      degenerateCount: mesh.degenerateCount,
      sourcePath: mesh.sourcePath,
    });
    const headerBytes = enc.encode(header);
    const paddedHeaderLen = (headerBytes.length + 3) & ~3;
    const paddedColorsLen = (mesh.colors.byteLength + 3) & ~3;
    const paddedTriMatsLen = (mesh.triMats.byteLength + 3) & ~3;

    const out = new Uint8Array(
      4 + paddedHeaderLen +
        mesh.verts.byteLength +
        mesh.normals.byteLength +
        mesh.uvs.byteLength +
        paddedColorsLen +
        mesh.indices.byteLength +
        paddedTriMatsLen,
    );
    const dv = new DataView(out.buffer);
    dv.setUint32(0, paddedHeaderLen, true);
    let off = 4;
    out.set(headerBytes, off);
    off += paddedHeaderLen;

    out.set(new Uint8Array(mesh.verts.buffer), off);
    off += mesh.verts.byteLength;
    out.set(new Uint8Array(mesh.normals.buffer), off);
    off += mesh.normals.byteLength;
    out.set(new Uint8Array(mesh.uvs.buffer), off);
    off += mesh.uvs.byteLength;
    out.set(mesh.colors, off);
    off += paddedColorsLen;
    out.set(new Uint8Array(mesh.indices.buffer), off);
    off += mesh.indices.byteLength;
    out.set(new Uint8Array(mesh.triMats.buffer), off);

    return new Response(out, {
      headers: {
        "content-type": "application/octet-stream",
        "cache-control": "no-store",
      },
    });
  },
});
