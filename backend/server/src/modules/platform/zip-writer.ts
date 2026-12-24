import { once } from "node:events";
import type { Writable } from "node:stream";
import { crc32, createDeflateRaw } from "node:zlib";

/**
 * A ZIP written as it goes: each entry is compressed from a stream straight to the output, so an export of a
 * million rows and thousands of files holds one chunk in memory, not the archive (JSZip, used elsewhere for office
 * files, builds its entries in memory and has no ZIP64). Sizes follow each entry in a data descriptor and the
 * directory comes last, which every reader that opens a ZIP by its directory accepts (unzip, Windows, macOS,
 * JSZip). Classic ZIP only: the caller keeps an archive under 4 GB and 65,535 entries by starting another part
 * (`ZIP_MAX_BYTES`, `ZIP_MAX_ENTRIES`).
 */
export const ZIP_MAX_BYTES = 0xffff_ffff;
export const ZIP_MAX_ENTRIES = 0xffff;

interface Entry {
  name: Buffer;
  crc: number;
  compressed: number;
  size: number;
  offset: number;
}

/** UTF-8 names, sizes in a data descriptor. */
const FLAGS = 0x0808;
const DEFLATE = 8;

/** MS-DOS date and time (two-second steps, local fields taken as UTC). */
function dosTime(d: Date): { time: number; date: number } {
  return {
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
    date: ((Math.max(1980, d.getUTCFullYear()) - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
  };
}

export class ZipWriter {
  private readonly list: Entry[] = [];
  private written = 0;
  private readonly stamp = dosTime(new Date());

  constructor(private readonly out: Writable) {}

  /** Bytes written so far (the directory, written by close(), comes on top). */
  get bytes(): number {
    return this.written;
  }

  get entries(): number {
    return this.list.length;
  }

  private async write(b: Buffer): Promise<void> {
    this.written += b.length;
    if (!this.out.write(b)) await once(this.out, "drain");
  }

  /** Adds one file. `level` 1 for bytes that are already compressed (images, office files), more for text. */
  async add(name: string, source: AsyncIterable<Buffer | string>, level = 6): Promise<number> {
    const entry: Entry = { name: Buffer.from(name.replace(/^\/+/, ""), "utf8"), crc: 0, compressed: 0, size: 0, offset: this.written };
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(FLAGS, 6);
    head.writeUInt16LE(DEFLATE, 8);
    head.writeUInt16LE(this.stamp.time, 10);
    head.writeUInt16LE(this.stamp.date, 12);
    head.writeUInt16LE(entry.name.length, 26);
    await this.write(head);
    await this.write(entry.name);

    const deflate = createDeflateRaw({ level });
    const feed = (async () => {
      for await (const part of source) {
        const chunk = typeof part === "string" ? Buffer.from(part, "utf8") : part;
        entry.crc = crc32(chunk, entry.crc);
        entry.size += chunk.length;
        if (!deflate.write(chunk)) await once(deflate, "drain");
      }
      deflate.end();
    })();
    // A source that fails ends the compressor too, so the loop below stops instead of waiting for ever.
    feed.catch((err: unknown) => deflate.destroy(err instanceof Error ? err : new Error(String(err))));
    for await (const chunk of deflate) {
      entry.compressed += (chunk as Buffer).length;
      await this.write(chunk as Buffer);
    }
    await feed;
    if (entry.size > ZIP_MAX_BYTES || entry.compressed > ZIP_MAX_BYTES) throw new Error(`zip entry ${name} is over 4 GB`);

    const tail = Buffer.alloc(16);
    tail.writeUInt32LE(0x08074b50, 0);
    tail.writeUInt32LE(entry.crc >>> 0, 4);
    tail.writeUInt32LE(entry.compressed, 8);
    tail.writeUInt32LE(entry.size, 12);
    await this.write(tail);
    this.list.push(entry);
    return entry.size;
  }

  /** Writes the directory and ends the output. */
  async close(): Promise<void> {
    if (this.list.length > ZIP_MAX_ENTRIES || this.written > ZIP_MAX_BYTES) throw new Error("zip archive is over the classic ZIP limits");
    const start = this.written;
    for (const e of this.list) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(20, 4);
      h.writeUInt16LE(20, 6);
      h.writeUInt16LE(FLAGS, 8);
      h.writeUInt16LE(DEFLATE, 10);
      h.writeUInt16LE(this.stamp.time, 12);
      h.writeUInt16LE(this.stamp.date, 14);
      h.writeUInt32LE(e.crc >>> 0, 16);
      h.writeUInt32LE(e.compressed, 20);
      h.writeUInt32LE(e.size, 24);
      h.writeUInt16LE(e.name.length, 28);
      h.writeUInt32LE(e.offset, 42);
      await this.write(h);
      await this.write(e.name);
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.list.length, 8);
    end.writeUInt16LE(this.list.length, 10);
    end.writeUInt32LE(this.written - start, 12);
    end.writeUInt32LE(start, 16);
    await this.write(end);
    this.out.end();
    await once(this.out, "finish");
  }
}
