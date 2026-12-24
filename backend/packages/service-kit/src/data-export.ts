import { BadRequestException, Controller, ForbiddenException, Get, NotFoundException, Param, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import type { Pool } from "pg";
import { authorize } from "@workaio/shared";
import { requirePrincipal } from "./nest.js";

/**
 * The whole-workspace export (Admin › Settings, owner only; docs/runbooks/operations.md#export-the-whole-workspace).
 * The platform module builds the archive, but no module reads another's schema: each one answers
 * `GET /internal/data-export` (its tables) and `GET /internal/data-export/:table` (pages of rows as JSON) with its
 * own role, and says itself what never leaves it (`ExportPolicy`). Read-only; the platform service principal only.
 */
export const DATA_EXPORT_PERMISSION = "workspace.export";

export interface ExportPolicy {
  /** Tables left out whole: sign-in tokens, one-time codes, another service's tokens. */
  excludeTables?: readonly string[];
  /** Columns left out of a table, besides the ones SECRET_COLUMN finds by name. */
  redactColumns?: Readonly<Record<string, readonly string[]>>;
}

/** Event plumbing and the migration ledger: the server's own state, not the workspace's data. */
const PLUMBING = ["schema_migrations", "outbox", "processed_events", "dead_events"];

/**
 * A secret by its column name (`password_hash`, `key_hash`, `api_key_enc`, `secret`): never exported, so a table
 * added later is safe without anyone remembering this file.
 */
export const SECRET_COLUMN = /(^|_)(hash|enc|secret)$/;

export interface ExportTable {
  table: string;
  rows: number;
  /** Columns that are not in the export. */
  redacted: string[];
}

export interface ExportPage {
  rows: unknown[];
  /** Cursor for the next page (a block of the table), null at the end. */
  next: number | null;
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function readable(pool: Pool, policy: ExportPolicy): Promise<Map<string, string[]>> {
  const excluded = new Set([...PLUMBING, ...(policy.excludeTables ?? [])]);
  const r = await pool.query<{ t: string; cols: string[] }>(
    `SELECT c.relname AS t, array_agg(a.attname::text ORDER BY a.attnum) AS cols
       FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
      WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind = 'r' AND has_table_privilege(c.oid, 'SELECT')
      GROUP BY c.relname ORDER BY c.relname`,
  );
  const out = new Map<string, string[]>();
  for (const { t, cols } of r.rows) {
    if (excluded.has(t)) continue;
    const named = new Set(policy.redactColumns?.[t] ?? []);
    out.set(
      t,
      cols.filter((c) => SECRET_COLUMN.test(c) || named.has(c)),
    );
  }
  return out;
}

/** The module's tables that go into an export, with their row counts and the columns left out. */
export async function exportTables(pool: Pool, policy: ExportPolicy = {}): Promise<ExportTable[]> {
  const out: ExportTable[] = [];
  for (const [table, redacted] of await readable(pool, policy)) {
    const rows = (await pool.query<{ n: string }>(`SELECT count(*) AS n FROM ${ident(table)}`)).rows[0]!.n;
    out.push({ table, rows: Number(rows), redacted });
  }
  return out;
}

/** How much one page carries before it ends: rows that hold a document or a board are megabytes each. */
const PAGE_BYTES = 4 * 1024 * 1024;
const PAGE_ROWS = 5000;

/**
 * One page of a table's rows, each as the JSON object Postgres makes of it (`to_jsonb`), read in the table's physical
 * order by ranges of blocks: no sort and no index needed, whatever the table's key is, and a page costs the same at
 * the end of a million rows as at the start. Rows written or moved while the export runs can be missed or repeated:
 * the export is a copy of the data, not a restore point (that is backup.sh).
 */
export async function exportRows(pool: Pool, policy: ExportPolicy, table: string, after: number): Promise<ExportPage> {
  const tables = await readable(pool, policy);
  const redacted = tables.get(table);
  if (!redacted) throw new NotFoundException(`no table "${table}" in this export`);
  const blocks = Number((await pool.query<{ n: string }>("SELECT pg_relation_size($1::regclass) / current_setting('block_size')::int AS n", [ident(table)])).rows[0]!.n);
  const rows: unknown[] = [];
  let bytes = 0;
  let from = after;
  let step = 8;
  while (from < blocks && bytes < PAGE_BYTES && rows.length < PAGE_ROWS) {
    const r = await pool.query<{ j: string }>(
      `SELECT (to_jsonb(t) - $3::text[])::text AS j FROM ${ident(table)} t WHERE t.ctid >= format('(%s,0)', $1::bigint)::tid AND t.ctid < format('(%s,0)', $2::bigint)::tid`,
      [from, from + step, redacted],
    );
    let got = 0;
    for (const { j } of r.rows) {
      got += j.length;
      rows.push(JSON.parse(j));
    }
    bytes += got;
    from += step;
    // Small rows: read more blocks at once. Big ones: fewer, so one query never returns much more than a page.
    step = got < PAGE_BYTES / 16 ? Math.min(step * 2, 1024) : got > PAGE_BYTES / 2 ? Math.max(1, Math.floor(step / 2)) : step;
  }
  return { rows, next: from < blocks ? from : null };
}

/** The two internal routes of a module's export, over the module's own pool; `policy` is what it keeps to itself. */
export function dataExportController(pool: Pool, policy: ExportPolicy = {}) {
  @Controller()
  class DataExportController {
    readonly pool = pool;

    check(req: Request) {
      const p = requirePrincipal(req);
      if (p.type !== "service" || !authorize(p, DATA_EXPORT_PERMISSION).allowed) throw new ForbiddenException("platform service required");
    }

    @Get("internal/data-export")
    async tables(@Req() req: Request) {
      this.check(req);
      return { tables: await exportTables(this.pool, policy) };
    }

    @Get("internal/data-export/:table")
    rows(@Req() req: Request, @Param("table") table: string, @Query("after") after?: string) {
      this.check(req);
      const from = after === undefined ? 0 : Number(after);
      if (!Number.isSafeInteger(from) || from < 0) throw new BadRequestException("after: a cursor from the previous page");
      return exportRows(this.pool, policy, table, from);
    }
  }
  return DataExportController;
}
