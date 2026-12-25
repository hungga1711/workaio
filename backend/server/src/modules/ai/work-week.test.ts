import { beforeEach, describe, expect, it } from "vitest";
import type { ServiceClient } from "@workaio/service-kit";
import type { Principal } from "@workaio/shared";
import { forgetWorkWeek, workWeekFor, workWeekIn, workWeekLine } from "./work-week.js";

const p: Principal = { type: "user", id: "lan", teamIds: [], departmentId: null, grants: [] };
const client = (answer: () => Promise<unknown>) => ({ request: answer }) as unknown as ServiceClient;

describe("the work week in prompts", () => {
  beforeEach(forgetWorkWeek);

  it("says nothing for Monday to Friday", () => {
    expect(workWeekLine([1, 2, 3, 4, 5])).toBe("");
    expect(workWeekIn("Times are in Asia/Ho_Chi_Minh.")).toBeUndefined();
  });

  it("names the days and the end of the week, and reads them back", () => {
    const line = workWeekLine([7, 1, 2, 3, 4]);
    expect(line).toContain("Working days: 1,2,3,4,7 (Monday, Tuesday, Wednesday, Thursday, Sunday)");
    expect(line).toContain('"the end of the week" is Thursday');
    expect(workWeekIn(`Times are in Asia/Riyadh. ${line}`)).toEqual([1, 2, 3, 4, 7]);
    expect(workWeekLine([1, 2, 3, 4, 5, 6])).toContain("runs Monday to Saturday");
  });

  it("reads the week from the employee module, keeps it a minute, and falls back to Monday–Friday", async () => {
    let calls = 0;
    const employee = client(async () => (calls++, { workWeek: [7, 1, 2, 3, 4] }));
    expect(await workWeekFor(employee, p, 1_000)).toEqual([1, 2, 3, 4, 7]);
    expect(await workWeekFor(employee, p, 30_000)).toEqual([1, 2, 3, 4, 7]);
    expect(calls).toBe(1);
    await workWeekFor(employee, p, 62_000);
    expect(calls).toBe(2);
    forgetWorkWeek();
    const down = client(() => Promise.reject(new Error("down")));
    expect(await workWeekFor(down, p)).toEqual([1, 2, 3, 4, 5]);
  });
});
