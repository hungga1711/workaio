import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { PassThrough } from "node:stream";
import JSZip from "jszip";
import { ZipWriter } from "./zip-writer.js";

async function* chunks(...parts: (Buffer | string)[]) {
  for (const p of parts) yield p;
}

async function collect(build: (zip: ZipWriter) => Promise<void>): Promise<Buffer> {
  const out = new PassThrough();
  const got: Buffer[] = [];
  out.on("data", (b: Buffer) => got.push(b));
  const zip = new ZipWriter(out);
  await build(zip);
  await zip.close();
  return Buffer.concat(got);
}

describe("the export's streaming ZIP", () => {
  it("is read back by another ZIP library: names (Vietnamese too), text and bytes", async () => {
    const binary = randomBytes(300_000);
    const archive = await collect(async (zip) => {
      await zip.add("README.txt", chunks("hello ", "world"));
      await zip.add("data/work/việc cần làm.json", chunks('[\n{"title":"Báo cáo quý"}', "\n]\n"));
      await zip.add("files/documents/01ABC", chunks(binary.subarray(0, 100_000), binary.subarray(100_000)), 1);
      await zip.add("empty.txt", chunks());
      expect(zip.entries).toBe(4);
    });
    const read = await JSZip.loadAsync(archive);
    expect(Object.keys(read.files).sort()).toEqual(["README.txt", "data/work/việc cần làm.json", "empty.txt", "files/documents/01ABC"]);
    expect(await read.file("README.txt")!.async("string")).toBe("hello world");
    expect(JSON.parse(await read.file("data/work/việc cần làm.json")!.async("string"))).toEqual([{ title: "Báo cáo quý" }]);
    expect(Buffer.compare(await read.file("files/documents/01ABC")!.async("nodebuffer"), binary)).toBe(0);
    expect(await read.file("empty.txt")!.async("string")).toBe("");
  });

  it("counts what it wrote, so the caller knows when to start another part", async () => {
    let before = 0;
    const archive = await collect(async (zip) => {
      await zip.add("a.bin", chunks(randomBytes(50_000)), 1);
      before = zip.bytes;
      expect(before).toBeGreaterThan(50_000);
    });
    expect(archive.length).toBeGreaterThan(before);
  });

  it("a source that fails rejects the entry instead of hanging", async () => {
    const out = new PassThrough();
    out.resume();
    const zip = new ZipWriter(out);
    const broken = (async function* () {
      yield "start";
      throw new Error("source gone");
    })();
    await expect(zip.add("x.txt", broken)).rejects.toThrow("source gone");
  });
});
