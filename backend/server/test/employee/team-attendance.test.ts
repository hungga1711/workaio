import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import { migrate, signInternalToken, PRINCIPAL_HEADER } from "@workaio/service-kit";
import { newId, type Grant, type Principal } from "@workaio/shared";
import { createEmployeeApp } from "../../src/modules/employee/app.js";
import { resetTestDatabase } from "../test-db.js";

const SECRET = "dev-internal-secret-change-me-32bytes!";
const W = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const S = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "SELF" }));
const EMP = [...W("employee.profile.read"), ...S("attendance.read", "attendance.record")];
const mk = (id: string, g: Grant[]): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants: g });
const hr = mk("hr", [...EMP, ...W("member.manage", "attendance.read")]);
const boss = mk("boss", [...EMP, { permission: "attendance.read", scope: "TEAM" }]);
const staff = mk("m01", EMP);

// A Wednesday and the Saturday after it.
const DAY = "2026-10-07";
const SATURDAY = "2026-10-10";
/** 23 people under `boss`: 3 missed a check-out, 4 late, 5 in, 2 gone home, 2 on leave, 7 not in. */
const TEAM = Array.from({ length: 23 }, (_, i) => `m${String(i + 1).padStart(2, "0")}`);
const STATE_OF = (i: number) => (i < 3 ? "missed" : i < 7 ? "late" : i < 12 ? "in" : i < 14 ? "left" : i < 16 ? "leave" : "notIn");
const ORDER = ["missed", "late", "notIn", "in", "left", "leave", "off"];

interface Member {
  userId: string;
  displayName: string;
  state: string;
}
interface Page {
  scope: string;
  workingDay: boolean;
  total: number;
  counts: Record<string, number>;
  members: Member[];
  nextCursor: string | null;
}

let app: INestApplication;
let pool: pg.Pool;
let base: string;
async function call(p: Principal, path: string) {
  const res = await fetch(`${base}${path}`, { headers: { [PRINCIPAL_HEADER]: await signInternalToken({ principal: p, requestId: newId() }, SECRET) } });
  return { status: res.status, body: (await res.json()) as Page };
}
async function put(userId: string, body: unknown) {
  const res = await fetch(`${base}/employees/${userId}`, {
    method: "PUT",
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: hr, requestId: newId() }, SECRET) },
    body: JSON.stringify(body),
  });
  expect(res.status).toBeLessThan(300);
}
/** Every page of the list, following `nextCursor`. */
async function all(p: Principal, query: string) {
  const pages: Page[] = [];
  for (let cursor: string | null = null, i = 0; i < 50; i++) {
    const r: { status: number; body: Page } = await call(p, `/attendance/team?${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
    expect(r.status).toBe(200);
    pages.push(r.body);
    cursor = r.body.nextCursor;
    if (!cursor) break;
  }
  return pages;
}

beforeAll(async () => {
  await resetTestDatabase();
  await migrate(
    `postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`,
    fileURLToPath(new URL("../../migrations/employee", import.meta.url)),
    "employee",
  );
  pool = new pg.Pool({ connectionString: `postgres://workspace_employee:app_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`, max: 5 });
  app = await createEmployeeApp({ pool, internalSecret: SECRET });
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  await put("boss", { displayName: "Boss", departmentId: "dep-a" });
  await put("other", { displayName: "Other manager", departmentId: "dep-b" });
  // Names run against the ids (m01 is "Person 23"), so a page ordered by id would not pass for one ordered by name.
  for (const [i, id] of TEAM.entries()) await put(id, { displayName: `Person ${String(23 - i).padStart(2, "0")}`, departmentId: "dep-a", managerId: "boss" });
  for (const id of ["x1", "x2"]) await put(id, { displayName: `Elsewhere ${id}`, departmentId: "dep-b", managerId: "other" });
  for (const [i, id] of TEAM.entries()) {
    const state = STATE_OF(i);
    if (state === "notIn") continue;
    if (state === "leave") {
      await pool.query("INSERT INTO leave_requests (id, user_id, leave_type, start_date, end_date, days, status) VALUES ($1,$2,'annual',$3,$3,1,'approved')", [newId(), id, DAY]);
      continue;
    }
    await pool.query("INSERT INTO attendance (id, user_id, day, check_in, check_out, late_minutes, missed_checkout) VALUES ($1,$2,$3,$4,$5,$6,$7)", [
      newId(),
      id,
      DAY,
      `${DAY}T02:00:00Z`,
      state === "left" ? `${DAY}T10:00:00Z` : state === "missed" ? `${DAY}T02:00:00Z` : null,
      state === "late" ? 12 : 0,
      state === "missed",
    ]);
  }
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

describe("GET /attendance/team, paged", () => {
  it("gives a manager the whole team across pages: complete, no one twice, worst first, counts for everyone", async () => {
    const pages = await all(boss, `day=${DAY}&limit=5`);
    expect(pages).toHaveLength(5);
    expect(pages.map((p) => p.members.length)).toEqual([5, 5, 5, 5, 3]);
    const members = pages.flatMap((p) => p.members);
    expect(new Set(members.map((m) => m.userId)).size).toBe(23);
    expect(members.map((m) => m.userId).sort()).toEqual(TEAM);
    // Each person's state is the one their rows say, and the list runs in the screen's order, then by name.
    for (const m of members) expect(m.state).toBe(STATE_OF(TEAM.indexOf(m.userId)));
    const sorted = [...members].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.displayName.localeCompare(b.displayName));
    expect(members.map((m) => m.userId)).toEqual(sorted.map((m) => m.userId));
    // The summary is the team's on every page, not the page's.
    for (const p of pages) {
      expect(p).toMatchObject({ scope: "team", workingDay: true, total: 23 });
      expect(p.counts).toEqual({ missed: 3, late: 4, in: 5, left: 2, leave: 2, notIn: 7 });
    }
  });

  it("answers in one page when the team fits, as before", async () => {
    const r = (await call(boss, `/attendance/team?day=${DAY}`)).body;
    expect(r.members).toHaveLength(23);
    expect(r.nextCursor).toBeNull();
  });

  it("gives HR the company, and one department of it", async () => {
    const company = await all(hr, `day=${DAY}&limit=10`);
    expect(company[0]).toMatchObject({ scope: "company", total: 27 });
    expect(company.flatMap((p) => p.members)).toHaveLength(27);
    const dept = await all(hr, `day=${DAY}&limit=2&department=dep-b`);
    expect(dept[0]!.total).toBe(3);
    expect(
      dept
        .flatMap((p) => p.members)
        .map((m) => m.userId)
        .sort(),
    ).toEqual(["other", "x1", "x2"]);
  });

  it("calls an absence a day off on a non-working day", async () => {
    const r = (await call(boss, `/attendance/team?day=${SATURDAY}&limit=3`)).body;
    expect(r).toMatchObject({ workingDay: false, total: 23, counts: { off: 23 } });
    expect(r.members.every((m) => m.state === "off")).toBe(true);
  });

  it("shows nothing to someone without a team grant, and refuses a made-up cursor", async () => {
    const r = (await call(staff, `/attendance/team?day=${DAY}&limit=5`)).body;
    expect(r).toMatchObject({ scope: "none", members: [], total: 0, nextCursor: null });
    // A manager's cursor does not widen an employee's view.
    const cursor = (await call(boss, `/attendance/team?day=${DAY}&limit=5`)).body.nextCursor!;
    expect((await call(staff, `/attendance/team?day=${DAY}&limit=5&cursor=${encodeURIComponent(cursor)}`)).body.members).toEqual([]);
    expect((await call(boss, `/attendance/team?day=${DAY}&cursor=nonsense`)).status).toBe(400);
  });
});
