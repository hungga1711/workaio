/**
 * Translation drift check (pnpm --filter @workaio/web i18n:drift).
 *
 *   i18n:drift                   list stale and untracked Vietnamese translations; exit 1 when any is stale
 *   i18n:drift --accept          after reviewing: record today's English for every Vietnamese string
 *   i18n:drift --accept key …    record only these keys (e.g. the ones just re-translated)
 *
 * The record lives in src/lib/i18n/messages/translated-from.json; commit it with the translations.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { accept, drift, packSidecar, unpackSidecar, type Tree } from "../src/lib/i18n/drift.ts";
import { en } from "../src/lib/i18n/messages/en.ts";
import { vi } from "../src/lib/i18n/messages/vi.ts";

const file = fileURLToPath(new URL("../src/lib/i18n/messages/translated-from.json", import.meta.url));
const source = en as unknown as Tree;
const catalog = vi as unknown as Tree;
let recorded: Record<string, string> = {};
try {
  recorded = unpackSidecar(JSON.parse(readFileSync(file, "utf8")) as Tree);
} catch {
  recorded = {};
}

const args = process.argv.slice(2);
if (args[0] === "--accept") {
  const keys = args.slice(1);
  writeFileSync(file, JSON.stringify(packSidecar(accept(source, catalog, recorded, keys.length ? keys : undefined))) + "\n");
  console.log(keys.length ? `recorded: ${keys.join(", ")}` : "recorded every Vietnamese string");
} else {
  const d = drift(source, catalog, recorded);
  console.log(`vi: ${d.stale.length} stale, ${d.untracked.length} untracked, ${d.missing} not translated (shown in English)`);
  for (const k of d.stale) console.log(`  stale  ${k}`);
  for (const k of d.untracked.slice(0, 20)) console.log(`  new    ${k}`);
  if (d.untracked.length > 20) console.log(`  … ${d.untracked.length - 20} more untracked`);
  if (d.stale.length) {
    console.log("\nThe English changed after these were translated. Update them, then: i18n:drift --accept <keys…>");
    process.exit(1);
  }
}
