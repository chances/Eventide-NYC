/**
 * build-carlist-signs.ts
 *
 * Updates the Pike Creek (Shoreside Vale) Import/Export vehicle-list board
 * texture and adds a matching wooden signboard next to the Staunton Island
 * Import/Export garage ($garage_yd3 / door3_garage):
 *  - data/models/gta3.img/importexp.txd   (clones vanilla importexp.txd and
 *    replaces carlist_sub_128 with the 13-vehicle Shoreside list)
 *  - data/models/gta3.img/carlist_com.txd (512x512 BGRA32 Staunton list board)
 *  - data/models/gta3.img/carlist_com.dff (1.87m x 1.89m x 0.04m board facing +Y)
 *  - data/models/coll/generic.col         (idempotent COLL entry for ID 3278)
 *  - data/maps/generic.IDE                (registers ID 3278: carlist_com)
 *  - data/maps/comnbtm/comNbtm.ipl        (places 3278 next to door3_garage)
 */

import { join } from "@std/path";
import { ensureDir } from "@std/fs/ensure-dir";

export const CARLIST_COM_ID = 3278;
export const CARLIST_IND_ID = 3279;
const RW_VER = 0x0800ffff;

const dec = new TextDecoder();
const enc = new TextEncoder();

const SHORESIDE_LEFT = [
  "Bobcat",
  "Pony",
  "Rumpo",
  "Mule",
  "Yankee",
  "Linerunner",
];

const SHORESIDE_RIGHT = [
  "Flatbed",
  "Mr Whoopee",
  "Barracks OL",
  "Firetruck",
  "Enforcer",
  "Securicar",
];

const STAUNTON_LEFT = [
  "Stinger",
  "Cheetah",
  "Banshee",
  "Infernus",
  "Yakuza Stinger",
];

const STAUNTON_RIGHT = [
  "Diablo Stallion",
  "BF Injection",
  "Landstalker",
  "Securicar",
];

const PORTLAND_LEFT = [
  "Kuruma",
  "Perennial",
  "Manana",
  "Police Car",
  "Taxi",
  "Cabbie",
];

const PORTLAND_RIGHT = [
  "Stallion",
  "Idaho",
  "Sentinel",
  "Chrysler 200",
  "Esperanto",
  "Blista",
];

interface TxdTextureInput {
  name: string;
  width: number;
  height: number;
  rgba: Uint8Array;
  opaque: boolean;
}

function readGta3Dir(repoDir: string): string {
  const envText = Deno.readTextFileSync(join(repoDir, ".env"));
  const m = envText.match(/^GTA3=(.+)$/m);
  if (!m) throw new Error("GTA3 missing from .env");
  return m[1].trim().replace(/^["']|["']$/g, "");
}

async function readGta3ImgEntry(
  gta3Dir: string,
  entryName: string,
): Promise<Uint8Array> {
  const dirBytes = await Deno.readFile(join(gta3Dir, "models", "gta3.dir"));
  const dirDv = new DataView(dirBytes.buffer);
  const target = entryName.toLowerCase();
  for (let i = 0; i < dirBytes.length; i += 32) {
    const rawName = dirBytes.subarray(i + 8, i + 32);
    const z = rawName.indexOf(0);
    const name = dec
      .decode(z >= 0 ? rawName.subarray(0, z) : rawName)
      .toLowerCase();
    if (name === target) {
      const off = dirDv.getUint32(i, true) * 2048;
      const size = dirDv.getUint32(i + 4, true) * 2048;
      const imgFile = await Deno.open(join(gta3Dir, "models", "gta3.img"), {
        read: true,
      });
      const buf = new Uint8Array(size);
      await imgFile.seek(off, Deno.SeekMode.Start);
      let readTotal = 0;
      while (readTotal < size) {
        const n = await imgFile.read(buf.subarray(readTotal));
        if (n === null) break;
        readTotal += n;
      }
      imgFile.close();
      return buf;
    }
  }
  throw new Error(`Missing ${entryName} in gta3.dir`);
}

function readCStr(buf: Uint8Array, off: number, maxLen: number): string {
  const slice = buf.subarray(off, off + maxLen);
  const z = slice.indexOf(0);
  return dec.decode(z >= 0 ? slice.subarray(0, z) : slice);
}

function writeFixedCString(buf: Uint8Array, offset: number, str: string): void {
  const bytes = enc.encode(str);
  buf.fill(0, offset, offset + 32);
  buf.set(bytes.subarray(0, 31), offset);
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function rwChunk(type: number, payload: Uint8Array, ver = RW_VER): Uint8Array {
  const hdr = new Uint8Array(12);
  const dv = new DataView(hdr.buffer);
  dv.setUint32(0, type >>> 0, true);
  dv.setUint32(4, payload.length >>> 0, true);
  dv.setUint32(8, ver >>> 0, true);
  return concatBytes([hdr, payload]);
}

function buildRwTextureNativeVer(
  tex: TxdTextureInput,
  ver: number,
  maskName = "",
): Uint8Array {
  const pixelBytes = tex.width * tex.height * 4;
  const structPayload = new Uint8Array(88 + 4 + pixelBytes);
  const sdv = new DataView(structPayload.buffer);

  sdv.setUint32(0, 8, true); // platformId = D3D8
  sdv.setUint32(4, 0x1102, true); // filter = LINEAR, u = WRAP, v = WRAP
  writeFixedCString(structPayload, 8, tex.name);
  writeFixedCString(structPayload, 40, maskName);
  sdv.setUint32(72, 0x0500, true); // RASTER_8888
  sdv.setUint32(76, tex.opaque ? 0 : 1, true); // hasAlpha
  sdv.setUint16(80, tex.width, true);
  sdv.setUint16(82, tex.height, true);
  structPayload[84] = 32; // bpp
  structPayload[85] = 1; // mipmapCount
  structPayload[86] = 4; // rasterType = TEXTURE
  structPayload[87] = 0; // compression = none (D3DFMT_A8R8G8B8)
  sdv.setUint32(88, pixelBytes, true);

  for (let i = 0; i < tex.width * tex.height; i++) {
    const src = i * 4;
    const dst = 92 + src;
    structPayload[dst + 0] = tex.rgba[src + 2]; // B
    structPayload[dst + 1] = tex.rgba[src + 1]; // G
    structPayload[dst + 2] = tex.rgba[src + 0]; // R
    structPayload[dst + 3] = tex.opaque ? 255 : tex.rgba[src + 3]; // A
  }

  const structChunk = rwChunk(0x01, structPayload, ver);
  const extChunk = rwChunk(0x03, new Uint8Array(0), ver);
  return rwChunk(0x15, concatBytes([structChunk, extChunk]), ver);
}

function buildSingleTexTxd(tex: TxdTextureInput): Uint8Array {
  const dictStruct = new Uint8Array(4);
  new DataView(dictStruct.buffer).setUint32(0, 1, true);
  return rwChunk(
    0x16,
    concatBytes([
      rwChunk(0x01, dictStruct),
      buildRwTextureNativeVer(tex, RW_VER),
      rwChunk(0x03, new Uint8Array(0)),
    ]),
  );
}

function patchTxdReplacingTextures(
  txdBytes: Uint8Array,
  replacements: Map<string, TxdTextureInput>,
): Uint8Array {
  const dv = new DataView(
    txdBytes.buffer,
    txdBytes.byteOffset,
    txdBytes.byteLength,
  );
  const rootType = dv.getUint32(0, true);
  const rootSize = dv.getUint32(4, true);
  const rootVer = dv.getUint32(8, true);
  if (rootType !== 0x16) {
    throw new Error(
      `Expected RW TexDictionary (0x16), got 0x${rootType.toString(16)}`,
    );
  }

  const end = 12 + rootSize;
  const children: Uint8Array[] = [];
  const matched = new Set<string>();
  let pos = 12;
  while (pos + 12 <= end) {
    const cType = dv.getUint32(pos, true);
    const cSize = dv.getUint32(pos + 4, true);
    const cVer = dv.getUint32(pos + 8, true);
    const total = 12 + cSize;
    if (cType === 0x15) {
      const texName = readCStr(txdBytes, pos + 24 + 8, 32).toLowerCase();
      const rep = replacements.get(texName);
      if (rep) {
        matched.add(texName);
        children.push(buildRwTextureNativeVer(rep, cVer));
        pos += total;
        continue;
      }
    }
    children.push(txdBytes.subarray(pos, pos + total));
    pos += total;
  }

  for (const key of replacements.keys()) {
    if (!matched.has(key)) {
      throw new Error(`Did not find expected texture '${key}' in importexp.txd`);
    }
  }
  return rwChunk(0x16, concatBytes(children), rootVer);
}

/**
 * Renders a 512x512 weathered plywood Import/Export car-list board matching
 * vanilla GTA III's carlist_sub_128 aesthetic via PowerShell System.Drawing.
 */
async function renderCarListBoardRgba(
  leftCol: string[],
  rightCol: string[],
  seed: number,
  previewPngPath?: string,
): Promise<Uint8Array> {
  const tmpDir = await Deno.makeTempDir({ prefix: "carlist_" });
  const rawOut = join(tmpDir, "board_512x512.rgba");
  const psPath = join(tmpDir, "render.ps1");

  const leftArr = leftCol.map((s) => `"${s}"`).join(", ");
  const rightArr = rightCol.map((s) => `"${s}"`).join(", ");
  const previewLine = previewPngPath
    ? `$bmp.Save("${previewPngPath.replace(/\\/g, "\\\\")}", [System.Drawing.Imaging.ImageFormat]::Png)`
    : "";

  const psScript = `
Add-Type -AssemblyName System.Drawing

$W = 512
$H = 512
$bmp = New-Object System.Drawing.Bitmap($W, $H, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic

# 1. Weathered plywood base (warm grey-brown matching vanilla carlist_sub_128)
$bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  [System.Drawing.Point]::new(0, 0),
  [System.Drawing.Point]::new(0, $H),
  [System.Drawing.Color]::FromArgb(255, 134, 121, 96),
  [System.Drawing.Color]::FromArgb(255, 118, 106, 83)
)
$g.FillRectangle($bgBrush, 0, 0, $W, $H)

# Vertical plywood grain streaks & subtle knot mottling
$rng = New-Object System.Random(${seed})
for ($x = 0; $x -lt $W; $x += 2) {
  $delta = $rng.Next(-14, 15)
  $r = [Math]::Max(0, [Math]::Min(255, 126 + $delta))
  $gr = [Math]::Max(0, [Math]::Min(255, 114 + $delta))
  $b = [Math]::Max(0, [Math]::Min(255, 90 + $delta))
  $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(42, $r, $gr, $b), 2)
  $g.DrawLine($pen, $x, 0, $x + $rng.Next(-3, 4), $H)
  $pen.Dispose()
}

for ($i = 0; $i -lt 140; $i++) {
  $sx = $rng.Next(0, $W)
  $sy = $rng.Next(0, $H)
  $sw = $rng.Next(2, 9)
  $sh = $rng.Next(40, 180)
  $dark = $rng.Next(0, 2) -eq 0
  $col = if ($dark) {
    [System.Drawing.Color]::FromArgb(14, 58, 50, 36)
  } else {
    [System.Drawing.Color]::FromArgb(12, 168, 154, 126)
  }
  $br = New-Object System.Drawing.SolidBrush($col)
  $g.FillRectangle($br, $sx, $sy, $sw, $sh)
  $br.Dispose()
}

# Edge weathering & dark bevel border
$topFade = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  [System.Drawing.Point]::new(0, 0),
  [System.Drawing.Point]::new(0, 34),
  [System.Drawing.Color]::FromArgb(80, 48, 42, 32),
  [System.Drawing.Color]::FromArgb(0, 48, 42, 32)
)
$g.FillRectangle($topFade, 0, 0, $W, 33)

$botFade = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  [System.Drawing.Point]::new(0, $H - 36),
  [System.Drawing.Point]::new(0, $H),
  [System.Drawing.Color]::FromArgb(0, 42, 37, 28),
  [System.Drawing.Color]::FromArgb(95, 42, 37, 28)
)
$g.FillRectangle($botFade, 0, $H - 35, $W, 35)

$edgePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(150, 44, 38, 28), 6)
$g.DrawRectangle($edgePen, 3, 3, $W - 6, $H - 6)

# Corner & side mounting nails
$nailBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(220, 36, 32, 26))
$nailRing = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(110, 24, 20, 16), 2)
$nailPts = @(
  @(18, 18),
  @(494, 18),
  @(18, 494),
  @(494, 494),
  @(18, 256),
  @(494, 256)
)
foreach ($pt in $nailPts) {
  $nx = [int]$pt[0]
  $ny = [int]$pt[1]
  $g.FillEllipse($nailBrush, $nx - 4, $ny - 4, 8, 8)
  $g.DrawEllipse($nailRing, $nx - 5, $ny - 5, 10, 10)
}

# 2. Bold black two-column vehicle names (matching vanilla carlist_sub_128 typography)
$leftList = @(${leftArr})
$rightList = @(${rightArr})
$rows = [Math]::Max($leftList.Count, $rightList.Count)

$sf = New-Object System.Drawing.StringFormat
$sf.Alignment = [System.Drawing.StringAlignment]::Center
$sf.LineAlignment = [System.Drawing.StringAlignment]::Center

$fontSize = if ($rows -le 5) { 26.0 } else { 27.0 }
$font = New-Object System.Drawing.Font("Arial Black", $fontSize, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
$inkShadow = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(55, 165, 152, 124))
$inkMain = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(238, 16, 15, 13))

$padTop = 44.0
$padBot = 44.0
$usableH = $H - $padTop - $padBot
$stepY = $usableH / [double]$rows

$colLeftX = 132.0
$colRightX = 380.0
$colW = 242.0

for ($i = 0; $i -lt $rows; $i++) {
  $cy = $padTop + ($i + 0.5) * $stepY
  if ($i -lt $leftList.Count) {
    $txt = $leftList[$i]
    $sz = $g.MeasureString($txt, $font)
    $useFont = $font
    if ($sz.Width -gt ($colW - 8)) {
      $scaled = [Math]::Floor($fontSize * (($colW - 8) / $sz.Width))
      $useFont = New-Object System.Drawing.Font("Arial Black", [float]$scaled, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    }
    $rectS = New-Object System.Drawing.RectangleF(($colLeftX - $colW / 2) + 1.5, ($cy - $stepY / 2) + 1.5, $colW, $stepY)
    $rectM = New-Object System.Drawing.RectangleF(($colLeftX - $colW / 2), ($cy - $stepY / 2), $colW, $stepY)
    $g.DrawString($txt, $useFont, $inkShadow, $rectS, $sf)
    $g.DrawString($txt, $useFont, $inkMain, $rectM, $sf)
    if ($useFont -ne $font) { $useFont.Dispose() }
  }
  if ($i -lt $rightList.Count) {
    $txt = $rightList[$i]
    $sz = $g.MeasureString($txt, $font)
    $useFont = $font
    if ($sz.Width -gt ($colW - 8)) {
      $scaled = [Math]::Floor($fontSize * (($colW - 8) / $sz.Width))
      $useFont = New-Object System.Drawing.Font("Arial Black", [float]$scaled, [System.Drawing.FontStyle]::Bold, [System.Drawing.GraphicsUnit]::Pixel)
    }
    $rectS = New-Object System.Drawing.RectangleF(($colRightX - $colW / 2) + 1.5, ($cy - $stepY / 2) + 1.5, $colW, $stepY)
    $rectM = New-Object System.Drawing.RectangleF(($colRightX - $colW / 2), ($cy - $stepY / 2), $colW, $stepY)
    $g.DrawString($txt, $useFont, $inkShadow, $rectS, $sf)
    $g.DrawString($txt, $useFont, $inkMain, $rectM, $sf)
    if ($useFont -ne $font) { $useFont.Dispose() }
  }
}

${previewLine}

# Export raw RGBA bytes
$rectLock = New-Object System.Drawing.Rectangle(0, 0, $W, $H)
$data = $bmp.LockBits($rectLock, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$bgra = New-Object byte[] ($W * $H * 4)
[System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bgra, 0, $bgra.Length)
$bmp.UnlockBits($data)

$rgba = New-Object byte[] ($W * $H * 4)
for ($p = 0; $p -lt ($W * $H * 4); $p += 4) {
  $rgba[$p + 0] = $bgra[$p + 2]
  $rgba[$p + 1] = $bgra[$p + 1]
  $rgba[$p + 2] = $bgra[$p + 0]
  $rgba[$p + 3] = $bgra[$p + 3]
}
[System.IO.File]::WriteAllBytes("${rawOut.replace(/\\/g, "\\\\")}", $rgba)

$font.Dispose()
$g.Dispose()
$bmp.Dispose()
`;

  await Deno.writeTextFile(psPath, psScript);
  const cmd = new Deno.Command("powershell", {
    args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psPath],
    stdout: "piped",
    stderr: "piped",
  });
  const res = await cmd.output();
  if (!res.success) {
    const err = dec.decode(res.stderr);
    await Deno.remove(tmpDir, { recursive: true }).catch(() => {});
    throw new Error(`PowerShell signboard render failed: ${err}`);
  }
  const rgba = await Deno.readFile(rawOut);
  await Deno.remove(tmpDir, { recursive: true }).catch(() => {});
  return rgba;
}

function buildMaterialChunk(texName: string): Uint8Array {
  const matStruct = new Uint8Array(28);
  const mdv = new DataView(matStruct.buffer);
  mdv.setUint32(4, 0xffffffff, true); // RGBA white
  mdv.setUint32(12, 1, true); // isTextured
  mdv.setFloat32(16, 1.0, true); // ambient
  mdv.setFloat32(20, 1.0, true); // specular
  mdv.setFloat32(24, 1.0, true); // diffuse

  const texHeader = new Uint8Array(4);
  new DataView(texHeader.buffer).setUint32(0, 0x00001102, true);
  const nameRaw = enc.encode(texName + "\0");
  const padLen = (4 - (nameRaw.length % 4)) % 4;
  const paddedName = concatBytes([nameRaw, new Uint8Array(padLen)]);
  const emptyStr = new Uint8Array([0, 0, 0, 0]);
  const texChunk = rwChunk(
    0x06,
    concatBytes([
      rwChunk(0x01, texHeader),
      rwChunk(0x02, paddedName),
      rwChunk(0x02, emptyStr),
      rwChunk(0x03, new Uint8Array(0)),
    ]),
  );
  return rwChunk(
    0x07,
    concatBytes([
      rwChunk(0x01, matStruct),
      texChunk,
      rwChunk(0x03, new Uint8Array(0)),
    ]),
  );
}

/**
 * Builds a vertical plywood signboard DFF centered at origin, front face at
 * Y = +0.02 facing +Y.
 */
function buildCarListBoardDff(texName = "carlist_com", hw = 0.935, hh = 0.945): Uint8Array {
  const hd = 0.02;

  // Front face (+Y): standing at +Y looking -Y, +X is LEFT (u=0), -X is RIGHT (u=1)
  const verts: [number, number, number][] = [
    // Front (+Y)
    [-hw, hd, hh],   // 0: right-top
    [hw, hd, hh],    // 1: left-top
    [hw, hd, -hh],   // 2: left-bottom
    [-hw, hd, -hh],  // 3: right-bottom
    // Back (-Y) for side edges
    [-hw, -hd, hh],  // 4
    [hw, -hd, hh],   // 5
    [hw, -hd, -hh],  // 6
    [-hw, -hd, -hh], // 7
  ];

  const uvs: [number, number][] = [
    [1.0, 0.0],
    [0.0, 0.0],
    [0.0, 1.0],
    [1.0, 1.0],
    // Edge vertices sample border wood tone
    [0.02, 0.02],
    [0.02, 0.02],
    [0.02, 0.98],
    [0.02, 0.98],
  ];

  const tris = [
    // Front face (double-sided so never backface-culled)
    { a: 0, b: 3, c: 2, mat: 0 },
    { a: 0, b: 2, c: 1, mat: 0 },
    { a: 0, b: 2, c: 3, mat: 0 },
    { a: 0, b: 1, c: 2, mat: 0 },
    // Top edge
    { a: 0, b: 1, c: 5, mat: 0 },
    { a: 0, b: 5, c: 4, mat: 0 },
    // Bottom edge
    { a: 3, b: 7, c: 6, mat: 0 },
    { a: 3, b: 6, c: 2, mat: 0 },
    // Left (+X) edge
    { a: 1, b: 2, c: 6, mat: 0 },
    { a: 1, b: 6, c: 5, mat: 0 },
    // Right (-X) edge
    { a: 0, b: 4, c: 7, mat: 0 },
    { a: 0, b: 7, c: 3, mat: 0 },
  ];

  const nVert = verts.length;
  const nTri = tris.length;
  const geomStruct = new Uint8Array(
    28 + nVert * 4 + nVert * 8 + nTri * 8 + 16 + 8 + nVert * 12,
  );
  const gdv = new DataView(geomStruct.buffer);
  gdv.setUint32(0, 0x0001002c, true); // prelit + textured + positions
  gdv.setUint32(4, nTri, true);
  gdv.setUint32(8, nVert, true);
  gdv.setUint32(12, 1, true);
  gdv.setFloat32(16, 1.0, true);
  gdv.setFloat32(20, 1.0, true);
  gdv.setFloat32(24, 1.0, true);

  let q = 28;
  // Slightly muted prelit colour so board blends naturally with outdoor wall lighting
  for (let i = 0; i < 4; i++) {
    gdv.setUint32(q, 0xffe6e6e6, true);
    q += 4;
  }
  for (let i = 4; i < nVert; i++) {
    gdv.setUint32(q, 0xff999999, true);
    q += 4;
  }
  for (let i = 0; i < nVert; i++) {
    gdv.setFloat32(q, uvs[i][0], true);
    gdv.setFloat32(q + 4, uvs[i][1], true);
    q += 8;
  }
  for (const t of tris) {
    gdv.setUint16(q, t.b, true);
    gdv.setUint16(q + 2, t.a, true);
    gdv.setUint16(q + 4, t.mat, true);
    gdv.setUint16(q + 6, t.c, true);
    q += 8;
  }
  gdv.setFloat32(q + 12, Math.hypot(hw, hh, hd), true);
  gdv.setUint32(q + 16, 1, true);
  gdv.setUint32(q + 20, 0, true);
  q += 24;
  for (let i = 0; i < nVert; i++) {
    gdv.setFloat32(q, verts[i][0], true);
    gdv.setFloat32(q + 4, verts[i][1], true);
    gdv.setFloat32(q + 8, verts[i][2], true);
    q += 12;
  }

  const indices: number[] = [];
  for (const t of tris) {
    indices.push(t.a, t.b, t.c);
  }
  const binMeshBytes = new Uint8Array(12 + 8 + indices.length * 4);
  const bdv = new DataView(binMeshBytes.buffer);
  bdv.setUint32(0, 0, true); // triList
  bdv.setUint32(4, 1, true); // numMeshes
  bdv.setUint32(8, indices.length, true);
  bdv.setUint32(12, indices.length, true);
  bdv.setUint32(16, 0, true);
  for (let i = 0; i < indices.length; i++) {
    bdv.setUint32(20 + i * 4, indices[i], true);
  }
  const u32Zero = new Uint8Array(4);
  const geomExtChunk = rwChunk(
    0x03,
    concatBytes([rwChunk(0x50e, binMeshBytes), rwChunk(0x105, u32Zero)]),
  );

  const matListStruct = new Uint8Array(8);
  const mldv = new DataView(matListStruct.buffer);
  mldv.setUint32(0, 1, true);
  mldv.setInt32(4, -1, true);
  const matListChunk = rwChunk(
    0x08,
    concatBytes([rwChunk(0x01, matListStruct), buildMaterialChunk(texName)]),
  );

  const geomChunk = rwChunk(
    0x0f,
    concatBytes([rwChunk(0x01, geomStruct), matListChunk, geomExtChunk]),
  );
  const geomListStruct = new Uint8Array(4);
  new DataView(geomListStruct.buffer).setUint32(0, 1, true);
  const geomListChunk = rwChunk(
    0x1a,
    concatBytes([rwChunk(0x01, geomListStruct), geomChunk]),
  );

  const frameStruct = new Uint8Array(4 + 56);
  const fdv = new DataView(frameStruct.buffer);
  fdv.setUint32(0, 1, true);
  fdv.setFloat32(4 + 0, 1.0, true);
  fdv.setFloat32(4 + 16, 1.0, true);
  fdv.setFloat32(4 + 32, 1.0, true);
  fdv.setInt32(4 + 48, -1, true);
  fdv.setUint32(4 + 52, 0, true);
  const frameName = rwChunk(0x0253f2fe, enc.encode(texName));
  const frameListChunk = rwChunk(
    0x0e,
    concatBytes([rwChunk(0x01, frameStruct), rwChunk(0x03, frameName)]),
  );

  const atomicStruct = new Uint8Array(16);
  const adv = new DataView(atomicStruct.buffer);
  adv.setUint32(0, 0, true);
  adv.setUint32(4, 0, true);
  adv.setUint32(8, 5, true);
  adv.setUint32(12, 0, true);
  const atomicChunk = rwChunk(
    0x14,
    concatBytes([rwChunk(0x01, atomicStruct), rwChunk(0x03, new Uint8Array(0))]),
  );

  const clumpStruct = new Uint8Array(4);
  new DataView(clumpStruct.buffer).setUint32(0, 1, true);
  return rwChunk(
    0x10,
    concatBytes([
      rwChunk(0x01, clumpStruct),
      frameListChunk,
      geomListChunk,
      atomicChunk,
      rwChunk(0x03, new Uint8Array(0)),
    ]),
  );
}

function buildBoardColEntry(
  modelName: string,
  modelId: number,
  hw = 0.935,
  hh = 0.945,
): Uint8Array {
  const hd = 0.03;
  // 1 box (28 bytes) so it has solid thin collision on the wall
  const bodySize = 24 + 40 + 4 + 4 + 4 + 28 + 4 + 4;
  const out = new Uint8Array(8 + bodySize);
  const dv = new DataView(out.buffer);
  out.set(enc.encode("COLL"), 0);
  dv.setUint32(4, bodySize, true);
  out.set(enc.encode(modelName).subarray(0, 22), 8);
  dv.setUint16(30, modelId, true);

  // TBounds: radius, center(3f), min(3f), max(3f)
  dv.setFloat32(32, Math.hypot(hw, hd, hh), true);
  dv.setFloat32(36, 0.0, true);
  dv.setFloat32(40, 0.0, true);
  dv.setFloat32(44, 0.0, true);
  dv.setFloat32(48, -hw, true);
  dv.setFloat32(52, -hd, true);
  dv.setFloat32(56, -hh, true);
  dv.setFloat32(60, hw, true);
  dv.setFloat32(64, hd, true);
  dv.setFloat32(68, hh, true);

  let off = 72;
  dv.setUint32(off, 0, true); off += 4; // numSpheres
  dv.setUint32(off, 0, true); off += 4; // numLines
  dv.setUint32(off, 1, true); off += 4; // numBoxes
  // Box: min(3f), max(3f), mat(u8), flag(u8), bright(u8), light(u8)
  dv.setFloat32(off, -hw, true); off += 4;
  dv.setFloat32(off, -hd, true); off += 4;
  dv.setFloat32(off, -hh, true); off += 4;
  dv.setFloat32(off, hw, true); off += 4;
  dv.setFloat32(off, hd, true); off += 4;
  dv.setFloat32(off, hh, true); off += 4;
  out[off++] = 24; // wood material
  out[off++] = 0;
  out[off++] = 0;
  out[off++] = 0;
  dv.setUint32(off, 0, true); off += 4; // numVerts
  dv.setUint32(off, 0, true); off += 4; // numFaces
  return out;
}

async function ensureGenericColEntry(cwd: string): Promise<void> {
  const colPath = join(cwd, "data", "models", "coll", "generic.col");
  const raw = await Deno.readFile(colPath);
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const kept: Uint8Array[] = [];
  let off = 0;
  while (off + 8 <= raw.length) {
    const fourcc = dec.decode(raw.subarray(off, off + 4));
    const size = dv.getUint32(off + 4, true);
    const total = 8 + size;
    if (fourcc !== "COLL" || off + total > raw.length) break;
    const nameBytes = raw.subarray(off + 8, off + 30);
    const nul = nameBytes.indexOf(0);
    const name = dec
      .decode(nul >= 0 ? nameBytes.subarray(0, nul) : nameBytes)
      .toLowerCase();
    if (name !== "carlist_com" && name !== "carlist_ind") {
      kept.push(raw.subarray(off, off + total));
    }
    off += total;
  }
  kept.push(buildBoardColEntry("carlist_com", CARLIST_COM_ID, 0.935, 0.945));
  kept.push(buildBoardColEntry("carlist_ind", CARLIST_IND_ID, 0.90, 0.945));
  await Deno.writeFile(colPath, concatBytes(kept));
}

async function ensureGenericIdeEntry(cwd: string): Promise<void> {
  const idePath = join(cwd, "data", "maps", "generic.IDE");
  const text = await Deno.readTextFile(idePath);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const filtered = lines.filter(
    (l) =>
      !l.trim().startsWith(`${CARLIST_COM_ID},`) &&
      !l.includes(", carlist_com,") &&
      !l.trim().startsWith(`${CARLIST_IND_ID},`) &&
      !l.includes(", carlist_ind,"),
  );
  const objsEnd = filtered.findIndex((l) => l.trim() === "end");
  if (objsEnd < 0) {
    throw new Error("Could not find 'end' of objs section in generic.IDE");
  }
  filtered.splice(
    objsEnd,
    0,
    `${CARLIST_COM_ID}, carlist_com, carlist_com, 1, 160, 0`,
    `${CARLIST_IND_ID}, carlist_ind, carlist_ind, 1, 160, 0`,
  );
  await Deno.writeTextFile(idePath, filtered.join(eol));
}

async function ensureIplPlacement(
  iplPath: string,
  modelId: number,
  modelName: string,
  placementLine: string,
): Promise<void> {
  const text = await Deno.readTextFile(iplPath);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const filtered = lines.filter(
    (l) =>
      !l.trim().startsWith(`${modelId},`) &&
      !l.includes(`, ${modelName},`),
  );
  const instStart = filtered.findIndex((l) => l.trim().toLowerCase() === "inst");
  if (instStart < 0) {
    throw new Error(`Could not find 'inst' section in ${iplPath}`);
  }
  let instEnd = -1;
  for (let i = instStart + 1; i < filtered.length; i++) {
    if (filtered[i].trim().toLowerCase() === "end") {
      instEnd = i;
      break;
    }
  }
  if (instEnd < 0) {
    throw new Error(`Could not find 'end' of inst section in ${iplPath}`);
  }
  filtered.splice(instEnd, 0, placementLine);
  await Deno.writeTextFile(iplPath, filtered.join(eol));
}

export async function buildCarlistSigns(
  repoDir = Deno.cwd(),
  previewDir?: string,
): Promise<{
  importexpBytes: number;
  carlistComTxdBytes: number;
  carlistComDffBytes: number;
  carlistIndTxdBytes: number;
  carlistIndDffBytes: number;
}> {
  const gta3Dir = readGta3Dir(repoDir);
  const imgOutDir = join(repoDir, "data", "models", "gta3.img");
  await ensureDir(imgOutDir);

  const subPreview = previewDir ? join(previewDir, "carlist_sub_preview.png") : undefined;
  const comPreview = previewDir ? join(previewDir, "carlist_com_preview.png") : undefined;
  const indPreview = previewDir ? join(previewDir, "carlist_ind_preview.png") : undefined;

  const [subRgba, comRgba, indRgba, vanillaImportExpTxd] = await Promise.all([
    renderCarListBoardRgba(SHORESIDE_LEFT, SHORESIDE_RIGHT, 3038, subPreview),
    renderCarListBoardRgba(STAUNTON_LEFT, STAUNTON_RIGHT, 2180, comPreview),
    renderCarListBoardRgba(PORTLAND_LEFT, PORTLAND_RIGHT, 521, indPreview),
    readGta3ImgEntry(gta3Dir, "importexp.txd"),
  ]);

  const patchedImportExp = patchTxdReplacingTextures(
    vanillaImportExpTxd,
    new Map<string, TxdTextureInput>([
      [
        "carlist_sub_128",
        {
          name: "carlist_sub_128",
          width: 512,
          height: 512,
          rgba: subRgba,
          opaque: true,
        },
      ],
    ]),
  );

  const comTxd = buildSingleTexTxd({
    name: "carlist_com",
    width: 512,
    height: 512,
    rgba: comRgba,
    opaque: true,
  });

  const indTxd = buildSingleTexTxd({
    name: "carlist_ind",
    width: 512,
    height: 512,
    rgba: indRgba,
    opaque: true,
  });

  const comDff = buildCarListBoardDff("carlist_com", 0.935, 0.945);
  const indDff = buildCarListBoardDff("carlist_ind", 0.90, 0.945);

  await Deno.writeFile(join(imgOutDir, "importexp.txd"), patchedImportExp);
  await Deno.writeFile(join(imgOutDir, "carlist_com.txd"), comTxd);
  await Deno.writeFile(join(imgOutDir, "carlist_com.dff"), comDff);
  await Deno.writeFile(join(imgOutDir, "carlist_ind.txd"), indTxd);
  await Deno.writeFile(join(imgOutDir, "carlist_ind.dff"), indDff);

  await ensureGenericColEntry(repoDir);
  await ensureGenericIdeEntry(repoDir);
  // Staunton: block4_ten1 wall immediately left of door3_garage (X=[263.03..269.32], Y=-793.91, ground Z=26.91)
  await ensureIplPlacement(
    join(repoDir, "data", "maps", "comnbtm", "comNbtm.ipl"),
    CARLIST_COM_ID,
    "carlist_com",
    `${CARLIST_COM_ID}, carlist_com, 264.80, -793.86, 28.73, 1, 1, 1, 0, 0, 0, 1`,
  );
  // Portland: usdcrdlrbuild01 wall panel between open bay and showroom doors (X=[1220.88..1222.92], Y=-123.72, ground Z=13.93)
  await ensureIplPlacement(
    join(repoDir, "data", "maps", "industne", "INDUSTNE.IPL"),
    CARLIST_IND_ID,
    "carlist_ind",
    `${CARLIST_IND_ID}, carlist_ind, 1221.90, -123.67, 15.75, 1, 1, 1, 0, 0, 0, 1`,
  );

  return {
    importexpBytes: patchedImportExp.length,
    carlistComTxdBytes: comTxd.length,
    carlistComDffBytes: comDff.length,
    carlistIndTxdBytes: indTxd.length,
    carlistIndDffBytes: indDff.length,
  };
}

if (import.meta.main) {
  const previewDir = Deno.args[0];
  const res = await buildCarlistSigns(Deno.cwd(), previewDir);
  console.log(
    `Built importexp.txd (${res.importexpBytes} B), carlist_com (${res.carlistComTxdBytes}/${res.carlistComDffBytes} B), carlist_ind (${res.carlistIndTxdBytes}/${res.carlistIndDffBytes} B)`,
  );
}
