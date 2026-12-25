import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import JSZip from "jszip";
import pg from "pg";
import { DATA_EXPORT_PERMISSION, kv, LocalStorage, localFilesHandler, PRINCIPAL_HEADER, ServiceClient, signInternalToken } from "@workaio/service-kit";
import { newId, type Principal } from "@workaio/shared";
import { keyForbiddenPath } from "../../src/modules/gateway/gateway.js";
import { createIdentityApp, depsFromEnv as identityDeps } from "../../src/modules/identity/app.js";
import { createPlatformApp, depsFromEnv } from "../../src/modules/platform/app.js";
import { expireExports, runPendingExports, type ExportDeps } from "../../src/modules/platform/workspace-export.js";
import { resetTestDatabase } from "../test-db.js";

// Whole-workspace export and delete (Admin › Settings, owner only) against real Postgres and files on disk.
// "Delete the workspace" empties every schema of the database the suite is connected to: this file only ever runs
// on a test database (checked by name below) and on a file folder of its own.
const SECRET = "dev-internal-secret-change-me-32bytes!";
const OWNER_URL = process.env.OWNER_DATABASE_URL!;
const PASSWORD = "Passw0rd!dev";
const run = newId().toLowerCase().slice(-8);
const iDeps = identityDeps();
const pDeps = depsFromEnv();
const owner = new pg.Client({ connectionString: OWNER_URL });
let identityApp: INestApplication;
let platformApp: INestApplication;
let files: Server;
let base: string;
let identity: ServiceClient;
let storage: LocalStorage;
let exportsDeps: ExportDeps;
let dir: string;
let me: Principal;
let staff: Principal;

const gateway: Principal = { type: "service", id: "gateway", teamIds: [], departmentId: null, grants: [{ permission: "workspace.signup", scope: "PLATFORM" }] };

async function call(principal: Principal | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (principal) headers[PRINCIPAL_HEADER] = await signInternalToken({ principal, requestId: newId(), origin: { ip: "203.0.113.9", userAgent: "Vitest", via: "session" } }, SECRET);
  const res = await fetch(`${base}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const count = async (table: string) => Number((await owner.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

async function signup(company: string, email: string) {
  const r = await call(gateway, "POST", "/signup", { companyName: company, ownerEmail: email, ownerName: "Minh Le", password: PASSWORD });
  expect(r.status).toBe(201);
  return identity.request<Principal>("POST", "/internal/resolve", { userId: await iDeps.users.findUserByEmail(email) });
}

async function putFile(key: string, body: string, contentType = "text/plain") {
  await storage.write(key, Readable.from([Buffer.from(body)]), contentType, 1_000_000);
}

async function download(id: string, n: number): Promise<JSZip> {
  const link = await call(me, "POST", `/workspace/export/${id}/parts/${n}/link`);
  expect(link.status).toBe(200);
  const res = await fetch(link.body.url);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-disposition")).toContain(".zip");
  return JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
}

beforeAll(async () => {
  await owner.connect();
  const db = (await owner.query<{ db: string }>("SELECT current_database() AS db")).rows[0]!.db;
  // Never the development database: this suite deletes everything in the one it runs on.
  if (!/^workaio_test(_[a-z0-9_]+)?$/.test(db)) throw new Error(`refusing to run the workspace delete tests on database "${db}"`);

  dir = await mkdtemp(join(tmpdir(), "workaio-export-test-"));
  // The delete route only empties a test installation's files when they are in a folder of its own.
  process.env.STORAGE_LOCAL_DIR = join(dir, "files");
  files = createServer();
  await new Promise<void>((resolve) => files.listen(0, "127.0.0.1", resolve));
  storage = new LocalStorage({ dir: process.env.STORAGE_LOCAL_DIR, publicUrl: `http://127.0.0.1:${(files.address() as AddressInfo).port}`, secret: SECRET });
  await storage.ensureBucket();
  files.on("request", localFilesHandler(storage));

  identityApp = await createIdentityApp(iDeps);
  await identityApp.listen(0);
  const identityUrl = (await identityApp.getUrl()).replace("[::1]", "127.0.0.1");
  identity = new ServiceClient(identityUrl, SECRET, "test", [
    { permission: "principal.resolve", scope: "PLATFORM" },
    { permission: "workspace.provision", scope: "PLATFORM" },
  ]);
  exportsDeps = {
    pool: pDeps.pool,
    storage,
    // Identity over HTTP as in production; the other modules' routes are the same shared controller.
    modules: { identity: new ServiceClient(identityUrl, SECRET, "platform", [{ permission: DATA_EXPORT_PERMISSION, scope: "PLATFORM" }]) },
    ttlHours: 24,
    // Small parts, so one test archive has several.
    partBytes: 40_000,
    tmpDir: join(dir, "tmp"),
  };
  platformApp = await createPlatformApp({
    ...pDeps,
    identity: new ServiceClient(identityUrl, SECRET, "platform", [
      { permission: "workspace.provision", scope: "PLATFORM" },
      { permission: "principal.resolve", scope: "PLATFORM" },
    ]),
    exports: exportsDeps,
    reset: { ownerUrl: OWNER_URL, migrations: fileURLToPath(new URL("../../migrations", import.meta.url)) },
  });
  await platformApp.listen(0);
  base = (await platformApp.getUrl()).replace("[::1]", "127.0.0.1");
  await resetTestDatabase();
  me = await signup(`Alpha ${run}`, `minh-${run}@alpha.example.com`);
  staff = { type: "user", id: "staff-1", teamIds: [], departmentId: null, grants: [{ permission: "workspace.configure", scope: "WORKSPACE" }] };
});

afterAll(async () => {
  await platformApp?.close();
  await identityApp?.close();
  await new Promise((resolve) => files?.close(resolve));
  await owner.end();
  if (dir) await rm(dir, { recursive: true, force: true });
});

describe("whole-workspace export", () => {
  it("is the owner's alone: not an admin's, not a key's, not a service's", async () => {
    // An admin who may change every setting still cannot take the company's data out.
    expect((await call(staff, "GET", "/workspace/export")).status).toBe(403);
    expect((await call(staff, "POST", "/workspace/export")).status).toBe(403);
    expect((await call({ ...me, type: "service" }, "POST", "/workspace/export")).status).toBe(403);
    expect((await call(null, "POST", "/workspace/export")).status).toBe(401);
    expect(await count("platform.workspace_exports")).toBe(0);
    // A module hands its tables to the platform service only.
    const res = await fetch(`${(await identityApp.getUrl()).replace("[::1]", "127.0.0.1")}/internal/data-export`, {
      headers: { [PRINCIPAL_HEADER]: await signInternalToken({ principal: me, requestId: newId() }, SECRET) },
    });
    expect(res.status).toBe(403);
  });

  it("no API key reaches export or delete at the gateway, not even the owner's own", () => {
    for (const path of ["/api/platform/workspace/export", "/api/platform/workspace/export/01X/parts/1/link", "/api/platform/workspace/delete", "/api/platform/Workspace/Delete/"])
      expect(keyForbiddenPath(path), path).toBe(true);
    expect(keyForbiddenPath("/api/platform/workspace")).toBe(false);
    expect(keyForbiddenPath("/api/platform/workspace/config")).toBe(false);
  });

  it("builds the archive in the background: every table as JSON, every file, no secrets, in parts", async () => {
    await putFile("documents/01HZXAMPLE0000000000000001", "quarterly report body");
    await putFile("chat/01HZXAMPLE0000000000000002", "x".repeat(90_000));
    await owner.query("INSERT INTO platform.webhooks (id, url, secret, events, created_by) VALUES ($1, 'https://example.com/hook', 'whsec_do_not_export', '{}', $2)", [
      newId(),
      me.id,
    ]);

    const empty = await call(me, "GET", "/workspace/export");
    expect(empty).toMatchObject({ status: 200, body: { export: null, ttlHours: 24 } });
    const started = await call(me, "POST", "/workspace/export");
    expect(started.status).toBe(202);
    expect(started.body.export).toMatchObject({ status: expect.stringMatching(/queued|running/), requestedBy: me.id });
    // One at a time.
    const second = await call(me, "POST", "/workspace/export");
    expect(second.status === 409 || second.status === 202).toBe(true);
    await runPendingExports(exportsDeps);

    const done = (await call(me, "GET", "/workspace/export")).body.export;
    expect(done.status).toBe("ready");
    expect(done.done).toBe(done.total);
    expect(done.total).toBeGreaterThan(2);
    expect(done.parts.length).toBeGreaterThan(1);
    expect(done.parts[0]).toEqual({ n: 1, name: expect.stringMatching(/^workaio-export-\d{4}-\d{2}-\d{2}-part-01\.zip$/), size: expect.any(Number) });
    expect(JSON.stringify(done)).not.toContain("exports/"); // storage keys stay on the server
    expect(new Date(done.expiresAt).getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);

    const zips: JSZip[] = [];
    for (const p of done.parts) zips.push(await download(done.id, p.n));
    const names = zips.flatMap((z) => Object.keys(z.files));
    const read = async (name: string) =>
      zips
        .find((z) => z.file(name))!
        .file(name)!
        .async("string");
    expect(names).toContain("README.txt");
    expect(names).toContain("data/identity/members.json");
    expect(names).toContain("data/platform/workspace.json");
    expect(await read("files/documents/01HZXAMPLE0000000000000001")).toBe("quarterly report body");
    expect((await read("files/chat/01HZXAMPLE0000000000000002")).length).toBe(90_000);
    // The archive is not exported into itself.
    expect(names.some((n) => n.startsWith("files/exports/"))).toBe(false);

    const members = JSON.parse(await read("data/identity/members.json")) as { email: string; is_owner: boolean }[];
    expect(members).toEqual([expect.objectContaining({ email: `minh-${run}@alpha.example.com`, is_owner: true })]);
    expect(JSON.parse(await read("data/platform/workspace.json"))).toEqual([expect.objectContaining({ name: `Alpha ${run}` })]);
    // Accounts come without what signs them in; token tables and the signing keys are not there at all.
    const users = JSON.parse(await read("data/identity/users.json")) as Record<string, unknown>[];
    expect(users).toHaveLength(1);
    expect(users[0]).toHaveProperty("email");
    for (const secret of ["password_hash", "totp_secret_enc", "totp_pending_enc"]) expect(users[0]).not.toHaveProperty(secret);
    for (const t of ["auth_keys", "auth_refresh_tokens", "account_tokens", "auth_recovery_codes", "outbox", "schema_migrations"])
      expect(names).not.toContain(`data/identity/${t}.json`);
    expect(names).not.toContain("data/platform/workspace_exports.json");
    const everything = (await Promise.all(names.filter((n) => n.startsWith("data/")).map(read))).join("\n");
    const hash = (await owner.query<{ h: string }>("SELECT password_hash AS h FROM identity.users LIMIT 1")).rows[0]!.h;
    expect(everything).not.toContain(hash);
    expect(everything).toContain("https://example.com/hook");
    expect(everything).not.toContain("whsec_do_not_export");

    const manifest = JSON.parse(await read("manifest.json"));
    expect(manifest.format).toBe("workaio-export/1");
    expect(manifest.files).toMatchObject({ count: 2, skipped: [] });
    expect(manifest.parts).toEqual(done.parts.map((p: { name: string }) => p.name));
    const usersEntry = manifest.modules.identity.find((t: { table: string }) => t.table === "users");
    expect(usersEntry).toMatchObject({ rows: 1, files: ["data/identity/users.json"] });
    expect(usersEntry.redactedColumns).toEqual(expect.arrayContaining(["password_hash", "totp_secret_enc"]));
    // Nothing is left of the build on the server's disk.
    expect(await readdir(join(dir, "tmp")).catch(() => [])).toEqual([]);
  });

  it("request, ready and every download link are in the audit trail", async () => {
    const actions = (
      await owner.query<{ action: string; actor: string }>("SELECT action, actor_id AS actor FROM platform.audit_trail WHERE action LIKE 'platform.workspace.export%' ORDER BY at")
    ).rows;
    expect(actions.map((a) => a.action)).toEqual(
      expect.arrayContaining(["platform.workspace.export_requested", "platform.workspace.export_ready", "platform.workspace.export_downloaded"]),
    );
    expect(actions.find((a) => a.action === "platform.workspace.export_requested")!.actor).toBe(me.id);
  });

  it("a build cut short by a restart starts again, and a new archive replaces the old one", async () => {
    const first = (await call(me, "GET", "/workspace/export")).body.export;
    const id = newId();
    // What a server that stopped mid-build leaves: a running row with an old heartbeat.
    await owner.query(
      "INSERT INTO platform.workspace_exports (id, status, requested_by, started_at, heartbeat_at, phase, done, total) VALUES ($1, 'running', $2, now() - interval '10 minutes', now() - interval '10 minutes', 'files', 3, 9)",
      [id, me.id],
    );
    expect((await call(me, "POST", "/workspace/export")).status).toBe(409);
    await runPendingExports(exportsDeps);
    const now = (await call(me, "GET", "/workspace/export")).body.export;
    expect(now).toMatchObject({ id, status: "ready" });
    // The earlier archive is gone from the store and can no longer be downloaded.
    expect((await call(me, "POST", `/workspace/export/${first.id}/parts/1/link`)).status).toBe(404);
    const kept: string[] = [];
    for await (const o of storage.list("exports/")) kept.push(o.key);
    expect(kept.every((k) => k.startsWith(`exports/${id}/`))).toBe(true);
    expect(kept.length).toBe(now.parts.length);
  });

  it("the archive is deleted when its time is up", async () => {
    const job = (await call(me, "GET", "/workspace/export")).body.export;
    await owner.query("UPDATE platform.workspace_exports SET expires_at = now() - interval '1 minute' WHERE id = $1", [job.id]);
    expect((await call(me, "POST", `/workspace/export/${job.id}/parts/1/link`)).status).toBe(410);
    expect(await expireExports(exportsDeps)).toBe(1);
    expect((await call(me, "GET", "/workspace/export")).body.export).toMatchObject({ status: "expired", parts: [] });
    const left: string[] = [];
    for await (const o of storage.list("exports/")) left.push(o.key);
    expect(left).toEqual([]);
    // People's files are untouched.
    expect(await storage.head("documents/01HZXAMPLE0000000000000001")).not.toBeNull();
  });
});

describe("deleting the workspace", () => {
  it("needs the owner, the workspace's name and the owner's password", async () => {
    const name = `Alpha ${run}`;
    expect((await call(staff, "POST", "/workspace/delete", { name, password: PASSWORD })).status).toBe(403);
    expect((await call({ ...me, type: "service" }, "POST", "/workspace/delete", { name, password: PASSWORD })).status).toBe(403);
    expect(await call(me, "POST", "/workspace/delete", { name: "Alpha", password: PASSWORD })).toMatchObject({ status: 400, body: { error: "name_mismatch" } });
    expect(await call(me, "POST", "/workspace/delete", { name, password: "not-my-password" })).toMatchObject({ status: 403, body: { error: "wrong_password" } });
    expect((await call(me, "POST", "/workspace/delete", { name })).status).toBe(400);
    expect(await count("platform.workspace")).toBe(1);
    expect(await count("identity.members")).toBe(1);
  });

  it("stops guessing the password after five wrong ones", async () => {
    const name = `Alpha ${run}`;
    for (let i = 0; i < 4; i++) expect((await call(me, "POST", "/workspace/delete", { name, password: `wrong-${i}` })).status).toBe(403);
    expect(await call(me, "POST", "/workspace/delete", { name, password: PASSWORD })).toMatchObject({ status: 429, body: { error: "too_many_attempts" } });
    expect(await count("platform.workspace")).toBe(1);
    kv().del(`ownerconfirm:${me.id}`);
  });

  it("empties every schema and the file store, keeps what the migrations wrote, and first-run setup works again", async () => {
    const seeded = { masterData: await count("platform.master_data"), reportSettings: await count("ai.ai_report_settings") };
    const keys = await count("identity.auth_keys");
    expect(seeded.masterData).toBeGreaterThan(0);
    // Rows in modules that are not running here, one of them in a table its own module may only append to.
    const channel = newId();
    await owner.query("INSERT INTO chat.channels (id, kind, name, created_by) VALUES ($1, 'public', $3, $2)", [channel, me.id, `wipe-${run}`]);
    await owner.query("INSERT INTO chat.channel_members (channel_id, user_id) VALUES ($1, $2)", [channel, me.id]);
    await owner.query("UPDATE platform.master_data SET active = false");
    await owner.query("DELETE FROM ai.ai_report_settings");
    expect(await count("platform.audit_trail")).toBeGreaterThan(0);

    const r = await call(me, "POST", "/workspace/delete", { name: `Alpha ${run}`, password: PASSWORD });
    expect(r).toMatchObject({ status: 200, body: { deleted: true } });

    for (const t of ["platform.workspace", "platform.workspace_config", "platform.audit_trail", "platform.audit_log", "platform.workspace_exports", "platform.outbox"])
      expect(await count(t), t).toBe(0);
    for (const t of ["identity.users", "identity.members", "identity.member_roles", "identity.roles", "identity.auth_sessions", "identity.outbox"])
      expect(await count(t), t).toBe(0);
    // Every table of every schema holds exactly what a freshly migrated installation does.
    const tables = (
      await owner.query<{ s: string; t: string }>(
        `SELECT table_schema AS s, table_name AS t FROM information_schema.tables
          WHERE table_schema = ANY($1) AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'`,
        [["web", "identity", "chat", "work", "home", "employee", "ai", "search", "platform"]],
      )
    ).rows;
    expect(tables.length).toBeGreaterThan(150);
    const fresh = new Set(["platform.master_data", "platform.master_data_versions", "ai.ai_report_settings", "identity.auth_keys"]);
    for (const { s, t } of tables) if (!fresh.has(`${s}.${t}`)) expect(await count(`"${s}"."${t}"`), `${s}.${t}`).toBe(0);
    expect(await count("platform.master_data")).toBe(seeded.masterData);
    expect(await count("platform.master_data WHERE NOT active")).toBe(0);
    expect(await count("ai.ai_report_settings")).toBe(seeded.reportSettings);
    // The server's signing keys are its own state: a running server keeps verifying with them.
    expect(await count("identity.auth_keys")).toBe(keys);
    // The scratch schemas the reset worked from are gone.
    expect(await count("information_schema.schemata WHERE schema_name LIKE 'reset_%'")).toBe(0);

    const left: string[] = [];
    for await (const o of storage.list()) left.push(o.key);
    expect(left).toEqual([]);

    // Back at first run: the old owner is nobody, and a new workspace can be created.
    expect((await call(null, "GET", "/setup")).body.setUp).toBe(false);
    expect((await call(me, "GET", "/workspace/export")).status).toBe(403);
    const again = await signup(`Beta ${run}`, `lan-${run}@beta.example.com`);
    expect((await call(again, "GET", "/workspace")).body.workspace).toMatchObject({ name: `Beta ${run}`, status: "active" });
    expect((await call(again, "GET", "/workspace/export")).body).toMatchObject({ export: null });
    // The reset runs every schema's migrations once more: seconds on an idle machine, much longer on a busy runner.
  }, 240_000);
});
