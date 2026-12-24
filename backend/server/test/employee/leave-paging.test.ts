import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import { migrate, signInternalToken, PRINCIPAL_HEADER } from "@workaio/service-kit";
import { newId, type Grant, type Principal } from "@workaio/shared";
import { createEmployeeApp } from "../../src/modules/employee/app.js";
import { resetTestDatabase } from "../test-db.js";

// Leave requests a page at a time (Work › Requests reads them next to approvals), and "approve selected" as one call.

const SECRET = "dev-internal-secret-change-me-32bytes!";
const OWNER_URL = `postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`;
const W = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const S = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "SELF" }));
const EMP = [...W("employee.profile.read"), ...S("employee.profile.edit", "leave.request")];
const mk = (id: string, g: Grant[] = EMP): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants: g });
const hr = mk("hr", [...EMP, ...W("member.manage", "leave.approve")]);
const minh = mk("minh");
const lan = mk("lan");
const huy = mk("huy");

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

type Row = { id: string; status: string; createdAt: string; decidedAt: string | null };
async function walk(p: Principal, path: string) {
  const pages: Row[][] = [];
  let first: Record<string, unknown> = {};
  let cursor: string | null = null;
  for (let i = 0; i < 100; i++) {
    const r = await call(p, "GET", `${path}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    if (i === 0) first = r.body;
    pages.push(r.body.requests);
    if (!r.body.nextCursor) return { pages, first };
    expect(r.body.nextCursor).not.toBe(cursor);
    cursor = r.body.nextCursor;
  }
  throw new Error("the list never ended");
}

/** Mondays from 2027-01-04: one unpaid day each, so no balance is needed and no two overlap. */
const monday = (i: number) => new Date(Date.UTC(2027, 0, 4 + 7 * i)).toISOString().slice(0, 10);
const lanAsks: string[] = [];

beforeAll(async () => {
  await resetTestDatabase();
  await migrate(OWNER_URL, fileURLToPath(new URL("../../migrations/employee", import.meta.url)), "employee");
  app = await createEmployeeApp({
    pool: new pg.Pool({ connectionString: `postgres://workspace_employee:app_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`, max: 5 }),
    internalSecret: SECRET,
  });
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  owner = new pg.Client(`${OWNER_URL}?options=-c%20search_path%3Demployee`);
  await owner.connect();
  await call(hr, "PUT", "/employees/minh", { displayName: "Minh Le", title: "Manager" });
  await call(hr, "PUT", "/employees/lan", { displayName: "Lan Nguyen", title: "Engineer", managerId: "minh" });
  await call(hr, "PUT", "/employees/huy", { displayName: "Huy Tran", title: "Sales", managerId: "minh" });
  for (let i = 0; i < 13; i++) {
    const r = await call(lan, "POST", "/leave", { type: "unpaid", startDate: monday(i), endDate: monday(i) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    lanAsks.push(r.body.id);
  }
  // Several asked in the same instant: the id breaks the tie.
  await owner.query("UPDATE leave_requests SET created_at = '2026-01-05 09:00:00.123456+00' WHERE id = ANY($1)", [lanAsks.slice(3, 9)]);
});

afterAll(async () => {
  await owner?.end();
  await app?.close();
});

describe("leave requests, a page at a time", () => {
  it("lists what waits for the approver oldest first, across pages, each once, with the total", async () => {
    const { pages, first } = await walk(minh, "/leave?role=approver&status=pending&limit=5");
    expect(pages.map((p) => p.length)).toEqual([5, 5, 3]);
    const all = pages.flat();
    expect(all.map((x) => x.id).sort()).toEqual([...lanAsks].sort());
    const times = all.map((x) => Date.parse(x.createdAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(first.total).toBe(13);
  });

  it("lists my own newest first; without paging words the answer is as before", async () => {
    const mine = await walk(lan, "/leave?role=requester&limit=6");
    expect(mine.pages.map((p) => p.length)).toEqual([6, 6, 1]);
    expect(mine.first.total).toBe(13);
    const plain = (await call(lan, "GET", "/leave")).body;
    expect(plain.requests).toHaveLength(13);
    expect(plain.nextCursor).toBeNull();
    const times = (plain.requests as Row[]).map((x) => Date.parse(x.createdAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect((await call(huy, "GET", "/leave?role=approver&status=pending")).body).toMatchObject({ requests: [], total: 0, nextCursor: null });
  });

  it("refuses a cursor it did not hand out", async () => {
    expect((await call(minh, "GET", "/leave?role=approver&cursor=nope")).status).toBe(400);
    expect((await call(minh, "GET", `/leave?cursor=${Buffer.from(JSON.stringify(["soon", "x"])).toString("base64url")}`)).status).toBe(400);
    expect((await call(minh, "GET", "/leave?limit=0")).status).toBe(400);
  });
});

describe("approve selected leave", () => {
  const decidedEvents = async () => Number((await owner.query("SELECT count(*) AS n FROM outbox WHERE type = 'employee.leave.decided.v1'")).rows[0].n);

  it("decides the whole selection in one call, and again changes nothing", async () => {
    const before = await decidedEvents();
    const ids = lanAsks.slice(0, 4);
    const r = await call(minh, "POST", "/leave/decisions", { decision: "approved", ids });
    expect(r.status).toBe(200);
    expect(r.body.results).toEqual(ids.map((id) => ({ id, ok: true })));
    expect((await decidedEvents()) - before).toBe(4);
    expect((await owner.query("SELECT count(*)::int AS n FROM leave_requests WHERE id = ANY($1) AND status = 'approved' AND decided_by = 'minh'", [ids])).rows[0].n).toBe(4);
    const again = await call(minh, "POST", "/leave/decisions", { decision: "approved", ids });
    expect(again.body.results).toEqual(ids.map((id) => ({ id, ok: true, already: true })));
    expect((await decidedEvents()) - before).toBe(4);
    expect((await call(minh, "GET", "/leave?role=approver&status=pending&limit=1")).body.total).toBe(9);
  });

  it("decides what it may and names the rest: not the approver, no balance left, already refused, unknown", async () => {
    // Huy asks for four single days of annual leave, then his balance is set to two: the third and fourth cannot be granted.
    await call(hr, "PUT", "/leave/balances/huy", { type: "annual", year: 2027, entitledDays: 4 });
    const annual: string[] = [];
    for (let i = 0; i < 4; i++) annual.push((await call(huy, "POST", "/leave", { type: "annual", startDate: monday(20 + i), endDate: monday(20 + i) })).body.id);
    expect(annual.every(Boolean)).toBe(true);
    await call(hr, "PUT", "/leave/balances/huy", { type: "annual", year: 2027, entitledDays: 2 });
    const refused = lanAsks[4]!;
    expect((await call(minh, "POST", `/leave/${refused}/decision`, { decision: "rejected", note: "release week" })).status).toBe(204);

    // Lan is nobody's approver.
    expect((await call(lan, "POST", "/leave/decisions", { decision: "approved", ids: [annual[0], lanAsks[5]] })).body.results).toEqual([
      { id: annual[0], ok: false, error: "forbidden" },
      { id: lanAsks[5], ok: false, error: "forbidden" },
    ]);

    const r = await call(minh, "POST", "/leave/decisions", { decision: "approved", ids: [...annual, refused, "nope", lanAsks[5], lanAsks[0]] });
    expect(r.status).toBe(200);
    expect(r.body.results).toEqual([
      { id: annual[0], ok: true },
      { id: annual[1], ok: true },
      { id: annual[2], ok: false, error: "insufficient_balance" },
      { id: annual[3], ok: false, error: "insufficient_balance" },
      { id: refused, ok: false, error: "already_decided", status: "rejected" },
      { id: "nope", ok: false, error: "not_found" },
      { id: lanAsks[5], ok: true },
      { id: lanAsks[0], ok: true, already: true },
    ]);
    // A refused one rolled back whole: still waiting, and the balance counts only the two granted days.
    const rows = (await owner.query<{ id: string; status: string }>("SELECT id, status FROM leave_requests WHERE id = ANY($1)", [annual])).rows;
    expect(annual.map((id) => rows.find((x) => x.id === id)!.status)).toEqual(["approved", "approved", "pending", "pending"]);
    expect(Number((await owner.query("SELECT used_days FROM leave_balances WHERE user_id = 'huy' AND leave_type = 'annual' AND year = 2027")).rows[0].used_days)).toBe(2);
  });

  it("a refusal in bulk needs its reason, said once before anything is decided", async () => {
    const ids = lanAsks.slice(6, 8);
    const bare = await call(minh, "POST", "/leave/decisions", { decision: "rejected", ids });
    expect(bare.status).toBe(400);
    expect((await owner.query("SELECT count(*)::int AS n FROM leave_requests WHERE id = ANY($1) AND status = 'pending'", [ids])).rows[0].n).toBe(2);
    expect((await call(minh, "POST", "/leave/decisions", { decision: "rejected", note: "audit week", ids })).body.results).toEqual(ids.map((id) => ({ id, ok: true })));
    expect((await call(minh, "POST", "/leave/decisions", { decision: "approved", ids: [] })).status).toBe(400);
  });

  it("what I decided comes latest decision first", async () => {
    const { pages, first } = await walk(minh, "/leave?role=approver&status=decided&limit=3");
    const all = pages.flat();
    expect(first.total).toBe(all.length);
    expect(all.every((x) => x.status !== "pending" && x.decidedAt)).toBe(true);
    const times = all.map((x) => Date.parse(x.decidedAt!));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(new Set(all.map((x) => x.id)).size).toBe(all.length);
  });
});
