import { expect, test, type Page } from "@playwright/test";
import { api, setupWorkspace } from "./helpers";

/**
 * The company's work week (Admin › Holidays): the calendar mutes the days the company does not work, what repeats on
 * "working days" names and follows them, and a leave request starts on a working day. Sunday to Thursday, then six days.
 */
const VN = "Asia/Ho_Chi_Minh";
const weekdayIn = (at: string | Date) => new Intl.DateTimeFormat("en-US", { timeZone: VN, weekday: "short" }).format(new Date(at));
/** The next day (from tomorrow on) that is this weekday in Vietnam, at 10:00 there. */
function coming(weekday: string): Date {
  const d = new Date(Date.now() + 86400_000);
  d.setUTCHours(3, 0, 0, 0);
  while (weekdayIn(d) !== weekday) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

async function setWeek(page: Page, workWeek: number[]) {
  const s = (await api(page, "GET", "employee/settings")).body;
  expect((await api(page, "PUT", "employee/settings", { workWeek, shift: s.shift, leavePolicy: s.leavePolicy })).status).toBe(200);
}

/** The weekdays (Mon…Sun, by the day key) the month grid mutes this month. */
async function mutedWeekdays(page: Page): Promise<string[]> {
  await page.goto("/app/work/calendar");
  await page.getByRole("radio", { name: "Tháng" }).click();
  await expect(page.locator("[data-day]").first()).toBeVisible();
  const days = await page.locator("[data-day][data-day-off]").evaluateAll((els) => els.map((el) => el.getAttribute("data-day")!));
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return [...new Set(days.map((d) => names[new Date(`${d}T00:00:00Z`).getUTCDay()]!))].sort();
}

/** Finishes a task that repeats on working days, due on that weekday; answers the weekday its successor is due on. */
async function nextAfter(page: Page, weekday: string): Promise<string> {
  const t = (await api(page, "POST", "work/tasks", { title: `Báo cáo ngày ${weekday}`, dueAt: coming(weekday).toISOString(), recurrence: "weekdays" })).body;
  expect((await api(page, "PATCH", `work/tasks/${t.id}`, { expectedVersion: t.version, status: "done" })).status).toBe(200);
  const detail = (await api(page, "GET", `work/tasks/${t.id}`)).body;
  const recurred = detail.activity.find((a: { action: string }) => a.action === "recurred");
  return weekdayIn((await api(page, "GET", `work/tasks/${recurred.changes.nextTaskId}`)).body.task.dueAt);
}

test("the calendar, repeating work and leave follow a Sunday–Thursday week, then a six-day week", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const run = Date.now().toString(36);
  await setupWorkspace(page, { company: `Tuan ${run}`, name: "Lê Minh", email: `tuan-${run}@example.com` });

  // Monday to Friday until an admin says otherwise.
  expect(await mutedWeekdays(page)).toEqual(["Sat", "Sun"]);

  // Sunday to Thursday: Friday and Saturday are the days off.
  await setWeek(page, [7, 1, 2, 3, 4]);
  expect(await mutedWeekdays(page)).toEqual(["Fri", "Sat"]);
  await page.getByRole("radio", { name: "Tuần", exact: true }).click();
  await expect(page.locator("[data-day][data-day-off]")).toHaveCount(2);
  // "Working days" in the repeat menu names the company's days.
  await page.getByRole("button", { name: "Tạo lịch" }).first().click();
  const dlg = page.getByRole("dialog", { name: "Tạo lịch" });
  await dlg.getByRole("button", { name: "Lặp lại" }).click();
  await expect(page.getByRole("option", { name: "Các ngày làm việc (CN–Th 5)" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // The work module hears of the change through an event: a daily task due on Thursday comes back on Sunday.
  await expect.poll(() => nextAfter(page, "Thu"), { timeout: 30_000 }).toBe("Sun");
  // Leave: Friday and Saturday hold no working day; Thursday to Monday is three.
  const fri = coming("Fri").toISOString().slice(0, 10);
  const sat = new Date(coming("Fri").getTime() + 86400_000).toISOString().slice(0, 10);
  await expect.poll(async () => (await api(page, "GET", "employee/me")).body.profile !== null, { timeout: 30_000 }).toBe(true);
  expect((await api(page, "POST", "employee/leave", { type: "unpaid", startDate: fri, endDate: sat })).body).toMatchObject({ error: "no_working_days" });
  // The month's sheet names the week it counted.
  await page.goto("/admin/workspace/attendance");
  await expect(page.getByText(/ngày làm việc \(CN–Th 5\)/)).toBeVisible();

  // Six days: only Sunday is off, and a Friday task comes back on Saturday.
  await setWeek(page, [1, 2, 3, 4, 5, 6]);
  expect(await mutedWeekdays(page)).toEqual(["Sun"]);
  await expect.poll(() => nextAfter(page, "Fri"), { timeout: 30_000 }).toBe("Sat");
  await page.goto("/admin/workspace/attendance");
  await expect(page.getByText(/ngày làm việc \(Th 2–Th 7\)/)).toBeVisible();
});
