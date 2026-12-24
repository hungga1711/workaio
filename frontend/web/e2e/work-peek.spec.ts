import { expect, test } from "@playwright/test";
import { setupWorkspace } from "./helpers";

/**
 * Task peek: a task opened from a list or a board shows over it (the URL changes so it can be
 * shared, by the task's code), edits show behind it at once, Esc returns to the list, and "Open full page" loads
 * the page. Old links by id keep working.
 */
test("tasks open over the list and the board, and the full page is one click away", async ({ page }) => {
  test.setTimeout(180_000);
  const run = Date.now().toString(36);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await setupWorkspace(page, { company: `Peek ${run}`, name: "Phạm Thu", email: `peek-${run}@example.com` });
  const post = async (path: string, data: unknown) => (await page.request.post(`/api/proxy/${path}`, { headers: { "x-wos-csrf": "1" }, data })).json();
  const project = await post("work/projects", { name: "Ra mắt" });
  const task = await post("work/tasks", { title: "Viết tài liệu API", projectId: project.id });

  // From the list.
  await page.goto("/app/work/tasks");
  await page.getByRole("navigation", { name: "Các mục của Việc" }).getByRole("link", { name: "Việc của tôi" }).click();
  await page.getByRole("group", { name: "Việc của tôi" }).getByRole("link", { name: "Tôi giao" }).click();
  await expect(page).toHaveURL(/scope=owned/);
  await page
    .getByRole("link", { name: /Viết tài liệu API/ })
    .first()
    .click();
  // The drawer is named by its context (code · project); the task's name is the one title inside it.
  const view = page.getByRole("dialog", { name: /· Ra mắt$/ });
  await expect(view).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/app/work/tasks/${task.code}$`));
  await page.keyboard.press("Escape");
  await expect(view).toHaveCount(0);
  await expect(page).toHaveURL(/\/app\/work\/tasks(\?|$)/);

  // From the board: a field saved in the view changes that card behind it at once, from the save's own answer. The
  // page is not read again for each field (no server render, no second read of the board), only once on close.
  await page.goto(`/app/work/projects/${project.id}`);
  const todo = page.getByRole("region", { name: "Cần làm" });
  const doing = page.getByRole("region", { name: "Đang làm", exact: true });
  await expect(todo.locator("[data-card]")).toHaveCount(1);
  await page.getByRole("link", { name: "Viết tài liệu API" }).click();
  await expect(view).toBeVisible();
  const reads: string[] = [];
  const count = (req: { method(): string; url(): string; headers(): Record<string, string> }) => {
    const url = new URL(req.url());
    // A link that scrolls into view is prefetched (the moved card's): not a read of the page on screen.
    if (req.method() !== "GET" || req.headers()["next-router-prefetch"]) return;
    if (req.headers()["rsc"] === "1" || url.searchParams.has("_rsc")) reads.push(`page ${url.pathname}`);
    else if (/\/api\/proxy\/work\/(projects\/[^/]+\/board|tasks)$/.test(url.pathname)) reads.push(`api ${url.pathname}`);
  };
  page.on("request", count);
  await view.getByRole("button", { name: "Trạng thái" }).click();
  await view.getByRole("option", { name: "Đang làm" }).click();
  await expect(view.getByRole("status").filter({ hasText: "Đã lưu" })).toBeVisible();
  await expect(doing.locator("[data-card]")).toHaveCount(1);
  await expect(todo.locator("[data-card]")).toHaveCount(0);
  await view.getByRole("button", { name: "Ưu tiên" }).click();
  await view.getByRole("option", { name: "Cao", exact: true }).click();
  await expect(view.getByRole("status").filter({ hasText: "Đã lưu" })).toBeVisible();
  await view.getByRole("textbox", { name: "Tiêu đề" }).fill("Viết tài liệu API v2");
  await view.getByRole("textbox", { name: "Tiêu đề" }).blur();
  await expect(doing.locator("[data-card]").filter({ hasText: "Viết tài liệu API v2" })).toHaveCount(1);
  await view.getByRole("textbox", { name: "Tiêu đề" }).fill("Viết tài liệu API");
  await view.getByRole("textbox", { name: "Tiêu đề" }).blur();
  await expect(doing.locator("[data-card]").filter({ hasText: "Viết tài liệu API v2" })).toHaveCount(0);
  // Four saves: nothing was read again while the view stayed open.
  expect(reads).toEqual([]);
  await view.getByRole("button", { name: "Đóng" }).click();
  await expect(view).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/app/work/projects/${project.id}$`));
  // Closing reads the page behind once, so counts, order and filters are the server's again.
  await expect.poll(() => reads.filter((r) => r.startsWith("page ")).length).toBe(1);
  page.off("request", count);
  await expect(doing.locator("[data-card]").filter({ hasText: "Viết tài liệu API" })).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole("region", { name: "Đang làm", exact: true }).locator("[data-card]").filter({ hasText: "Viết tài liệu API" })).toHaveCount(1);

  // "Open full page" is a real page, not the view.
  await page.getByRole("link", { name: "Viết tài liệu API" }).click();
  // The task's code in the header is the link to its page (named by the code; "Mở trang đầy đủ" is its tooltip).
  await view.getByTitle("Mở trang đầy đủ").click();
  await expect(page).toHaveURL(new RegExp(`/app/work/tasks/${task.code}$`));
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Tiêu đề" })).toHaveValue("Viết tài liệu API");
  // The full page sits on the canvas like every other page: nothing white between the canvas and its cards.
  const backgrounds = await page.getByRole("textbox", { name: "Tiêu đề" }).evaluate((el) => {
    const seen: string[] = [];
    for (let n: Element | null = el.parentElement; n && n !== document.body; n = n.parentElement) {
      const bg = getComputedStyle(n).backgroundColor;
      if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") seen.push(bg);
    }
    return { seen, canvas: getComputedStyle(document.body).backgroundColor };
  });
  expect(backgrounds.seen.filter((bg) => bg !== backgrounds.canvas)).toEqual([]);

  // The code in any case, and the id of older links, open the same task.
  for (const ref of [task.code.toLowerCase(), task.id]) {
    await page.goto(`/app/work/tasks/${ref}`);
    await expect(page.getByRole("textbox", { name: "Tiêu đề" })).toHaveValue("Viết tài liệu API");
  }
  await page.goto(`/app/work/projects/${project.code}`);
  await expect(page.getByRole("link", { name: "Viết tài liệu API" })).toBeVisible();

  // Old links (`?task=` over a page) open the task's own address.
  await page.goto(`/app/work?tab=tasks&task=${task.code}`);
  await expect(page).toHaveURL(new RegExp(`/app/work/tasks/${task.code}$`));
  await expect(page.getByRole("textbox", { name: "Tiêu đề" })).toHaveValue("Viết tài liệu API");
});
