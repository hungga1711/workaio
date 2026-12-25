import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import { migrate, PRINCIPAL_HEADER, signInternalToken } from "@workaio/service-kit";
import { newId, type Grant, type Principal } from "@workaio/shared";
import { createEmployeeApp } from "../../src/modules/employee/app.js";
import { grantYearlyLeave } from "../../src/modules/employee/leave-grant.js";
import { resetTestDatabase } from "../test-db.js";

// Asking in December for January: the balance of next year is granted on 1 January, so the request draws on what the
// policy will give (leave-grant.ts, advanceNextYear), and the real grant replaces that figure without losing days taken.

const SECRET = "dev-internal-secret-change-me-32bytes!";
const DB = process.env.TEST_DATABASE ?? "workaio_test";
const OWNER_URL = `postgres://workspace_owner:owner_pw@localhost:5432/${DB}`;
const W = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const S = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "SELF" }));
const EMP = [...W("employee.profile.read"), ...S("employee.profile.edit", "leave.request")];
const mk = (id: string, grants: Grant[] = EMP): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants });
const hr = mk("hr", [...EMP, ...W("member.manage", "leave.approve", "workspace.configure")]);
const lan = mk("lan");
const next = new Date().getUTCFullYear() + 1;

let app: INestApplication;
let base: string;
let owner: pg.Client;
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
const balance = async (year = next) =>
  (
    await owner.query(
      "SELECT entitled_days::float AS entitled, used_days::float AS used, advance FROM leave_balances WHERE user_id = 'lan' AND leave_type = 'annual' AND year = $1",
      [year],
    )
  ).rows[0];
/** The Monday to Friday of the `n`th full week of March. */
const week = (year: number, n: number) => {
  const d = new Date(Date.UTC(year, 2, 1));
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  d.setUTCDate(d.getUTCDate() + 7 * n);
  const end = new Date(d.getTime() + 4 * 86400_000);
  return { type: "annual", startDate: d.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) };
};

beforeAll(async () => {
  await resetTestDatabase();
  await migrate(OWNER_URL, fileURLToPath(new URL("../../migrations/employee", import.meta.url)), "employee");
  pool = new pg.Pool({ connectionString: `postgres://workspace_employee:app_pw@localhost:5432/${DB}`, max: 5 });
  app = await createEmployeeApp({ pool, internalSecret: SECRET });
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  owner = new pg.Client(`${OWNER_URL}?options=-c%20search_path%3Demployee`);
  await owner.connect();
  await call(hr, "PUT", "/employees/boss", { displayName: "Sếp" });
  await call(hr, "PUT", "/employees/lan", { displayName: "Lan", managerId: "boss" });
});
afterAll(async () => {
  await owner?.end();
  await app?.close();
});

describe("leave asked for before its year is granted", () => {
  it("is refused while the company grants leave by hand", async () => {
    const r = await call(lan, "POST", "/leave", week(next, 0));
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ error: "insufficient_balance", available: 0 });
    expect(await balance()).toBeUndefined();
  });

  it("draws on next year's allowance when it is granted by itself, up to that allowance, and no further year", async () => {
    await owner.query(
      "INSERT INTO employee_settings (leave_auto_grant, leave_type_code, leave_default_days, leave_carry_over_max, leave_last_granted_year) VALUES (true, 'annual', 8, 3, $1)",
      [next - 1],
    );
    const r = await call(lan, "POST", "/leave", week(next, 0));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await balance()).toEqual({ entitled: 8, used: 0, advance: true });
    // Five of eight are asked for: five more do not fit.
    expect((await call(lan, "POST", "/leave", week(next, 1))).body).toMatchObject({ error: "insufficient_balance", available: 3 });
    expect((await call(lan, "POST", "/leave", week(next + 1, 0))).status).toBe(409);
    expect((await call(hr, "POST", `/leave/${r.body.id}/decision`, { decision: "approved" })).status).toBe(204);
    expect(await balance()).toEqual({ entitled: 8, used: 5, advance: true });
  });

  it("does not take next year's pending days off this year's balance on the profile", async () => {
    await call(hr, "PUT", "/leave/balances/lan", { type: "annual", year: next - 1, entitledDays: 10 });
    const half = week(next, 1).startDate;
    expect((await call(lan, "POST", "/leave", { type: "annual", startDate: half, endDate: half })).status).toBe(201);
    expect((await call(lan, "GET", "/me")).body.leaveBalances).toEqual([{ type: "annual", entitled: 10, used: 0, pending: 0 }]);
  });

  it("becomes the real figure on 1 January: carry-over added, days taken kept, once", async () => {
    const january = new Date(Date.UTC(next, 0, 2, 12));
    expect(await grantYearlyLeave(pool, january)).toBe(1);
    expect(await balance()).toEqual({ entitled: 11, used: 5, advance: false });
    expect(await grantYearlyLeave(pool, january)).toBe(0);
  });
});
