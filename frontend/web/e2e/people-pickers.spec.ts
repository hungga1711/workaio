import { expect, test } from "@playwright/test";
import { api, setupWorkspace } from "./helpers";

const run = Date.now().toString(36);
// More people than the 300 the shell ships with every page: the last by name is never on that page.
const CROWD = 320;
const FAR = "Zara Quỳnh Cuối";

test("people pickers find someone beyond the directory's first page by searching the server", async ({ page }) => {
  test.setTimeout(240_000);
  await setupWorkspace(page, { company: `Đông ${run}`, name: "Chủ Công Ty", email: `crowd-${run}@example.com` });
  const rows = [
    ...Array.from({ length: CROWD }, (_, i) => ({ email: `crowd-${run}-${i}@example.com`, displayName: `Người ${String(i).padStart(3, "0")}` })),
    { email: `zara-${run}@example.com`, displayName: FAR },
  ];
  // Small batches: each invite hashes a token, and one request has the gateway's 15 seconds.
  for (let i = 0; i < rows.length; i += 40) {
    const r = await api(page, "POST", "identity/members/invite/bulk", { rows: rows.slice(i, i + 40) });
    expect(r.status).toBeLessThan(300);
  }
  const summary = await api(page, "GET", "identity/members/summary?limit=300");
  expect(summary.body.nextCursor).not.toBeNull();
  expect((summary.body.members as { displayName: string }[]).some((m) => m.displayName === FAR)).toBe(false);

  // The multi-select picker (new message, channel members, sharing, approvers, invitees).
  await page.goto("/app/chat");
  const searches: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/identity/members/search")) searches.push(new URL(r.url()).searchParams.get("q") ?? "");
  });
  await page.getByRole("button", { name: "Nhắn tin mới" }).first().click();
  const dlg = page.getByRole("dialog", { name: "Nhắn tin mới" });
  const box = dlg.getByLabel("Tìm người");
  await expect(dlg.getByRole("option", { name: FAR })).toHaveCount(0);
  await box.fill("zara");
  const far = dlg.getByRole("option", { name: FAR });
  await expect(far).toBeVisible();
  // One search for the word (the debounce itself, letter by letter, is people-search.test.ts's).
  expect(searches).toEqual(["zara"]);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/picker.png` });
  // Keyboard: the first match is highlighted, Enter ticks it.
  await box.press("Enter");
  await expect(far).toHaveAttribute("aria-selected", "true");
  // With the box emptied the chosen person still heads the list, though the first page does not hold them.
  await box.fill("");
  await expect(dlg.getByRole("option").first()).toContainText(FAR);
  await expect(dlg.getByRole("option", { name: FAR })).toHaveAttribute("aria-selected", "true");
  await dlg.getByRole("button", { name: "Huỷ" }).click();

  // The single-select picker (assignee, owner, approver, filters): the task's assignee.
  const task = await api(page, "POST", "work/tasks", { title: "Giao cho người ở xa" });
  expect(task.status).toBe(201);
  await page.goto(`/app/work/tasks/${task.body.id}`);
  const assignee = page.getByRole("button", { name: /^Người làm:/ }).first();
  await assignee.click();
  const list = page.getByRole("listbox", { name: "Người làm" });
  await expect(list).toBeVisible();
  await page.keyboard.type("zara", { delay: 30 });
  await expect(list.getByRole("option", { name: FAR })).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/picker-assignee.png` });
  await page.keyboard.press("Enter");
  await expect(assignee).toContainText(FAR);
  // After a reload the assignee is still named, and listed, though the page's directory does not hold them.
  await page.reload();
  await expect(page.getByRole("button", { name: /^Người làm:/ }).first()).toContainText(FAR);
  await page
    .getByRole("button", { name: /^Người làm:/ })
    .first()
    .click();
  await expect(page.getByRole("listbox", { name: "Người làm" }).getByRole("option", { name: FAR })).toHaveAttribute("aria-selected", "true");

  // Admin › Members: its dialogs choose a manager, a successor or check a pasted list without ever loading every
  // member (`GET identity/members`); they search the directory on the server instead.
  const everyone: string[] = [];
  const lookups: string[][] = [];
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (/\/identity\/members\/?$/.test(u.pathname) && r.method() === "GET") everyone.push(u.pathname);
    if (u.pathname.endsWith("/identity/members/lookup")) lookups.push((r.postDataJSON() as { keys: string[] }).keys);
  });
  await page.goto("/admin/workspace/members");
  await expect(page.getByRole("row", { name: /Chủ Công Ty/ })).toBeVisible();

  // Invite: the manager picker opens on the people at hand and finds the owner; nobody was fetched for it.
  await page.getByRole("button", { name: "Mời thành viên" }).click();
  const invite = page.getByRole("dialog", { name: "Mời thành viên" });
  await invite.getByRole("button", { name: "Quản lý trực tiếp" }).click();
  await page.keyboard.type("chủ công", { delay: 30 });
  await expect(page.getByRole("option", { name: /Chủ Công Ty/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await invite.getByRole("button", { name: "Huỷ" }).click();

  // A member's profile: the manager is found by searching, though the first page of the directory does not hold them.
  searches.length = 0;
  await page.getByRole("button", { name: "Thao tác cho Người 000" }).click();
  await page.getByRole("menuitem", { name: "Hồ sơ nhân viên" }).click();
  const profile = page.getByRole("dialog", { name: /Hồ sơ nhân viên · Người 000/ });
  await profile.getByRole("button", { name: "Quản lý trực tiếp" }).click();
  await page.keyboard.type("zara", { delay: 30 });
  await expect(page.getByRole("option", { name: FAR })).toBeVisible();
  expect(searches).toContain("zara");
  await page.keyboard.press("Enter");
  await expect(profile.getByRole("button", { name: "Quản lý trực tiếp" })).toContainText(FAR);
  await profile.getByRole("button", { name: "Lưu" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Đã lưu hồ sơ" })).toBeVisible();
  const far0 = (summaryIds(await api(page, "GET", "identity/members/search?q=zara")) as string[])[0]!;
  const p000 = (summaryIds(await api(page, "GET", "identity/members/search?q=Ng%C6%B0%E1%BB%9Di%20000")) as string[])[0]!;
  expect((await api(page, "GET", `employee/employees/${p000}`)).body.managerId).toBe(far0);

  // Bulk invite: who is already a member, and who a named manager is, are asked for the pasted lines only.
  await page.getByRole("button", { name: "Mời nhiều người" }).click();
  const bulk = page.getByRole("dialog", { name: "Mời nhiều người" });
  await bulk
    .getByLabel("Danh sách người cần mời")
    .fill(["Email, Họ tên, Vai trò, Phòng ban, Quản lý", `zara-${run}@example.com, Đã Có Rồi`, `moi-${run}@example.com, Người Mới, , , ${FAR}`].join("\n"));
  await expect(bulk.getByText("1 người sẵn sàng · 1 dòng cần sửa")).toBeVisible();
  await expect(bulk.getByRole("row", { name: new RegExp(`zara-${run}`) })).toContainText("Đã là thành viên");
  await expect(bulk.getByRole("row", { name: new RegExp(`moi-${run}`) })).toContainText("Sẵn sàng");
  expect(lookups.at(-1)!.sort()).toEqual([`moi-${run}@example.com`, `zara-${run}@example.com`, FAR.toLowerCase()].sort());
  await bulk.getByRole("button", { name: "Huỷ" }).click();

  // Not once was the whole member list read.
  expect(everyone).toEqual([]);
});

const summaryIds = (r: { body: { members: { userId: string }[] } }) => r.body.members.map((m) => m.userId);
