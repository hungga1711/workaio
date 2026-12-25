import { createHash } from "node:crypto";

/**
 * Translation drift: each Vietnamese string remembers a short hash of the English it was translated from
 * (messages/translated-from.json, a tree shaped like the catalogs with the hash at each leaf). When the English
 * changes, the old translation still type-checks and still shows, but may now say something else; this lists those
 * keys so a translator looks at them. Tooling only (node:crypto), never imported by the app.
 */

export type Tree = { [k: string]: string | Tree };

export const leaves = (o: Tree, p = ""): [string, string][] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [[p + k, v] as [string, string]] : leaves(v, `${p}${k}.`)));

export const hashOf = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 6);

export const unpackSidecar = (tree: Tree): Record<string, string> => Object.fromEntries(leaves(tree));

export function packSidecar(recorded: Record<string, string>): Tree {
  const root: Tree = {};
  for (const k of Object.keys(recorded).sort()) {
    const parts = k.split(".");
    let node = root;
    for (const p of parts.slice(0, -1)) node = (node[p] ??= {}) as Tree;
    node[parts.at(-1)!] = recorded[k]!;
  }
  return root;
}

export interface Drift {
  /** Translated while the English said something else. */
  stale: string[];
  /** Translated, but with no record of which English (new translations not yet accepted). */
  untracked: string[];
  /** English keys this catalog does not translate (they show in English). */
  missing: number;
}

export function drift(enTree: Tree, catalog: Tree, recorded: Record<string, string> = {}): Drift {
  const en = new Map(leaves(enTree));
  const out: Drift = { stale: [], untracked: [], missing: 0 };
  const have = new Set<string>();
  for (const [k] of leaves(catalog)) {
    const source = en.get(k);
    if (source === undefined) continue;
    have.add(k);
    const was = recorded[k];
    if (!was) out.untracked.push(k);
    else if (was !== hashOf(source)) out.stale.push(k);
  }
  for (const k of en.keys()) if (!have.has(k)) out.missing++;
  return out;
}

/** The sidecar entries for `keys` (all translated keys when omitted), pointing at today's English. */
export function accept(enTree: Tree, catalog: Tree, recorded: Record<string, string> = {}, keys?: string[]): Record<string, string> {
  const en = new Map(leaves(enTree));
  const next = { ...recorded };
  const only = keys ? new Set(keys) : null;
  for (const [k] of leaves(catalog)) {
    const source = en.get(k);
    if (source === undefined || (only && !only.has(k))) continue;
    next[k] = hashOf(source);
  }
  for (const k of Object.keys(next)) if (!en.has(k)) delete next[k];
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
}
