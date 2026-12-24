import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { EventEnvelope } from "@workaio/contracts";
import { migrate } from "@workaio/service-kit";
import { newId, runWithContext, withTransaction } from "@workaio/shared";
import { project } from "../../src/modules/home/projector.js";

/**
 * Whiteboard comments in the inbox (projector.ts): the board's owner and the thread's people get one unread line per
 * board for a burst of comments, people @mentioned an action item of their own, the author nothing; a deleted
 * comment takes its mention back.
 */
let pool: pg.Pool;
const boardId = newId();
const threadId = newId();
const commented = (authorId: string, commentId: string, notify: string[], mentions: string[] = []): EventEnvelope => ({
  eventId: newId(),
  eventType: "work.whiteboard.commented.v1",
  version: 1,
  aggregateType: "work.whiteboard",
  aggregateId: boardId,
  actorId: `user:${authorId}`,
  occurredAt: new Date().toISOString(),
  payload: { whiteboardId: boardId, commentId, threadId, code: "W-007", title: "Quy trình bán hàng", authorId, notify, mentions },
});
const run = (ev: EventEnvelope) => runWithContext({ actorId: "test", requestId: newId() }, () => withTransaction(pool, (c) => project(ev, c)));
const inbox = async (userId: string) =>
  (
    await pool.query<{ kind: string; grp: string; title: string; url: string; ref_id: string }>(
      "SELECT kind, grp, title, url, ref_id FROM notifications WHERE user_id = $1 ORDER BY created_at, id",
      [userId],
    )
  ).rows;

beforeAll(async () => {
  await migrate(
    process.env.MIGRATE_DATABASE_URL ?? `postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`,
    fileURLToPath(new URL("../../migrations/home", import.meta.url)),
    "home",
  );
  pool = new pg.Pool({
    connectionString: process.env.HOME_DATABASE_URL ?? `postgres://workspace_home:app_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`,
    max: 4,
  });
  // The readers' language, said outright: without one a person gets the default, and the titles below are English.
  for (const u of ["minh", "lan", "huy"]) await pool.query("INSERT INTO user_prefs (user_id, locale) VALUES ($1, 'en') ON CONFLICT (user_id) DO UPDATE SET locale = 'en'", [u]);
});
afterAll(async () => {
  await pool?.end();
});

describe("whiteboard comments in the inbox", () => {
  it("notifies the board's people once per burst, the mentioned as an action, never the author", async () => {
    const url = `/app/work/whiteboards/${boardId}?comment=${threadId}`;
    const first = newId();
    await run(commented("huy", first, ["minh", "huy"], ["lan"]));
    expect(await inbox("minh")).toEqual([{ kind: "whiteboard.commented", grp: "update", title: "New comment on the whiteboard Quy trình bán hàng", url, ref_id: boardId }]);
    expect(await inbox("lan")).toEqual([{ kind: "whiteboard.mention", grp: "action", title: "You were mentioned on the whiteboard W-007", url, ref_id: first }]);
    expect(await inbox("huy")).toEqual([]);

    // A second comment within ten minutes adds no second unread line; someone both notified and mentioned gets the mention only.
    const second = newId();
    await run(commented("huy", second, ["minh", "lan"], ["lan"]));
    expect(await inbox("minh")).toHaveLength(1);
    expect((await inbox("lan")).map((n) => n.kind)).toEqual(["whiteboard.mention", "whiteboard.mention"]);

    // Deleting a comment takes back the mention it raised (and only that one).
    await run({
      eventId: newId(),
      eventType: "work.whiteboard.comment_changed.v1",
      version: 1,
      aggregateType: "work.whiteboard",
      aggregateId: boardId,
      actorId: "user:huy",
      occurredAt: new Date().toISOString(),
      payload: { whiteboardId: boardId, commentId: first, change: "deleted" },
    });
    expect((await inbox("lan")).map((n) => n.ref_id)).toEqual([second]);
    expect(await inbox("minh")).toHaveLength(1);
  });

  it("tells the people an edit newly mentions, and nobody else", async () => {
    const url = `/app/work/whiteboards/${boardId}?comment=${threadId}`;
    const edited = newId();
    const before = { minh: (await inbox("minh")).length, lan: (await inbox("lan")).length };
    const change = (payload: Record<string, unknown>): EventEnvelope => ({
      eventId: newId(),
      eventType: "work.whiteboard.comment_changed.v1",
      version: 1,
      aggregateType: "work.whiteboard",
      aggregateId: boardId,
      actorId: "user:huy",
      occurredAt: new Date().toISOString(),
      payload: { whiteboardId: boardId, commentId: edited, ...payload },
    });
    // Huy rewrites his comment and brings Minh in (and names himself, which tells nobody).
    await run(change({ change: "edited", threadId, code: "W-007", authorId: "huy", mentions: ["minh", "huy"] }));
    expect((await inbox("minh")).slice(before.minh)).toEqual([
      { kind: "whiteboard.mention", grp: "action", title: "You were mentioned on the whiteboard W-007", url, ref_id: edited },
    ]);
    expect(await inbox("lan")).toHaveLength(before.lan);
    expect(await inbox("huy")).toEqual([]);
    // An edit that mentions nobody new, and a resolve, raise nothing.
    await run(change({ change: "edited", threadId, code: "W-007", authorId: "huy", mentions: [] }));
    await run(change({ change: "resolved" }));
    expect(await inbox("minh")).toHaveLength(before.minh + 1);
    // Deleted afterwards: the mention the edit raised goes with it.
    await run(change({ change: "deleted" }));
    expect(await inbox("minh")).toHaveLength(before.minh);
  });
});
