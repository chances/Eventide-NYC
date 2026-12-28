/**
 * build-wchospital-txd.ts
 *
 * Clones vanilla Portland hospital2.txd into data/models/gta3.img/wchospital.txd
 * and replaces ind_hospital1_128 + ind_hospital2_128 with a weathered
 * "WESTCHESTER COUNTY HOSPITAL" entrance sign (512x256 split into two 256x256
 * 32-bit BGRA textures), leaving Portland's Sweeney General Hospital untouched.
 */

import { join } from "@std/path";
import { ensureDir } from "@std/fs/ensure-dir";

const dec = new TextDecoder();
const enc = new TextEncoder();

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

function rwChunk(type: number, payload: Uint8Array, ver: number): Uint8Array {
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
  sdv.setUint32(4, 0x1102, true); // filter = LINEAR, u = WRAP, v = WRAP (matches vanilla 0x1106 without mipmaps)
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
    throw new Error(`Expected RW TexDictionary (0x16), got 0x${rootType.toString(16)}`);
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
      throw new Error(`Did not find expected texture '${key}' in hospital2.txd`);
    }
  }
  return rwChunk(0x16, concatBytes(children), rootVer);
}

/**
 * Renders the 512x256 Westchester County Hospital sign via PowerShell System.Drawing
 * and returns raw RGBA bytes (512 * 256 * 4).
 */
async function renderWestchesterSignRgba(
  previewPngPath?: string,
): Promise<Uint8Array> {
  const tmpDir = await Deno.makeTempDir({ prefix: "wchosp_" });
  const rawOut = join(tmpDir, "sign_512x256.rgba");
  const psPath = join(tmpDir, "render.ps1");

  const psScript = `
Add-Type -AssemblyName System.Drawing

$W = 512
$H = 256
$bmp = New-Object System.Drawing.Bitmap($W, $H, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic

# 1. Weathered light-grey painted metal base (matches vanilla Sweeney sign tone)
$bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  [System.Drawing.Point]::new(0, 0),
  [System.Drawing.Point]::new(0, $H),
  [System.Drawing.Color]::FromArgb(255, 206, 209, 208),
  [System.Drawing.Color]::FromArgb(255, 192, 196, 195)
)
$g.FillRectangle($bgBrush, 0, 0, $W, $H)

# Subtle vertical metal panel bands and seam lines
$rng = New-Object System.Random(1920)
for ($sx = 0; $sx -lt $W; $sx += 32) {
  $delta = $rng.Next(-6, 7)
  $bandCol = [System.Drawing.Color]::FromArgb(26, [Math]::Max(0, [Math]::Min(255, 185 + $delta)), [Math]::Max(0, [Math]::Min(255, 188 + $delta)), [Math]::Max(0, [Math]::Min(255, 187 + $delta)))
  $b = New-Object System.Drawing.SolidBrush($bandCol)
  $g.FillRectangle($b, $sx, 0, 32, $H)
  $b.Dispose()
  if ($sx -gt 0) {
    $seamPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(34, 95, 100, 98), 1)
    $g.DrawLine($seamPen, $sx, 0, $sx, $H)
    $seamPen.Dispose()
  }
}

# Subtle top & bottom grime shading + thin border darkening
$topGrime = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  [System.Drawing.Point]::new(0, 0),
  [System.Drawing.Point]::new(0, 28),
  [System.Drawing.Color]::FromArgb(85, 96, 100, 98),
  [System.Drawing.Color]::FromArgb(0, 96, 100, 98)
)
$g.FillRectangle($topGrime, 0, 0, $W, 27)
$botGrime = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
  [System.Drawing.Point]::new(0, $H - 24),
  [System.Drawing.Point]::new(0, $H),
  [System.Drawing.Color]::FromArgb(0, 92, 96, 94),
  [System.Drawing.Color]::FromArgb(80, 92, 96, 94)
)
$g.FillRectangle($botGrime, 0, $H - 23, $W, 23)
$edgePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(130, 82, 86, 85), 3)
$g.DrawRectangle($edgePen, 1, 1, $W - 3, $H - 3)

# Corner rivets
$rivetBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(200, 86, 92, 90))
foreach ($pt in @(@(8, 8), @($W - 14, 8), @(8, $H - 14), @($W - 14, $H - 14))) {
  $g.FillEllipse($rivetBrush, $pt[0], $pt[1], 5, 5)
}

# 2. Left Emblem: Teal winged caduceus + crimson heart (matches vanilla hospital sign)
$tealBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 118, 166, 174))
$tealDark = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(220, 74, 122, 130), 2)
$cxL = 58.0
$cyL = 86.0

# Left & right wings
$wingL = [System.Drawing.PointF[]]@(
  [System.Drawing.PointF]::new($cxL - 4, $cyL - 12),
  [System.Drawing.PointF]::new($cxL - 38, $cyL - 18),
  [System.Drawing.PointF]::new($cxL - 28, $cyL - 4),
  [System.Drawing.PointF]::new($cxL - 14, $cyL + 4)
)
$wingR = [System.Drawing.PointF[]]@(
  [System.Drawing.PointF]::new($cxL + 4, $cyL - 12),
  [System.Drawing.PointF]::new($cxL + 38, $cyL - 18),
  [System.Drawing.PointF]::new($cxL + 28, $cyL - 4),
  [System.Drawing.PointF]::new($cxL + 14, $cyL + 4)
)
$g.FillPolygon($tealBrush, $wingL)
$g.FillPolygon($tealBrush, $wingR)

# Central staff / tapered shield
$staff = [System.Drawing.PointF[]]@(
  [System.Drawing.PointF]::new($cxL - 9, $cyL - 12),
  [System.Drawing.PointF]::new($cxL + 9, $cyL - 12),
  [System.Drawing.PointF]::new($cxL + 4, $cyL + 28),
  [System.Drawing.PointF]::new($cxL, $cyL + 38),
  [System.Drawing.PointF]::new($cxL - 4, $cyL + 28)
)
$g.FillPolygon($tealBrush, $staff)
$g.FillEllipse($tealBrush, $cxL - 4, $cyL - 22, 8, 8)

# Crimson heart outline over caduceus
$heartPath = New-Object System.Drawing.Drawing2D.GraphicsPath
$heartPath.AddBezier($cxL, $cyL - 8, $cxL - 12, $cyL - 22, $cxL - 28, $cyL - 2, $cxL, $cyL + 18)
$heartPath.AddBezier($cxL, $cyL + 18, $cxL + 28, $cyL - 2, $cxL + 12, $cyL - 22, $cxL, $cyL - 8)
$heartPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(235, 182, 32, 38), 3.6)
$heartPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
$g.DrawPath($heartPen, $heartPath)

# 3. Right Emblem: Teal Star of Life (6-bar medical asterisk) matching vanilla visual weight
$cxR = 454.0
$cyR = 86.0
for ($a = 0; $a -lt 3; $a++) {
  $st = $g.Save()
  $g.TranslateTransform($cxR, $cyR)
  $g.RotateTransform($a * 60.0)
  $g.FillRectangle($tealBrush, -7.5, -28.0, 15.0, 56.0)
  $g.Restore($st)
}
# Thin white vertical rod inside Star of Life
$rodPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(215, 208, 212, 210), 3.0)
$g.DrawLine($rodPen, $cxR, $cyR - 17, $cxR, $cyR + 17)

# 4. Typography (Georgia Bold Italic slate blue-grey, matching vanilla hospital sign)
$inkPrimary = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(238, 60, 86, 100))
$inkDark = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(232, 64, 72, 74))
$inkSub = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(228, 66, 84, 94))

$sfCenter = New-Object System.Drawing.StringFormat
$sfCenter.Alignment = [System.Drawing.StringAlignment]::Center
$sfCenter.LineAlignment = [System.Drawing.StringAlignment]::Center

$boldItalic = ([System.Drawing.FontStyle]::Bold -bor [System.Drawing.FontStyle]::Italic)
$fTitle1 = New-Object System.Drawing.Font("Georgia", 31.0, $boldItalic, [System.Drawing.GraphicsUnit]::Pixel)
$fTitle2 = New-Object System.Drawing.Font("Georgia", 34.0, $boldItalic, [System.Drawing.GraphicsUnit]::Pixel)
$fTitle3 = New-Object System.Drawing.Font("Georgia", 34.0, $boldItalic, [System.Drawing.GraphicsUnit]::Pixel)
$fSince  = New-Object System.Drawing.Font("Georgia", 13.5, $boldItalic, [System.Drawing.GraphicsUnit]::Pixel)
$fFoot   = New-Object System.Drawing.Font("Georgia", 13.0, $boldItalic, [System.Drawing.GraphicsUnit]::Pixel)

# Slightly wider horizontal tracking on the main title lines like vanilla
function Draw-TrackedCentered([string]$text, [System.Drawing.Font]$font, [System.Drawing.Brush]$brush, [float]$cx, [float]$cy, [float]$trackPx) {
  $sfT = New-Object System.Drawing.StringFormat([System.Drawing.StringFormat]::GenericTypographic)
  $sfT.FormatFlags = $sfT.FormatFlags -bor [System.Drawing.StringFormatFlags]::MeasureTrailingSpaces
  $widths = @()
  $totalW = 0.0
  foreach ($ch in $text.ToCharArray()) {
    $sz = $g.MeasureString($ch.ToString(), $font, 1000, $sfT)
    $w = $sz.Width
    if ($ch -eq ' ') { $w = $font.Size * 0.35 }
    $widths += $w
    $totalW += $w
  }
  if ($widths.Count -gt 1) { $totalW += $trackPx * ($widths.Count - 1) }
  $x = $cx - $totalW * 0.5
  $y = $cy - $font.GetHeight($g) * 0.5
  for ($i = 0; $i -lt $widths.Count; $i++) {
    $g.DrawString($text[$i].ToString(), $font, $brush, [float]$x, [float]$y, $sfT)
    $x += $widths[$i] + $trackPx
  }
  $sfT.Dispose()
}

Draw-TrackedCentered "WESTCHESTER" $fTitle1 $inkPrimary 256.0 42.0 3.0
Draw-TrackedCentered "COUNTY"      $fTitle2 $inkPrimary 256.0 80.0 6.5
Draw-TrackedCentered "HOSPITAL"    $fTitle3 $inkPrimary 256.0 118.0 5.5
Draw-TrackedCentered "SERVING SINCE 1920" $fSince $inkPrimary 256.0 147.0 2.0

# Tagline: "because HEALTH is EVERYTHING" (italic lowercase + roman uppercase like vanilla "because HEALTH is LIBERTY")
$fTagIt = New-Object System.Drawing.Font("Georgia", 24.0, [System.Drawing.FontStyle]::Italic, [System.Drawing.GraphicsUnit]::Pixel)
$fTagRm = New-Object System.Drawing.Font("Georgia", 24.0, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$sfG = [System.Drawing.StringFormat]::GenericTypographic
$sfG.FormatFlags = $sfG.FormatFlags -bor [System.Drawing.StringFormatFlags]::MeasureTrailingSpaces
$segs = @(
  @("because ", $fTagIt),
  @("HEALTH ", $fTagRm),
  @("is ", $fTagIt),
  @("EVERYTHING", $fTagRm)
)
$tagW = 0.0
foreach ($seg in $segs) {
  $tagW += $g.MeasureString($seg[0], $seg[1], 1000, $sfG).Width
}
$tx = 256.0 - $tagW * 0.5
$ty = 179.0 - $fTagRm.GetHeight($g) * 0.5
foreach ($seg in $segs) {
  $g.DrawString($seg[0], $seg[1], $inkDark, $tx, $ty, $sfG)
  $tx += $g.MeasureString($seg[0], $seg[1], 1000, $sfG).Width
}

Draw-TrackedCentered "WESTCHESTER COUNTY MEDICAL CENTER" $fFoot $inkSub 256.0 215.0 1.4
Draw-TrackedCentered "EMERGENCY & TRAUMA SPECIALISTS"    $fFoot $inkSub 256.0 234.0 1.4

# 5. Subtle vertical rain streaks & fine grain over ink so lettering blends into weathered sign
for ($i = 0; $i -lt 260; $i++) {
  $rx = $rng.Next(0, $W)
  $ry = $rng.Next(0, $H)
  $rh = $rng.Next(12, 70)
  $shade = if ($rng.Next(0, 2) -eq 0) { 120 } else { 225 }
  $sp = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb($rng.Next(8, 22), $shade, $shade, $shade), 1)
  $g.DrawLine($sp, $rx, $ry, $rx, [Math]::Min($H - 1, $ry + $rh))
  $sp.Dispose()
}

$g.Dispose()

${previewPngPath ? `$bmp.Save("${previewPngPath.replace(/\\/g, "\\\\")}", [System.Drawing.Imaging.ImageFormat]::Png)` : ""}

# Dump raw RGBA bytes
$rect = New-Object System.Drawing.Rectangle(0, 0, $W, $H)
$bd = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$bgra = New-Object byte[] ($W * $H * 4)
[System.Runtime.InteropServices.Marshal]::Copy($bd.Scan0, $bgra, 0, $bgra.Length)
$bmp.UnlockBits($bd)
$bmp.Dispose()

# Convert BGRA -> RGBA
$rgba = New-Object byte[] ($W * $H * 4)
for ($i = 0; $i -lt $bgra.Length; $i += 4) {
  $rgba[$i]     = $bgra[$i + 2]
  $rgba[$i + 1] = $bgra[$i + 1]
  $rgba[$i + 2] = $bgra[$i]
  $rgba[$i + 3] = 255
}
[System.IO.File]::WriteAllBytes("${rawOut.replace(/\\/g, "\\\\")}", $rgba)
`;

  try {
    await Deno.writeTextFile(psPath, psScript);
    const cmd = new Deno.Command("powershell", {
      args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", psPath],
    });
    const out = await cmd.output();
    if (!out.success) {
      throw new Error(
        `PowerShell sign render failed:\n${dec.decode(out.stderr)}\n${dec.decode(out.stdout)}`,
      );
    }
    return await Deno.readFile(rawOut);
  } finally {
    await Deno.remove(tmpDir, { recursive: true }).catch(() => {});
  }
}

function cropRgba(
  src: Uint8Array,
  srcW: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const srcOff = ((y0 + y) * srcW + x0) * 4;
    const dstOff = y * w * 4;
    out.set(src.subarray(srcOff, srcOff + w * 4), dstOff);
  }
  return out;
}

export async function buildWchospitalTxd(
  repoDir: string,
  previewPngPath?: string,
): Promise<{ outPath: string; bytes: number }> {
  const gta3Dir = readGta3Dir(repoDir);
  const modelsImgDir = join(repoDir, "data", "models", "gta3.img");
  await ensureDir(modelsImgDir);

  const vanillaHospital2Txd = await readGta3ImgEntry(gta3Dir, "hospital2.txd");
  const fullRgba = await renderWestchesterSignRgba(previewPngPath);
  const leftRgba = cropRgba(fullRgba, 512, 0, 0, 256, 256);
  const rightRgba = cropRgba(fullRgba, 512, 256, 0, 256, 256);

  const patched = patchTxdReplacingTextures(
    vanillaHospital2Txd,
    new Map<string, TxdTextureInput>([
      [
        "ind_hospital1_128",
        {
          name: "ind_hospital1_128",
          width: 256,
          height: 256,
          rgba: leftRgba,
          opaque: true,
        },
      ],
      [
        "ind_hospital2_128",
        {
          name: "ind_hospital2_128",
          width: 256,
          height: 256,
          rgba: rightRgba,
          opaque: true,
        },
      ],
    ]),
  );

  const outPath = join(modelsImgDir, "wchospital.txd");
  await Deno.writeFile(outPath, patched);
  return { outPath, bytes: patched.length };
}

if (import.meta.main) {
  const preview = Deno.args[0];
  const res = await buildWchospitalTxd(Deno.cwd(), preview);
  console.log(`Built ${res.outPath} (${res.bytes} bytes)`);
}
