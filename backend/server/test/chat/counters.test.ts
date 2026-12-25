import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { migrate, signInternalToken, PRINCIPAL_HEADER } from "@workaio/service-kit";
import { newId, runWithContext, withTransaction, type Principal } from "@workaio/shared";
import { createChatApp, depsFromEnv } from "../../src/modules/chat/app.js";
import { importChannel } from "../../src/modules/chat/imports.js";
import { resetTestDatabase } from "../test-db.js";
import pg from "pg";

// The channel list reads its numbers from stored counters (migration 003_channel_counters.sql). These tests drive
// every way those numbers can change and, after each step, compare what the list answers with a count from scratch.

const SECRET = "dev-internal-secret-change-me-32bytes!";
const OWNER_URL = process.env.OWNER_DATABASE_URL!;
const MIGRATIONS = fileURLToPath(new URL("../../migrations/chat", import.meta.url));
const GRANTS = ["channel.create", "channel.read", "channel.manage", "message.post", "message.read", "message.delete_any"].map((permission) => ({
  permission,
  scope: "WORKSPACE" as const,
}));
const user = (id: string): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants: GRANTS });
// Ids with the characters ids may hold, one a prefix of another: the DM partner is read out of `dm_key`.
const PEOPLE = ["an", "an_2", "binh-x", "chi", "dung"];
const [an, an2, binh, chi, dung] = PEOPLE.map(user) as [Principal, Principal, Principal, Principal, Principal];

let server: { close: () => Promise<void>; url: string };
let owner: pg.Client;

async function call(p: Principal, method: string, path: string, body?: unknown) {
  const res = await fetch(`${server.url}${path}`, {
    method,
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: p, requestId: newId() }, SECRET) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}

/** The list as it was computed before the counters existed: every number counted from the messages and members. */
async function recount(userId: string) {
  const mine = await owner.query(
    `SELECT ch.id, (ch.last_seq - cm.last_read_seq)::int AS unread,
            CASE WHEN ch.last_seq > cm.last_read_seq
                 THEN (SELECT count(*)::int FROM messages m WHERE m.channel_id = ch.id AND m.seq > cm.last_read_seq AND m.mentions @> ARRAY[$1]::text[])
                 ELSE 0 END AS mentions,
            CASE WHEN ch.kind = 'dm' THEN (SELECT user_id FROM channel_members o WHERE o.channel_id = ch.id AND o.user_id <> $1 LIMIT 1) END AS "dmUserId",
            (SELECT count(*)::int FROM channel_members x WHERE x.channel_id = ch.id) AS "memberCount",
            (SELECT m.created_at FROM messages m WHERE m.channel_id = ch.id AND m.thread_root_id IS NULL ORDER BY m.seq DESC LIMIT 1) AS "lastMessageAt"
       FROM channel_members cm JOIN channels ch ON ch.id = cm.channel_id
      WHERE cm.user_id = $1 AND NOT ch.archived ORDER BY ch.id`,
    [userId],
  );
  const browse = await owner.query(
    `SELECT id, (SELECT count(*)::int FROM channel_members x WHERE x.channel_id = ch.id) AS "memberCount",
            (SELECT m.created_at FROM messages m WHERE m.channel_id = ch.id AND m.thread_root_id IS NULL ORDER BY m.seq DESC LIMIT 1) AS "lastMessageAt"
       FROM channels ch WHERE kind = 'public' AND NOT archived
        AND NOT EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = ch.id AND cm.user_id = $1) ORDER BY id`,
    [userId],
  );
  return { mine: mine.rows, browse: browse.rows };
}

type Row = { id: string; unread: number; mentions: number; dmUserId: string | null; memberCount: number; lastMessageAt: string | null };
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1);

/** What the endpoint answers for every person equals the recount. Returns how many rows were compared. */
async function check(step: string): Promise<number> {
  let n = 0;
  for (const id of PEOPLE) {
    const got = (await call(user(id), "GET", "/channels")).body as { channels: Row[]; browsable: Row[] };
    const want = await recount(id);
    const pick = (r: Row) => ({ id: r.id, unread: r.unread, mentions: r.mentions, dmUserId: r.dmUserId ?? null, memberCount: r.memberCount, lastMessageAt: iso(r.lastMessageAt) });
    expect([...got.channels].sort(byId).map(pick), `${step} — ${id}'s channels`).toEqual((want.mine as Row[]).map(pick));
    const pickB = (r: Row) => ({ id: r.id, memberCount: r.memberCount, lastMessageAt: iso(r.lastMessageAt) });
    expect([...got.browsable].sort(byId).map(pickB), `${step} — what ${id} can join`).toEqual((want.browse as Row[]).map(pickB));
    n += got.channels.length + got.browsable.length;
  }
  return n;
}

const post = async (p: Principal, channel: string, body: string, threadRootId?: string) => {
  const r = await call(p, "POST", `/channels/${channel}/messages`, { body, ...(threadRootId ? { threadRootId } : {}) });
  expect(r.status, `post by ${p.id}: ${JSON.stringify(r.body)}`).toBe(201);
  return r.body as { id: string; seq: number };
};
const mentionsOf = async (p: Principal, channel: string) => ((await call(p, "GET", "/channels")).body.channels as Row[]).find((c) => c.id === channel)?.mentions;

beforeAll(async () => {
  await resetTestDatabase();
  await migrate(OWNER_URL, MIGRATIONS, "chat");
  owner = new pg.Client(`${OWNER_URL}?options=-c%20search_path%3Dchat`);
  await owner.connect();
  for (const u of PEOPLE) await owner.query("INSERT INTO known_members (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [u]);
  const { app, listen } = await createChatApp(depsFromEnv());
  server = { url: `http://127.0.0.1:${await listen(0)}`, close: () => app.close() };
});

afterAll(async () => {
  await owner?.end();
  await server?.close();
});

describe("channel list counters", () => {
  let team: string;

  it("follow posts, mentions, threads, edits, deletions, read marks and membership, step by step", { timeout: 120_000 }, async () => {
    team = (await call(an, "POST", "/channels", { kind: "public", name: "team", memberIds: ["binh-x", "chi"] })).body.id;
    await check("channel created");

    const m1 = await post(an, team, "morning");
    await check("a plain message");
    const m2 = await post(an, team, "<@binh-x> can you look?");
    expect(await mentionsOf(binh, team)).toBe(1);
    await check("a mention");
    await post(an, team, "<@binh-x> <@binh-x> <@chi> twice in one message counts once");
    expect(await mentionsOf(binh, team)).toBe(2);
    await check("a doubled mention");
    // Not a member, never notified: nothing to count; and words that only look like a mention.
    await post(an, team, "<@dung> is not here, nor are <@channel> and <@here>");
    await check("mentions of outsiders");
    await post(an, team, "<@an> a note to self");
    expect(await mentionsOf(an, team)).toBe(0);
    await check("a self mention is read by its author");

    const reply = await post(chi, team, "<@binh-x> in the thread too", m2.id);
    expect(await mentionsOf(binh, team)).toBe(3);
    await check("a thread reply that mentions");

    // Edits move mentions between people.
    const m3 = await post(an, team, "who can take this?");
    expect((await call(an, "PATCH", `/messages/${m3.id}`, { body: "<@chi> <@binh-x> can one of you take this?" })).status).toBe(200);
    expect(await mentionsOf(binh, team)).toBe(4);
    await check("an edit adds mentions");
    await call(an, "PATCH", `/messages/${m3.id}`, { body: "<@chi> can you take this?" });
    expect(await mentionsOf(binh, team)).toBe(3);
    await check("an edit removes one mention");
    await call(an, "PATCH", `/messages/${m3.id}`, { body: "<@chi> can you take this? (edited again, same people)" });
    await check("an edit that keeps the mentions");
    await call(an, "PATCH", `/messages/${m3.id}`, { body: "never mind" });
    await check("an edit removes every mention");

    // Soft deletion keeps the message in the sequence and in the count, as before.
    expect((await call(chi, "DELETE", `/messages/${reply.id}`)).status).toBe(204);
    await check("a mentioning reply deleted");
    await call(an, "DELETE", `/messages/${m1.id}`);
    await check("a plain message deleted");

    // Reading to a point in the middle leaves what comes after it (the doubled mention and the deleted reply).
    await call(binh, "POST", `/channels/${team}/read`, { seq: m2.seq });
    expect(await mentionsOf(binh, team)).toBe(2);
    await check("read to the middle");
    await call(binh, "POST", `/channels/${team}/read`, { seq: 1 });
    await check("a stale read mark does not move back");
    await call(binh, "POST", `/channels/${team}/unread`, { seq: m2.seq });
    expect(await mentionsOf(binh, team)).toBe(3);
    await check("marked unread from a mention");
    await call(binh, "POST", `/channels/${team}/unread`, { seq: 1 });
    await check("marked unread from the start");
    await call(binh, "POST", `/channels/${team}/read`, { seq: 10_000 });
    expect(await mentionsOf(binh, team)).toBe(0);
    await check("read past the end");
    await post(an, team, "<@binh-x> one more");
    await post(binh, team, "on it"); // posting reads the channel
    expect(await mentionsOf(binh, team)).toBe(0);
    await check("posting marks the channel read");

    // Leaving, being mentioned while away, and coming back.
    await post(an, team, "<@chi> before you go");
    expect((await call(chi, "DELETE", `/channels/${team}/members/chi`)).status).toBe(204);
    await check("left");
    await post(an, team, "<@chi> are you still around?");
    await check("mentioned while away");
    expect((await call(chi, "POST", `/channels/${team}/join`)).status).toBe(204);
    expect(await mentionsOf(chi, team)).toBe(0);
    await check("joined again (starts read)");
    await call(chi, "DELETE", `/channels/${team}/members/chi`);
    expect((await call(an, "POST", `/channels/${team}/members`, { userIds: ["chi", "dung", "an"] })).status).toBe(204);
    // Added by someone else: the whole history is unread, with every mention in it (the edit above left none of
    // chi's first ones, then two more came).
    expect(await mentionsOf(chi, team)).toBe(3);
    expect(await mentionsOf(dung, team)).toBe(1);
    await check("added back by an admin");
    await call(an, "DELETE", `/channels/${team}/members/dung`);
    await check("removed by an admin");

    // Preferences do not touch the numbers.
    await call(chi, "PUT", `/channels/${team}/prefs`, { muteFor: "1h", starred: true, notify: "none" });
    await check("muted and starred");

    // Other kinds of conversation.
    const dm = (await call(an, "POST", "/dms", { userId: "an_2" })).body.id;
    const dm2 = (await call(binh, "POST", "/dms", { userId: "an" })).body.id;
    await post(an, dm, "<@an_2> hello");
    await post(binh, dm2, "hi <@an>");
    await check("direct messages");
    const group = (await call(an, "POST", "/channels", { kind: "group", displayName: "Lunch", memberIds: ["an_2", "binh-x"] })).body.id;
    const g1 = await post(an2, group, "<@an> <@binh-x> noon?");
    await check("a group");
    const priv = (await call(an, "POST", "/channels", { kind: "private", name: "board", memberIds: ["chi"] })).body.id;
    await post(chi, priv, "<@an> numbers are in");
    await check("a private channel");

    // A forward keeps the words but mentions nobody again.
    expect((await call(an, "POST", `/messages/${g1.id}/forward`, { channelId: team, note: "fyi <@chi>" })).status).toBe(201);
    await check("a forward with a note");

    await call(binh, "POST", "/read-all");
    expect(await mentionsOf(binh, group)).toBe(0);
    await check("read all");

    // Archived channels leave the list; the numbers are still right when they come back.
    await post(an, team, "<@binh-x> last one before archiving");
    await call(an, "PATCH", `/channels/${team}`, { archived: true });
    await check("archived");
    await call(an, "PATCH", `/channels/${team}`, { archived: false });
    expect(await mentionsOf(binh, team)).toBe(1);
    await check("restored");
  });

  it("follow writers that do not go through the API: an import, a hard delete, a backdated message, a deleted channel", async () => {
    const day = (d: number) => new Date(Date.UTC(2024, 0, d, 9)).toISOString();
    const pool = depsFromEnv().pool;
    const imported = await runWithContext({ actorId: an.id, requestId: newId() }, () =>
      withTransaction(pool, (c) =>
        importChannel(c, an, {
          name: "old-tool",
          topic: "",
          source: "slack",
          messages: [
            { key: "1", threadKey: null, userId: "binh-x", authorName: "Binh", text: "first", at: day(1) },
            { key: "2", threadKey: "1", userId: null, authorName: "Gone", text: "a reply", at: day(3) },
            { key: "3", threadKey: null, userId: null, authorName: "Gone", text: "second", at: day(2) },
          ] as never,
        }),
      ),
    );
    await pool.end();
    await check("a history import");
    const row = (await owner.query("SELECT last_message_at, member_count FROM channels WHERE id = $1", [imported.channelId])).rows[0];
    expect(iso(row.last_message_at)).toBe(day(2));

    // Scripts (the live demo's seed) write straight to the tables.
    const ids = (await owner.query<{ id: string; seq: string }>("SELECT id, seq FROM messages WHERE channel_id = $1 ORDER BY seq", [team])).rows;
    await owner.query("UPDATE messages SET created_at = created_at - interval '3 days' WHERE channel_id = $1", [team]);
    await check("messages backdated");
    await owner.query("UPDATE channel_members SET last_read_seq = 0 WHERE channel_id = $1", [team]);
    await check("everything unread again");
    await owner.query("DELETE FROM messages WHERE id = $1", [ids.at(-1)!.id]);
    await check("the last message hard-deleted");
    await owner.query("DELETE FROM messages WHERE channel_id = $1 AND mentions <> '{}' AND seq < 8", [team]);
    await check("mentioning messages hard-deleted");
    await owner.query("INSERT INTO channel_members (channel_id, user_id) SELECT id, 'dung' FROM channels WHERE kind IN ('public', 'private') ON CONFLICT DO NOTHING");
    await check("one statement adds a person to many channels");
    await owner.query("DELETE FROM channel_members WHERE user_id = 'dung'");
    await check("one statement removes them");
    await owner.query("DELETE FROM channels WHERE id = $1", [imported.channelId]);
    await check("a channel deleted with its messages and members");
  });

  it("stay exact through a long random run", { timeout: 300_000 }, async () => {
    // A fixed seed: the same 250 steps every run, so a failure can be replayed.
    let s = 20261224;
    const rnd = (n: number) => ((s = (s * 1103515245 + 12345) & 0x7fffffff), s % n);
    const any = <T>(xs: T[]) => xs[rnd(xs.length)]!;
    const chans = [
      (await call(an, "POST", "/channels", { kind: "public", name: "rand-a", memberIds: ["an_2", "binh-x", "chi"] })).body.id as string,
      (await call(an, "POST", "/channels", { kind: "private", name: "rand-b", memberIds: ["binh-x"] })).body.id as string,
      (await call(an, "POST", "/channels", { kind: "group", displayName: "Rand", memberIds: ["an_2", "chi", "dung"] })).body.id as string,
    ];
    const sent: Record<string, { id: string; seq: number; root: boolean }[]> = Object.fromEntries(chans.map((c) => [c, []]));
    const text = () => {
      const who = PEOPLE.filter(() => rnd(3) === 0);
      return `msg ${rnd(1000)} ${who.map((w) => `<@${w}>`).join(" ")}`.trim();
    };
    let compared = 0;
    for (let i = 0; i < 250; i++) {
      const ch = any(chans);
      const p = user(any(PEOPLE));
      const msgs = sent[ch]!;
      const op = rnd(12);
      let what = "";
      if (op <= 3 || !msgs.length) {
        const roots = msgs.filter((m) => m.root);
        const root = roots.length && rnd(3) === 0 ? any(roots).id : undefined;
        const r = await call(p, "POST", `/channels/${ch}/messages`, { body: text(), ...(root ? { threadRootId: root } : {}) });
        if (r.status === 201) msgs.push({ id: r.body.id, seq: r.body.seq, root: !root });
        what = `post${root ? " (reply)" : ""} → ${r.status}`;
      } else if (op === 4) what = `edit → ${(await call(p, "PATCH", `/messages/${any(msgs).id}`, { body: text() })).status}`;
      else if (op === 5) what = `delete → ${(await call(p, "DELETE", `/messages/${any(msgs).id}`)).status}`;
      else if (op === 6 || op === 7) what = `read → ${(await call(p, "POST", `/channels/${ch}/read`, { seq: any(msgs).seq })).status}`;
      else if (op === 8) what = `unread → ${(await call(p, "POST", `/channels/${ch}/unread`, { seq: any(msgs).seq })).status}`;
      else if (op === 9) what = `leave → ${(await call(p, "DELETE", `/channels/${ch}/members/${p.id}`)).status}`;
      else if (op === 10) what = `add → ${(await call(an, "POST", `/channels/${ch}/members`, { userIds: [p.id] })).status}`;
      else what = rnd(2) ? `join → ${(await call(p, "POST", `/channels/${ch}/join`)).status}` : `read all → ${(await call(p, "POST", "/read-all")).status}`;
      compared += await check(`step ${i}: ${p.id} ${what}`);
    }
    expect(compared).toBeGreaterThan(2000);
  });

  it("stay exact when people post, mention, read, leave and join at the same moment", { timeout: 120_000 }, async () => {
    const ch = (await call(an, "POST", "/channels", { kind: "public", name: "busy", memberIds: ["an_2", "binh-x", "chi", "dung"] })).body.id as string;
    const all = PEOPLE.map((p) => `<@${p}>`).join(" ");
    for (let round = 0; round < 12; round++) {
      const seq = Number((await owner.query("SELECT last_seq FROM channels WHERE id = $1", [ch])).rows[0].last_seq);
      const results = await Promise.all([
        ...PEOPLE.map((p) => call(user(p), "POST", `/channels/${ch}/messages`, { body: `${all} round ${round}` })),
        ...PEOPLE.map((p, i) => call(user(p), "POST", `/channels/${ch}/${(i + round) % 2 ? "read" : "unread"}`, { seq: Math.max(1, seq - i) })),
        call(chi, "DELETE", `/channels/${ch}/members/chi`),
        call(an, "POST", `/channels/${ch}/members`, { userIds: ["chi", "dung"] }),
        call(dung, "DELETE", `/channels/${ch}/members/dung`),
        call(dung, "POST", `/channels/${ch}/join`),
      ]);
      // Nothing may fail for a reason of the server's own (a deadlock would be a 500).
      expect(results.filter((r) => r.status >= 500).map((r) => r.body)).toEqual([]);
      await check(`round ${round}`);
    }
  });

  it("the migration's backfill gives the same numbers from nothing", async () => {
    const before = await owner.query("SELECT channel_id, user_id, unread_mentions FROM channel_members ORDER BY 1, 2");
    const beforeCh = await owner.query("SELECT id, member_count, last_message_at FROM channels ORDER BY 1");
    expect(before.rows.some((r) => r.unread_mentions > 0)).toBe(true);
    await owner.query("UPDATE channel_members SET unread_mentions = 77");
    await owner.query("UPDATE channels SET member_count = 77, last_message_at = NULL");
    const sql = await readFile(`${MIGRATIONS}/003_channel_counters.sql`, "utf8");
    const backfill = sql.slice(sql.indexOf("-- ── Backfill"), sql.indexOf("-- ── Messages →"));
    expect(backfill).toContain("UPDATE channel_members");
    // As the migration finds a database from before it: no counter set.
    await owner.query("UPDATE channel_members SET unread_mentions = 0");
    await owner.query(backfill);
    expect((await owner.query("SELECT channel_id, user_id, unread_mentions FROM channel_members ORDER BY 1, 2")).rows).toEqual(before.rows);
    expect((await owner.query("SELECT id, member_count, last_message_at FROM channels ORDER BY 1")).rows).toEqual(beforeCh.rows);
    await check("after the backfill");
  });

  it("refuses someone without channel.read", async () => {
    const guest: Principal = { type: "user", id: "guest", teamIds: [], departmentId: null, grants: [] };
    expect((await call(guest, "GET", "/channels")).status).toBe(403);
  });
});
