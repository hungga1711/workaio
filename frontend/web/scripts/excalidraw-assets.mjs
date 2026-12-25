// Copies the whiteboard editor's fonts from @excalidraw/excalidraw into public/excalidraw/fonts/, so the app serves
// them itself (no CDN: offline self-hosting and a 'self'-only CSP). Runs after install (package.json "postinstall",
// which the Docker image build runs too) and before `dev`/`build`; it is quick and idempotent.
//
// Only fonts whose licence allows passing them on are copied, each with its licence text committed next to it:
// Nunito, Virgil, Lilita One, Cascadia Code and Excalifont (OFL 1.1) and Comic Shanns (MIT).
// Left out:
// - Xiaolai, the editor's hand-drawn CJK fallback: 12 MB in 209 files, for languages the product does not offer
//   (English and Vietnamese only). Chinese, Japanese and Korean text on a board draws in the system's font instead;
//   src/components/whiteboard/assetPath.ts keeps the editor from ever asking for a Xiaolai file. Vietnamese letters
//   Excalifont lacks were never in Xiaolai either: they fall back to the system's sans, as on excalidraw.com.
// - Liberation Sans. The file in the package is version 1.05, which Red Hat licensed under the GPL v2 with
//   exceptions (the OFL starts with version 2.00); the editor only uses it for server-side exports, and a board that
//   names it draws in the system's sans (Arial and Helvetica have the same metrics).
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const FAMILIES = ["Nunito", "Virgil", "Lilita", "Cascadia", "ComicShanns", "Excalifont"];
// Families an earlier version copied: removed from a checkout that still has them, so they never reach an image.
const RETIRED = ["Xiaolai"];
const web = join(import.meta.dirname, "..");
let from;
try {
  // The package exports only its entry (dist/prod/index.js); the fonts sit beside it.
  from = join(dirname(createRequire(join(web, "package.json")).resolve("@excalidraw/excalidraw")), "fonts");
} catch {
  // Not installed (a partial install): nothing to copy.
  process.exit(0);
}
const to = join(web, "public", "excalidraw", "fonts");
for (const family of RETIRED) rmSync(join(to, family), { recursive: true, force: true });
let copied = 0;
for (const family of FAMILIES) {
  const src = join(from, family);
  if (!existsSync(src)) continue;
  mkdirSync(join(to, family), { recursive: true });
  for (const f of readdirSync(src).filter((n) => n.endsWith(".woff2"))) {
    copyFileSync(join(src, f), join(to, family, f));
    copied++;
  }
}
if (process.argv.includes("--verbose")) console.log(`excalidraw-assets: ${copied} font files → public/excalidraw/fonts`);
