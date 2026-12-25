import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { EventEnvelope } from "@workaio/contracts";
import { migrate } from "@workaio/service-kit";
import { newId, runWithContext, withTransaction } from "@workaio/shared";
import { project } from "../../src/modules/home/projector.js";

/**
 * A workflow run the data safety net stopped (work.run.finished.v1 with `blocked`, projector.ts): nobody was
 * watching the pipeline, so the person who started it and the task's assignee each get a "needs action" notice
 * saying which step, which rule and what kind of data, with the run to open. The notice is over once the run ends
 * again. A run that failed for any other reason sends the same two a plain update.
 */
let pool: pg.Pool;
const runId = newId();
const finished = (extra: Record<string, unknown>): EventEnvelope => ({
  eventId: newId(),
  eventType: "work.run.finished.v1",
  version: 1,
  aggregateType: "work.run",
  aggregateId: runId,
  actorId: "user:minh",
  occurredAt: new Date().toISOString(),
  payload: { runId, taskId: newId(), code: "OPS-7", workflowName: "Customer brief", runner: "server", status: "failed", error: "x", ...extra },
});
const run = (ev: EventEnvelope) => runWithContext({ actorId: "test", requestId: newId() }, () => withTransaction(pool, (c) => project(ev, c)));
const inbox = async (userId: string) =>
  (
    await pool.query<{ kind: string; grp: string; title: string; body: string; url: string; read: boolean }>(
      "SELECT kind, grp, title, body, url, read_at IS NOT NULL AS read FROM notifications WHERE user_id = $1 AND kind = 'task.agent_blocked' ORDER BY created_at, id",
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
  await pool.query("INSERT INTO user_prefs (user_id, locale) VALUES ('minh', 'en') ON CONFLICT (user_id) DO UPDATE SET locale = 'en'");
  await pool.query("INSERT INTO user_prefs (user_id, locale) VALUES ('lan', 'vi') ON CONFLICT (user_id) DO UPDATE SET locale = 'vi'");
});
afterAll(async () => {
  await pool?.end();
});

describe("a workflow run stopped by the data safety net, in the inbox", () => {
  it("tells the starter and the assignee what was stopped and why, each in their language, with the run to open", async () => {
    await run(finished({ blocked: { by: "safety", step: "Brief", kinds: ["card", "keyword"] }, recipientIds: ["minh", "lan", "minh"] }));
    const minh = await inbox("minh");
    expect(minh).toHaveLength(1);
    expect(minh[0]).toMatchObject({ grp: "action", title: "A data safety rule stopped the AI on OPS-7: Brief", url: `/app/chat/ask/${runId}`, read: false });
    expect(minh[0]!.body).toContain("Customer brief");
    expect(minh[0]!.body).toContain("card number, company keyword");
    expect(minh[0]!.body).toContain("run again from this step");
    const lan = await inbox("lan");
    expect(lan).toHaveLength(1);
    expect(lan[0]!.title).toBe("Quy tắc an toàn dữ liệu đã chặn AI ở OPS-7: Brief");
    expect(lan[0]!.body).toContain("số thẻ");
  });

  it("tells the same two people when a run fails for any other reason, without the reason itself", async () => {
    await run(finished({ error: "connect ECONNREFUSED 10.0.0.5", step: "Brief", recipientIds: ["minh", "lan"] }));
    const rows = (await pool.query("SELECT user_id, grp, title, body, url FROM notifications WHERE kind = 'task.agent_failed' ORDER BY user_id")).rows;
    expect(rows).toMatchObject([
      { user_id: "lan", grp: "update", title: "Quy trình AI ở OPS-7 dừng vì lỗi: Brief", url: `/app/chat/ask/${runId}` },
      { user_id: "minh", grp: "update", title: "The AI workflow on OPS-7 stopped with an error: Brief" },
    ]);
    expect(rows[1].body).toContain("Customer brief");
    expect(JSON.stringify(rows)).not.toContain("ECONNREFUSED");
  });

  it("settles the notice when the run ends again, and a run that failed for another reason is not called blocked", async () => {
    await run(finished({ status: "done", error: null }));
    expect((await inbox("minh")).map((n) => [n.grp, n.read])).toEqual([["update", true]]);
    expect((await inbox("lan")).map((n) => [n.grp, n.read])).toEqual([["update", true]]);
    await run(finished({ error: "the AI step failed (500)" }));
    expect(await inbox("minh")).toHaveLength(1);
    // Stopped again after a second try: a new notice.
    await run(finished({ blocked: { by: "safety", step: "Brief", kinds: [] }, recipientIds: ["minh"] }));
    const again = await inbox("minh");
    expect(again.map((n) => n.grp)).toEqual(["update", "action"]);
    expect(again[1]!.body).toContain("sensitive data");
  });
});
