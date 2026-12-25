import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import type { EventEnvelope } from "@workaio/contracts";
import { signInternalToken, PRINCIPAL_HEADER, S3Storage, type ServiceClient } from "@workaio/service-kit";
import { newId, withTransaction, type Grant, type Principal } from "@workaio/shared";
import { createWorkApp } from "../../src/modules/work/app.js";
import { applyMemberEvent } from "../../src/modules/work/erasure.js";
import { resetTestDatabase } from "../test-db.js";

// Offboarding in work: what a leaver holds, moving it (to one person or one per category), doing it twice, and what
// a member's erasure removes afterwards. Runs on the test installation the environment names (never a fixed one).
const SECRET = "dev-internal-secret-change-me-32bytes!";
const T = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const S = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "SELF" }));
const EMPLOYEE = [
  ...T("project.read", "project.create", "task.read", "task.create", "document.read", "document.create", "file.upload", "file.read", "whiteboard.read", "whiteboard.create"),
  ...S("task.edit", "task.assign", "document.edit", "document.share", "calendar.read", "calendar.edit"),
];
const ADMIN = [...EMPLOYEE, ...T("task.edit", "task.assign", "task.delete", "project.edit", "workspace.configure", "approval.decide")];
const mk = (id: string, grants: Grant[]): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants });
const minh = mk("minh", ADMIN);
const lan = mk("lan", EMPLOYEE);
const huy = mk("huy", EMPLOYEE);
const admin = mk("minh", [...ADMIN, ...T("member.manage")]);
const NONE = { tasks: 0, ownedTasks: 0, projects: 0, approvals: 0, decisions: 0, docs: 0, boards: 0, drive: 0, goals: 0, processes: 0, meetings: 0 };

const storage = new S3Storage({
  endpoint: "http://localhost:8333",
  region: "auto",
  bucket: "workspace-files",
  accessKeyId: "workspace_dev_key",
  secretAccessKey: "workspace_dev_secret",
});
/** Who the directory says is an active member ("cuu" was deactivated; "ma" is nobody it knows). */
const ACTIVE = new Set(["minh", "lan", "huy"]);
let directoryDown = false;
let app: INestApplication;
let base: string;
let pool: pg.Pool;

async function call(p: Principal, method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: p, requestId: newId() }, SECRET) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}
const one = async <R extends pg.QueryResultRow>(sql: string, args: unknown[] = []) => (await pool.query<R>(sql, args)).rows[0]!;
const erased = (userId: string): EventEnvelope => ({
  eventId: newId(),
  eventType: "identity.member.erased.v1",
  version: 1,
  aggregateType: "identity.member",
  aggregateId: userId,
  actorId: "user:minh",
  occurredAt: new Date().toISOString(),
  payload: { userId },
});

beforeAll(async () => {
  await resetTestDatabase();
  pool = new pg.Pool({ connectionString: process.env.WORK_DATABASE_URL, max: 10 });
  // The employee directory, which work asks who is still an active member before handing anything to them.
  const employee = {
    request: async (_method: string, path: string) => {
      if (directoryDown) throw new Error("module unreachable");
      const ids = decodeURIComponent(path.split("ids=")[1] ?? "").split(",");
      return { employees: ids.filter((id) => ACTIVE.has(id)).map((userId) => ({ userId })) };
    },
  } as unknown as ServiceClient;
  app = await createWorkApp({ pool, storage, internalSecret: SECRET, employee });
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

describe("offboarding handover (work)", () => {
  let open: { id: string; version: number };
  let finished: { id: string; version: number };
  let unassigned: { id: string };
  let delegated: { id: string };
  let proj: { id: string };
  let ap: { id: string };
  let dec: { id: string };
  let page: { id: string };
  let draft: { id: string };
  let folder: { id: string };
  let goal: { id: string };
  let meeting: { id: string };
  let series: { id: string; seriesId: string; occurrences: number };

  it("counts what a leaver still holds, for admins only", async () => {
    open = (await call(minh, "POST", "/tasks", { title: "Việc dở dang", assigneeId: "huy" })).body;
    finished = (await call(minh, "POST", "/tasks", { title: "Việc đã xong", assigneeId: "huy" })).body;
    await call(minh, "PATCH", `/tasks/${finished.id}`, { expectedVersion: finished.version, status: "done" });
    unassigned = (await call(huy, "POST", "/tasks", { title: "Ý tưởng chưa ai nhận" })).body;
    delegated = (await call(huy, "POST", "/tasks", { title: "Việc Huy giao Lan", assigneeId: "lan" })).body;
    proj = (await call(huy, "POST", "/projects", { name: "Dự án của Huy" })).body;
    ap = (await call(lan, "POST", "/approvals", { title: "Mua laptop", approverId: "huy" })).body;
    dec = (await call(lan, "POST", "/decisions", { title: "Chọn nhà cung cấp", deciderId: "huy" })).body;
    const made = await call(huy, "POST", "/docs", { title: "Quy trình bàn giao", content: "Bước 1", visibility: "private" });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    page = made.body;
    expect((await call(huy, "PUT", `/docs/${page.id}/sharing`, { userIds: ["lan"] })).status).toBeLessThan(300);
    draft = (await call(huy, "POST", "/docs", { title: "", draft: true })).body;
    folder = (await call(huy, "POST", "/drive/folders", { name: "Hợp đồng" })).body;
    await call(huy, "POST", "/drive/folders", { name: "2026", parentId: folder.id });
    const board = await call(huy, "POST", "/whiteboards", { title: "Sơ đồ" });
    expect(board.status, JSON.stringify(board.body)).toBe(201);
    const g = await call(mk("huy", [...EMPLOYEE, ...T("project.edit")]), "POST", "/goals", {
      title: "Tăng doanh thu quý",
      ownerId: "huy",
      period: "Q4/2026",
      keyResults: [{ title: "Doanh thu mới", kind: "number", start: 0, target: 100, unit: "triệu" }],
    });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    goal = g.body;
    const start = new Date(Date.now() + 86400_000);
    start.setUTCHours(2, 0, 0, 0);
    const at = (d: Date, plusMs = 0) => new Date(d.getTime() + plusMs).toISOString();
    meeting = (await call(huy, "POST", "/calendar/events", { title: "Họp khách hàng", startsAt: at(start), endsAt: at(start, 3600_000), attendeeIds: ["lan"] })).body;
    series = (
      await call(huy, "POST", "/calendar/events", {
        title: "Giao ban tuần",
        startsAt: at(start, 2 * 3600_000),
        endsAt: at(start, 2.5 * 3600_000),
        attendeeIds: ["lan", "minh"],
        recurrence: { rule: "weekly", until: at(start, 15 * 86400_000), timeZone: "Asia/Ho_Chi_Minh" },
      })
    ).body;
    // A meeting that already happened keeps its organiser.
    await pool.query(
      "INSERT INTO calendar_events (id, title, kind, starts_at, ends_at, organizer_id) VALUES ($1, 'Họp tuần trước', 'meeting', now() - interval '7 days', now() - interval '7 days' + interval '1 hour', 'huy')",
      [newId()],
    );

    await pool.query("INSERT INTO processes (id, name, owner_id) VALUES ($1, 'Duyệt báo giá', 'huy')", [newId()]);

    expect((await call(minh, "GET", "/handover/huy")).status).toBe(403); // task admin is not enough
    const summary = (await call(admin, "GET", "/handover/huy")).body;
    expect(summary).toEqual({
      tasks: 1,
      ownedTasks: 1,
      projects: 1,
      approvals: 1,
      decisions: 1,
      docs: 2,
      boards: 1,
      drive: 2,
      goals: 1,
      processes: 1,
      meetings: 1 + series.occurrences,
    });
  });

  it("refuses a hand-over to nobody or to the leaver", async () => {
    expect((await call(admin, "POST", "/handover/huy", {})).status).toBe(400);
    expect((await call(admin, "POST", "/handover/huy", { toUserId: "huy" })).status).toBe(400);
    expect((await call(admin, "POST", "/handover/huy", { toUserId: "lan", to: { docs: "huy" } })).status).toBe(400);
    expect((await call(admin, "POST", "/handover/huy", { to: { nothing: "lan" } })).status).toBe(400);
    expect((await call(minh, "POST", "/handover/huy", { toUserId: "lan" })).status).toBe(403);
    // A recipient who is deactivated or erased (not an active member in the directory) is refused by name, whether
    // they are named for everything or for one category; when the directory cannot be asked, nothing is handed over.
    const gone = await call(admin, "POST", "/handover/huy", { toUserId: "cuu" });
    expect(gone.status).toBe(400);
    expect(gone.body).toMatchObject({ error: "recipient_inactive", userIds: ["cuu"] });
    expect((await call(admin, "POST", "/handover/huy", { toUserId: "lan", to: { docs: "ma", goals: "cuu" } })).body).toMatchObject({
      error: "recipient_inactive",
      userIds: expect.arrayContaining(["ma", "cuu"]),
    });
    directoryDown = true;
    const unknown = await call(admin, "POST", "/handover/huy", { toUserId: "lan" });
    directoryDown = false;
    expect(unknown.status).toBe(503);
    expect(unknown.body).toMatchObject({ error: "recipient_check_failed" });
    // Not an admin: refused before anybody is looked up.
    expect((await call(minh, "POST", "/handover/huy", { toUserId: "cuu" })).status).toBe(403);
    expect((await call(admin, "GET", "/handover/huy")).body).toMatchObject({ tasks: 1, docs: 2 });
  });

  it("moves only the categories that have a recipient, each to its own person", async () => {
    const moved = (await call(admin, "POST", "/handover/huy", { to: { docs: "minh", goals: "lan" } })).body;
    expect(moved).toEqual({ ...NONE, docs: 2, goals: 1 });
    expect((await one<{ owner_id: string; shared_with: string[] }>("SELECT owner_id, shared_with FROM documents WHERE id = $1", [page.id])).owner_id).toBe("minh");
    expect((await one<{ owner_id: string }>("SELECT owner_id FROM documents WHERE id = $1", [draft.id])).owner_id).toBe("minh");
    expect((await one<{ owner_id: string }>("SELECT owner_id FROM goals WHERE id = $1", [goal.id])).owner_id).toBe("lan");
    // The new owner opens the private page; its other reader still does; the task was not touched.
    expect((await call(minh, "GET", `/docs/${page.id}`)).status).toBe(200);
    expect((await call(lan, "GET", `/docs/${page.id}`)).status).toBe(200);
    expect((await call(admin, "GET", `/tasks/${open.id}`)).body.task.assigneeId).toBe("huy");
    // Search is told who owns the page now.
    const told = (
      await pool.query<{ payload: { ownerId: string } }>(
        "SELECT payload->'payload' AS payload FROM outbox WHERE type = 'work.document.updated.v1' AND aggregateid = $1 ORDER BY created_at DESC",
        [page.id],
      )
    ).rows[0];
    expect(told?.payload.ownerId).toBe("minh");
  });

  it("moves everything else to one person, with the same history a manual change leaves", async () => {
    const before = (await call(admin, "GET", "/handover/huy")).body;
    const moved = (await call(admin, "POST", "/handover/huy", { toUserId: "lan" })).body;
    expect(moved).toEqual(before);
    expect(moved).toMatchObject({ tasks: 1, ownedTasks: 1, projects: 1, approvals: 1, decisions: 1, docs: 0, boards: 1, drive: 2, goals: 0, processes: 1 });
    expect((await call(admin, "GET", "/handover/huy")).body).toEqual(NONE);

    const t = (await call(admin, "GET", `/tasks/${open.id}`)).body;
    expect(t.task.assigneeId).toBe("lan");
    expect(t.activity.some((a: { changes: { assignee_id?: { from: string; to: string } } }) => a.changes.assignee_id?.from === "huy")).toBe(true);
    expect((await call(admin, "GET", `/tasks/${finished.id}`)).body.task.assigneeId).toBe("huy"); // finished work keeps its history
    const u = (await call(admin, "GET", `/tasks/${unassigned.id}`)).body;
    expect(u.task.ownerId).toBe("lan");
    expect(u.activity.some((a: { changes: { owner_id?: { from: string; to: string } } }) => a.changes.owner_id?.to === "lan")).toBe(true);
    // A task the leaver gave to someone else is that person's: it keeps who created it.
    expect((await call(admin, "GET", `/tasks/${delegated.id}`)).body.task.ownerId).toBe("huy");
    expect((await call(lan, "GET", `/approvals/${ap.id}`)).body).toMatchObject({ approverId: "lan", canDecide: true });
    const decs = (await call(lan, "GET", "/decisions")).body.decisions as { id: string; deciderId?: string }[];
    expect(decs.find((x) => x.id === dec.id)?.deciderId).toBe("lan");
    expect((await call(admin, "GET", `/projects/${proj.id}`)).body.ownerId).toBe("lan");
    expect((await one<{ n: number }>("SELECT count(*)::int AS n FROM drive_items WHERE owner_id = 'lan'")).n).toBe(2);
    expect((await call(lan, "GET", "/drive")).body.items.map((x: { name: string }) => x.name)).toContain("Hợp đồng");
    expect((await one<{ n: number }>("SELECT count(*)::int AS n FROM whiteboards WHERE owner_id = 'lan'")).n).toBe(1);

    // Meetings to come: the new organiser attends, the leaver is off the invitation, nobody is invited again.
    const ev = await one<{ organizer_id: string }>("SELECT organizer_id FROM calendar_events WHERE id = $1", [meeting.id]);
    expect(ev.organizer_id).toBe("lan");
    const who = (await pool.query<{ user_id: string }>("SELECT user_id FROM event_attendees WHERE event_id = $1", [meeting.id])).rows.map((r) => r.user_id);
    expect(who).toContain("lan");
    expect(who).not.toContain("huy");
    expect((await one<{ n: number }>("SELECT count(*)::int AS n FROM calendar_events WHERE series_id = $1 AND organizer_id = 'lan'", [series.seriesId])).n).toBe(
      series.occurrences,
    );
    expect((await one<{ n: number }>("SELECT count(*)::int AS n FROM calendar_events WHERE organizer_id = 'huy'")).n).toBe(1); // last week's
    const sent = (
      await pool.query<{ payload: { organizerId: string; handedOver?: boolean; attendeeIds: string[] } }>(
        "SELECT payload->'payload' AS payload FROM outbox WHERE type = 'work.meeting.scheduled.v1' AND aggregateid = $1 ORDER BY created_at DESC LIMIT 1",
        [meeting.id],
      )
    ).rows[0]!.payload;
    expect(sent).toMatchObject({ organizerId: "lan", handedOver: true });
    expect(sent.attendeeIds).not.toContain("huy");

    // The trail says who received how much, never a title.
    const entries = (
      await pool.query<{ payload: { action: string; meta: { moved: Record<string, number> } } }>(
        "SELECT payload->'payload' AS payload FROM outbox WHERE type = 'audit.entry.recorded.v1' AND aggregateid = 'member:huy' ORDER BY created_at",
      )
    ).rows;
    expect(entries.map((e) => e.payload.action)).toEqual(["work.handover.done", "work.handover.done"]);
    expect(entries[1]!.payload.meta.moved).toEqual(moved);
    expect(JSON.stringify(entries)).not.toContain("Hợp đồng");
  });

  it("does nothing the second time", async () => {
    const events = (await one<{ n: number }>("SELECT count(*)::int AS n FROM outbox WHERE type <> 'audit.entry.recorded.v1'")).n;
    expect((await call(admin, "POST", "/handover/huy", { toUserId: "lan" })).body).toEqual(NONE);
    expect((await one<{ n: number }>("SELECT count(*)::int AS n FROM outbox WHERE type <> 'audit.entry.recorded.v1'")).n).toBe(events);
  });

  it("leaves tasks synced from another tool where that tool put them", async () => {
    const id = newId();
    await pool.query(
      `INSERT INTO tasks (id, code, title, owner_id, assignee_id, rank, source) VALUES ($1, 'T-SYNC1', 'Từ Jira', 'minh', 'huy', 'm', '{"type":"sync","system":"jira"}')`,
      [id],
    );
    expect((await call(admin, "GET", "/handover/huy")).body.tasks).toBe(0);
    expect((await call(admin, "POST", "/handover/huy", { toUserId: "lan" })).status).toBe(201);
    expect((await one<{ assignee_id: string }>("SELECT assignee_id FROM tasks WHERE id = $1", [id])).assignee_id).toBe("huy");
  });
});

describe("member erasure (work)", () => {
  it("removes the person's own marks and reader-list entries, keeps what they wrote, and is repeatable", async () => {
    const page = (await call(lan, "POST", "/docs", { title: "Trang của Lan", content: "x", visibility: "private" })).body;
    expect((await call(lan, "PUT", `/docs/${page.id}/sharing`, { userIds: ["huy"] })).status).toBeLessThan(300);
    await pool.query("INSERT INTO doc_stars (document_id, user_id) VALUES ($1, 'huy') ON CONFLICT DO NOTHING", [page.id]);
    await pool.query("INSERT INTO doc_watchers (document_id, user_id) VALUES ($1, 'huy') ON CONFLICT DO NOTHING", [page.id]);
    await pool.query("INSERT INTO calendar_feeds (user_id, token_hash) VALUES ('huy', $1)", [newId()]);
    const task = (await call(lan, "POST", "/tasks", { title: "Việc có bình luận" })).body;
    await pool.query("INSERT INTO task_watchers (task_id, user_id) VALUES ($1, 'huy') ON CONFLICT DO NOTHING", [task.id]);
    await pool.query("INSERT INTO task_comments (id, task_id, author_id, body) VALUES ($1, $2, 'huy', 'Đã xem')", [newId(), task.id]);
    const start = new Date(Date.now() + 2 * 86400_000);
    const future = (
      await call(lan, "POST", "/calendar/events", {
        title: "Họp tuần sau",
        startsAt: start.toISOString(),
        endsAt: new Date(start.getTime() + 3600_000).toISOString(),
        attendeeIds: ["huy"],
      })
    ).body;

    for (let i = 0; i < 2; i++) await withTransaction(pool, (c) => applyMemberEvent(erased("huy"), c));

    for (const table of ["doc_stars", "doc_watchers", "calendar_feeds", "task_watchers"])
      expect((await one<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE user_id = 'huy'`)).n, table).toBe(0);
    expect((await one<{ shared_with: string[] }>("SELECT shared_with FROM documents WHERE id = $1", [page.id])).shared_with).toEqual([]);
    expect((await one<{ n: number }>("SELECT count(*)::int AS n FROM event_attendees WHERE event_id = $1 AND user_id = 'huy'", [future.id])).n).toBe(0);
    // Authored work stays under the same id (the directory shows it as "Deleted member").
    expect((await one<{ n: number }>("SELECT count(*)::int AS n FROM task_comments WHERE author_id = 'huy'")).n).toBe(1);
    expect((await one<{ n: number }>("SELECT count(*)::int AS n FROM tasks WHERE owner_id = 'huy'")).n).toBeGreaterThanOrEqual(1);
  });
});
