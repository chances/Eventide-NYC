const dec = new TextDecoder();

export interface ImgEntry {
  name: string;
  offsetBytes: number;
  sizeBytes: number;
}

export class ImgArchive {
  readonly imgPath: string;
  readonly entries = new Map<string, ImgEntry>();

  constructor(dirBytes: Uint8Array, imgPath: string) {
    this.imgPath = imgPath;
    const dv = new DataView(
      dirBytes.buffer,
      dirBytes.byteOffset,
      dirBytes.byteLength,
    );
    const count = Math.floor(dirBytes.length / 32);
    for (let i = 0; i < count; i++) {
      const base = i * 32;
      const offsetSectors = dv.getUint32(base, true);
      const sizeSectors = dv.getUint32(base + 4, true);
      const rawName = dec.decode(dirBytes.subarray(base + 8, base + 32));
      const name = rawName.split("\0")[0].trim().toLowerCase();
      if (!name) continue;
      this.entries.set(name, {
        name,
        offsetBytes: offsetSectors * 2048,
        sizeBytes: sizeSectors * 2048,
      });
    }
  }

  has(filename: string): boolean {
    return this.entries.has(filename.toLowerCase());
  }

  async read(filename: string): Promise<Uint8Array | null> {
    const entry = this.entries.get(filename.toLowerCase());
    if (!entry) return null;
    const file = await Deno.open(this.imgPath, { read: true });
    try {
      await file.seek(entry.offsetBytes, Deno.SeekMode.Start);
      const buf = new Uint8Array(entry.sizeBytes);
      let readTotal = 0;
      while (readTotal < buf.length) {
        const n = await file.read(buf.subarray(readTotal));
        if (n === null) break;
        readTotal += n;
      }
      return readTotal === buf.length ? buf : buf.subarray(0, readTotal);
    } finally {
      file.close();
    }
  }
}

export async function openImgArchive(
  dirPath: string,
  imgPath: string,
): Promise<ImgArchive | null> {
  try {
    const dirBytes = await Deno.readFile(dirPath);
    await Deno.stat(imgPath);
    return new ImgArchive(dirBytes, imgPath);
  } catch {
    return null;
  }
}
