import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import { migrate, signInternalToken, PRINCIPAL_HEADER, S3Storage } from "@workaio/service-kit";
import { newId, type Grant, type Principal } from "@workaio/shared";
import { createWorkApp } from "../../src/modules/work/app.js";
import { resetTestDatabase } from "../test-db.js";

// Requests (approvals) and past meetings a page at a time, and "approve selected" as one call.

const SECRET = "dev-internal-secret-change-me-32bytes!";
const OWNER_URL = `postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`;
const T = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const S = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "SELF" }));
const EMPLOYEE = [...T("project.read", "task.read", "task.create"), ...S("task.edit", "calendar.read", "calendar.edit")];
const mk = (id: string, grants: Grant[] = EMPLOYEE): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants });
const lan = mk("lan");
const huy = mk("huy");
const kim = mk("kim");
const delegate = mk("boss", [...EMPLOYEE, ...T("approval.decide")]);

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
async function walk<T>(p: Principal, path: string, key: string): Promise<{ pages: T[][]; first: Record<string, unknown> }> {
  const pages: T[][] = [];
  let first: Record<string, unknown> = {};
  let cursor: string | null = null;
  for (let i = 0; i < 100; i++) {
    const r = await call(p, "GET", `${path}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    if (i === 0) first = r.body;
    pages.push(r.body[key] as T[]);
    expect(r.body.nextCursor === null || typeof r.body.nextCursor === "string").toBe(true);
    if (!r.body.nextCursor) return { pages, first };
    expect(r.body.nextCursor).not.toBe(cursor);
    cursor = r.body.nextCursor;
  }
  throw new Error("the list never ended");
}

type Row = { id: string; status: string; createdAt: string; decidedAt: string | null; title: string };

beforeAll(async () => {
  await migrate(OWNER_URL, fileURLToPath(new URL("../../migrations/work", import.meta.url)), "work");
  await resetTestDatabase();
  const pool = new pg.Pool({ connectionString: `postgres://workspace_work:app_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`, max: 5 });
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

describe("requests, a page at a time", () => {
  const sent: string[] = [];

  it("lists what waits for me oldest first, across pages, each request once", async () => {
    for (let i = 0; i < 23; i++) {
      const r = await call(lan, "POST", "/approvals", {
        title: `Request ${i}`,
        approverId: "huy",
        kind: "purchase",
        amount: (i + 1) * 1000,
        currency: i % 5 === 0 ? "USD" : "VND",
      });
      expect(r.status).toBe(201);
      sent.push(r.body.id);
    }
    // Several created in the same instant: the id breaks the tie, on the server and in the cursor.
    await owner.query("UPDATE approvals SET created_at = '2026-01-05 09:00:00.123456+00' WHERE id = ANY($1)", [sent.slice(4, 15)]);
    const { pages, first } = await walk<Row>(huy, "/approvals?status=pending&limit=5", "approvals");
    expect(pages.map((p) => p.length)).toEqual([5, 5, 5, 5, 3]);
    const all = pages.flat();
    expect(new Set(all.map((a) => a.id)).size).toBe(23);
    expect([...all.map((a) => a.id)].sort()).toEqual([...sent].sort());
    const times = all.map((a) => Date.parse(a.createdAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    // The first page says how much waits in all, whatever the page size.
    expect(first.total).toBe(23);
    const sum = (cur: string) => sent.reduce((n, _id, i) => n + ((i % 5 === 0 ? "USD" : "VND") === cur ? (i + 1) * 1000 : 0), 0);
    expect([...(first.amounts as { currency: string; total: number }[])].sort((a, b) => a.currency.localeCompare(b.currency))).toEqual([
      { currency: "USD", total: sum("USD") },
      { currency: "VND", total: sum("VND") },
    ]);
    // Later pages carry rows only.
    const second = (await call(huy, "GET", `/approvals?status=pending&limit=5&cursor=${encodeURIComponent(first.nextCursor as string)}`)).body;
    expect(second.total).toBeUndefined();
  });

  it("keeps the old answer when nothing is asked: newest first, up to 100", async () => {
    const r = (await call(huy, "GET", "/approvals")).body;
    expect(r.approvals).toHaveLength(23);
    expect(r.nextCursor).toBeNull();
    const times = (r.approvals as Row[]).map((a) => Date.parse(a.createdAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    const mine = await walk<Row>(lan, "/approvals?role=requester&limit=10", "approvals");
    expect(mine.pages.map((p) => p.length)).toEqual([10, 10, 3]);
    expect(mine.first.total).toBe(23);
    expect(new Set(mine.pages.flat().map((a) => a.id)).size).toBe(23);
    // Someone else's queue is theirs.
    expect((await call(kim, "GET", "/approvals?status=pending")).body).toMatchObject({ approvals: [], total: 0, nextCursor: null });
  });

  it("refuses a cursor it did not hand out, and limits out of range", async () => {
    for (const bad of ["nope", Buffer.from(JSON.stringify(["2026-01-01"])).toString("base64url"), Buffer.from(JSON.stringify(["yesterday", "x"])).toString("base64url")]) {
      expect((await call(huy, "GET", `/approvals?status=pending&cursor=${bad}`)).status, bad).toBe(400);
    }
    expect((await call(huy, "GET", "/approvals?limit=0")).status).toBe(400);
    expect((await call(huy, "GET", "/approvals?limit=201")).status).toBe(400);
    expect((await call(huy, "GET", "/approvals?status=whatever")).status).toBe(400);
  });

  it("approve selected: one call decides them all and tells what happened to each", async () => {
    const events = async () => Number((await owner.query("SELECT count(*) AS n FROM outbox WHERE type = 'work.approval.decided.v1'")).rows[0].n);
    const before = await events();
    const ids = sent.slice(0, 6);
    const r = await call(huy, "POST", "/approvals/decisions", { decision: "approved", ids });
    expect(r.status).toBe(200);
    expect(r.body.results).toEqual(ids.map((id) => ({ id, ok: true })));
    // One event per request, as deciding them one by one emits.
    expect((await events()) - before).toBe(6);
    const rows = (await owner.query("SELECT status, decided_at FROM approvals WHERE id = ANY($1)", [ids])).rows;
    expect(rows.every((x) => x.status === "approved" && x.decided_at)).toBe(true);
    expect((await call(huy, "GET", "/approvals?status=pending&limit=1")).body.total).toBe(17);

    // Sent again (a double click, a retry after a timeout): nothing changes, nothing is emitted, every id still reads ok.
    const again = await call(huy, "POST", "/approvals/decisions", { decision: "approved", ids });
    expect(again.body.results).toEqual(ids.map((id) => ({ id, ok: true, already: true })));
    expect((await events()) - before).toBe(6);
  });

  it("approve selected: a mixed selection decides what it may and names the rest", async () => {
    const theirs = (await call(lan, "POST", "/approvals", { title: "For Kim", approverId: "kim" })).body.id as string;
    const rejected = sent[6]!;
    expect((await call(huy, "POST", `/approvals/${rejected}/decision`, { decision: "rejected", comment: "no budget" })).status).toBe(204);
    const r = await call(huy, "POST", "/approvals/decisions", { decision: "approved", ids: [sent[7], theirs, rejected, "01NOSUCHREQUEST0000000000", sent[7], sent[0]] });
    expect(r.status).toBe(200);
    expect(r.body.results).toEqual([
      { id: sent[7], ok: true },
      { id: theirs, ok: false, error: "forbidden" },
      { id: rejected, ok: false, error: "already_decided", status: "rejected" },
      { id: "01NOSUCHREQUEST0000000000", ok: false, error: "not_found" },
      { id: sent[0], ok: true, already: true },
    ]);
    // What was refused is untouched.
    expect((await owner.query("SELECT status FROM approvals WHERE id = $1", [theirs])).rows[0].status).toBe("pending");
    expect((await owner.query("SELECT status FROM approvals WHERE id = $1", [rejected])).rows[0].status).toBe("rejected");
    // The requester cannot approve their own requests in bulk either.
    const own = await call(lan, "POST", "/approvals/decisions", { decision: "approved", ids: [sent[8], sent[9]] });
    expect(own.body.results).toEqual([sent[8], sent[9]].map((id) => ({ id, ok: false, error: "forbidden" })));
    // A workspace-level delegate decides for the approver, as with one request.
    expect((await call(delegate, "POST", "/approvals/decisions", { decision: "rejected", comment: "frozen", ids: [sent[8]] })).body.results).toEqual([{ id: sent[8], ok: true }]);
    expect((await owner.query("SELECT status, comment FROM approvals WHERE id = $1", [sent[8]])).rows[0]).toEqual({ status: "rejected", comment: "frozen" });
  });

  it("approve selected: refuses an empty or oversized selection", async () => {
    expect((await call(huy, "POST", "/approvals/decisions", { decision: "approved", ids: [] })).status).toBe(400);
    expect((await call(huy, "POST", "/approvals/decisions", { decision: "approved", ids: Array.from({ length: 201 }, (_, i) => `x${i}`) })).status).toBe(400);
    expect((await call(huy, "POST", "/approvals/decisions", { decision: "maybe", ids: [sent[10]] })).status).toBe(400);
  });

  it("lists what I decided, latest decision first, across pages", async () => {
    // Spread the decisions over time (they were made within one second above).
    const decidedIds = (await owner.query<{ id: string }>("SELECT id FROM approvals WHERE approver_id = 'huy' AND status <> 'pending' ORDER BY id")).rows.map((x) => x.id);
    for (const [i, id] of decidedIds.entries())
      await owner.query("UPDATE approvals SET decided_at = now() - ($2 || ' minutes')::interval WHERE id = $1", [id, String((i * 7) % 5)]);
    const { pages, first } = await walk<Row>(huy, "/approvals?status=decided&limit=4", "approvals");
    const all = pages.flat();
    expect(all.map((a) => a.id).sort()).toEqual([...decidedIds].sort());
    expect(first.total).toBe(decidedIds.length);
    expect(first.amounts).toBeUndefined();
    expect(all.every((a) => a.status !== "pending")).toBe(true);
    const times = all.map((a) => Date.parse(a.decidedAt!));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(pages.slice(0, -1).every((p) => p.length === 4)).toBe(true);
  });
});

describe("past meetings, a page at a time", () => {
  it("lists them latest first across pages; upcoming ones are not among them", async () => {
    const mkEvent = async (title: string, startsAt: Date) => {
      const r = await call(lan, "POST", "/calendar/events", {
        title,
        kind: "meeting",
        startsAt: startsAt.toISOString(),
        endsAt: new Date(startsAt.getTime() + 30 * 60_000).toISOString(),
        attendeeIds: ["huy"],
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      return r.body.id as string;
    };
    const soon = await mkEvent("Planning", new Date(Date.now() + 86_400_000));
    const past: string[] = [];
    for (let i = 0; i < 12; i++) past.push(await mkEvent(`Retro ${i}`, new Date(Date.now() + (i + 2) * 3_600_000)));
    // Move them into the past; four share one start time, to the microsecond.
    for (const [i, id] of past.entries()) {
      const hours = i >= 4 && i < 8 ? 100 : 10 + i;
      await owner.query(
        "UPDATE calendar_events SET starts_at = now() - ($2 || ' hours')::interval, ends_at = now() - ($2 || ' hours')::interval + interval '30 minutes' WHERE id = $1",
        [id, String(hours)],
      );
    }
    await owner.query("UPDATE calendar_events SET starts_at = '2026-01-05 09:00:00.123456+00', ends_at = '2026-01-05 09:30:00+00' WHERE id = ANY($1)", [past.slice(4, 8)]);

    for (const who of [lan, huy]) {
      const { pages } = await walk<{ id: string; startsAt: string }>(who, "/meetings?when=past&limit=5", "meetings");
      expect(pages.map((p) => p.length)).toEqual([5, 5, 2]);
      const all = pages.flat();
      expect(all.map((m) => m.id).sort()).toEqual([...past].sort());
      const times = all.map((m) => Date.parse(m.startsAt));
      expect(times).toEqual([...times].sort((a, b) => b - a));
    }
    // Not invited: nothing.
    expect((await call(kim, "GET", "/meetings?when=past&limit=5")).body).toEqual({ meetings: [], nextCursor: null });

    const upcoming = (await call(lan, "GET", "/meetings")).body;
    expect(upcoming.meetings.map((m: { id: string }) => m.id)).toEqual([soon]);
    expect(upcoming.nextCursor).toBeNull();
    // The default page holds them all, as before paging.
    expect((await call(lan, "GET", "/meetings?when=past")).body.meetings).toHaveLength(12);
  });

  it("refuses a cursor it did not hand out", async () => {
    expect((await call(lan, "GET", "/meetings?when=past&cursor=nope")).status).toBe(400);
    expect((await call(lan, "GET", `/meetings?when=past&cursor=${Buffer.from(JSON.stringify(["not a time", "x"])).toString("base64url")}`)).status).toBe(400);
    expect((await call(lan, "GET", "/meetings?when=past&limit=500")).status).toBe(400);
  });
});
