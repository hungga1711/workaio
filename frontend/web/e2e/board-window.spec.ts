import { expect, test, type Page } from "@playwright/test";
import { api, setupWorkspace } from "./helpers";

const SHOTS = process.env.SCALE_SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

/**
 * A long column draws only the cards near what is on screen: the page stays small however many cards "show more"
 * has brought in, and scrolling, the keyboard and drag-and-drop work as in a short column.
 */
test("a column of hundreds of cards stays a few dozen elements, and still scrolls, tabs and drags", async ({ page }) => {
  test.setTimeout(600_000);
  const run = Date.now().toString(36);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await setupWorkspace(page, { company: `Window ${run}`, name: "Lê Minh", email: `window-${run}@example.com` });
  const project = (await api(page, "POST", "work/projects", { name: "Kho việc lớn" })).body;
  const TOTAL = 320;
  // One import request: the cards land in order, each ranked after the one before.
  const imported = await api(page, "POST", `work/projects/${project.id}/import`, {
    system: "csv",
    tasks: Array.from({ length: TOTAL }, (_, i) => ({ title: `Thẻ ${String(i).padStart(3, "0")}` })),
  });
  expect(imported.status).toBe(201);

  await page.goto(`/app/work/tasks?project=${project.id}`);
  // The board asks once more for its saved view right after it opens; "show more" before that answer would be undone.
  await page.waitForLoadState("networkidle");
  const todo = page.getByRole("region", { name: "Cần làm" });
  const cards = todo.locator("[data-card]");
  await expect(cards).toHaveCount(50);
  // Up to 100 loaded cards a column draws them all, as before.
  await todo.getByRole("button", { name: /^Xem thêm/ }).click();
  await expect(cards).toHaveCount(100);
  // Past that it windows: 250 cards loaded, a few dozen in the page.
  for (const loaded of [150, 200, 250]) {
    await todo.locator("ul").evaluate((ul) => ul.scrollTo(0, ul.scrollHeight));
    await todo.getByRole("button", { name: /^Xem thêm/ }).click();
    await expect(todo.locator("ul[data-windowed]")).toBeVisible();
    await expect.poll(async () => Number(await cards.last().getAttribute("aria-setsize"))).toBe(loaded);
  }
  const drawn = await cards.count();
  expect(drawn).toBeGreaterThan(5);
  expect(drawn).toBeLessThan(45);
  expect(await page.locator("[data-card]").count()).toBeLessThan(45);
  await shot(page, "board-windowed-end");

  // The scrollbar stands for all 250: the list is far taller than what is drawn, and the end shows the last card.
  const list = todo.locator("ul");
  const size = await list.evaluate((ul) => ({ scroll: ul.scrollHeight, client: ul.clientHeight }));
  expect(size.scroll).toBeGreaterThan(size.client * 10);
  await list.evaluate((ul) => ul.scrollTo(0, ul.scrollHeight));
  await expect(cards.last()).toHaveAttribute("aria-posinset", "250");
  await expect(todo.getByRole("button", { name: "Xem thêm 70 thẻ" })).toBeVisible();

  // Back to the top: the first card is drawn again, and each card names its place in the whole column.
  await list.evaluate((ul) => ul.scrollTo(0, 0));
  await expect(cards.first()).toHaveAttribute("aria-posinset", "1");
  await expect(cards.first()).toHaveAttribute("aria-setsize", "250");
  expect(await cards.count()).toBeLessThan(45);
  await shot(page, "board-windowed-top");

  // Keyboard: Tab walks card to card past the first screenful, the window following focus.
  await cards.first().focus();
  const seen = new Set<string>();
  for (let i = 0; i < 400 && seen.size < 30; i++) {
    await page.keyboard.press("Tab");
    const pos = await page.evaluate(() => document.activeElement?.closest("[data-card]")?.getAttribute("aria-posinset") ?? null);
    if (pos) seen.add(pos);
  }
  expect(seen.size).toBe(30);
  expect(Math.max(...[...seen].map(Number))).toBeGreaterThanOrEqual(30);
  expect(await cards.count()).toBeLessThan(45);

  // Drag with the pointer from the middle of the windowed column into another column.
  await list.evaluate((ul) => ul.scrollTo(0, ul.scrollHeight / 2));
  await expect.poll(async () => Number(await cards.first().getAttribute("aria-posinset"))).toBeGreaterThan(50);
  const middle = cards.nth(10);
  const title = (await middle.innerText()).split("\n").find((l) => l.startsWith("Thẻ "))!;
  const taskId = (await api(page, "GET", `work/projects/${project.id}/board?q=${encodeURIComponent(title)}`)).body.columns[0].tasks[0].id as string;
  const board = (await api(page, "GET", `work/projects/${project.id}/board`)).body;
  const from = (await middle.boundingBox())!;
  const doing = page.getByRole("region", { name: "Đang làm" });
  const to = (await doing.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 20 });
  await shot(page, "board-windowed-dragging");
  await page.mouse.up();
  await expect(doing.locator("[data-card]", { hasText: title })).toBeVisible();
  await expect.poll(async () => (await api(page, "GET", `work/tasks/${taskId}`)).body.task.columnId).toBe(board.columns[1].id);

  // Reorder inside the windowed column with the pointer: a card dropped three places down stays there.
  await list.evaluate((ul) => ul.scrollTo(0, 0));
  await expect(cards.first()).toHaveAttribute("aria-posinset", "1");
  const order = async () => (await api(page, "GET", `work/projects/${project.id}/board`)).body.columns[0].tasks.slice(0, 5).map((t: { title: string }) => t.title) as string[];
  const before = await order();
  const a = (await cards.nth(0).boundingBox())!;
  const b = (await cards.nth(3).boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 10, { steps: 5 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 4, { steps: 20 });
  await page.mouse.up();
  await expect.poll(order).toEqual([before[1], before[2], before[3], before[0], before[4]]);

  // Keyboard drag across the window: Space lifts, arrows move, Space drops; focus comes back to the card.
  await cards.nth(0).focus();
  const lifted = await cards.nth(0).getAttribute("aria-posinset");
  expect(lifted).toBe("1");
  const liftedTitle = (await order())[0]!;
  await page.keyboard.press("Space");
  for (let i = 0; i < 2; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect.poll(order).toEqual([before[2], before[3], liftedTitle, before[0], before[4]]);
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest("[data-card]")?.textContent ?? "")).toContain(liftedTitle);
  await shot(page, "board-windowed-after-drags");
});
