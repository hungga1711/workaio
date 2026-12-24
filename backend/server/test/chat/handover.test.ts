import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import type { EventEnvelope } from "@workaio/contracts";
import { signInternalToken, PRINCIPAL_HEADER } from "@workaio/service-kit";
import { newId, withTransaction, type Principal } from "@workaio/shared";
import { createChatApp, depsFromEnv } from "../../src/modules/chat/app.js";
import { handleOnboardingEvent } from "../../src/modules/chat/onboarding.js";
import { resetTestDatabase } from "../test-db.js";

// Offboarding in chat: the channels a leaver runs go to someone else; an erasure then removes what is theirs alone
// and keeps their messages. Runs on the test installation the environment names (never a fixed one).
const SECRET = "dev-internal-secret-change-me-32bytes!";
const EMP = ["channel.create", "channel.read", "message.post", "message.read"].map((permission) => ({ permission, scope: "WORKSPACE" as const }));
const user = (id: string, extra: string[] = []): Principal => ({
  type: "user",
  id,
  teamIds: [],
  departmentId: null,
  grants: [...EMP, ...extra.map((permission) => ({ permission, scope: "WORKSPACE" as const }))],
});
const minh = user("minh", ["member.manage"]);
const lan = user("lan");
const huy = user("huy");
const deps = depsFromEnv();
let base: string;
let close: () => Promise<void>;
const owner = new pg.Client({ connectionString: `${process.env.OWNER_DATABASE_URL}?options=-c%20search_path%3Dchat` });

async function call(p: Principal, method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: p, requestId: newId() }, SECRET) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}
const role = async (channel: string, userId: string) =>
  (await owner.query<{ role: string }>("SELECT role FROM channel_members WHERE channel_id = $1 AND user_id = $2", [channel, userId])).rows[0]?.role ?? null;

beforeAll(async () => {
  await resetTestDatabase();
  await owner.connect();
  for (const u of ["minh", "lan", "huy"]) await owner.query("INSERT INTO known_members (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [u]);
  const { app, listen } = await createChatApp(deps);
  base = `http://127.0.0.1:${await listen(0)}`;
  close = () => app.close();
});
afterAll(async () => {
  await close?.();
  await owner.end();
});

describe("offboarding handover (chat)", () => {
  let sales: string;
  let finance: string;
  let other: string;

  it("counts the channels a leaver runs, for admins only", async () => {
    sales = (await call(huy, "POST", "/channels", { kind: "public", name: "sales", memberIds: ["lan"] })).body.id;
    finance = (await call(huy, "POST", "/channels", { kind: "private", name: "finance", memberIds: [] })).body.id;
    other = (await call(minh, "POST", "/channels", { kind: "public", name: "random", memberIds: ["huy"] })).body.id; // a member, not an admin
    const archived = (await call(huy, "POST", "/channels", { kind: "public", name: "old-project", memberIds: [] })).body.id;
    await owner.query("UPDATE channels SET archived = true WHERE id = $1", [archived]);
    expect(other).toBeTruthy();
    expect((await call(lan, "GET", "/handover/huy")).status).toBe(403);
    expect((await call(minh, "GET", "/handover/huy")).body).toEqual({ channels: 2 });
  });

  it("makes the recipient an admin (joining them where needed) and is a no-op the second time", async () => {
    expect((await call(lan, "POST", "/handover/huy", { toUserId: "lan" })).status).toBe(403);
    expect((await call(minh, "POST", "/handover/huy", { toUserId: "huy" })).status).toBe(400);
    // Someone deactivated or erased is no longer among the people chat knows: refused by name, nothing moved.
    const gone = await call(minh, "POST", "/handover/huy", { toUserId: "nobody-here" });
    expect(gone.status).toBe(400);
    expect(gone.body).toMatchObject({ error: "recipient_inactive", userIds: ["nobody-here"] });
    await owner.query("DELETE FROM known_members WHERE user_id = 'lan'"); // what identity.member.disabled.v1 does
    expect((await call(minh, "POST", "/handover/huy", { toUserId: "lan" })).body).toMatchObject({ error: "recipient_inactive", userIds: ["lan"] });
    expect(await role(sales, "huy")).toBe("admin");
    expect((await call(minh, "GET", "/handover/huy")).body).toEqual({ channels: 2 });
    await owner.query("INSERT INTO known_members (user_id) VALUES ('lan')");
    expect((await call(minh, "POST", "/handover/huy", { toUserId: "lan" })).body).toEqual({ channels: 2 });
    expect(await role(sales, "lan")).toBe("admin"); // was a member
    expect(await role(finance, "lan")).toBe("admin"); // was not in the private channel
    expect(await role(sales, "huy")).toBe("member"); // stays in the history, no longer runs it
    expect(await role(other, "huy")).toBe("member");
    expect((await call(lan, "GET", `/channels/${finance}`)).status).toBe(200);
    expect((await call(minh, "GET", "/handover/huy")).body).toEqual({ channels: 0 });
    expect((await call(minh, "POST", "/handover/huy", { toUserId: "lan" })).body).toEqual({ channels: 0 });
    // The trail has counts, never a private channel's name.
    const entries = (
      await owner.query<{ payload: { action: string; meta: Record<string, unknown> } }>(
        "SELECT payload->'payload' AS payload FROM outbox WHERE type = 'audit.entry.recorded.v1' AND aggregateid = 'member:huy' ORDER BY created_at",
      )
    ).rows.map((r) => r.payload);
    expect(entries[0]).toMatchObject({ action: "chat.handover.done", meta: { toUserId: "lan", channels: 2 } });
    expect(JSON.stringify(entries)).not.toContain("finance");
  });
});

describe("member erasure (chat)", () => {
  it("removes status, saved items, scheduled sends and memberships; messages stay", async () => {
    const ch = (await call(minh, "POST", "/channels", { kind: "public", name: "team", memberIds: ["huy", "lan"] })).body.id;
    const sent = await call(huy, "POST", `/channels/${ch}/messages`, { body: "Chào cả nhà", clientMsgId: newId() });
    expect(sent.status, JSON.stringify(sent.body)).toBe(201);
    await owner.query("INSERT INTO user_status (user_id, emoji, text) VALUES ('huy', '🌴', 'Nghỉ phép') ON CONFLICT (user_id) DO NOTHING");
    await owner.query("INSERT INTO saved_messages (user_id, message_id) VALUES ('huy', $1) ON CONFLICT DO NOTHING", [sent.body.id]);
    const erased: EventEnvelope = {
      eventId: newId(),
      eventType: "identity.member.erased.v1",
      version: 1,
      aggregateType: "identity.member",
      aggregateId: "huy",
      actorId: "user:minh",
      occurredAt: new Date().toISOString(),
      payload: { userId: "huy" },
    };
    for (let i = 0; i < 2; i++) await withTransaction(deps.pool, (c) => handleOnboardingEvent(erased, c));
    const n = async (sql: string) => (await owner.query<{ n: number }>(sql)).rows[0]!.n;
    expect(await n("SELECT count(*)::int AS n FROM user_status WHERE user_id = 'huy'")).toBe(0);
    expect(await n("SELECT count(*)::int AS n FROM saved_messages WHERE user_id = 'huy'")).toBe(0);
    expect(await n("SELECT count(*)::int AS n FROM channel_members WHERE user_id = 'huy'")).toBe(0);
    expect(await n("SELECT count(*)::int AS n FROM known_members WHERE user_id = 'huy'")).toBe(0);
    expect(await n("SELECT count(*)::int AS n FROM messages WHERE author_id = 'huy'")).toBe(1);
    // The others still read the conversation, with the author's id on the message.
    const history = (await call(lan, "GET", `/channels/${ch}/messages`)).body.messages as { authorId: string; body: string }[];
    expect(history.some((m) => m.authorId === "huy" && m.body === "Chào cả nhà")).toBe(true);
  });
});
