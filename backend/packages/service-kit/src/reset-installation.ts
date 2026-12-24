import { setTimeout as sleep } from "node:timers/promises";
import { join } from "node:path";
import pg from "pg";
import { kv } from "./kv.js";
import { logger } from "./logger.js";
import { migrate } from "./migrate.js";

/**
 * Returns the installation to what a freshly migrated one holds: no workspace, no accounts, no data, only the rows
 * the migrations write themselves (master data, defaults). It is the "delete the workspace" of Admin › Settings and
 * the one place besides `migrate` where the running server uses the owner role: no module's role may delete from
 * every table (the audit trail is append-only to its own module), and "empty" has to mean every schema at once.
 *
 * What a fresh installation holds is not kept anywhere, so it is made on the spot: each schema's migrations run
 * once more into a scratch schema (`reset_<schema>`, a few seconds), every real table is emptied and refilled from
 * its scratch twin, and the scratch schemas are dropped. Rows go table by table with DELETE, children before
 * parents: the server keeps running, and TRUNCATE's table locks would queue behind its event relays.
 */
export interface ResetOptions {
  ownerUrl: string;
  /** The migrations directory (one sub-directory per schema). */
  migrations: string;
  schemas: readonly string[];
  /** `schema.table` kept as it is: the server's own state (token signing keys), not the workspace's. */
  keep?: readonly string[];
}

let resetting = false;
/** True while a reset runs: first-run setup waits, so a new workspace is never created into a half-emptied database. */
export const installationResetting = (): boolean => resetting;

const hooks: (() => void | Promise<void>)[] = [];
/** What a module holds outside the database for the workspace (live sockets, a setup token to print): run after a reset. */
export function onInstallationReset(fn: () => void | Promise<void>): void {
  hooks.push(fn);
}

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

interface Table {
  name: string;
  cols: string[];
  /** GENERATED ALWAYS AS IDENTITY columns take a copied value only with OVERRIDING SYSTEM VALUE. */
  identityAlways: boolean;
  parents: Set<string>;
  /** The migrations write rows into it (master data, defaults): refilled from the scratch schema. */
  seeded: boolean;
}

async function tablesOf(db: pg.Client, schema: string, scratch: string, keep: Set<string>): Promise<Table[]> {
  const cols = await db.query<{ t: string; cols: string[]; ia: boolean }>(
    `SELECT table_name AS t, array_agg(column_name::text ORDER BY ordinal_position) FILTER (WHERE is_generated = 'NEVER') AS cols,
            bool_or(identity_generation = 'ALWAYS') AS ia
       FROM information_schema.columns
      WHERE table_schema = $1 AND table_name <> 'schema_migrations'
        AND (table_schema, table_name) IN (SELECT table_schema, table_name FROM information_schema.tables WHERE table_type = 'BASE TABLE')
      GROUP BY table_name`,
    [schema],
  );
  const fks = await db.query<{ child: string; parent: string }>(
    `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent FROM pg_constraint c
      WHERE c.contype = 'f' AND c.connamespace = $1::regnamespace AND c.conrelid <> c.confrelid`,
    [schema],
  );
  const bare = (n: string) => n.replace(/^.*\./, "").replace(/^"|"$/g, "");
  const out = cols.rows
    .filter((r) => !keep.has(`${schema}.${r.t}`))
    .map((r) => ({ name: r.t, cols: r.cols ?? [], identityAlways: !!r.ia, parents: new Set<string>(), seeded: false }));
  const byName = new Map(out.map((t) => [t.name, t]));
  for (const f of fks.rows) byName.get(bare(f.child))?.parents.add(bare(f.parent));
  for (const t of out) t.seeded = (await db.query(`SELECT 1 FROM ${q(scratch)}.${q(t.name)} LIMIT 1`)).rowCount === 1;
  return childrenFirst(out);
}

/** Tables ordered so that one referencing another comes before it (a cycle keeps its catalog order). */
function childrenFirst(tables: Table[]): Table[] {
  const left = new Map(tables.map((t) => [t.name, t]));
  const parentsFirst: Table[] = [];
  while (left.size) {
    const ready = [...left.values()].filter((t) => ![...t.parents].some((p) => left.has(p)));
    for (const t of ready.length ? ready : [...left.values()].slice(0, 1)) {
      parentsFirst.push(t);
      left.delete(t.name);
    }
  }
  return parentsFirst.reverse();
}

async function emptySchema(db: pg.Client, schema: string, scratch: string, tables: Table[]): Promise<void> {
  // A row written between two deletes (an event still being handled) can hold a parent back: go round again.
  let failed: Table[] = tables;
  for (let round = 0; round < 3 && failed.length; round++) {
    const again: Table[] = [];
    for (const t of failed) {
      try {
        await db.query(`DELETE FROM ${q(schema)}.${q(t.name)}`);
      } catch {
        again.push(t);
      }
    }
    failed = again;
  }
  // What still refuses (rows of two tables pointing at each other) goes in one statement.
  if (failed.length) await db.query(`TRUNCATE ${failed.map((t) => `${q(schema)}.${q(t.name)}`).join(", ")} CASCADE`);
  for (const t of [...tables].reverse()) {
    if (!t.seeded || !t.cols.length) continue;
    const list = t.cols.map(q).join(", ");
    await db.query(
      `INSERT INTO ${q(schema)}.${q(t.name)} (${list}) ${t.identityAlways ? "OVERRIDING SYSTEM VALUE " : ""}SELECT ${list} FROM ${q(scratch)}.${q(t.name)} ON CONFLICT DO NOTHING`,
    );
  }
}

/** Empties every schema (twice: an event in flight during the first pass may have written a row after it). */
export async function resetInstallation(o: ResetOptions): Promise<void> {
  if (resetting) throw new Error("a reset is already running");
  for (const s of o.schemas) if (!/^[a-z][a-z0-9_]*$/.test(s)) throw new Error(`Invalid schema name: ${s}`);
  resetting = true;
  const keep = new Set(o.keep ?? []);
  const scratch = (s: string) => `reset_${s}`;
  const db = new pg.Client({ connectionString: o.ownerUrl });
  await db.connect();
  try {
    // The scratch schemas hold nothing but what the migrations write: drop a leftover from a stopped run first.
    for (const s of o.schemas) {
      await db.query(`DROP SCHEMA IF EXISTS ${q(scratch(s))} CASCADE`);
      await migrate(o.ownerUrl, join(o.migrations, s), scratch(s));
    }
    const tables = new Map<string, Table[]>();
    for (const s of o.schemas) tables.set(s, await tablesOf(db, s, scratch(s), keep));
    await db.query("SET lock_timeout = '15s'");
    for (const s of o.schemas) await emptySchema(db, s, scratch(s), tables.get(s)!);
    // Caches describe the workspace that is gone (principals, session state, the workspace's switches).
    kv().clear();
    for (const fn of hooks) await Promise.resolve(fn()).catch((err: unknown) => logger.warn({ err }, "installation reset hook failed"));
    await sleep(1000);
    for (const s of o.schemas) await emptySchema(db, s, scratch(s), tables.get(s)!);
    kv().clear();
  } finally {
    for (const s of o.schemas) await db.query(`DROP SCHEMA IF EXISTS ${q(scratch(s))} CASCADE`).catch(() => undefined);
    await db.end().catch(() => undefined);
    resetting = false;
  }
}
