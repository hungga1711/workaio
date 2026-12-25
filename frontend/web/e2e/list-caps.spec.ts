import { expect, test } from "@playwright/test";
import { api, setupWorkspace } from "./helpers";

// No list stops at a row count without saying so: a list longer than its first page shows all of its rows (the
// task list reads the rest behind the screen, the channel browser grows as its end comes near and searches every
// channel, not only the ones on screen).

const run = Date.now().toString(36);

test("my tasks beyond the first page are all listed, and the CSV export holds a whole project", async ({ page }) => {
  test.setTimeout(240_000);
  await setupWorkspace(page, { company: `Caps ${run}`, name: "Lan Trần", email: `caps-${run}@example.com` });
  const project = (await api(page, "POST", "work/projects", { name: "Dự án dài" })).body as { id: string };
  expect(project.id).toBeTruthy();
  // 230 tasks in the project (its list is read 200 at a time), 120 of them undated; all are mine (50 at a time).
  for (let i = 1; i <= 230; i += 10)
    await Promise.all(
      Array.from({ length: 10 }, (_, k) => i + k).map((n) =>
        api(page, "POST", "work/tasks", {
          title: `Việc số ${String(n).padStart(3, "0")}`,
          projectId: project.id,
          ...(n % 2 ? { dueAt: new Date(Date.now() + n * 3600_000).toISOString() } : {}),
        }),
      ),
    );
  const first = (await api(page, "GET", "work/tasks")).body as { tasks: unknown[]; nextCursor: string | null };
  expect(first.tasks).toHaveLength(50);
  expect(first.nextCursor).toBeTruthy();

  await page.goto("/app/work/tasks?view=mine");
  // The last task by due date order (an undated one) is on a later page: it shows once the rest is read.
  await expect(page.locator("[data-rest-of-tasks]")).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByText("Việc số 230", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Việc số 001", { exact: true }).first()).toBeVisible();

  await page.goto(`/app/work/tasks?project=${project.id}&view=list`);
  await expect(page.locator("[data-rest-of-tasks]")).toHaveCount(0, { timeout: 60_000 });
  await expect(page.getByText("Việc số 228", { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  // The export follows the cursor to the last page: a header and 230 rows.
  const csv = await (await page.request.get(`/app/work/export?projectId=${project.id}`)).text();
  expect(csv.match(/Việc số \d{3}/g)).toHaveLength(230);
});

test("channels to join: the list grows a page at a time and the search reads every channel", async ({ page, browser }) => {
  test.setTimeout(240_000);
  await setupWorkspace(page, { company: `Caps kênh ${run}`, name: "Lan Trần", email: `caps-k-${run}@example.com` });
  const invited = (await api(page, "POST", "identity/members/invite", { email: `caps-m-${run}@example.com`, displayName: "Minh Vũ", password: "Passw0rd!dev" })).status;
  expect(invited).toBeLessThan(300);
  // 130 public channels made by the owner; the colleague is in none of them.
  for (let i = 1; i <= 130; i += 10)
    await Promise.all(
      Array.from({ length: 10 }, (_, k) => i + k).map((n) => api(page, "POST", "chat/channels", { kind: "public", name: `kenh-${String(n).padStart(3, "0")}`, memberIds: [] })),
    );

  const ctx = await browser.newContext();
  const minh = await ctx.newPage();
  await minh.goto(`/login?email=${encodeURIComponent(`caps-m-${run}@example.com`)}`);
  await minh.getByLabel("Mật khẩu").fill("Passw0rd!dev");
  await minh.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await minh.waitForURL(/\/app\//);
  const list = (await api(minh, "GET", "chat/channels")).body as { browsable: unknown[]; browsableNextCursor: string | null; browsableTotal: number };
  expect(list.browsable).toHaveLength(100);
  expect(list.browsableNextCursor).toBeTruthy();
  expect(list.browsableTotal).toBeGreaterThanOrEqual(130);

  await minh.goto("/app/chat/browse");
  await expect(minh.getByRole("link", { name: "kenh-001", exact: true })).toBeVisible();
  // The end of the list brings the next page: the last channel by name shows without a reload.
  await minh.locator("[data-more-rows]").scrollIntoViewIfNeeded();
  await expect(minh.getByRole("link", { name: "kenh-130", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(minh.locator("[data-more-rows]")).toHaveCount(0);
  // A search finds a channel wherever it is in the alphabet, and only what matches.
  await minh.reload();
  await minh.getByPlaceholder(/kênh/i).first().fill("kenh-12");
  await expect(minh.getByRole("link", { name: "kenh-129", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(minh.getByRole("link", { name: "kenh-001", exact: true })).toHaveCount(0);
  await ctx.close();
});
