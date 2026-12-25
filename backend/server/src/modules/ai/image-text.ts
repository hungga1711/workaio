import { inflateSync } from "node:zlib";

/**
 * The text an image file carries besides its picture, for the data safety net (safety-net.ts): PNG text chunks, a
 * JPEG's comment, EXIF, XMP and IPTC blocks, a GIF's comments, a WebP's EXIF and XMP. That is the part of an image
 * the rules can read without a vision model: a caption, an author, a GPS note, the title a scanner or a phone wrote.
 * What the picture shows (a photographed ID card, a screenshot of a contract) is not read here, or anywhere.
 *
 * Never throws: a file that is cut short or is not what its type says gives whatever was read up to that point.
 */

/** What is read of one image's text: enough for a caption or a note, never a whole embedded document. */
const MAX_TEXT = 20_000;

/** Runs of printable characters in a binary block (EXIF and IPTC hold their strings as plain bytes among numbers). */
function printable(buf: Buffer, min = 4): string[] {
  const out: string[] = [];
  let run = "";
  const end = () => {
    if (run.trim().length >= min) out.push(run.trim());
    run = "";
  };
  for (const b of buf) {
    if (b >= 0x20 && b < 0x7f) run += String.fromCharCode(b);
    else end();
  }
  end();
  // EXIF's Windows fields (XPTitle, XPComment) and some user comments are UTF-16LE: Latin letters (Vietnamese ones
  // included) two bytes each. Both alignments, since a field can start on an odd byte.
  const letter = (code: number) => (code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code < 0x250) || (code >= 0x1e00 && code < 0x1f00);
  for (const start of [0, 1]) {
    let wide = "";
    const endWide = () => {
      // Plain ASCII met by chance as pairs is already in the runs above; a wide run must hold a real two-byte letter pair.
      if (wide.trim().length >= min) out.push(wide.trim());
      wide = "";
    };
    for (let i = start; i + 1 < buf.length; i += 2) {
      const code = buf.readUInt16LE(i);
      if (letter(code)) wide += String.fromCharCode(code);
      else endWide();
    }
    endWide();
  }
  return out.filter((s, i, all) => all.indexOf(s) === i);
}

const inflate = (buf: Buffer): Buffer => {
  try {
    return inflateSync(buf, { maxOutputLength: MAX_TEXT * 4 });
  } catch {
    return Buffer.alloc(0);
  }
};

function png(buf: Buffer, out: string[]) {
  let at = 8;
  while (at + 12 <= buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    const data = buf.subarray(at + 8, Math.min(buf.length, at + 8 + len));
    if (type === "tEXt") out.push(data.toString("latin1").replace("\u0000", ": "));
    else if (type === "zTXt") {
      const z = data.indexOf(0);
      if (z > 0) out.push(`${data.toString("latin1", 0, z)}: ${inflate(data.subarray(z + 2)).toString("latin1")}`);
    } else if (type === "iTXt") {
      // keyword \0 compressed? method language \0 translated keyword \0 text
      const z = data.indexOf(0);
      const lang = z > 0 ? data.indexOf(0, z + 3) : -1;
      const tr = lang > 0 ? data.indexOf(0, lang + 1) : -1;
      if (tr > 0) {
        const body = data.subarray(tr + 1);
        out.push(`${data.toString("latin1", 0, z)}: ${(data[z + 1] === 1 ? inflate(body) : body).toString("utf8")}`);
      }
    } else if (type === "eXIf") out.push(...printable(data));
    else if (type === "IEND") return;
    at += 12 + len;
  }
}

function jpeg(buf: Buffer, out: string[]) {
  let at = 2;
  while (at + 4 <= buf.length && buf[at] === 0xff) {
    const marker = buf[at + 1]!;
    // The picture itself starts here; nothing after it is metadata.
    if (marker === 0xda || marker === 0xd9) return;
    const len = buf.readUInt16BE(at + 2);
    if (len < 2) return;
    const data = buf.subarray(at + 4, Math.min(buf.length, at + 2 + len));
    if (marker === 0xfe) out.push(data.toString("utf8"));
    else if (marker === 0xe1 && data.toString("latin1", 0, 28).startsWith("http://ns.adobe.com/xap/1.0/")) out.push(xmp(data.subarray(29).toString("utf8")));
    else if (marker === 0xe1 || marker === 0xed) out.push(...printable(data));
    at += 2 + len;
  }
}

function gif(buf: Buffer, out: string[]) {
  // Comment extensions: 0x21 0xFE, then blocks of (length, bytes) up to a zero length. Found by their marker: walking
  // every block of a GIF needs its colour tables and image data, which a comment search does not.
  for (let at = buf.indexOf("21fe", 6, "hex"); at >= 0 && at < buf.length; at = buf.indexOf("21fe", at + 2, "hex")) {
    let p = at + 2;
    let text = "";
    while (p < buf.length && buf[p]! > 0) {
      text += buf.toString("latin1", p + 1, Math.min(buf.length, p + 1 + buf[p]!));
      p += 1 + buf[p]!;
    }
    // A marker met inside picture data gives bytes, not words: only what reads as text is kept.
    if (/^[\t\n\r\x20-\x7e\xa0-\xff]{2,}$/.test(text)) out.push(text);
  }
}

function webp(buf: Buffer, out: string[]) {
  let at = 12;
  while (at + 8 <= buf.length) {
    const type = buf.toString("latin1", at, at + 4);
    const len = buf.readUInt32LE(at + 4);
    const data = buf.subarray(at + 8, Math.min(buf.length, at + 8 + len));
    if (type === "EXIF") out.push(...printable(data));
    else if (type === "XMP ") out.push(xmp(data.toString("utf8")));
    at += 8 + len + (len % 2);
  }
}

/** XMP is XML: its text and attribute values, without the tags. */
const xmp = (xml: string) =>
  xml
    .replace(/<\?xpacket[^>]*\?>/g, " ")
    .replace(/<[^>]*?>/g, (tag) => ` ${[...tag.matchAll(/="([^"]*)"/g)].map((m) => m[1]).join(" ")} `)
    .replace(/\s+/g, " ")
    .trim();

/** The text embedded in an image (see above), one item per line; empty when it carries none. */
export function imageText(data: Buffer, mediaType: string): string {
  const out: string[] = [];
  try {
    const type = mediaType.toLowerCase();
    if (type === "image/png" || data.subarray(1, 4).toString("latin1") === "PNG") png(data, out);
    else if (type === "image/jpeg" || (data[0] === 0xff && data[1] === 0xd8)) jpeg(data, out);
    else if (type === "image/gif" || data.subarray(0, 3).toString("latin1") === "GIF") gif(data, out);
    else if (type === "image/webp" || data.subarray(8, 12).toString("latin1") === "WEBP") webp(data, out);
  } catch {
    // A damaged file: what was read so far stands.
  }
  return out
    .map((s) => s.replaceAll("\u0000", " ").trim())
    .filter(Boolean)
    .join("\n")
    .slice(0, MAX_TEXT);
}
