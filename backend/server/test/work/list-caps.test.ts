import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import { migrate, signInternalToken, PRINCIPAL_HEADER, S3Storage } from "@workaio/service-kit";
import { newId, type Grant, type Principal } from "@workaio/shared";
import { createWorkApp } from "../../src/modules/work/app.js";
import { resetTestDatabase } from "../test-db.js";

// No list stops at a row count without saying so. A list a person browses, or one whose reader needs all of it
// (pages, decisions, a project's tasks, the calendar feed), is read to its last page here and every row comes once.
// A list that is a window by design (my open tasks on the overview, what I handed out, a calendar range, a
// project's reviews) is cut where it always was, and says `truncated` when it was.

const SECRET = "dev-internal-secret-change-me-32bytes!";
const DB = process.env.TEST_DATABASE ?? "workaio_test";
const OWNER_URL = `postgres://workspace_owner:owner_pw@localhost:5432/${DB}`;
const T = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const S = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "SELF" }));
const EMPLOYEE = [...T("project.read", "task.read", "task.create", "document.read"), ...S("task.edit", "calendar.read", "calendar.edit")];
const mk = (id: string, grants: Grant[] = EMPLOYEE): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants });
const lan = mk("lan");
const huy = mk("huy");
const gateway: Principal = { type: "service", id: "gateway", teamIds: [], departmentId: null, grants: [{ permission: "principal.resolve", scope: "PLATFORM" }] };

const storage = new S3Storage({
  endpoint: "http://localhost:8333",
  region: "auto",
  bucket: "workspace-files",
  accessKeyId: "workspace_dev_key",
  secretAccessKey: "workspace_dev_secret",
});
let app: INestApplication;
let base: string;
let owner: pg.Client;

async function call(p: Principal, method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: p, requestId: newId() }, SECRET) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}

/** Every page of a list, following `nextCursor`; fails on a cursor that repeats or a list that never ends. */
async function walk<R>(p: Principal, path: string, key: string): Promise<{ pages: R[][]; all: R[] }> {
  const pages: R[][] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 100; i++) {
    const r = await call(p, "GET", `${path}${path.includes("?") ? "&" : "?"}${cursor ? `cursor=${encodeURIComponent(cursor)}` : ""}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    pages.push(r.body[key] as R[]);
    if (!r.body.nextCursor) return { pages, all: pages.flat() };
    expect(r.body.nextCursor).not.toBe(cursor);
    cursor = r.body.nextCursor;
  }
  throw new Error("the list never ended");
}
const once = (ids: string[]) => expect(new Set(ids).size).toBe(ids.length);

beforeAll(async () => {
  await migrate(OWNER_URL, fileURLToPath(new URL("../../migrations/work", import.meta.url)), "work");
  await resetTestDatabase();
  const pool = new pg.Pool({ connectionString: `postgres://workspace_work:app_pw@localhost:5432/${DB}`, max: 5 });
  app = await createWorkApp({ pool, storage, internalSecret: SECRET });
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  owner = new pg.Client(`${OWNER_URL}?options=-c%20search_path%3Dwork`);
  await owner.connect();
});
afterAll(async () => {
  await owner?.end();
  await app?.close();
});

describe("lists are paged or say they were cut", () => {
  it("pages: every page I may open, newest first, by label and by title, a page at a time", async () => {
    // 450 pages of Lan's (three updated in the same microsecond), 30 of them labelled; 300 private pages of someone else.
    await owner.query(
      `INSERT INTO documents (id, code, title, owner_id, visibility, labels, updated_at)
       SELECT 'dl' || i, 'DL-' || i, 'Trang ' || lpad(i::text, 3, '0'), 'lan', 'workspace', CASE WHEN i % 15 = 0 THEN ARRAY['quy-trinh'] ELSE '{}'::text[] END,
              CASE WHEN i <= 3 THEN '2031-01-01T00:00:00.123456Z'::timestamptz ELSE '2031-01-01'::timestamptz + i * interval '1 minute' END
         FROM generate_series(1, 450) i`,
    );
    await owner.query(
      `INSERT INTO documents (id, code, title, owner_id, visibility, updated_at)
       SELECT 'dx' || i, 'DX-' || i, 'Trang rieng ' || i, 'nguoi-khac', 'private', '2031-06-01'::timestamptz + i * interval '1 minute' FROM generate_series(1, 300) i`,
    );
    type Doc = { id: string; title: string; updatedAt: string };
    const mine = await walk<Doc>(huy, "/docs", "documents");
    // Full pages although the 300 newest rows are someone else's private pages.
    expect(mine.pages.map((p) => p.length)).toEqual([200, 200, 50]);
    once(mine.all.map((d) => d.id));
    expect(mine.all.some((d) => d.id.startsWith("dx"))).toBe(false);
    expect(mine.all.map((d) => d.updatedAt)).toEqual([...mine.all.map((d) => d.updatedAt)].sort().reverse());
    expect(mine.all[0]).not.toHaveProperty("k");
    const small = await walk<Doc>(huy, "/docs?limit=7", "documents");
    expect(small.all.map((d) => d.id)).toEqual(mine.all.map((d) => d.id));
    const labelled = await walk<Doc>(huy, "/docs?label=quy-trinh&limit=12", "documents");
    expect(labelled.pages.map((p) => p.length)).toEqual([12, 12, 6]);
    expect((await walk<Doc>(huy, "/docs?q=trang%2004&limit=4", "documents")).all.map((d) => d.title).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `Trang 04${i}`));
    expect((await call(huy, "GET", "/docs?cursor=nonsense")).status).toBe(400);
    expect((await call({ ...huy, grants: [] }, "GET", "/docs")).status).toBe(403);
  });

  it("decisions: the whole log across pages, and still only what I may see", async () => {
    await owner.query(
      `INSERT INTO decisions (id, title, status, decided_by, proposed_by, created_at, decided_at)
       SELECT 'dc' || i, 'Quyết định ' || i, 'decided', 'lan', 'lan', '2031-02-01'::timestamptz + i * interval '1 hour',
              CASE WHEN i <= 4 THEN '2031-03-01T00:00:00.5Z'::timestamptz ELSE '2031-02-01'::timestamptz + i * interval '1 hour' END
         FROM generate_series(1, 230) i`,
    );
    await owner.query("INSERT INTO decisions (id, title, status, proposed_by) VALUES ('dc-w', 'Đã rút', 'withdrawn', 'lan')");
    type Row = { id: string };
    const log = await walk<Row>(huy, "/decisions", "decisions");
    expect(log.pages.map((p) => p.length)).toEqual([100, 100, 30]);
    once(log.all.map((d) => d.id));
    expect(
      log.all
        .slice(0, 4)
        .map((d) => d.id)
        .sort(),
    ).toEqual(["dc1", "dc2", "dc3", "dc4"]);
    expect((await walk<Row>(huy, "/decisions?limit=9", "decisions")).all.map((d) => d.id)).toEqual(log.all.map((d) => d.id));
    // A withdrawn proposal shows to who proposed it only.
    expect((await walk<Row>(lan, "/decisions?limit=200", "decisions")).all).toHaveLength(231);
    expect((await call(huy, "GET", "/decisions?cursor=nonsense")).status).toBe(400);
  });

  it("tasks: a project's list to its last page; my overview and what I handed out say when they show a part", async () => {
    const made = await call(mk("lan", [...EMPLOYEE, ...T("project.create")]), "POST", "/projects", { name: "Dự án lớn" });
    expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
    const project = made.body.id as string;
    await owner.query(
      `INSERT INTO tasks (id, code, title, owner_id, assignee_id, project_id, rank, status, due_at, updated_at)
       SELECT 'tk' || i, 'BIG-' || (1000 + i), 'Việc ' || i, 'lan', CASE WHEN i <= 320 THEN 'huy' ELSE 'lan' END, $1, lpad(i::text, 6, '0'), 'todo',
              CASE WHEN i % 3 = 0 THEN NULL WHEN i <= 20 THEN now() - interval '2 days' ELSE now() + (1 + i % 40) * interval '1 day' END,
              now() - i * interval '1 minute'
         FROM generate_series(1, 450) i`,
      [project],
    );
    type Row = { id: string };
    const list = await walk<Row>(lan, `/tasks?projectId=${project}`, "tasks");
    expect(list.pages.map((p) => p.length)).toEqual([200, 200, 50]);
    once(list.all.map((t) => t.id));
    const hers = await walk<Row>(huy, "/tasks", "tasks");
    expect(hers.all).toHaveLength(320);
    once(hers.all.map((t) => t.id));
    expect((await call(huy, "GET", "/tasks?cursor=nonsense")).status).toBe(400);
    expect((await call(huy, "GET", `/tasks?cursor=${encodeURIComponent("not a date|tk1")}`)).status).toBe(400);

    // "Mine" on Home: the first 300 by due date, and the number of all of them.
    const summary = (await call(huy, "GET", "/me/summary")).body;
    expect(summary.open).toHaveLength(300);
    expect(summary).toMatchObject({ openTruncated: true, stats: { open: 320 } });
    expect((await call(lan, "GET", "/me/summary")).body).toMatchObject({ openTruncated: false, stats: { open: 130 } });

    // What Lan handed to Huy: 320 open, the list is the 300 most recently updated, the figures count them all.
    const given = (await call(lan, "GET", "/followup/delegated")).body;
    expect(given.tasks).toHaveLength(300);
    expect(given.truncated).toBe(true);
    expect(given.summary).toMatchObject({ open: 320, done14: 0 });
    expect(given.summary.overdue).toBe(14); // 20 past due, less the 6 of them without a due date
    expect((await call(huy, "GET", "/followup/delegated")).body).toMatchObject({ tasks: [], truncated: false, summary: { open: 0 } });

    // The Gantt draws the first 2,000 and says so; this project has fewer.
    expect((await call(lan, "GET", `/projects/${project}/timeline`)).body.truncated).toBe(false);
    expect((await call(lan, "GET", "/reports/blockers")).body).toMatchObject({ tasks: [], total: 0, truncated: false });
  });

  it("the calendar: a window says when it holds more than it sends; the feed holds everything", async () => {
    await owner.query(
      `INSERT INTO calendar_events (id, title, kind, starts_at, ends_at, organizer_id)
       SELECT 'ev' || i, 'Họp ' || i, 'meeting', now() + interval '1 day' + i * interval '10 minutes', now() + interval '1 day' + i * interval '10 minutes' + interval '5 minutes', 'lan'
         FROM generate_series(1, 1100) i`,
    );
    await owner.query("INSERT INTO event_attendees (event_id, user_id, response) SELECT 'ev' || i, 'lan', 'accepted' FROM generate_series(1, 1100) i");
    const range = (days: number) => `from=${new Date().toISOString()}&to=${new Date(Date.now() + days * 86400_000).toISOString()}`;
    const wide = (await call(lan, "GET", `/calendar/events?${range(30)}`)).body;
    expect(wide.events).toHaveLength(500);
    expect(wide.truncated).toBe(true);
    const narrow = (await call(lan, "GET", `/calendar/events?${range(2)}`)).body;
    expect(narrow.truncated).toBe(false);
    expect(narrow.events.length).toBeGreaterThan(100);
    expect(narrow.events.length).toBeLessThan(500);
    const busy = (await call(huy, "GET", `/calendar/busy?users=lan&${range(30)}`)).body;
    expect(busy.busy).toHaveLength(1100);
    expect(busy.truncated).toBe(false);
    // A calendar app shows what the feed holds: all 1,100, not the first thousand.
    const token = (await call(lan, "POST", "/calendar/feed")).body.token as string;
    const ics = (await call(gateway, "GET", `/internal/calendar-feed/${token}`)).body.ics as string;
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1100);
  });

  it("the workflow page and the admin's attention list carry their cut flags", async () => {
    const activity = (await call(lan, "GET", "/workflows/activity")).body;
    expect(activity).toMatchObject({ runs: [], runsTruncated: false, truncated: false });
    const admin = mk("admin", [...EMPLOYEE, ...T("ai.agent.manage", "workspace.configure")]);
    expect((await call(admin, "GET", "/attention")).body).toMatchObject({ items: [], truncated: false });
    expect((await call(lan, "GET", "/attention")).status).toBe(403);
  });
});
