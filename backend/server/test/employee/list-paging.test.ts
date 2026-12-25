import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import { migrate, signInternalToken, PRINCIPAL_HEADER } from "@workaio/service-kit";
import { newId, type Grant, type Principal } from "@workaio/shared";
import { createEmployeeApp } from "../../src/modules/employee/app.js";
import { resetTestDatabase } from "../test-db.js";

// The people lists of Chấm công and Nghỉ phép (monthly report, period summary, leave balances, all requests, who is
// off, correction requests): none stops at a row count. Each is read a page at a time until `nextCursor` is null,
// everyone comes exactly once and in order, and the totals describe the whole company whatever the page.

const SECRET = "dev-internal-secret-change-me-32bytes!";
const DB = process.env.TEST_DATABASE ?? "workaio_test";
const OWNER_URL = `postgres://workspace_owner:owner_pw@localhost:5432/${DB}`;
const W = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const S = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "SELF" }));
const EMP = [...W("employee.profile.read"), ...S("employee.profile.edit", "leave.request", "attendance.record", "attendance.read")];
const mk = (id: string, g: Grant[] = EMP): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants: g });
const hr = mk("hr", [...EMP, ...W("member.manage", "leave.approve", "attendance.read")]);
const boss = mk("boss", [...EMP, { permission: "attendance.read", scope: "TEAM" }]);
/** Twelve people under one manager; two share a name, so the order needs its tie-break. */
const PEOPLE = Array.from({ length: 12 }, (_, i) => ({ id: `nv${String(i).padStart(2, "0")}`, name: i === 7 ? "Nhân viên 06" : `Nhân viên ${String(i).padStart(2, "0")}` }));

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

/** Every page of a list (`key` names its rows), following `nextCursor` to the end. */
async function walk<R>(p: Principal, path: string, key: string): Promise<{ pages: R[][]; all: R[]; first: Record<string, unknown> }> {
  const pages: R[][] = [];
  let first: Record<string, unknown> = {};
  let cursor: string | null = null;
  for (let i = 0; i < 200; i++) {
    const r = await call(p, "GET", `${path}${path.includes("?") ? "&" : "?"}${cursor ? `cursor=${encodeURIComponent(cursor)}` : ""}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    if (i === 0) first = r.body;
    pages.push(r.body[key] as R[]);
    if (!r.body.nextCursor) return { pages, all: pages.flat(), first };
    expect(r.body.nextCursor).not.toBe(cursor);
    cursor = r.body.nextCursor as string;
  }
  throw new Error("the list never ended");
}
const once = (ids: string[]) => expect(new Set(ids).size).toBe(ids.length);

beforeAll(async () => {
  await resetTestDatabase();
  await migrate(OWNER_URL, fileURLToPath(new URL("../../migrations/employee", import.meta.url)), "employee");
  app = await createEmployeeApp({ pool: new pg.Pool({ connectionString: `postgres://workspace_employee:app_pw@localhost:5432/${DB}`, max: 5 }), internalSecret: SECRET });
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  owner = new pg.Client(`${OWNER_URL}?options=-c%20search_path%3Demployee`);
  await owner.connect();
  await call(hr, "PUT", "/employees/boss", { displayName: "Sếp" });
  for (const p of PEOPLE) expect((await call(hr, "PUT", `/employees/${p.id}`, { displayName: p.name, managerId: "boss" })).status).toBeLessThan(300);
  // March 2027: everyone was in on the 1st (two of them never checked out), half of them late on the 2nd.
  for (const [i, p] of PEOPLE.entries()) {
    await owner.query("INSERT INTO attendance (id, user_id, day, check_in, check_out, missed_checkout) VALUES ($1,$2,'2027-03-01','2027-03-01T01:00:00Z',$3,$4)", [
      newId(),
      p.id,
      i < 2 ? "2027-03-01T01:00:00Z" : "2027-03-01T09:00:00Z",
      i < 2,
    ]);
    if (i % 2 === 0)
      await owner.query(
        "INSERT INTO attendance (id, user_id, day, check_in, check_out, late_minutes) VALUES ($1,$2,'2027-03-02','2027-03-02T02:00:00Z','2027-03-02T10:00:00Z',30)",
        [newId(), p.id],
      );
  }
});

afterAll(async () => {
  await owner?.end();
  await app?.close();
});

describe("people lists are paged, never cut off", () => {
  it("the monthly attendance report: everyone once, by name, with company totals on every page", async () => {
    type Row = { userId: string; displayName: string; days: number; open: number; lateDays: number; hours: number; leaveDays: number };
    const { pages, all, first } = await walk<Row>(hr, "/attendance/report?month=2027-03&limit=5", "employees");
    expect(pages.map((p) => p.length)).toEqual([5, 5, 3]); // 12 people and their manager
    once(all.map((r) => r.userId));
    expect(all.map((r) => r.displayName)).toEqual([...all.map((r) => r.displayName)].sort((a, b) => a.localeCompare(b, "en")));
    // The two with the same name follow each other, each once.
    expect(all.filter((r) => r.displayName === "Nhân viên 06").map((r) => r.userId)).toEqual(["nv06", "nv07"]);
    expect(first).toMatchObject({ month: "2027-03", total: 13, openTotal: 2 });
    expect(all.reduce((n, r) => n + r.open, 0)).toBe(2);
    expect(all.find((r) => r.userId === "nv00")).toMatchObject({ days: 2, open: 1, lateDays: 1, hours: 8 });
    expect(all.find((r) => r.userId === "nv03")).toMatchObject({ days: 1, open: 0, lateDays: 0, hours: 8 });
    // The second page says the same about the company.
    const second = await call(hr, "GET", `/attendance/report?month=2027-03&limit=5&cursor=${encodeURIComponent(first.nextCursor as string)}`);
    expect(second.body).toMatchObject({ total: 13, openTotal: 2 });
    // Without a limit a company this small comes whole, and says so.
    const whole = (await call(hr, "GET", "/attendance/report?month=2027-03")).body;
    expect(whole.employees).toHaveLength(13);
    expect(whole.nextCursor).toBeNull();
    expect((await call(hr, "GET", "/attendance/report?month=2027-03&cursor=nonsense")).status).toBe(400);
    expect((await call(boss, "GET", "/attendance/report?month=2027-03")).status).toBe(403);
  });

  it("the period summary: the company for HR and the reporting line for a manager, each a page at a time", async () => {
    type Row = { userId: string; presentDays: number; lateDays: number };
    const q = "/attendance/summary?from=2027-03-01&to=2027-03-05";
    const company = await walk<Row>(hr, `${q}&limit=4`, "people");
    expect(company.pages.map((p) => p.length)).toEqual([4, 4, 4, 1]);
    once(company.all.map((r) => r.userId));
    expect(company.first).toMatchObject({ scope: "company", total: 13 });
    expect(company.all.find((r) => r.userId === "nv00")).toMatchObject({ presentDays: 2, lateDays: 1 });
    const team = await walk<Row>(boss, `${q}&limit=5`, "people");
    expect(team.first).toMatchObject({ scope: "team", total: 13 });
    expect(team.all).toHaveLength(13); // the twelve reports and the manager
    const one = (await call(hr, "GET", `${q}&userId=nv03`)).body;
    expect(one).toMatchObject({ total: 1, nextCursor: null });
    expect((await call(hr, "GET", `${q}&cursor=nonsense`)).status).toBe(400);
  });

  it("leave balances: everyone once, and how many have none counts the whole company", async () => {
    for (const p of PEOPLE.slice(0, 4)) await call(hr, "PUT", `/leave/balances/${p.id}`, { type: "annual", year: 2027, entitledDays: 12 });
    type Row = { userId: string; entitled: number | null };
    const { pages, all, first } = await walk<Row>(hr, "/leave/balances?year=2027&type=annual&limit=6", "employees");
    expect(pages.map((p) => p.length)).toEqual([6, 6, 1]);
    once(all.map((r) => r.userId));
    expect(first).toMatchObject({ year: 2027, type: "annual", total: 13, missing: 9 });
    expect(all.filter((r) => r.entitled === null)).toHaveLength(9);
    expect((await call(hr, "GET", "/leave/balances?year=2027&type=annual&userId=nv01")).body).toMatchObject({ total: 1, missing: 0, nextCursor: null });
  });

  it("every leave request for HR: pending first, then newest, a page at a time", async () => {
    // One day each in April 2027; the first three are approved, so they come after the nine still waiting.
    const ids: string[] = [];
    for (const [i, p] of PEOPLE.entries()) {
      const day = `2027-04-${String(5 + i).padStart(2, "0")}`;
      const r = await call(mk(p.id), "POST", "/leave", { type: "unpaid", startDate: day, endDate: day });
      if (r.status === 400) continue; // a weekend day
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      ids.push(r.body.id);
    }
    for (const id of ids.slice(0, 3)) expect((await call(boss, "POST", `/leave/${id}/decision`, { decision: "approved" })).status).toBe(204);
    type Row = { id: string; status: string; createdAt: string };
    const { pages, all, first } = await walk<Row>(hr, "/leave/requests?status=all&limit=4", "requests");
    expect(all).toHaveLength(ids.length);
    expect(pages.every((p) => p.length <= 4)).toBe(true);
    once(all.map((r) => r.id));
    expect(first.total).toBe(ids.length);
    const firstDecided = all.findIndex((r) => r.status !== "pending");
    expect(firstDecided).toBe(ids.length - 3);
    expect(all.slice(firstDecided).every((r) => r.status === "approved")).toBe(true);
    // Newest first within each part.
    for (const part of [all.slice(0, firstDecided), all.slice(firstDecided)]) expect(part.map((r) => r.createdAt)).toEqual([...part.map((r) => r.createdAt)].sort().reverse());
    expect((await walk<Row>(hr, "/leave/requests?status=pending&limit=4", "requests")).all).toHaveLength(ids.length - 3);
    expect((await call(hr, "GET", "/leave/requests?cursor=nonsense")).status).toBe(400);

    // Who is off, for the manager: every request of the period, by start date.
    type Out = { userId: string; startDate: string };
    const out = await walk<Out>(boss, "/leave/out?from=2027-04-01&to=2027-04-30&limit=5", "out");
    expect(out.all).toHaveLength(ids.length);
    expect(out.pages.every((p) => p.length <= 5)).toBe(true);
    expect(out.all.map((r) => r.startDate)).toEqual([...out.all.map((r) => r.startDate)].sort());
    once(out.all.map((r) => `${r.userId}:${r.startDate}`));
    expect((await call(boss, "GET", "/leave/out?from=2027-04-01&to=2027-04-30")).body.nextCursor).toBeNull();
  });

  it("attendance correction requests: the approver's queue of pending ones, counted whole", async () => {
    const made: string[] = [];
    for (const p of PEOPLE.slice(0, 7)) {
      const r = await call(mk(p.id), "POST", "/attendance/corrections", {
        day: "2027-03-01",
        checkIn: "2027-03-01T01:00:00Z",
        checkOut: "2027-03-01T10:00:00Z",
        reason: "quên chấm ra",
      });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      made.push(r.body.id);
    }
    expect((await call(boss, "POST", `/attendance/corrections/${made[0]}/decision`, { decision: "rejected" })).status).toBe(204);
    type Row = { id: string; status: string };
    const pending = await walk<Row>(boss, "/attendance/corrections?role=approver&status=pending&limit=4", "corrections");
    expect(pending.pages.map((p) => p.length)).toEqual([4, 2]);
    expect(pending.first.total).toBe(6);
    expect(pending.all.every((r) => r.status === "pending")).toBe(true);
    once(pending.all.map((r) => r.id));
    // Without the filter the decided one is there too; HR sees every pending one; a person sees their own.
    expect((await walk<Row>(boss, "/attendance/corrections?role=approver&limit=3", "corrections")).all).toHaveLength(7);
    expect((await walk<Row>(hr, "/attendance/corrections?role=approver&status=pending&limit=5", "corrections")).all).toHaveLength(6);
    const mine = (await call(mk("nv01"), "GET", "/attendance/corrections")).body;
    expect(mine).toMatchObject({ total: 1, nextCursor: null });
    expect(mine.corrections.map((r: Row) => r.id)).toEqual([made[1]]);
    expect((await call(boss, "GET", "/attendance/corrections?role=approver&cursor=nonsense")).status).toBe(400);
  });
});
