import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import type { EventEnvelope } from "@workaio/contracts";
import { signInternalToken, PRINCIPAL_HEADER, type ServiceClient } from "@workaio/service-kit";
import { newId, withTransaction, type Principal } from "@workaio/shared";
import { createIdentityApp, depsFromEnv } from "../../src/modules/identity/app.js";
import { ERASED_NAME, erasedEmail } from "../../src/modules/identity/erasure.js";
import { applyMemberEvent as eraseInAi } from "../../src/modules/ai/erasure.js";
import { ensureProfile } from "../../src/modules/employee/profiles.js";
import { project as projectEvent } from "../../src/modules/home/projector.js";
import { eraseMemberFromTrail, insertTrail } from "../../src/modules/platform/audit/trail.js";
import { toAction } from "../../src/modules/search/indexer.js";
import { resetTestDatabase } from "../test-db.js";

// Member erasure (docs/compliance.md "Erasing a former member"): identity's guards and what it removes, then what
// each other module removes when it hears `identity.member.erased.v1`. Runs on the test installation the environment
// names (never a fixed one).
const SECRET = "dev-internal-secret-change-me-32bytes!";
const gateway: Principal = {
  type: "service",
  id: "gateway",
  teamIds: [],
  departmentId: null,
  grants: [
    { permission: "workspace.provision", scope: "PLATFORM" },
    { permission: "principal.resolve", scope: "PLATFORM" },
    { permission: "auth.session", scope: "PLATFORM" },
  ],
};
const run = newId().toLowerCase().slice(-8);
const PW = "Passw0rd!dev";
const deps = depsFromEnv();
// What the other modules say the leaver still holds: set by each test.
let held: { work: Record<string, number>; chat: Record<string, number>; employee: Record<string, number> };
let handoverDown = false;
const fake = (module: "work" | "chat" | "employee") =>
  ({
    request: async (_method: string, path: string, _body: unknown, as?: Principal) => {
      if (handoverDown) throw new Error("module unreachable");
      // The summary is read as the admin who asks, never as identity itself.
      expect(as?.type).toBe("user");
      expect(path).toMatch(/^\/handover\//);
      return held[module];
    },
  }) as unknown as ServiceClient;
let app: INestApplication;
let base: string;
const db = (schema: string) => new pg.Client({ connectionString: `${process.env.OWNER_DATABASE_URL}?options=-c%20search_path%3D${schema}` });
const identity = db("identity");

async function call(p: Principal | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (p) headers[PRINCIPAL_HEADER] = await signInternalToken({ principal: p, requestId: newId() }, SECRET);
  const res = await fetch(`${base}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}
const signIn = (email: string, password: string) => call(gateway, "POST", "/internal/auth/login", { email, password, ip: "203.0.113.7", userAgent: "Firefox on Linux" });
const erasedEvent = (userId: string): EventEnvelope => ({
  eventId: newId(),
  eventType: "identity.member.erased.v1",
  version: 1,
  aggregateType: "identity.member",
  aggregateId: userId,
  actorId: "user:admin",
  occurredAt: new Date().toISOString(),
  payload: { userId },
});

beforeAll(async () => {
  await resetTestDatabase();
  await identity.connect();
  app = await createIdentityApp({ ...deps, handover: { work: fake("work"), chat: fake("chat"), employee: fake("employee") } });
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});
afterAll(async () => {
  await app?.close();
  await identity.end();
});

describe("member erasure (identity)", () => {
  const ownerEmail = `era-owner-${run}@example.com`;
  const leaverEmail = `era-leaver-${run}@example.com`;
  let owner: Principal;
  let leaver: string;

  it("is refused until the member is deactivated and handed over, and for the wrong people", async () => {
    const r = await call(gateway, "POST", "/internal/workspace/bootstrap", { name: "Era", owner: { email: ownerEmail, displayName: "Chủ", password: PW } });
    owner = (await call(gateway, "POST", "/internal/resolve", { userId: r.body.ownerUserId })).body as Principal;
    leaver = (await call(owner, "POST", "/members/invite", { email: leaverEmail, displayName: "Trần Văn Nghỉ", roleNames: ["Employee"], password: PW })).body.userId as string;
    const invited = (await call(owner, "POST", "/members/invite", { email: `era-pending-${run}@example.com`, displayName: "Chưa Nhận" })).body.userId as string;
    expect((await call(gateway, "POST", "/internal/resolve", { userId: leaver })).status).toBe(201); // first sign-in: active
    expect((await signIn(leaverEmail, PW)).status).toBe(200);
    expect((await signIn(leaverEmail, "wrong-password")).status).toBe(401);
    await identity.query("INSERT INTO member_avatars (user_id, content_type, image) VALUES ($1, 'image/png', '\\x89504e47')", [leaver]);
    await identity.query("UPDATE members SET avatar_version = 3 WHERE user_id = $1", [leaver]);
    await identity.query("INSERT INTO auth_recovery_codes (user_id, code_hash) VALUES ($1, 'h1')", [leaver]);
    // A passkey and a known device (they would only go by themselves if the users row were deleted, and it stays).
    await identity.query("INSERT INTO auth_passkeys (id, user_id, credential_id, public_key, name) VALUES ($1, $2, $3, '\\x01', 'MacBook')", [newId(), leaver, `cred-${run}`]);
    await identity.query("INSERT INTO auth_devices (user_id, device_hash, label, ip) VALUES ($1, 'dh1', 'Firefox on Linux', '203.0.113.7') ON CONFLICT DO NOTHING", [leaver]);
    held = { work: { tasks: 2, docs: 1 }, chat: { channels: 0 }, employee: { leaveApprovals: 0, reports: 0 } };

    const body = { confirm: leaverEmail };
    expect((await call({ ...owner, grants: [] }, "POST", `/members/${leaver}/erase`, body)).status).toBe(403);
    expect((await call({ ...owner, type: "service" }, "POST", `/members/${leaver}/erase`, body)).status).toBe(403);
    expect((await call(owner, "POST", `/members/not-a-member/erase`, body)).status).toBe(404);
    expect((await call(owner, "POST", `/members/${owner.id}/erase`, { confirm: ownerEmail })).body.error).toBe("cannot_erase_self");
    expect((await call({ ...owner, id: leaver }, "POST", `/members/${owner.id}/erase`, { confirm: ownerEmail })).body.error).toBe("owner_cannot_be_erased");
    expect((await call(owner, "POST", `/members/${invited}/erase`, body)).body.error).toBe("member_not_disabled");
    expect((await call(owner, "POST", `/members/${leaver}/erase`, body)).body.error).toBe("member_not_disabled");

    expect((await call(owner, "POST", `/members/${leaver}/disable`)).status).toBe(204);
    const preview = (await call(owner, "GET", `/members/${leaver}/erasure`)).body;
    expect(preview).toMatchObject({ status: "disabled", erased: false, email: leaverEmail, blocked: "handover_required", held: { total: 3 } });
    const blocked = await call(owner, "POST", `/members/${leaver}/erase`, body);
    expect(blocked.status).toBe(409);
    expect(blocked.body).toMatchObject({ error: "handover_required", held: { work: { tasks: 2, docs: 1 }, total: 3 } });

    // Not knowing what is left is a refusal too, never a guess.
    handoverDown = true;
    expect((await call(owner, "POST", `/members/${leaver}/erase`, body)).status).toBe(503);
    handoverDown = false;

    held = { work: { tasks: 0, docs: 0 }, chat: { channels: 0 }, employee: { leaveApprovals: 0, reports: 0 } };
    expect((await call(owner, "GET", `/members/${leaver}/erasure`)).body.blocked).toBeNull();
    expect((await call(owner, "POST", `/members/${leaver}/erase`, {})).body.error).toBe("confirmation_mismatch");
    expect((await call(owner, "POST", `/members/${leaver}/erase`, { confirm: ownerEmail })).body.error).toBe("confirmation_mismatch");
    expect((await identity.query("SELECT erased_at FROM members WHERE user_id = $1", [leaver])).rows[0].erased_at).toBeNull();
  });

  it("removes the account and everything that names the person, and keeps the member row as “Deleted member”", async () => {
    const done = await call(owner, "POST", `/members/${leaver}/erase`, { confirm: `  ${leaverEmail.toUpperCase()} ` });
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    expect(done.body).toEqual({ erased: true, already: false });

    const m = (await identity.query("SELECT email, display_name, status, department_id, avatar_version, erased_at FROM members WHERE user_id = $1", [leaver])).rows[0];
    expect(m).toMatchObject({ email: erasedEmail(leaver), display_name: ERASED_NAME, status: "disabled", department_id: null, avatar_version: 0 });
    expect(m.erased_at).not.toBeNull();
    const u = (await identity.query("SELECT email, given_name, family_name, password_hash, enabled, totp_secret_enc FROM users WHERE id = $1", [leaver])).rows[0];
    expect(u).toEqual({ email: erasedEmail(leaver), given_name: "", family_name: "", password_hash: null, enabled: false, totp_secret_enc: null });
    for (const [table, col] of [
      ["member_avatars", "user_id"],
      ["member_roles", "user_id"],
      ["team_members", "user_id"],
      ["auth_sessions", "user_id"],
      ["auth_recovery_codes", "user_id"],
      ["auth_challenges", "user_id"],
      ["account_tokens", "user_id"],
      ["oauth_grants", "user_id"],
      ["auth_passkeys", "user_id"],
      ["auth_devices", "user_id"],
    ] as const)
      expect((await identity.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${col} = $1`, [leaver])).rows[0].n, table).toBe(0);
    // Sign-in history: the rows stay, the address, browser and typed email go (the failed try too).
    const events = (await identity.query("SELECT email, ip, user_agent FROM auth_events WHERE user_id = $1 OR email = $2", [leaver, leaverEmail])).rows;
    expect(events.every((e) => e.email === null && e.ip === null && e.user_agent === null)).toBe(true);
    expect((await identity.query("SELECT count(*)::int AS n FROM auth_events WHERE user_id = $1", [leaver])).rows[0].n).toBeGreaterThanOrEqual(1);
    // Nothing in identity still holds the address.
    const dump = JSON.stringify((await identity.query("SELECT metadata FROM audit_log WHERE resource_id = $1", [leaver])).rows);
    expect(dump).not.toContain(leaverEmail);
    expect(dump).not.toContain("Trần Văn Nghỉ");

    // They cannot sign in, be resolved or be brought back; the address is free for a new invitation.
    expect((await signIn(leaverEmail, PW)).status).toBe(401);
    expect((await call(gateway, "POST", "/internal/resolve", { userId: leaver })).status).toBe(403);
    expect((await call(owner, "POST", `/members/${leaver}/enable`)).body.error).toBe("member_erased");

    // The directory keeps the id, flagged, under the placeholder name.
    const listed = (await call(owner, "GET", "/members")).body.members.find((x: { userId: string }) => x.userId === leaver);
    expect(listed).toMatchObject({ displayName: ERASED_NAME, status: "disabled", erased: true, roles: [] });
    const summary = (await call(owner, "GET", `/members/summary?ids=${leaver}`)).body.members[0];
    expect(summary).toMatchObject({ displayName: ERASED_NAME, erased: true, avatarVersion: 0 });
    expect((await call(owner, "GET", `/members/${leaver}/avatar`)).status).toBe(404);

    // The other modules are told the id only; the trail entry names nobody.
    const out = (await identity.query("SELECT type, payload FROM outbox WHERE aggregateid = $1 OR aggregateid = $2 ORDER BY created_at", [leaver, `member:${leaver}`])).rows;
    const erased = out.filter((o) => o.type === "identity.member.erased.v1");
    expect(erased).toHaveLength(1);
    expect(erased[0].payload.payload).toEqual({ userId: leaver });
    const entry = out.map((o) => o.payload.payload).find((x) => x.action === "identity.member.erased");
    expect(entry).toMatchObject({ targetType: "member", targetId: leaver, targetLabel: null });
    expect(JSON.stringify(entry)).not.toContain("@");
    expect(JSON.stringify(erased)).not.toContain(leaverEmail);
  });

  it("can be asked again (a module that missed it catches up) without a confirmation that no longer exists", async () => {
    const again = await call(owner, "POST", `/members/${leaver}/erase`, {});
    expect(again.body).toEqual({ erased: true, already: true });
    expect((await identity.query("SELECT count(*)::int AS n FROM outbox WHERE type = 'identity.member.erased.v1' AND aggregateid = $1", [leaver])).rows[0].n).toBe(2);
    expect((await call(owner, "GET", `/members/${leaver}/erasure`)).body).toMatchObject({ erased: true, email: null, blocked: null });
    // The same address can be invited as a new person.
    const back = await call(owner, "POST", "/members/invite", { email: leaverEmail, displayName: "Trần Văn Nghỉ", password: PW });
    expect(back.status, JSON.stringify(back.body)).toBe(201);
    expect(back.body.userId).not.toBe(leaver);
  });
});

describe("member erasure (other modules)", () => {
  const uid = `era-${run}`;
  const other = `keep-${run}`;
  const count = async (c: pg.Client, sql: string, args: unknown[] = [uid]) => (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, args)).rows[0]!.n;
  const pool = (name: string) => new pg.Pool({ connectionString: process.env[`${name}_DATABASE_URL`], max: 2 });

  it("platform: the trail keeps the actions and loses the email, names, address and browser", async () => {
    const platform = pool("PLATFORM");
    const owner = db("platform");
    await owner.connect();
    const email = `trail-${run}@example.com`;
    const origin = { ip: "198.51.100.7", userAgent: "Firefox", via: "session" as const };
    const row = (over: Partial<Parameters<typeof insertTrail>[1]>) => ({
      id: newId(),
      at: new Date(),
      actor: "user:admin-1",
      origin,
      action: "identity.member.invited",
      targetType: "member",
      targetId: uid,
      targetLabel: email,
      meta: { email },
      ...over,
    });
    await withTransaction(platform, async (c) => {
      await insertTrail(c, row({}));
      await insertTrail(c, row({ action: "identity.member.renamed", meta: { from: "Trần Văn Nghỉ", to: "Trần Nghỉ" } }));
      // A failed sign-in is filed under the typed email, by nobody.
      await insertTrail(c, row({ actor: "anonymous", action: "identity.auth.login_failed", targetId: email, outcome: "failure", meta: { error: "bad_password" } }));
      // What they did themselves.
      await insertTrail(c, row({ actor: `user:${uid}`, action: "work.task.created", targetType: "task", targetId: "t-1", targetLabel: "T-1 · Báo cáo", meta: {} }));
      // Someone else: untouched.
      await insertTrail(c, row({ targetId: other, targetLabel: "other@example.com", meta: { email: "other@example.com" } }));
    });
    for (let i = 0; i < 2; i++) await withTransaction(platform, (c) => eraseMemberFromTrail(c, erasedEvent(uid)));

    const rows = (
      await owner.query("SELECT action, actor_id, target_id, target_label, ip, user_agent, meta FROM audit_trail WHERE target_id IN ($1, $2, 't-1') OR actor_id = $1 ORDER BY at", [
        uid,
        email,
      ])
    ).rows;
    expect(rows).toHaveLength(4); // nothing is left filed under the email
    expect(JSON.stringify(rows)).not.toContain(email);
    expect(JSON.stringify(rows)).not.toContain("Nghỉ");
    const mine = rows.find((r) => r.action === "work.task.created");
    expect(mine).toMatchObject({ actor_id: uid, target_label: "T-1 · Báo cáo", ip: null, user_agent: null });
    const failed = rows.find((r) => r.action === "identity.auth.login_failed");
    expect(failed).toMatchObject({ target_id: uid, target_label: null, ip: null, user_agent: null, meta: { error: "bad_password" } });
    // The admin who invited them keeps their own origin on their own action.
    expect(rows.find((r) => r.action === "identity.member.invited")).toMatchObject({ actor_id: "admin-1", ip: "198.51.100.7", target_label: null, meta: {} });
    const kept = (await owner.query("SELECT target_label, meta FROM audit_trail WHERE target_id = $1", [other])).rows[0];
    expect(kept).toEqual({ target_label: "other@example.com", meta: { email: "other@example.com" } });
    // The module's own role still cannot rewrite the trail.
    await expect(platform.query("UPDATE audit_trail SET target_label = 'x' WHERE target_id = $1", [other])).rejects.toThrow(/permission denied/);
    await owner.end();
    await platform.end();
  });

  it("employee: the profile loses what describes the person, salary goes, time records stay without their notes", async () => {
    const employee = pool("EMPLOYEE");
    const owner = db("employee");
    await owner.connect();
    for (const [id, code] of [
      [uid, `E-${run}-1`],
      [other, `E-${run}-2`],
    ])
      await owner.query(
        "INSERT INTO employees (user_id, code, display_name, title, phone, location, job_level, hire_date) VALUES ($1, $2, 'Trần Văn Nghỉ', 'Kế toán', '0901234567', 'Hà Nội', 'L3', '2020-01-01')",
        [id, code],
      );
    for (const id of [uid, other]) await owner.query("INSERT INTO compensation (user_id, base_salary, currency, effective_from) VALUES ($1, 30000000, 'VND', '2024-01-01')", [id]);
    await owner.query(
      "INSERT INTO leave_requests (id, user_id, leave_type, start_date, end_date, days, reason, status, decision_note) VALUES ($1, $2, 'annual', '2026-03-02', '2026-03-03', 2, 'Đi khám bệnh', 'approved', 'Chúc mau khoẻ')",
      [newId(), uid],
    );
    await owner.query("INSERT INTO attendance (id, user_id, day, check_in, correction_note) VALUES ($1, $2, '2026-03-04', '2026-03-04T01:00:00Z', 'Quên chấm công')", [
      newId(),
      uid,
    ]);
    await owner.query("INSERT INTO attendance_corrections (id, user_id, day, check_in, reason) VALUES ($1, $2, '2026-03-04', '2026-03-04T01:00:00Z', 'Con ốm')", [newId(), uid]);
    for (let i = 0; i < 2; i++) await withTransaction(employee, (c) => ensureProfile(erasedEvent(uid), c));

    const p = (await owner.query("SELECT code, display_name, title, phone, location, job_level, hire_date, active FROM employees WHERE user_id = $1", [uid])).rows[0];
    expect(p).toEqual({ code: `E-${run}-1`, display_name: "Deleted member", title: "", phone: "", location: "", job_level: null, hire_date: null, active: false });
    expect(await count(owner, "compensation WHERE user_id = $1")).toBe(0);
    expect(await count(owner, "compensation WHERE user_id = $1", [other])).toBe(1);
    expect((await owner.query("SELECT days::float AS days, reason, decision_note FROM leave_requests WHERE user_id = $1", [uid])).rows[0]).toEqual({
      days: 2,
      reason: "",
      decision_note: null,
    });
    expect((await owner.query("SELECT correction_note FROM attendance WHERE user_id = $1", [uid])).rows[0].correction_note).toBeNull();
    expect((await owner.query("SELECT reason FROM attendance_corrections WHERE user_id = $1", [uid])).rows[0].reason).toBe("-");
    expect((await owner.query("SELECT title FROM employees WHERE user_id = $1", [other])).rows[0].title).toBe("Kế toán");
    await owner.end();
    await employee.end();
  });

  it("home: the person's inbox, Today, preferences and devices go; other people's stay", async () => {
    const home = pool("HOME");
    const owner = db("home");
    await owner.connect();
    for (const id of [uid, other]) {
      await owner.query("INSERT INTO user_prefs (user_id, email) VALUES ($1, $2)", [id, `${id}@example.com`]);
      await owner.query("INSERT INTO notifications (user_id, id, grp, kind, title, url) VALUES ($1, $2, 'update', 'task.assigned', 'Việc mới', '/app')", [id, newId()]);
      await owner.query("INSERT INTO home_items (user_id, kind, ref_id, title, url, needs_action) VALUES ($1, 'task', 't-1', 'Việc', '/app', false)", [id]);
      await owner.query("INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES ($1, $2, 'k', 'a')", [id, `https://push.example/${id}`]);
      await owner.query("INSERT INTO reminders (id, user_id, remind_at, title, url) VALUES ($1, $2, now(), 'Nhắc', '/app')", [newId(), id]);
    }
    for (let i = 0; i < 2; i++) await withTransaction(home, (c) => projectEvent(erasedEvent(uid), c));
    for (const table of ["user_prefs", "notifications", "home_items", "push_subscriptions", "reminders"]) {
      expect(await count(owner, `${table} WHERE user_id = $1`), table).toBe(0);
      expect(await count(owner, `${table} WHERE user_id = $1`, [other]), table).toBe(1);
    }
    await owner.end();
    await home.end();
  });

  it("ai: what they wrote to an AI and their device links go; metering stays", async () => {
    const ai = pool("AI");
    const owner = db("ai");
    await owner.connect();
    for (const id of [uid, other]) {
      const conv = newId();
      await owner.query("INSERT INTO ai_conversations (id, user_id, source, title) VALUES ($1, $2, 'chatgpt', 'Hỏi về lương')", [conv, id]);
      await owner.query("INSERT INTO ai_monitor_tokens (user_id, token_hash) VALUES ($1, $2)", [id, newId()]);
      await owner.query("INSERT INTO ai_personal_choice (user_id, device, ai) VALUES ($1, 'laptop', 'claude')", [id]);
    }
    for (let i = 0; i < 2; i++) await withTransaction(ai, (c) => eraseInAi(erasedEvent(uid), c));
    for (const table of ["ai_conversations", "ai_monitor_tokens", "ai_personal_choice"]) {
      expect(await count(owner, `${table} WHERE user_id = $1`), table).toBe(0);
      expect(await count(owner, `${table} WHERE user_id = $1`, [other]), table).toBe(1);
    }
    await owner.end();
    await ai.end();
  });

  it("search: the person is no longer findable", () => {
    expect(toAction(erasedEvent(uid))).toEqual({ op: "delete", type: "person", id: uid });
  });
});
