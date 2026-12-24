import { createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Pool } from "pg";
import {
  exportRows,
  exportTables,
  installationResetting,
  logger,
  type ArchiveStorage,
  type ExportPage,
  type ExportPolicy,
  type ExportTable,
  type ObjectStorage,
  type ServiceClient,
} from "@workaio/service-kit";
import { newId, runWithContext, withTransaction } from "@workaio/shared";
import { trail } from "./audit/trail.js";
import { ZIP_MAX_BYTES, ZipWriter } from "./zip-writer.js";

/**
 * The whole-workspace export (Admin › Settings, owner only): every module's tables as JSON and every stored file,
 * as one or more ZIP parts the owner downloads for a limited time. It is the portable copy (a person's or the
 * company's right to take their data elsewhere), not a restore point: rows are read while people keep working,
 * and secrets are left out, so it cannot be loaded back. `infra/production/backup.sh` is the restore point.
 *
 * Each module reads its own schema (service-kit data-export.ts); this file only asks them page by page and writes
 * what comes back. State lives in `workspace_exports`, so a build cut short by a restart starts again.
 */
export const EXPORT_PREFIX = "exports/";

/** Platform's own tables go the same way as everyone else's; the export's bookkeeping is not workspace data. */
export const PLATFORM_EXPORT_POLICY: ExportPolicy = { excludeTables: ["workspace_exports"] };

export interface ExportDeps {
  pool: Pool;
  storage: ObjectStorage & ArchiveStorage;
  /** The other modules, called as the platform service (permission `workspace.export`). */
  modules: Record<string, ServiceClient>;
  /** How long a finished archive can be downloaded (EXPORT_TTL_HOURS, default 24). */
  ttlHours: number;
  /** A part is closed once it passes this size (EXPORT_PART_MB, default 2000; a ZIP holds 4 GB at most). */
  partBytes: number;
  /** Where a part is written before it goes to the file store (EXPORT_TMP_DIR, default the system's). */
  tmpDir?: string;
}

export interface ExportPart {
  n: number;
  key: string;
  name: string;
  size: number;
}

export interface ExportJob {
  id: string;
  status: "queued" | "running" | "ready" | "failed" | "expired";
  requestedBy: string;
  requestedAt: Date;
  finishedAt: Date | null;
  expiresAt: Date | null;
  phase: string;
  done: number;
  total: number;
  parts: ExportPart[];
  error: string | null;
}

const COLUMNS = `id, status, requested_by AS "requestedBy", requested_at AS "requestedAt", finished_at AS "finishedAt", expires_at AS "expiresAt",
  phase, done::float8 AS done, total::float8 AS total, parts, error`;

/** A build whose heartbeat is older than this was cut short (a restart): it starts again. */
const STALE_MS = 2 * 60_000;
/** One JSON file holds about this much of a table before the next one starts (`tasks.0002.json`). */
const JSON_CHUNK_BYTES = 64 * 1024 * 1024;
const ENTRIES_PER_PART = 50_000;

export async function latestExport(pool: Pool): Promise<ExportJob | null> {
  return (await pool.query<ExportJob>(`SELECT ${COLUMNS} FROM workspace_exports ORDER BY requested_at DESC, id DESC LIMIT 1`)).rows[0] ?? null;
}

export async function exportById(pool: Pool, id: string): Promise<ExportJob | null> {
  return (await pool.query<ExportJob>(`SELECT ${COLUMNS} FROM workspace_exports WHERE id = $1`, [id])).rows[0] ?? null;
}

/** Queues an export; null when one is already being built. */
export async function requestExport(pool: Pool, requestedBy: string): Promise<ExportJob | null> {
  const id = newId();
  const r = await pool.query("INSERT INTO workspace_exports (id, status, requested_by) VALUES ($1, 'queued', $2) ON CONFLICT DO NOTHING", [id, requestedBy]);
  return r.rowCount ? exportById(pool, id) : null;
}

/** The workspace's name, as the audit trail's entries name it. */
export const workspaceName = async (c: Pick<Pool, "query">): Promise<string | null> => (await c.query<{ name: string }>("SELECT name FROM workspace")).rows[0]?.name ?? null;

class Cancelled extends Error {}

/** The parts of one archive: a temporary file at a time, moved to the file store when full. */
class Parts {
  readonly done: ExportPart[] = [];
  private zip: ZipWriter | null = null;
  private path = "";

  constructor(
    private readonly d: ExportDeps,
    private readonly id: string,
    private readonly dir: string,
    private readonly stem: string,
  ) {}

  /** `expected`: the entry's size when known, so a part is closed before a file that would take it over its size. */
  async add(name: string, source: AsyncIterable<Buffer | string>, level: number, expected = 0): Promise<number> {
    if (this.zip && this.zip.entries > 0 && (this.zip.bytes + expected > this.d.partBytes || this.zip.entries >= ENTRIES_PER_PART)) await this.finish();
    if (!this.zip) {
      this.path = join(this.dir, `part-${this.done.length + 1}.zip`);
      this.zip = new ZipWriter(createWriteStream(this.path, { mode: 0o600 }));
    }
    const size = await this.zip.add(name, source, level);
    if (this.zip.bytes > this.d.partBytes) await this.finish();
    return size;
  }

  async finish(): Promise<void> {
    if (!this.zip) return;
    await this.zip.close();
    this.zip = null;
    const n = this.done.length + 1;
    // The file's name is the same in the store and in the download: "…-part-01.zip".
    const name = `${this.stem}-part-${String(n).padStart(2, "0")}.zip`;
    const key = `${EXPORT_PREFIX}${this.id}/${name}`;
    await this.d.storage.putFile(key, this.path, "application/zip");
    this.done.push({ n, key, name, size: (await stat(this.path)).size });
    await rm(this.path, { force: true });
  }
}

const README = `Workaio workspace export
========================

data/<module>/<table>.json   Every table of every module as a JSON array of rows (a large table continues in
                             <table>.0002.json, …). Column names are the database's.
files/<key>                  Every stored file under its storage key. The file's name, type and where it belongs
                             are in data/work/files.json, data/chat/chat_files.json and the other tables that
                             carry an object_key.
manifest.json                In the last part: what was exported (rows per table, files), what was left out and why.

Left out on purpose: password hashes, two-step secrets, sign-in and API tokens, signing keys and the encrypted
secrets of connections (AI providers, integrations, webhooks, email). The search index and the event queues are
rebuilt from the data and are not part of it.

This archive is a portable copy of the data. It is not a backup: it cannot be restored into an installation.
For that, use infra/production/backup.sh and restore.sh.
`;

async function* text(s: string): AsyncIterable<string> {
  yield s;
}

interface ModuleSource {
  name: string;
  tables: () => Promise<ExportTable[]>;
  rows: (table: string, after: number) => Promise<ExportPage>;
}

function sources(d: ExportDeps): ModuleSource[] {
  const remote = Object.entries(d.modules).map(([name, client]): ModuleSource => ({
    name,
    tables: async () => (await client.request<{ tables: ExportTable[] }>("GET", "/internal/data-export")).tables,
    rows: (table, after) => client.request<ExportPage>("GET", `/internal/data-export/${encodeURIComponent(table)}?after=${after}`),
  }));
  const own: ModuleSource = {
    name: "platform",
    tables: () => exportTables(d.pool, PLATFORM_EXPORT_POLICY),
    rows: (table, after) => exportRows(d.pool, PLATFORM_EXPORT_POLICY, table, after),
  };
  return [own, ...remote].sort((a, b) => a.name.localeCompare(b.name));
}

/** Builds the archive of one claimed job. Throws on failure; the caller records it. */
async function build(d: ExportDeps, id: string): Promise<{ parts: ExportPart[]; rows: number; files: number }> {
  const dir = join(d.tmpDir ?? tmpdir(), `workaio-export-${id}`);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true, mode: 0o700 });
  // A build that was cut short left parts behind: they are not this run's.
  await d.storage.deleteAll(`${EXPORT_PREFIX}${id}/`);
  const stem = `workaio-export-${new Date().toISOString().slice(0, 10)}`;
  const parts = new Parts(d, id, dir, stem);
  let done = 0;
  let lastBeat = 0;
  const beat = async (phase: string, force = false) => {
    if (installationResetting()) throw new Cancelled("the workspace is being deleted");
    if (!force && Date.now() - lastBeat < 1000) return;
    lastBeat = Date.now();
    const r = await d.pool.query("UPDATE workspace_exports SET phase = $2, done = $3, heartbeat_at = now() WHERE id = $1 AND status = 'running'", [id, phase, done]);
    if (!r.rowCount) throw new Cancelled("the export is no longer running");
  };
  try {
    const mods = sources(d);
    const listed = await Promise.all(mods.map(async (m) => ({ m, tables: await m.tables() })));
    let fileCount = 0;
    for await (const o of d.storage.list()) if (!o.key.startsWith(EXPORT_PREFIX)) fileCount++;
    const total = listed.reduce((n, l) => n + l.tables.reduce((k, t) => k + t.rows, 0), 0) + fileCount;
    await d.pool.query("UPDATE workspace_exports SET total = $2 WHERE id = $1", [id, total]);

    await parts.add("README.txt", text(README), 6);
    const manifest = {
      format: "workaio-export/1",
      createdAt: new Date().toISOString(),
      modules: {} as Record<string, { table: string; rows: number; files: string[]; redactedColumns: string[] }[]>,
      files: { count: 0, bytes: 0, skipped: [] as { key: string; reason: string }[] },
      notExported: ["password hashes and two-step secrets", "sign-in, API and OAuth tokens", "signing keys", "encrypted connection secrets", "search index", "event queues"],
      parts: [] as string[],
    };
    let rowCount = 0;
    for (const { m, tables } of listed) {
      const out: (typeof manifest.modules)[string] = [];
      for (const t of tables) {
        const files: string[] = [];
        let rows = 0;
        let cursor: number | null = 0;
        // One file per chunk of the table; each is a JSON array written as its pages arrive.
        while (cursor !== null) {
          const name = `data/${m.name}/${t.table}${files.length ? `.${String(files.length + 1).padStart(4, "0")}` : ""}.json`;
          const start: number = cursor;
          let next: number | null = start;
          const body = async function* () {
            let bytes = 0;
            let first = true;
            yield "[";
            while (next !== null && bytes < JSON_CHUNK_BYTES) {
              const page: ExportPage = await m.rows(t.table, next);
              for (const row of page.rows) {
                const line = (first ? "\n" : ",\n") + JSON.stringify(row);
                first = false;
                bytes += line.length;
                rows++;
                done++;
                yield line;
              }
              next = page.next;
              await beat("data");
            }
            yield "\n]\n";
          };
          await parts.add(name, body(), 6);
          files.push(name);
          cursor = next;
        }
        rowCount += rows;
        out.push({ table: t.table, rows, files, redactedColumns: t.redacted });
      }
      manifest.modules[m.name] = out;
    }

    await beat("files", true);
    for await (const o of d.storage.list()) {
      if (o.key.startsWith(EXPORT_PREFIX)) continue;
      done++;
      if (o.size >= ZIP_MAX_BYTES) {
        manifest.files.skipped.push({ key: o.key, reason: "over 4 GB" });
        continue;
      }
      const body = await d.storage.read(o.key).catch(() => null);
      if (!body) {
        manifest.files.skipped.push({ key: o.key, reason: "gone while exporting" });
        continue;
      }
      manifest.files.bytes += await parts.add(`files/${o.key}`, body as AsyncIterable<Buffer>, 1, o.size);
      manifest.files.count++;
      await beat("files");
    }

    // The manifest names every part, its own included: the last part's name is known before it is closed.
    const last = parts.done.length + 1;
    manifest.parts = Array.from({ length: last }, (_, i) => `${stem}-part-${String(i + 1).padStart(2, "0")}.zip`);
    await parts.add("manifest.json", text(JSON.stringify(manifest, null, 2)), 6);
    await parts.finish();
    await beat("upload", true);
    return { parts: parts.done, rows: rowCount, files: manifest.files.count };
  } catch (err) {
    await d.storage.deleteAll(`${EXPORT_PREFIX}${id}/`).catch(() => undefined);
    throw err;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

let active: Promise<void> | null = null;

/**
 * Runs what is waiting: a queued export, or one whose build stopped (no heartbeat). One at a time in this process;
 * the claim is one UPDATE, so two replicas never build the same one. Called right after a request and by the job.
 */
export function runPendingExports(d: ExportDeps): Promise<void> {
  active ??= (async () => {
    try {
      for (;;) {
        if (installationResetting()) return;
        const claimed = (
          await d.pool.query<{ id: string; requested_by: string }>(
            `UPDATE workspace_exports SET status = 'running', started_at = now(), heartbeat_at = now(), phase = 'data', done = 0, total = 0, parts = '[]', error = NULL
              WHERE id = (SELECT id FROM workspace_exports WHERE status = 'queued' OR (status = 'running' AND heartbeat_at < now() - $1 * interval '1 millisecond')
                           ORDER BY requested_at LIMIT 1 FOR UPDATE SKIP LOCKED)
            RETURNING id, requested_by`,
            [STALE_MS],
          )
        ).rows[0];
        if (!claimed) return;
        await runOne(d, claimed.id, claimed.requested_by);
      }
    } finally {
      active = null;
    }
  })();
  return active;
}

async function runOne(d: ExportDeps, id: string, requestedBy: string): Promise<void> {
  const started = Date.now();
  try {
    const built = await build(d, id);
    // The earlier archive gives way to the new one: one copy of the company's data waits for download, not several.
    const old = (await d.pool.query<{ id: string }>("SELECT id FROM workspace_exports WHERE status = 'ready' AND id <> $1", [id])).rows;
    for (const o of old) await expire(d, o.id);
    const bytes = built.parts.reduce((n, p) => n + p.size, 0);
    await runWithContext({ actorId: "system", requestId: newId() }, () =>
      withTransaction(d.pool, async (c) => {
        const r = await c.query(
          `UPDATE workspace_exports SET status = 'ready', phase = '', done = total, parts = $2, finished_at = now(), heartbeat_at = now(),
                  expires_at = now() + $3 * interval '1 hour' WHERE id = $1 AND status = 'running'`,
          [id, JSON.stringify(built.parts), d.ttlHours],
        );
        if (!r.rowCount) throw new Cancelled("the export is no longer running");
        await trail(c, {
          actor: "system",
          action: "platform.workspace.export_ready",
          targetType: "workspace",
          targetId: "workspace",
          targetLabel: await workspaceName(c),
          meta: { exportId: id, requestedBy, parts: built.parts.length, bytes, rows: built.rows, files: built.files },
        });
      }),
    );
    logger.info({ exportId: id, parts: built.parts.length, bytes, rows: built.rows, files: built.files, ms: Date.now() - started }, "workspace export ready");
  } catch (err) {
    await d.storage.deleteAll(`${EXPORT_PREFIX}${id}/`).catch(() => undefined);
    if (err instanceof Cancelled) return void logger.warn({ exportId: id, reason: err.message }, "workspace export stopped");
    logger.error({ err, exportId: id }, "workspace export failed");
    await d.pool
      .query("UPDATE workspace_exports SET status = 'failed', finished_at = now(), error = $2 WHERE id = $1 AND status = 'running'", [
        id,
        String((err as Error).message ?? err).slice(0, 500),
      ])
      .catch(() => undefined);
  }
}

async function expire(d: ExportDeps, id: string): Promise<void> {
  await d.storage.deleteAll(`${EXPORT_PREFIX}${id}/`);
  await d.pool.query("UPDATE workspace_exports SET status = 'expired', parts = '[]' WHERE id = $1 AND status = 'ready'", [id]);
}

/** Deletes archives past their time, and the rows of exports long gone (the newest twenty stay as a record). */
export async function expireExports(d: ExportDeps): Promise<number> {
  const due = (await d.pool.query<{ id: string }>("SELECT id FROM workspace_exports WHERE status = 'ready' AND expires_at < now()")).rows;
  for (const e of due) await expire(d, e.id);
  await d.pool.query(`DELETE FROM workspace_exports WHERE status IN ('expired', 'failed') AND id NOT IN (SELECT id FROM workspace_exports ORDER BY requested_at DESC LIMIT 20)`);
  return due.length;
}
