import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { migrate, signInternalToken, PRINCIPAL_HEADER } from "@workaio/service-kit";
import { newId, type Principal } from "@workaio/shared";
import { createChatApp, depsFromEnv } from "../../src/modules/chat/app.js";
import { resetTestDatabase } from "../test-db.js";
import pg from "pg";

// The lists that used to stop at a fixed number of rows (thread replies, saved, mentions, threads) are read a page
// at a time. Each test walks every page and checks that the pages together are the whole list, once, in order.

const SECRET = "dev-internal-secret-change-me-32bytes!";
const OWNER_URL = process.env.OWNER_DATABASE_URL!;
const GRANTS = ["channel.create", "channel.read", "message.post", "message.read"].map((permission) => ({ permission, scope: "WORKSPACE" as const }));
const user = (id: string, grants = GRANTS): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants });
const mai = user("mai");
const nam = user("nam");
const outsider = user("oanh");

let server: { close: () => Promise<void>; url: string };
let owner: pg.Client;
let room: string;
let hidden: string;

async function call(p: Principal, method: string, path: string, body?: unknown) {
  const res = await fetch(`${server.url}${path}`, {
    method,
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: p, requestId: newId() }, SECRET) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}
const post = async (p: Principal, channel: string, body: string, threadRootId?: string) =>
  (await call(p, "POST", `/channels/${channel}/messages`, { body, ...(threadRootId ? { threadRootId } : {}) })).body as { id: string; seq: number };

/** Every page of a list, following `nextCursor` until it is null. */
async function walk<T>(p: Principal, path: string, key: string, limit: number): Promise<{ pages: T[][]; all: T[] }> {
  const pages: T[][] = [];
  let cursor: string | null = null;
  do {
    const sep = path.includes("?") ? "&" : "?";
    const r = await call(p, "GET", `${path}${sep}limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    expect(r.status).toBe(200);
    pages.push(r.body[key] as T[]);
    cursor = r.body.nextCursor as string | null;
    expect(pages.length).toBeLessThan(100);
  } while (cursor);
  return { pages, all: pages.flat() };
}

beforeAll(async () => {
  await resetTestDatabase();
  await migrate(OWNER_URL, fileURLToPath(new URL("../../migrations/chat", import.meta.url)), "chat");
  owner = new pg.Client(`${OWNER_URL}?options=-c%20search_path%3Dchat`);
  await owner.connect();
  for (const u of ["mai", "nam", "oanh"]) await owner.query("INSERT INTO known_members (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [u]);
  const { app, listen } = await createChatApp(depsFromEnv());
  server = { url: `http://127.0.0.1:${await listen(0)}`, close: () => app.close() };
  room = (await call(mai, "POST", "/channels", { kind: "public", name: "paging", memberIds: ["nam"] })).body.id;
  hidden = (await call(nam, "POST", "/channels", { kind: "private", name: "paging-private", memberIds: [] })).body.id;
});

afterAll(async () => {
  await owner?.end();
  await server?.close();
});

describe("paged chat lists", () => {
  it("thread replies: the newest page first, earlier pages by cursor, the forward read unchanged", { timeout: 60_000 }, async () => {
    const root = await post(mai, room, "a long thread");
    const sent: string[] = [];
    for (let i = 1; i <= 23; i++) sent.push((await post(i % 2 ? nam : mai, room, `reply ${i}`, root.id)).id);

    const first = (await call(mai, "GET", `/messages/${root.id}/thread?latest=1&limit=10`)).body;
    expect(first.root.id).toBe(root.id);
    expect(first.root.replyCount).toBe(23);
    expect(first.replies.map((r: { id: string }) => r.id)).toEqual(sent.slice(13));
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = (await call(mai, "GET", `/messages/${root.id}/thread?limit=10&cursor=${first.nextCursor}`)).body;
    expect(second.replies.map((r: { id: string }) => r.id)).toEqual(sent.slice(3, 13));
    const third = (await call(mai, "GET", `/messages/${root.id}/thread?limit=10&cursor=${second.nextCursor}`)).body;
    expect(third.replies.map((r: { id: string }) => r.id)).toEqual(sent.slice(0, 3));
    expect(third.nextCursor).toBeNull();

    // A page that ends exactly at the first reply says so.
    const exact = (await call(mai, "GET", `/messages/${root.id}/thread?latest=1&limit=23`)).body;
    expect(exact.replies).toHaveLength(23);
    expect(exact.nextCursor).toBeNull();

    // Tools and gap recovery read forward: everything, oldest first, or what came after a seq.
    const plain = (await call(mai, "GET", `/messages/${root.id}/thread`)).body;
    expect(plain.replies.map((r: { id: string }) => r.id)).toEqual(sent);
    expect(plain.nextCursor).toBeNull();
    expect(plain.links).toEqual([]);
    const after = (await call(mai, "GET", `/messages/${root.id}/thread?after=${plain.replies[20].seq}`)).body;
    expect(after.replies.map((r: { id: string }) => r.id)).toEqual(sent.slice(21));

    expect((await call(mai, "GET", `/messages/${root.id}/thread?cursor=nonsense`)).status).toBe(400);
    expect((await call(mai, "GET", `/messages/${root.id}/thread?cursor=${Buffer.from('["x"]').toString("base64url")}`)).status).toBe(400);
    // A thread in a private channel stays closed to people outside it, whatever the paging.
    const secret = await post(nam, hidden, "private thread");
    await post(nam, hidden, "private reply", secret.id);
    expect((await call(mai, "GET", `/messages/${secret.id}/thread?latest=1&limit=10`)).status).toBe(403);
    expect((await call(user("nobody", []), "GET", `/messages/${root.id}/thread?latest=1`)).status).toBe(403);
  });

  it("mentions: every mention once, newest first, across pages", { timeout: 60_000 }, async () => {
    const sent: string[] = [];
    for (let i = 1; i <= 12; i++) sent.push((await post(mai, room, `<@nam> mention ${i}`)).id);
    // Posted in one statement's time: the cursor still tells them apart (by id).
    await owner.query("UPDATE messages SET created_at = '2024-05-01T10:00:00.123456Z' WHERE id = ANY($1)", [sent.slice(0, 6)]);
    await owner.query("UPDATE messages SET created_at = '2024-05-01T10:00:00.123457Z' WHERE id = ANY($1)", [sent.slice(6, 8)]);
    await post(nam, hidden, "<@nam> a note to self in private");
    await post(nam, hidden, "<@mai> not a member, never listed for her");
    const deleted = await post(mai, room, "<@nam> deleted");
    await call(mai, "DELETE", `/messages/${deleted.id}`);

    const want = (
      await owner.query<{ id: string }>(
        `SELECT m.id FROM messages m WHERE m.mentions @> ARRAY['nam'] AND m.deleted_at IS NULL
            AND EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = m.channel_id AND cm.user_id = 'nam') ORDER BY m.created_at DESC, m.id DESC`,
      )
    ).rows.map((r) => r.id);
    expect(want).toHaveLength(13);
    const { pages, all } = await walk<{ id: string; channel: { id: string } | null }>(nam, "/mentions", "messages", 5);
    expect(pages.map((p) => p.length)).toEqual([5, 5, 3]);
    expect(all.map((m) => m.id)).toEqual(want);
    expect(all.every((m) => m.channel?.id)).toBe(true);
    // The default page holds them all here; hers holds none of the private one.
    expect((await call(nam, "GET", "/mentions")).body.messages).toHaveLength(13);
    expect((await call(mai, "GET", "/mentions")).body).toEqual({ messages: [], nextCursor: null });
    expect((await call(nam, "GET", "/mentions?cursor=%7B%7D")).status).toBe(400);
    expect((await call(nam, "GET", `/mentions?cursor=${Buffer.from('["not a date","x"]').toString("base64url")}`)).status).toBe(400);
    expect((await call(user("nobody", []), "GET", "/mentions")).status).toBe(403);
  });

  it("saved: most recently saved first, across pages, without what was left behind", { timeout: 60_000 }, async () => {
    const ids: string[] = [];
    for (let i = 1; i <= 11; i++) ids.push((await post(mai, room, `worth keeping ${i}`)).id);
    // Saved in another order than written, three of them in the same instant.
    const order = [4, 0, 9, 2, 7, 1, 10, 5, 3, 8, 6].map((i) => ids[i]!);
    for (const id of order) expect((await call(nam, "POST", `/messages/${id}/save`)).status).toBe(204);
    await owner.query("UPDATE saved_messages SET saved_at = '2024-06-01T08:00:00.000001Z' WHERE user_id = 'nam' AND message_id = ANY($1)", [order.slice(0, 3)]);
    const priv = await post(nam, hidden, "saved in private");
    await call(nam, "POST", `/messages/${priv.id}/save`);

    const want = (await owner.query<{ id: string }>("SELECT message_id AS id FROM saved_messages WHERE user_id = 'nam' ORDER BY saved_at DESC, message_id DESC")).rows.map(
      (r) => r.id,
    );
    expect(want).toHaveLength(12);
    expect(want[0]).toBe(priv.id);
    const { pages, all } = await walk<{ id: string; saved: boolean }>(nam, "/saved", "messages", 5);
    expect(pages.map((p) => p.length)).toEqual([5, 5, 2]);
    expect(all.map((m) => m.id)).toEqual(want);
    expect(all.every((m) => m.saved)).toBe(true);

    // Unsaving between two pages neither repeats nor skips what is left.
    const one = (await call(nam, "GET", "/saved?limit=5")).body;
    await call(nam, "DELETE", `/messages/${want[1]}/save`);
    const rest = (await call(nam, "GET", `/saved?limit=100&cursor=${one.nextCursor}`)).body;
    expect(rest.messages.map((m: { id: string }) => m.id)).toEqual(want.slice(5));
    expect(rest.nextCursor).toBeNull();

    // Out of the channel, its saved messages are not shown; another person's list is their own.
    await owner.query("DELETE FROM channel_members WHERE channel_id = $1 AND user_id = 'nam'", [room]);
    expect((await call(nam, "GET", "/saved")).body.messages.map((m: { id: string }) => m.id)).toEqual([priv.id]);
    await owner.query("INSERT INTO channel_members (channel_id, user_id) VALUES ($1, 'nam')", [room]);
    expect((await call(mai, "GET", "/saved")).body).toEqual({ messages: [], nextCursor: null });
    expect((await call(nam, "GET", "/saved?cursor=abc")).status).toBe(400);
  });

  it("threads: the ones I am in, latest reply first, across pages", { timeout: 60_000 }, async () => {
    const before = (await call(outsider, "GET", "/threads")).body;
    expect(before).toEqual({ threads: [], nextCursor: null });
    const roots: string[] = [];
    for (let i = 1; i <= 9; i++) {
      const r = await post(i % 2 ? mai : nam, room, `topic ${i}`);
      await post(nam, room, `nam on ${i}`, r.id);
      if (i % 3 === 0) await post(mai, room, `mai on ${i}`, r.id);
      roots.push(r.id);
    }
    // Four threads whose last reply came in the same microsecond.
    await owner.query("UPDATE messages SET last_reply_at = '2024-07-01T09:00:00.5Z' WHERE id = ANY($1)", [roots.slice(2, 6)]);
    const want = (
      await owner.query<{ id: string }>(
        `SELECT m.id FROM messages m WHERE m.reply_count > 0 AND m.deleted_at IS NULL
            AND (m.author_id = 'nam' OR EXISTS (SELECT 1 FROM messages r WHERE r.thread_root_id = m.id AND r.author_id = 'nam'))
            AND EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = m.channel_id AND cm.user_id = 'nam')
          ORDER BY m.last_reply_at DESC NULLS LAST, m.id DESC`,
      )
    ).rows.map((r) => r.id);
    expect(want.length).toBeGreaterThanOrEqual(11); // these nine, the long thread and the private one
    type T = { root: { id: string }; channel: { id: string } | null; lastReply: { body: string } | null; participants: string[] };
    const { pages, all } = await walk<T>(nam, "/threads", "threads", 4);
    expect(pages.length).toBeGreaterThanOrEqual(3);
    expect(all.map((t) => t.root.id)).toEqual(want);
    const ninth = all.find((t) => t.root.id === roots[8])!;
    expect(ninth.lastReply?.body).toBe("mai on 9");
    expect([...ninth.participants].sort()).toEqual(["mai", "nam"]);
    // Mai is in none of nam's private threads.
    const hers = await walk<T>(mai, "/threads", "threads", 4);
    expect(hers.all.every((t) => t.channel?.id === room)).toBe(true);
    expect(new Set(hers.all.map((t) => t.root.id)).size).toBe(hers.all.length);
    expect((await call(nam, "GET", "/threads?cursor=zzz")).status).toBe(400);
    expect((await call(user("nobody", []), "GET", "/threads")).status).toBe(403);
  });

  it("limits stay within bounds", async () => {
    expect((await call(nam, "GET", "/mentions?limit=100000")).status).toBe(200);
    expect((await call(nam, "GET", "/mentions?limit=1")).body.messages).toHaveLength(1);
    expect((await call(nam, "GET", "/saved?limit=0")).status).toBe(200);
    expect((await call(nam, "GET", "/threads?limit=abc")).status).toBe(200);
  });

  it("channels to join and archived ones: every channel once by name, searched over all of them", { timeout: 60_000 }, async () => {
    const names = Array.from({ length: 13 }, (_, i) => `Open-${String(i).padStart(2, "0")}`);
    const made: string[] = [];
    for (const name of names) made.push((await call(nam, "POST", "/channels", { kind: "public", name, memberIds: [] })).body.id);
    await call(nam, "PATCH", `/channels/${made[12]}`, { topic: "quarterly numbers" });
    type Row = { id: string; name: string };
    const { pages, all } = await walk<Row>(mai, "/channels/browse", "channels", 5);
    expect(pages.map((p) => p.length)).toEqual([5, 5, 3]);
    expect(all.map((c) => c.name)).toEqual(names);
    expect((await call(mai, "GET", "/channels/browse?limit=5")).body.total).toBe(13);
    // The channel list carries the first page and says whether more follow.
    const list = (await call(mai, "GET", "/channels")).body;
    expect(list.browsable.map((c: Row) => c.name)).toEqual(names);
    expect(list).toMatchObject({ browsableNextCursor: null, browsableTotal: 13, archived: [], archivedNextCursor: null, archivedTotal: 0 });
    // A search reads every channel, not the page on screen: by name, and by topic.
    expect((await call(mai, "GET", "/channels/browse?q=open-1&limit=2")).body).toMatchObject({ total: 3, channels: [{ name: "Open-10" }, { name: "Open-11" }] });
    expect((await call(mai, "GET", "/channels/browse?q=quarterly")).body.channels.map((c: Row) => c.name)).toEqual(["Open-12"]);
    expect((await call(mai, "GET", `/channels/browse?q=${encodeURIComponent("%")}`)).body.channels).toEqual([]);
    // Her own channels and private ones never show; someone who joined one no longer sees it.
    expect(all.some((c) => c.id === room || c.id === hidden)).toBe(false);
    await call(mai, "POST", `/channels/${made[0]}/join`);
    expect((await call(mai, "GET", "/channels/browse")).body.channels.map((c: Row) => c.name)).toEqual(names.slice(1));
    // Archived: public ones for everyone, private ones only for who was in them.
    for (const id of made.slice(1, 8)) expect((await call(nam, "PATCH", `/channels/${id}`, { archived: true })).status).toBe(200);
    expect((await call(nam, "PATCH", `/channels/${hidden}`, { archived: true })).status).toBe(200);
    const old = await walk<Row>(mai, "/channels/browse?archived=1", "channels", 3);
    expect(old.pages.map((p) => p.length)).toEqual([3, 3, 1]);
    expect(old.all.map((c) => c.name)).toEqual(names.slice(1, 8));
    expect((await walk<Row>(nam, "/channels/browse?archived=1", "channels", 3)).all.map((c) => c.name)).toEqual([...names.slice(1, 8), "paging-private"]);
    expect((await call(mai, "GET", "/channels")).body).toMatchObject({ archivedTotal: 7, browsableTotal: 5 });
    await call(nam, "PATCH", `/channels/${hidden}`, { archived: false });
    expect((await call(mai, "GET", "/channels/browse?cursor=nonsense")).status).toBe(400);
    expect((await call(user("nobody", []), "GET", "/channels/browse")).status).toBe(403);
  });

  it("a channel's files and my scheduled messages: a page at a time, to the end", { timeout: 60_000 }, async () => {
    const msg = await post(mai, room, "with files");
    const ids = Array.from({ length: 7 }, () => newId());
    for (const [i, id] of ids.entries())
      await owner.query(
        `INSERT INTO chat_files (id, channel_id, owner_id, object_key, name, content_type, size, status, message_id, created_at)
         VALUES ($1,$2,'mai',$3,$4,'text/plain',10,'active',$5,$6)`,
        [id, room, `k/${id}`, `file-${i}.txt`, msg.id, i < 3 ? "2024-05-01T10:00:00.123456Z" : `2024-05-0${i}T10:00:00Z`],
      );
    const files = await walk<{ fileId: string; name: string }>(nam, `/channels/${room}/files`, "files", 3);
    expect(files.pages.map((p) => p.length)).toEqual([3, 3, 1]);
    expect(new Set(files.all.map((f) => f.fileId))).toEqual(new Set(ids));
    expect(files.all.slice(0, 4).map((f) => f.name)).toEqual(["file-6.txt", "file-5.txt", "file-4.txt", "file-3.txt"]);
    expect(files.all[0]).not.toHaveProperty("k");
    expect((await call(nam, "GET", `/channels/${room}/files`)).body).toMatchObject({ nextCursor: null });
    expect((await call(nam, "GET", `/channels/${room}/files?cursor=nonsense`)).status).toBe(400);
    expect((await call(mai, "GET", `/channels/${hidden}/files`)).status).toBe(403);

    const at = (d: number) => new Date(Date.now() + d * 86400_000).toISOString();
    for (let i = 1; i <= 7; i++) expect((await call(mai, "POST", `/channels/${room}/scheduled`, { body: `later ${i}`, at: at(i) })).status).toBeLessThan(300);
    await call(nam, "POST", `/channels/${room}/scheduled`, { body: "nam's own", at: at(1) });
    const waiting = await walk<{ body: string }>(mai, `/scheduled?channelId=${room}`, "scheduled", 3);
    expect(waiting.pages.map((p) => p.length)).toEqual([3, 3, 1]);
    expect(waiting.all.map((x) => x.body)).toEqual([1, 2, 3, 4, 5, 6, 7].map((i) => `later ${i}`));
    expect((await call(mai, "GET", "/scheduled")).body).toMatchObject({ nextCursor: null });
    expect((await call(mai, "GET", "/scheduled?cursor=nonsense")).status).toBe(400);
  });
});
