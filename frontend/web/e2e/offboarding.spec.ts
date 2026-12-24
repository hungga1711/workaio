import { expect, test } from "@playwright/test";
import { PASSWORD, setupWorkspace, signIn } from "./helpers";

/** Offboarding: an admin disables a leaver; they lose access at once; re-enabling restores it. */
const run = Date.now().toString(36);
const OWNER = `off-${run}@example.com`;
const LEAVER = `off-leaver-${run}@example.com`;

test("disable a member: access ends immediately, they leave the active count, and they can be brought back", async ({ browser }) => {
  const owner = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await setupWorkspace(owner, { company: `Off ${run}`, name: "Chủ Công Ty", email: OWNER });
  const invite = await owner.request.post("/api/proxy/identity/members/invite", {
    headers: { "x-wos-csrf": "1" },
    data: { email: LEAVER, displayName: "Trần Văn Nghỉ", password: PASSWORD },
  });
  expect(invite.ok()).toBe(true);
  const leaverId = (await invite.json()).userId as string;
  const task = await (await owner.request.post("/api/proxy/work/tasks", { headers: { "x-wos-csrf": "1" }, data: { title: "Báo cáo quý dở dang", assigneeId: leaverId } })).json();
  // The leaver also manages someone.
  const reportId = (
    await (
      await owner.request.post("/api/proxy/identity/members/invite", {
        headers: { "x-wos-csrf": "1" },
        data: { email: `off-report-${run}@example.com`, displayName: "Lê Báo Cáo", password: PASSWORD },
      })
    ).json()
  ).userId as string;
  await expect
    .poll(
      async () =>
        (
          await owner.request.put(`/api/proxy/employee/employees/${reportId}`, { headers: { "x-wos-csrf": "1" }, data: { displayName: "Lê Báo Cáo", managerId: leaverId } })
        ).status(),
      { timeout: 30_000 },
    )
    .toBe(200);

  const leaver = await (await browser.newContext()).newPage();
  await leaver.goto(`/login?email=${encodeURIComponent(LEAVER)}`);
  await leaver.getByLabel("Mật khẩu").fill(PASSWORD);
  await leaver.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await leaver.waitForURL(/\/app\//);

  await owner.goto("/admin/workspace/members");
  // Self-hosted: no seat limit, only how many people are active.
  // The owner and the leaver (signed in); the report never signed in, so is still only invited.
  await expect(owner.getByText(/^2 thành viên đang hoạt động$/)).toBeVisible();
  await owner.getByRole("button", { name: "Thao tác cho Trần Văn Nghỉ" }).click();
  await owner.getByRole("menuitem", { name: "Vô hiệu hoá (nghỉ việc)" }).click();
  const dlg = owner.getByRole("dialog", { name: "Vô hiệu hoá Trần Văn Nghỉ?" });
  // What they hold, by kind with a count (the hand-over's full flow is in offboarding-erase.spec.ts).
  const held = dlg.getByTestId("handover-held").getByRole("listitem");
  await expect(held.filter({ hasText: "Việc đang mở được giao" })).toContainText("1");
  await expect(held.filter({ hasText: "Nhân viên báo cáo trực tiếp" })).toContainText("1");
  await dlg.getByRole("button", { name: "Bàn giao cho" }).click();
  await dlg.getByRole("option", { name: /Chủ Công Ty/ }).click();
  if (process.env.SHOTS) await owner.screenshot({ path: `${process.env.SHOTS}/members-disable-dialog.png` });
  await dlg.getByRole("button", { name: "Vô hiệu hoá" }).click();
  // The result says what moved and to whom before the dialog closes.
  const moved = owner.getByRole("dialog", { name: "Đã bàn giao công việc của Trần Văn Nghỉ" });
  await expect(moved.getByTestId("handover-result")).toContainText("Chủ Công Ty");
  await moved.getByRole("button", { name: "Xong" }).click();
  await expect(owner.getByRole("status").filter({ hasText: "Đã vô hiệu hoá Trần Văn Nghỉ, đã bàn giao cho Chủ Công Ty" })).toBeVisible();
  const handed = await (await owner.request.fetch(`/api/proxy/work/tasks/${task.id}`, { headers: { "x-wos-csrf": "1" } })).json();
  expect(handed.task.assigneeId).not.toBe(leaverId);
  const report = await (await owner.request.fetch(`/api/proxy/employee/employees/${reportId}`, { headers: { "x-wos-csrf": "1" } })).json();
  expect(report.managerId).toBe(handed.task.assigneeId); // reports to the successor
  const row = owner.getByRole("row", { name: /Trần Văn Nghỉ/ });
  await expect(row.getByText("Đã vô hiệu hoá")).toBeVisible();
  await expect(owner.getByText(/^1 thành viên đang hoạt động$/)).toBeVisible();
  if (process.env.SHOTS) await owner.screenshot({ path: `${process.env.SHOTS}/members-disabled.png` });

  // The leaver's open tab is signed out (or told they have no access) on the next page load.
  await leaver.goto("/app/home");
  await expect(leaver.getByRole("heading", { name: "Bạn không còn quyền vào workspace này" }).or(leaver.getByRole("button", { name: "Đăng nhập", exact: true }))).toBeVisible();
  // Disabled people are not offered when assigning work.
  const listed = async () =>
    ((await (await owner.request.fetch("/api/proxy/employee/employees", { headers: { "x-wos-csrf": "1" } })).json()).employees as { userId: string }[]).some(
      (e) => e.userId === leaverId,
    );
  await expect.poll(listed, { timeout: 30_000 }).toBe(false);

  await owner.getByRole("button", { name: "Thao tác cho Trần Văn Nghỉ" }).click();
  await owner.getByRole("menuitem", { name: "Kích hoạt lại" }).click();
  await expect(owner.getByRole("status").filter({ hasText: "Đã kích hoạt lại Trần Văn Nghỉ" })).toBeVisible();
  await expect(row.getByText("Đang hoạt động")).toBeVisible();
  await expect.poll(listed, { timeout: 30_000 }).toBe(true); // back in the directory

  const back = await (await browser.newContext()).newPage();
  await signIn(back, LEAVER);
  await expect(back.getByRole("heading", { level: 1 })).toBeVisible();

  // Both changes are in the audit log, filterable and exportable.
  await owner.goto("/admin/workspace/audit");
  // The log is a timeline now (a line per action); "Hành động" narrows it to one kind of action.
  await owner.getByRole("button", { name: "Hành động" }).click();
  await owner.getByRole("option", { name: "Thành viên", exact: true }).click();
  await owner.waitForURL(/member/);
  const log = owner.getByRole("listitem");
  await expect(log.filter({ hasText: "vô hiệu hoá thành viên" }).first()).toBeVisible();
  await expect(log.filter({ hasText: "kích hoạt lại thành viên" }).first()).toBeVisible();
  await expect(log.filter({ hasText: "đổi cấu hình công ty" })).toHaveCount(0);
  if (process.env.SHOTS) await owner.screenshot({ path: `${process.env.SHOTS}/audit.png` });
  const [download] = await Promise.all([owner.waitForEvent("download"), owner.getByRole("link", { name: "Xuất CSV" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^nhat-ky-hoat-dong-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = await (await download.createReadStream()).toArray().then((chunks) => Buffer.concat(chunks).toString("utf8"));
  expect(csv.startsWith('\uFEFF"Thời gian (UTC)"')).toBe(true);
  expect(csv).toContain("member.disabled");
  expect(csv).toContain(LEAVER);
  expect(csv).not.toContain("workspace.config_update");
});

test("handing work over to someone who was deactivated meanwhile is refused by name, and nothing moves", async ({ browser }) => {
  const r2 = Date.now().toString(36);
  const owner = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await setupWorkspace(owner, { company: `Off2 ${r2}`, name: "Chủ Công Ty", email: `off2-${r2}@example.com` });
  const invite = async (email: string, displayName: string) =>
    (await (await owner.request.post("/api/proxy/identity/members/invite", { headers: { "x-wos-csrf": "1" }, data: { email, displayName, password: PASSWORD } })).json())
      .userId as string;
  const leaverId = await invite(`off2-leaver-${r2}@example.com`, "Trần Văn Nghỉ");
  const goneId = await invite(`off2-gone-${r2}@example.com`, "Phạm Đã Nghỉ");
  // Both have signed in once: only an active member can be deactivated.
  for (const email of [`off2-leaver-${r2}@example.com`, `off2-gone-${r2}@example.com`]) {
    const ctx = await browser.newContext();
    await signIn(await ctx.newPage(), email);
    await ctx.close();
  }
  const task = await (await owner.request.post("/api/proxy/work/tasks", { headers: { "x-wos-csrf": "1" }, data: { title: "Việc cần bàn giao", assigneeId: leaverId } })).json();
  const inDirectory = async (id: string) =>
    ((await (await owner.request.fetch("/api/proxy/employee/employees", { headers: { "x-wos-csrf": "1" } })).json()).employees as { userId: string }[]).some(
      (e) => e.userId === id,
    );
  await expect.poll(() => inDirectory(goneId), { timeout: 30_000 }).toBe(true);

  await owner.goto("/admin/workspace/members");
  await owner.getByRole("button", { name: "Thao tác cho Trần Văn Nghỉ" }).click();
  await owner.getByRole("menuitem", { name: "Vô hiệu hoá (nghỉ việc)" }).click();
  const dlg = owner.getByRole("dialog", { name: "Vô hiệu hoá Trần Văn Nghỉ?" });
  await expect(dlg.getByTestId("handover-held").getByRole("listitem").filter({ hasText: "Việc đang mở được giao" })).toContainText("1");
  await dlg.getByRole("button", { name: "Bàn giao cho" }).click();
  await dlg.getByRole("option", { name: /Phạm Đã Nghỉ/ }).click();
  // The chosen recipient is deactivated by someone else before the admin presses the button.
  expect((await owner.request.post(`/api/proxy/identity/members/${goneId}/disable`, { headers: { "x-wos-csrf": "1" } })).ok()).toBe(true);
  await expect.poll(() => inDirectory(goneId), { timeout: 30_000 }).toBe(false);
  await dlg.getByRole("button", { name: "Vô hiệu hoá" }).click();
  // Said in the dialog, by name; the dialog stays open, the leaver is still active and still has the task.
  const refused = dlg.getByTestId("handover-refused");
  await expect(refused).toContainText("Phạm Đã Nghỉ");
  await expect(refused).toContainText("không thể nhận bàn giao");
  if (process.env.SHOTS) await owner.screenshot({ path: `${process.env.SHOTS}/members-handover-refused.png` });
  const still = await (await owner.request.fetch(`/api/proxy/work/tasks/${task.id}`, { headers: { "x-wos-csrf": "1" } })).json();
  expect(still.task.assigneeId).toBe(leaverId);
  const members = (await (await owner.request.fetch("/api/proxy/identity/members", { headers: { "x-wos-csrf": "1" } })).json()).members as { userId: string; status: string }[];
  expect(members.find((m) => m.userId === leaverId)!.status).not.toBe("disabled");
  // The API says the same to anyone who calls it directly, in each module.
  for (const [mod, body] of [
    ["work", { toUserId: goneId }],
    ["chat", { toUserId: goneId }],
    ["employee", { toUserId: goneId }],
  ] as const) {
    const r = await owner.request.post(`/api/proxy/${mod}/handover/${leaverId}`, { headers: { "x-wos-csrf": "1" }, data: body });
    expect(r.status(), mod).toBe(400);
    expect(await r.json(), mod).toMatchObject({ error: "recipient_inactive", userIds: [goneId] });
  }

  // Another person chosen: it goes through.
  await dlg.getByRole("button", { name: "Bàn giao cho" }).click();
  await dlg.getByRole("option", { name: /Chủ Công Ty/ }).click();
  await dlg.getByRole("button", { name: "Vô hiệu hoá" }).click();
  const moved = owner.getByRole("dialog", { name: "Đã bàn giao công việc của Trần Văn Nghỉ" });
  await expect(moved.getByTestId("handover-result")).toContainText("Chủ Công Ty");
});
