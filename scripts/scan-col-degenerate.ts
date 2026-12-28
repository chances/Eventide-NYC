// Scans COL1 archives for faces that make GTA III's CColTrianglePlane::Set (0x00555333) read NaN.
// Usage: deno run -A scripts/scan-col-degenerate.ts <file.col> [...]
const f32 = Math.fround;
for (const path of Deno.args) {
  const b = await Deno.readFile(path);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let off = 0;
  let bad = 0;
  while (off + 8 <= b.length) {
    const magic = String.fromCharCode(...b.subarray(off, off + 4));
    const size = dv.getUint32(off + 4, true);
    if (magic !== "COLL") { off += 8 + size; continue; }
    const body = off + 8;
    const name = new TextDecoder().decode(b.subarray(body, body + 22)).split("\0")[0];
    try {
    let p = body + 24 + 40;
    const ns = dv.getUint32(p, true); p += 4 + ns * 20;
    p += 4;
    const nb = dv.getUint32(p, true); p += 4 + nb * 28;
    const nv = dv.getUint32(p, true); p += 4;
    const vp = p; p += nv * 12;
    const nf = dv.getUint32(p, true); p += 4;
    const reasons: string[] = [];
    for (let i = 0; i < nf; i++) {
      const q = p + i * 16;
      const ia = dv.getUint32(q, true), ib = dv.getUint32(q + 4, true), ic = dv.getUint32(q + 8, true);
      if (ia >= nv || ib >= nv || ic >= nv) { reasons.push(`face ${i} OOB`); continue; }
      const v = (k: number) => [0, 4, 8].map((o) => f32(dv.getFloat32(vp + k * 12 + o, true)));
      const A = v(ia), B = v(ib), C = v(ic);
      if ([...A, ...B, ...C].some((x) => !Number.isFinite(x))) { reasons.push(`face ${i} NaN vert`); continue; }
      const u = B.map((x, k) => f32(x - A[k])), w = C.map((x, k) => f32(x - A[k]));
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const len = Math.hypot(...n);
      if (!(len >= 1e-4)) reasons.push(`face ${i} area ${len}`);
    }
    if (reasons.length) {
      bad += reasons.length;
      console.log(`${path}: ${name} (${nv}v/${nf}f): ${reasons.length} bad, e.g. ${reasons.slice(0, 3).join("; ")}`);
    }
    } catch (e) { console.log(`${path}: ${name} unparseable: ${(e as Error).message}`); }
    off += 8 + size;
  }
  console.log(`${path}: ${bad} bad faces`);
}
