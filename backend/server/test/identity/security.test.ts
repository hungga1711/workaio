import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { migrate, signInternalToken, PRINCIPAL_HEADER } from "@workaio/service-kit";
import { newId, type Principal } from "@workaio/shared";
import { createIdentityApp, depsFromEnv } from "../../src/modules/identity/app.js";
import { resetTestDatabase } from "../test-db.js";

/** Sessions and sign-in history (auth_sessions, auth_events), scoped to the workspace. */
const SECRET = "dev-internal-secret-change-me-32bytes!";
const OWNER = process.env.OWNER_DATABASE_URL ?? `postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`;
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
let app: INestApplication;
let base: string;

async function call(p: Principal | null, method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (p) headers[PRINCIPAL_HEADER] = await signInternalToken({ principal: p, requestId: newId() }, SECRET);
  const res = await fetch(`${base}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}
/** A fresh installation (emptied) set up with this owner: each test starts from its own workspace. */
async function workspace(name: string, email: string) {
  await resetTestDatabase();
  const r = await call(gateway, "POST", "/internal/workspace/bootstrap", { name, owner: { email, displayName: "Chủ", password: PW } });
  return (await call(gateway, "POST", "/internal/resolve", { userId: r.body.ownerUserId })).body as Principal;
}
/** A real password sign-in as the gateway forwards it, returning the tokens. */
async function signIn(email: string, password: string) {
  return call(gateway, "POST", "/internal/auth/login", { email, password, ip: "203.0.113.7" }) as Promise<{ status: number; body: { refreshToken?: string; sessionId?: string } }>;
}

beforeAll(async () => {
  await migrate(
    process.env.OWNER_DATABASE_URL ?? `postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`,
    fileURLToPath(new URL("../../migrations/identity", import.meta.url)),
    "identity",
  );
  app = await createIdentityApp(deps);
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});
afterAll(async () => {
  await app?.close();
});

describe("security", () => {
  it("lists my sessions and sign-ins, ends one, and signs out everywhere", async () => {
    const email = `sec-a-${run}@example.com`;
    const owner = await workspace("Sec A", email);
    expect((await signIn(email, PW)).status).toBe(200);
    expect((await signIn(email, PW)).status).toBe(200);
    let mine = (await call(owner, "GET", "/me/sessions")).body;
    expect(mine.sessions.length).toBeGreaterThanOrEqual(2);
    expect(mine.history.some((h: { type: string }) => h.type === "LOGIN")).toBe(true);
    expect((await call(owner, "DELETE", `/me/sessions/${mine.sessions[0].id}`)).status).toBe(204);
    expect((await call(owner, "DELETE", "/me/sessions/not-mine")).status).toBe(404);
    mine = (await call(owner, "GET", "/me/sessions")).body;
    expect((await call(owner, "POST", "/me/sessions/logout-all")).status).toBe(204);
    expect((await call(owner, "GET", "/me/sessions")).body.sessions).toEqual([]);
  });

  it("admins see only their members' sign-ins, including failures; they can sign a member out", async () => {
    const emailA = `sec-b-${run}@example.com`;
    const emailOther = `sec-c-${run}@example.com`;
    const owner = await workspace("Sec B", emailA);
    // An account that is not a member (a cancelled invite keeps its account).
    await deps.users.ensureUser(emailOther, "Người Ngoài", PW);
    await signIn(emailA, PW);
    expect((await signIn(emailA, "wrong-password")).status).toBe(401);
    await signIn(emailOther, PW);
    const log = (await call(owner, "GET", "/security/sign-ins")).body;
    const emails = new Set(log.signIns.map((s: { email: string }) => s.email));
    expect(emails.has(emailA)).toBe(true);
    expect(emails.has(emailOther)).toBe(false);
    expect(log.signIns.some((s: { type: string; email: string }) => s.type === "LOGIN_ERROR" && s.email === emailA)).toBe(true);
    expect(log.summary.failures24h).toBeGreaterThanOrEqual(1);
    const employee = { ...owner, grants: [] };
    expect((await call(employee, "GET", "/security/sign-ins")).status).toBe(403);
    expect((await call(owner, "POST", `/members/${owner.id}/sessions/logout`)).status).toBe(204);
    const admin = { ...owner, id: `admin-${run}` };
    expect((await call(admin, "POST", `/members/${owner.id}/sessions/logout`)).status).toBe(403);
    expect((await call(owner, "POST", `/members/not-a-member/sessions/logout`)).status).toBe(404);
  });

  it("offboarding: disabling blocks the workspace, signs out; enabling restores", async () => {
    const email = `sec-d-${run}@example.com`;
    const owner = await workspace("Sec D", email);
    const adminEmail = `sec-d-admin-${run}@example.com`;
    const leaverEmail = `sec-d-leaver-${run}@example.com`;
    const admin = (await call(owner, "POST", "/members/invite", { email: adminEmail, displayName: "Quản Trị", roleNames: ["Admin"], password: PW })).body.userId as string;
    const leaver = (await call(owner, "POST", "/members/invite", { email: leaverEmail, displayName: "Người Nghỉ", password: PW })).body.userId as string;
    const asAdmin = (await call(gateway, "POST", "/internal/resolve", { userId: admin })).body as Principal;
    expect((await call(gateway, "POST", "/internal/resolve", { userId: leaver })).status).toBe(201);
    expect((await signIn(leaverEmail, PW)).status).toBe(200);
    const invited = (await call(owner, "POST", "/members/invite", { email: `sec-d-pending-${run}@example.com`, displayName: "Chưa Nhận" })).body.userId as string;

    // Guards: not yourself, not the owner, not a pending invite, only admins.
    expect((await call(owner, "POST", `/members/${owner.id}/disable`)).status).toBe(400);
    expect((await call(asAdmin, "POST", `/members/${owner.id}/disable`)).body.error).toBe("owner_cannot_be_disabled");
    expect((await call(owner, "POST", `/members/${invited}/disable`)).status).toBe(409);
    expect((await call({ ...owner, id: leaver, grants: [] }, "POST", `/members/${admin}/disable`)).status).toBe(403);

    const activeBefore = (await call(owner, "GET", "/members")).body.counts.active as number;
    expect((await call(asAdmin, "POST", `/members/${leaver}/disable`)).status).toBe(204);
    expect((await call(asAdmin, "POST", `/members/${leaver}/disable`)).status).toBe(204); // idempotent
    const after = (await call(owner, "GET", "/members")).body;
    expect(after.members.find((m: { userId: string }) => m.userId === leaver).status).toBe("disabled");
    expect(after.counts.active).toBe(activeBefore - 1);
    expect((await call(gateway, "POST", "/internal/resolve", { userId: leaver })).status).toBe(403);
    expect((await call({ ...owner, id: leaver }, "GET", "/me/sessions")).body.sessions).toEqual([]); // signed out everywhere
    const audit = (await call(owner, "GET", "/audit?action=member.&limit=3")).body.entries as { action: string; resourceId: string }[];
    expect(audit[0]).toMatchObject({ action: "member.disabled", resourceId: leaver });
    expect(audit.every((e) => e.action.startsWith("member."))).toBe(true);
    const older = (await call(owner, "GET", `/audit?before=${encodeURIComponent(new Date(Date.now() - 3600_000).toISOString())}`)).body.entries;
    expect(older).toEqual([]); // this workspace is minutes old

    expect((await call(asAdmin, "POST", `/members/${leaver}/enable`)).status).toBe(204);
    expect((await call(gateway, "POST", "/internal/resolve", { userId: leaver })).status).toBe(201);
    expect((await call(owner, "GET", "/members")).body.counts.active).toBe(activeBefore);
  });

  it("bulk invite: per-row results and validation; invites never escalate roles", async () => {
    const email = `sec-e-${run}@example.com`;
    const owner = await workspace("Sec E", email);
    const e = (n: string) => `sec-e-${n}-${run}@example.com`;
    const out = (
      await call(owner, "POST", "/members/invite/bulk", {
        rows: [
          { email: e("a"), displayName: "Nguyễn An" },
          { email: e("a"), displayName: "Trùng Lặp" },
          { email: "khong-phai-email", displayName: "Sai" },
          { email: e("b"), displayName: "Lê Bình", roleName: "manager" },
          { email: e("c"), displayName: "" },
          { email, displayName: "Chủ" },
          { email: e("d"), displayName: "Trần Dũng", roleName: "Owner" },
          { email: e("f"), displayName: "Phạm Phúc", roleName: "admin" },
          { email: e("g"), displayName: "Hồ Giang" },
          { email: e("h"), displayName: "Vũ Hà" },
        ],
      })
    ).body;
    const by = Object.fromEntries(out.results.map((x: { email: string; status: string; error?: string }, i: number) => [i, x.error ?? x.status]));
    expect(by).toEqual({
      0: "invited",
      1: "duplicate_row",
      2: "invalid_email",
      3: "invited",
      4: "missing_name",
      5: "already_member",
      6: "role_not_allowed",
      7: "invited",
      8: "invited",
      9: "invited",
    });
    expect(out.invited).toBe(5);
    const members = (await call(owner, "GET", "/members")).body.members as { email: string; roles: string[] }[];
    expect(members.find((m) => m.email === e("b"))?.roles).toEqual(["Employee", "Manager"]); // role names match case-insensitively; Employee is always the base role

    // Someone who may invite but not manage roles can only invite Employees.
    const inviter = { ...owner, id: "inviter", grants: [{ permission: "member.invite", scope: "WORKSPACE" as const }] };
    expect((await call(inviter, "POST", "/members/invite", { email: e("x"), displayName: "X", roleNames: ["Admin"] })).body.error).toBe("role_not_allowed");
    expect((await call(owner, "POST", "/members/invite", { email: e("y"), displayName: "Y", roleNames: ["Owner"] })).status).toBe(403);
  });

  it("access review lists everyone with admin rights and last activity, and active API keys", async () => {
    const email = `sec-f-${run}@example.com`;
    const owner = await workspace("Sec F", email); // resolving the owner marks them active now
    const pending = (await call(owner, "POST", "/members/invite", { email: `sec-f-new-${run}@example.com`, displayName: "Mới Mời" })).body.userId as string;
    await call(owner, "POST", "/api-keys", { name: "ERP", permissions: ["member.read"] });
    expect((await call({ ...owner, grants: [] }, "GET", "/security/access-review")).status).toBe(403);
    const r = (await call(owner, "GET", "/security/access-review")).body;
    const me = r.members.find((m: { userId: string }) => m.userId === owner.id);
    expect(me).toMatchObject({ isOwner: true, admin: true });
    expect(Date.now() - Date.parse(me.lastSeenAt)).toBeLessThan(60_000);
    expect(r.members.find((m: { userId: string }) => m.userId === pending)).toMatchObject({ status: "invited", admin: false, lastSeenAt: null });
    expect(r.apiKeys.map((k: { name: string }) => k.name)).toContain("ERP");
    expect((await call(owner, "GET", "/security/sign-ins")).body.summary.activeUsers7d).toBe(1);
  });

  it("the sign-in log, the access review and the connection lists come a page at a time, to the end", async () => {
    const email = `sec-g-${run}@example.com`;
    const owner = await workspace("Sec G", email);
    const db = new pg.Client(`${OWNER}?options=-c%20search_path%3Didentity`);
    await db.connect();
    try {
      // Eleven sign-ins of the owner, three in the same microsecond, and two of a stranger's account.
      await db.query("DELETE FROM auth_events");
      for (let i = 0; i < 11; i++)
        await db.query("INSERT INTO auth_events (at, type, user_id, email, ip) VALUES ($1, $2, $3, $4, '203.0.113.9')", [
          i < 3 ? "2031-01-01T10:00:00.123456Z" : `2031-01-${String(i).padStart(2, "0")}T10:00:00Z`,
          i === 5 ? "LOGIN_ERROR" : "LOGIN",
          i === 5 ? null : owner.id,
          i === 5 ? email.toUpperCase() : email,
        ]);
      for (let i = 0; i < 2; i++) await db.query("INSERT INTO auth_events (at, type, user_id, email) VALUES (now(), 'LOGIN', 'stranger', 'stranger@example.com')");
      const walk = async (path: string, key: string, cursorParam = "cursor", next = "nextCursor") => {
        const pages: { id?: string; userId?: string; at?: string; type?: string }[][] = [];
        let cursor: string | null = null;
        do {
          const r = await call(owner, "GET", `${path}${path.includes("?") ? "&" : "?"}limit=4${cursor ? `&${cursorParam}=${encodeURIComponent(cursor)}` : ""}`);
          expect(r.status, JSON.stringify(r.body)).toBe(200);
          pages.push(r.body[key]);
          cursor = r.body[next] as string | null;
          expect(pages.length).toBeLessThan(50);
        } while (cursor);
        return pages;
      };
      const log = await walk("/security/sign-ins", "signIns");
      expect(log.map((p) => p.length)).toEqual([4, 4, 3]);
      const ats = log.flat().map((e) => e.at!);
      expect(ats).toEqual([...ats].sort().reverse());
      // The failed attempt named no account: it is the owner's by its email, whatever its case.
      expect(log.flat().filter((e) => e.type === "LOGIN_ERROR")).toHaveLength(1);
      expect((await walk("/security/sign-ins?failed=1", "signIns")).flat()).toHaveLength(1);
      expect((await call(owner, "GET", "/security/sign-ins?cursor=nonsense")).status).toBe(400);

      // Nine more members and seven keys.
      for (let i = 0; i < 9; i++)
        expect((await call(owner, "POST", "/members/invite", { email: `sec-g-${i}-${run}@example.com`, displayName: i < 2 ? "Trùng Tên" : `Người ${i}` })).status).toBeLessThan(
          300,
        );
      for (let i = 0; i < 7; i++) await call(owner, "POST", "/api-keys", { name: `Key ${i}`, permissions: ["member.read"] });
      await db.query("UPDATE api_keys SET last_used_at = now() WHERE name IN ('Key 1', 'Key 2')");
      const people = await walk("/security/access-review", "members");
      expect(people.map((p) => p.length)).toEqual([4, 4, 2]);
      expect(new Set(people.flat().map((m) => m.userId)).size).toBe(10);
      // Never seen first; the owner, seen just now, last.
      expect(people.flat().at(-1)!.userId).toBe(owner.id);
      const keys = await walk("/security/access-review", "apiKeys", "keysCursor", "apiKeysNextCursor");
      expect(keys.map((p) => p.length)).toEqual([4, 3]);
      expect(new Set(keys.flat().map((k) => k.id)).size).toBe(7);
      const first = (await call(owner, "GET", "/security/access-review?limit=4")).body;
      expect(first).toMatchObject({ totals: { members: 10, apiKeys: 7 } });
      expect(first.members[0]).not.toHaveProperty("k");
      // A page of members carries no keys, and the other way round.
      expect((await call(owner, "GET", `/security/access-review?limit=4&cursor=${encodeURIComponent(first.nextCursor)}`)).body.apiKeys).toEqual([]);
      expect((await call(owner, "GET", `/security/access-review?limit=4&keysCursor=${encodeURIComponent(first.apiKeysNextCursor)}`)).body.members).toEqual([]);
      expect((await call(owner, "GET", "/security/access-review?cursor=nonsense")).status).toBe(400);

      // Connections: six apps and five personal keys across the company.
      await db.query("INSERT INTO oauth_clients (id, name, redirect_uris) VALUES ('app-1', 'An agent', ARRAY['https://agent.example/cb'])");
      for (let i = 0; i < 6; i++)
        await db.query("INSERT INTO oauth_grants (id, client_id, user_id, permissions, last_used_at) VALUES ($1, 'app-1', $2, '{}', $3)", [
          `grant-${i}`,
          i < 3 ? owner.id : `someone-${i}`,
          i % 2 ? null : `2031-02-0${i + 1}T00:00:00Z`,
        ]);
      await db.query("UPDATE api_keys SET personal = true WHERE name IN ('Key 0', 'Key 1', 'Key 2', 'Key 3', 'Key 4')");
      const apps = await walk("/oauth/grants", "grants");
      expect(apps.map((p) => p.length)).toEqual([4, 2]);
      expect(apps.flat().map((g) => g.id)).toEqual([
        "grant-4",
        "grant-2",
        "grant-0",
        ...apps
          .flat()
          .slice(3)
          .map((g) => g.id),
      ]);
      expect(new Set(apps.flat().map((g) => g.id)).size).toBe(6);
      const personal = await walk("/oauth/grants", "keys", "keysCursor", "keysNextCursor");
      expect(personal.map((p) => p.length)).toEqual([4, 1]);
      expect((await call(owner, "GET", "/oauth/grants?limit=4")).body).toMatchObject({ totals: { grants: 6, keys: 5 } });
      expect((await call(owner, "GET", "/oauth/grants?cursor=nonsense")).status).toBe(400);
      // My own connections come whole.
      expect((await call(owner, "GET", "/me/oauth/grants")).body.grants).toHaveLength(3);
    } finally {
      await db.end();
    }
  });

  it("my own sessions, sign-ins and agent calls are the latest ones, and say when there were more", async () => {
    const email = `sec-h-${run}@example.com`;
    const owner = await workspace("Sec H", email);
    const db = new pg.Client(`${OWNER}?options=-c%20search_path%3Didentity`);
    await db.connect();
    try {
      expect((await call(owner, "GET", "/me/sessions")).body).toMatchObject({ sessionsTruncated: false, historyTruncated: false });
      expect((await call(owner, "GET", "/me/mcp/activity")).body).toEqual({ calls: [], truncated: false });
      await db.query("INSERT INTO auth_events (at, type, user_id, email) SELECT now() - i * interval '1 minute', 'LOGIN', $1, $2 FROM generate_series(1, 31) i", [owner.id, email]);
      await db.query(
        "INSERT INTO mcp_calls (id, at, user_id, via, tool, ok, duration_ms) SELECT 'call-' || i, now() - i * interval '1 minute', $1, 'personal_key', 'list_tasks', true, 5 FROM generate_series(1, 101) i",
        [owner.id],
      );
      const mine = (await call(owner, "GET", "/me/sessions")).body;
      expect(mine.history).toHaveLength(30);
      expect(mine.historyTruncated).toBe(true);
      const calls = (await call(owner, "GET", "/me/mcp/activity")).body;
      expect(calls.calls).toHaveLength(100);
      expect(calls.truncated).toBe(true);
    } finally {
      await db.end();
    }
  });
});
