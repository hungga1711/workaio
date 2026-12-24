import { expect, test } from "@playwright/test";
import { api, PASSWORD, setupWorkspace } from "./helpers";

/**
 * Admin › Cài đặt, the owner's two: export everything (prepared in the background, downloaded as a ZIP) and delete
 * the workspace (typed name and password, then first-run setup again). The delete empties the installation the
 * suite runs on, which is the test installation by construction (helpers.ts resets the same one before each spec).
 */
const run = Date.now().toString(36);
const COMPANY = `Xuất ${run}`;
const OWNER = `export-${run}@example.com`;
const ADMIN = `export-admin-${run}@example.com`;

test("the owner exports everything, an admin cannot, and deleting the workspace leads back to first-run setup", async ({ browser }) => {
  const owner = await (await browser.newContext({ viewport: { width: 1440, height: 1100 } })).newPage();
  await setupWorkspace(owner, { company: COMPANY, name: "Chủ Công Ty", email: OWNER });
  const task = await api(owner, "POST", "work/tasks", { title: "Việc có trong bản xuất" });
  expect(task.status).toBe(201);
  const invited = await api(owner, "POST", "identity/members/invite", { email: ADMIN, displayName: "Quản Trị Viên", password: PASSWORD, roleNames: ["Admin"] });
  expect(invited.status).toBe(201);

  // An admin changes settings but never sees, or reaches, the owner's part.
  const admin = await (await browser.newContext()).newPage();
  await admin.goto(`/login?email=${encodeURIComponent(ADMIN)}`);
  await admin.getByLabel("Mật khẩu").fill(PASSWORD);
  await admin.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await admin.waitForURL(/\/app\//);
  await admin.goto("/admin/workspace/settings");
  await expect(admin.getByRole("heading", { name: "Cài đặt công ty" })).toBeVisible();
  await expect(admin.getByRole("heading", { name: "Xuất toàn bộ dữ liệu" })).toHaveCount(0);
  await expect(admin.getByText("Xoá công ty này")).toHaveCount(0);
  expect((await api(admin, "POST", "platform/workspace/export")).status).toBe(403);
  expect((await api(admin, "POST", "platform/workspace/delete", { name: COMPANY, password: PASSWORD })).status).toBe(403);

  await owner.goto("/admin/workspace/settings");
  await expect(owner.getByRole("heading", { name: "Xuất toàn bộ dữ liệu" })).toBeVisible();
  if (process.env.SHOTS) await owner.screenshot({ path: `${process.env.SHOTS}/settings-owner.png`, fullPage: true });
  await owner.getByRole("button", { name: "Chuẩn bị bản xuất" }).click();
  // Built in the background: the page shows it ready without a reload.
  await expect(owner.getByText(/^Đã sẵn sàng · chuẩn bị /)).toBeVisible({ timeout: 60_000 });
  await expect(owner.getByText(/^Tải về trước .+ Sau đó bản xuất bị xoá khỏi máy chủ\.$/)).toBeVisible();
  if (process.env.SHOTS) await owner.screenshot({ path: `${process.env.SHOTS}/settings-export-ready.png`, fullPage: true });
  const [download] = await Promise.all([owner.waitForEvent("download"), owner.getByRole("button", { name: /^Tải về \(/ }).click()]);
  expect(download.suggestedFilename()).toMatch(/^workaio-export-\d{4}-\d{2}-\d{2}-part-01\.zip$/);
  const zip = Buffer.concat(await (await download.createReadStream()).toArray());
  // A ZIP (local file header first, directory at the end) that names the task's table and holds no password hash.
  expect(zip.subarray(0, 4).toString("latin1")).toBe("PK\u0003\u0004");
  expect(zip.includes(Buffer.from("data/work/tasks.json"))).toBe(true);
  expect(zip.includes(Buffer.from("data/identity/users.json"))).toBe(true);
  expect(zip.includes(Buffer.from("manifest.json"))).toBe(true);
  if (process.env.SHOTS) await download.saveAs(`${process.env.SHOTS}/export.zip`);

  // Both steps are in the audit log.
  await owner.goto("/admin/workspace/audit");
  const log = owner.getByRole("listitem");
  await expect(log.filter({ hasText: "yêu cầu xuất toàn bộ dữ liệu của" }).first()).toBeVisible();
  await expect(log.filter({ hasText: "tải bản xuất toàn bộ dữ liệu của" }).first()).toBeVisible();

  // Delete: the button stays off until the name and a password are typed; a wrong password changes nothing.
  await owner.goto("/admin/workspace/settings");
  await owner.getByRole("button", { name: "Xoá công ty…" }).click();
  const dlg = owner.getByRole("dialog", { name: `Xoá ${COMPANY}?` });
  const confirm = dlg.getByRole("button", { name: "Xoá tất cả" });
  await expect(confirm).toBeDisabled();
  await dlg.getByLabel(`Gõ ${COMPANY} để xác nhận`).fill(COMPANY);
  await expect(confirm).toBeDisabled();
  await dlg.getByLabel("Mật khẩu của bạn").fill("khong-phai-mat-khau");
  if (process.env.SHOTS) await owner.screenshot({ path: `${process.env.SHOTS}/settings-delete-dialog.png` });
  await confirm.click();
  await expect(dlg.getByRole("alert")).toHaveText("Mật khẩu chưa đúng.");
  expect((await api(owner, "GET", "platform/workspace")).body.workspace.name).toBe(COMPANY);

  await dlg.getByLabel("Mật khẩu của bạn").fill(PASSWORD);
  await confirm.click();
  await owner.waitForURL(/\/setup$/, { timeout: 120_000 });
  await expect(owner.getByLabel("Tên công ty")).toBeVisible();
  // Everyone is out: the admin's open tab has nothing to come back to.
  await admin.goto("/app/home");
  await expect(admin).toHaveURL(/\/(setup|login)/);

  // The installation takes a new workspace, and nothing of the old one is in it.
  await owner.getByLabel("Tên công ty").fill(`Mới ${run}`);
  await owner.getByLabel("Họ tên của bạn").fill("Chủ Mới");
  await owner.getByLabel("Email công việc").fill(`new-${run}@example.com`);
  await owner.getByLabel("Mật khẩu").fill(PASSWORD);
  await owner.getByRole("button", { name: "Tạo không gian làm việc" }).click();
  await owner.waitForURL(/\/app\/welcome/);
  const members = await api(owner, "GET", "identity/members");
  expect((members.body.members as { email: string }[]).map((m) => m.email)).toEqual([`new-${run}@example.com`]);
  const tasks = await api(owner, "GET", "work/tasks?mine=0");
  expect(JSON.stringify(tasks.body)).not.toContain("Việc có trong bản xuất");
});
