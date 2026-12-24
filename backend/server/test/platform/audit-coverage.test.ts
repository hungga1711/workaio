import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import type { INestApplication } from "@nestjs/common";
import type { EventEnvelope } from "@workaio/contracts";
import { PRINCIPAL_HEADER, signInternalToken } from "@workaio/service-kit";
import { newId, withTransaction, type Grant, type Principal } from "@workaio/shared";
import { createChatApp, depsFromEnv as chatDeps } from "../../src/modules/chat/app.js";
import { createEmployeeApp } from "../../src/modules/employee/app.js";
import { depsFromEnv as platformDeps } from "../../src/modules/platform/app.js";
import { auditEvent } from "../../src/modules/platform/audit/trail.js";

// Audit coverage end to end for what has no domain event of its own: a module records the entry in its outbox
// (recordAudit), the platform consumer's mapping writes the trail row. Salary reads (who viewed whose, never the
// amount) and message deletions (who deleted whose, never the text; nothing for one's own message in a DM).
// Every connection comes from the test installation's environment (vitest.config.ts), never a fixed database name.
const SECRET = "dev-internal-secret-change-me-32bytes!";
const OWNER = process.env.OWNER_DATABASE_URL!;
const owner = new pg.Client({ connectionString: OWNER });
const platform = platformDeps();
const employeePool = new pg.Pool({ connectionString: process.env.EMPLOYEE_DATABASE_URL!, max: 5 });

const W = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const mk = (id: string, grants: Grant[], departmentId: string | null = null): Principal => ({ type: "user", id, teamIds: [], departmentId, grants });
const CHAT = W("channel.create", "channel.read", "message.post", "message.read");
const hr = mk("hr", W("employee.profile.read", "member.manage", "employee.salary.read"));
const lan = mk("lan", [...CHAT, ...W("employee.profile.read"), { permission: "employee.salary.read", scope: "SELF" }]);
const minh = mk("minh", CHAT);
const mod = mk("mod", [...CHAT, ...W("message.delete_any")]);

let employee: INestApplication;
let employeeBase: string;
let chat: { url: string; close: () => Promise<void> };

async function call(base: string, p: Principal, method: string, path: string, body?: unknown) {
  const token = await signInternalToken({ principal: p, requestId: newId(), origin: { ip: "203.0.113.9", userAgent: "Vitest", via: "session" } }, SECRET);
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: token },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}

interface TrailRow {
  action: string;
  actor_id: string;
  target_type: string;
  target_id: string;
  target_label: string | null;
  outcome: string;
  meta: Record<string, unknown>;
}

/** What the platform-audit consumer does with the module's outbox: every recorded entry goes through the mapping. */
async function drain(schema: "chat" | "employee"): Promise<void> {
  const rows = (await owner.query<{ payload: EventEnvelope }>(`SELECT payload FROM ${schema}.outbox WHERE type = 'audit.entry.recorded.v1' ORDER BY created_at`)).rows;
  for (const r of rows) await withTransaction(platform.pool, (c) => auditEvent(c, r.payload));
}

const trail = async (action: string) =>
  (
    await owner.query<TrailRow>("SELECT action, actor_id, target_type, target_id, target_label, outcome, meta FROM platform.audit_trail WHERE action LIKE $1 ORDER BY at, id", [
      action,
    ])
  ).rows;

beforeAll(async () => {
  await owner.connect();
  employee = await createEmployeeApp({ pool: employeePool, internalSecret: SECRET });
  await employee.listen(0);
  employeeBase = (await employee.getUrl()).replace("[::1]", "127.0.0.1");
  for (const u of ["minh", "lan", "mod"]) await owner.query("INSERT INTO chat.known_members (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [u]);
  const { app, listen } = await createChatApp(chatDeps());
  chat = { url: `http://127.0.0.1:${await listen(0)}`, close: () => app.close() };
});

afterAll(async () => {
  await employee?.close();
  await chat?.close();
  await employeePool.end();
  await platform.pool.end();
  await owner.end();
});

describe("salary reads", () => {
  it("records who viewed whose salary, once per view, without the amount; a person's own is not recorded", async () => {
    await call(employeeBase, hr, "PUT", "/employees/lan", { displayName: "Lan Nguyen", title: "Engineer" });
    await call(employeeBase, hr, "PUT", "/employees/lan/compensation", { baseSalary: 31_234_567, currency: "VND", effectiveFrom: "2026-01-01" });
    expect((await call(employeeBase, lan, "GET", "/employees/lan/compensation")).status).toBe(200);
    expect((await call(employeeBase, hr, "GET", "/employees/lan/compensation")).status).toBe(200);
    expect((await call(employeeBase, hr, "GET", "/employees/lan/compensation")).status).toBe(200);
    // Refused: minh has no salary permission. Unknown employee: the same answer, and nothing to record.
    expect((await call(employeeBase, minh, "GET", "/employees/lan/compensation")).status).toBe(403);
    expect((await call(employeeBase, hr, "GET", "/employees/nobody/compensation")).status).toBe(403);
    await drain("employee");
    const rows = await trail("employee.compensation.viewed");
    expect(rows.map((r) => [r.actor_id, r.target_id, r.outcome])).toEqual([
      ["hr", "lan", "success"],
      ["hr", "lan", "success"],
      ["minh", "lan", "denied"],
    ]);
    expect(rows[0]).toMatchObject({ target_type: "member", meta: { effectiveFrom: "2026-01-01" } });
    expect(JSON.stringify(rows)).not.toMatch(/31234567|31_234_567|VND/);
  });
});

describe("message deletions", () => {
  it("records who deleted whose message in a channel, never the text, and nothing for one's own message in a DM", async () => {
    const run = newId().slice(-6).toLowerCase();
    const pub = (await call(chat.url, minh, "POST", "/channels", { kind: "public", name: `audit-${run}`, memberIds: ["lan", "mod"] })).body.id as string;
    const priv = (await call(chat.url, minh, "POST", "/channels", { kind: "private", name: `luong-${run}`, memberIds: ["mod"] })).body.id as string;
    const dm = (await call(chat.url, minh, "POST", "/dms", { userId: "lan" })).body.id as string;
    const post = async (p: Principal, channel: string, body: string) => (await call(chat.url, p, "POST", `/channels/${channel}/messages`, { body })).body.id as string;

    const own = await post(minh, pub, "bí mật số một");
    const theirs = await post(lan, pub, "bí mật số hai");
    const inPrivate = await post(minh, priv, "bí mật số ba");
    const inDm = await post(minh, dm, "bí mật số bốn");
    // Someone without the moderator permission cannot delete another person's message, and nothing is recorded.
    expect((await call(chat.url, lan, "DELETE", `/messages/${own}`)).status).toBe(403);
    expect((await call(chat.url, minh, "DELETE", `/messages/${own}`)).status).toBe(204);
    expect((await call(chat.url, mod, "DELETE", `/messages/${theirs}`)).status).toBe(204);
    expect((await call(chat.url, minh, "DELETE", `/messages/${inPrivate}`)).status).toBe(204);
    expect((await call(chat.url, minh, "DELETE", `/messages/${inDm}`)).status).toBe(204);

    await drain("chat");
    const rows = await trail("chat.message.deleted%");
    expect(rows.map((r) => [r.action, r.actor_id, r.target_id, r.meta.authorId, r.meta.kind, r.target_label])).toEqual([
      ["chat.message.deleted_own", "minh", own, "minh", "public", `#audit-${run}`],
      ["chat.message.deleted", "mod", theirs, "lan", "public", `#audit-${run}`],
      // A private channel is never named.
      ["chat.message.deleted_own", "minh", inPrivate, "minh", "private", null],
    ]);
    expect(rows.some((r) => r.target_id === inDm)).toBe(false);
    expect(JSON.stringify(rows)).not.toMatch(/bí mật|luong-/);
  });
});
