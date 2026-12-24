import { expect, test, type Page } from "@playwright/test";
import { api, PASSWORD, setupWorkspace, signIn } from "./helpers";

/**
 * Leaving for good: an admin hands over everything a leaver holds (to one person, with a different one for some
 * kinds), then erases their personal data. The work they wrote stays, shown as "Thành viên đã xoá".
 */
const run = Date.now().toString(36);
const OWNER = `era-${run}@example.com`;
const LEAVER = `era-leaver-${run}@example.com`;
const PEER = `era-peer-${run}@example.com`;
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

test("hand over a leaver's work by kind, then erase their personal data", async ({ browser }) => {
  const owner = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await setupWorkspace(owner, { company: `Era ${run}`, name: "Chủ Công Ty", email: OWNER });
  const invite = async (email: string, displayName: string) =>
    (await api(owner, "POST", "identity/members/invite", { email, displayName, password: PASSWORD })).body.userId as string;
  const leaverId = await invite(LEAVER, "Trần Văn Nghỉ");
  const peerId = await invite(PEER, "Lê Thị Nhận");
  const ownerId = ((await api(owner, "GET", "identity/members")).body.members as { userId: string; isOwner: boolean }[]).find((m) => m.isOwner)!.userId;

  // The leaver signs in and makes what a person leaves behind; the colleague signs in once to become active.
  const leaver = await (await browser.newContext()).newPage();
  await signIn(leaver, LEAVER);
  const peer = await (await browser.newContext()).newPage();
  await signIn(peer, PEER);
  const assigned = (await api(owner, "POST", "work/tasks", { title: "Báo cáo quý dở dang", assigneeId: leaverId })).body;
  const idea = (await api(leaver, "POST", "work/tasks", { title: "Ý tưởng chưa ai nhận" })).body;
  const doc = await api(leaver, "POST", "work/docs", { title: "Quy trình đối soát", content: "Bước 1: tải sao kê", visibility: "workspace" });
  expect(doc.status, JSON.stringify(doc.body)).toBe(201);
  expect((await api(leaver, "POST", "work/drive/folders", { name: "Hợp đồng 2026" })).status).toBe(201);
  // The channel list can trail the invitation by a moment (chat learns members from events).
  let channel: { status: number; body: { id: string } } = { status: 0, body: { id: "" } };
  await expect
    .poll(async () => (channel = await api(leaver, "POST", "chat/channels", { kind: "public", name: `doi-soat-${run}`, memberIds: [] })).status, { timeout: 30_000 })
    .toBe(201);
  const said = await api(leaver, "POST", `chat/channels/${channel.body.id}/messages`, { body: "Sao kê tháng này tôi để trong Drive nhé", clientMsgId: `m-${run}` });
  expect(said.status, JSON.stringify(said.body)).toBe(201);
  await leaver.context().close();

  await owner.goto("/admin/workspace/members");
  const menu = (item: string) => async () => {
    await owner
      .getByRole("button", { name: /^Thao tác cho/ })
      .nth(await rowIndex())
      .click();
    await owner.getByRole("menuitem", { name: item }).click();
  };
  // The leaver's row, wherever the list puts it (their name changes when erased).
  const rowIndex = async () => {
    const rows = owner.locator("tbody tr");
    const n = await rows.count();
    for (let i = 0; i < n; i++) if (/Trần Văn Nghỉ|Thành viên đã xoá/.test((await rows.nth(i).innerText()) ?? "")) return i;
    throw new Error("the leaver's row is not listed");
  };

  // 1. Deactivate without handing over: allowed, and nothing moves.
  await menu("Vô hiệu hoá (nghỉ việc)")();
  const off = owner.getByRole("dialog", { name: "Vô hiệu hoá Trần Văn Nghỉ?" });
  await expect(off.getByTestId("handover-held")).toContainText("Việc đang mở được giao");
  await off.getByRole("button", { name: "Vô hiệu hoá" }).click();
  await expect(owner.getByRole("status").filter({ hasText: "Đã vô hiệu hoá Trần Văn Nghỉ" })).toBeVisible();

  // 2. Erasure is refused while they still hold things, and points at the hand-over.
  await menu("Xoá dữ liệu cá nhân…")();
  const blocked = owner.getByRole("dialog", { name: "Xoá dữ liệu cá nhân của Trần Văn Nghỉ?" });
  await expect(blocked.getByRole("alert")).toContainText(/Họ vẫn đang giữ \d+ mục/);
  await shot(owner, "erase-blocked");
  await blocked.getByRole("button", { name: "Bàn giao công việc" }).click();

  // 3. Hand over: everything to the owner, the docs to the colleague.
  const hand = owner.getByRole("dialog", { name: "Bàn giao công việc của Trần Văn Nghỉ" });
  const held = hand.getByTestId("handover-held");
  for (const line of ["Việc đang mở được giao", "Việc đang mở do họ tạo, chưa ai nhận", "Tài liệu sở hữu", "Tệp và thư mục trong Drive", "Kênh do họ quản lý"])
    await expect(held.getByRole("listitem").filter({ hasText: line })).toContainText("1");
  await expect(hand.getByRole("button", { name: "Bàn giao", exact: true })).toBeDisabled(); // nobody chosen yet
  await hand.getByRole("button", { name: "Bàn giao cho" }).click();
  await hand.getByRole("option", { name: /Chủ Công Ty/ }).click();
  await hand.getByRole("checkbox", { name: "Chọn người khác cho một số mục" }).check();
  await hand.getByRole("button", { name: "Người nhận: Tài liệu sở hữu" }).click();
  await hand.getByRole("option", { name: /Lê Thị Nhận/ }).click();
  await shot(owner, "handover-split");
  await hand.getByRole("button", { name: "Bàn giao", exact: true }).click();

  const result = owner.getByRole("dialog", { name: "Đã bàn giao công việc của Trần Văn Nghỉ" });
  const moved = result.getByTestId("handover-result");
  await expect(moved.getByRole("listitem").filter({ hasText: "Tài liệu sở hữu" })).toContainText("Lê Thị Nhận");
  await expect(moved.getByRole("listitem").filter({ hasText: "Việc đang mở được giao" })).toContainText("Chủ Công Ty");
  await expect(moved.getByRole("listitem").filter({ hasText: "Kênh do họ quản lý" })).toContainText("Chủ Công Ty");
  await shot(owner, "handover-result");
  await result.getByRole("button", { name: "Xong" }).click();
  await expect(owner.getByRole("status").filter({ hasText: "Đã bàn giao công việc của Trần Văn Nghỉ" })).toBeVisible();

  expect((await api(owner, "GET", `work/tasks/${assigned.id}`)).body.task.assigneeId).toBe(ownerId);
  expect((await api(owner, "GET", `work/tasks/${idea.id}`)).body.task.ownerId).toBe(ownerId);
  expect(JSON.stringify((await api(peer, "GET", `work/docs/${doc.body.id}`)).body)).toContain(`"ownerId":"${peerId}"`);
  // Doing it again finds nothing left.
  expect((await api(owner, "GET", `work/handover/${leaverId}`)).body).toMatchObject({ tasks: 0, ownedTasks: 0, docs: 0, drive: 0 });
  expect((await api(owner, "GET", `chat/handover/${leaverId}`)).body).toEqual({ channels: 0 });

  // 4. Erase: the button waits for the member's email.
  await menu("Xoá dữ liệu cá nhân…")();
  const erase = owner.getByRole("dialog", { name: "Xoá dữ liệu cá nhân của Trần Văn Nghỉ?" });
  const go = erase.getByRole("button", { name: "Xoá vĩnh viễn" });
  await expect(go).toBeDisabled();
  await erase.getByLabel(`Gõ ${LEAVER} để xác nhận`).fill("khong-phai@example.com");
  await expect(go).toBeDisabled();
  await erase.getByLabel(`Gõ ${LEAVER} để xác nhận`).fill(LEAVER);
  await shot(owner, "erase-confirm");
  await go.click();
  await expect(owner.getByRole("status").filter({ hasText: "Đã xoá dữ liệu cá nhân của Trần Văn Nghỉ" })).toBeVisible();

  // The row stays without a name or an email; there is nothing left to manage but its history.
  const row = owner.locator("tr[data-erased]");
  await expect(row).toContainText("Thành viên đã xoá");
  await expect(row).toContainText("Đã xoá dữ liệu");
  // (The notice above still names who was erased; the list no longer does.)
  await expect(owner.locator("tbody").getByText(LEAVER)).toHaveCount(0);
  await expect(owner.locator("tbody").getByText("Trần Văn Nghỉ")).toHaveCount(0);
  await row.getByRole("button", { name: "Thao tác cho Thành viên đã xoá" }).click();
  await expect(owner.getByRole("menuitem", { name: "Kích hoạt lại" })).toHaveCount(0);
  await expect(owner.getByRole("menuitem", { name: "Xoá dữ liệu cá nhân…" })).toHaveCount(0);
  await owner.keyboard.press("Escape");
  await shot(owner, "members-erased");
  const listed = ((await api(owner, "GET", "identity/members")).body.members as { userId: string; email: string; erased: boolean }[]).find((m) => m.userId === leaverId)!;
  expect(listed.erased).toBe(true);
  expect(listed.email).not.toContain("era-leaver");

  // They cannot sign in any more.
  const back = await (await browser.newContext()).newPage();
  await back.goto(`/login?email=${encodeURIComponent(LEAVER)}`);
  await back.getByLabel("Mật khẩu").fill(PASSWORD);
  await back.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(back).toHaveURL(/\/login/);

  // What they wrote is still there, by "Thành viên đã xoá".
  await owner.goto(`/app/chat/${channel.body.id}`);
  const message = owner.getByRole("article").filter({ hasText: "Sao kê tháng này tôi để trong Drive nhé" });
  await expect(message).toBeVisible();
  await expect(message).toContainText("Thành viên đã xoá");
  await shot(owner, "chat-deleted-member");

  // The audit log has the hand-over and the erasure, and no trace of who the person was.
  await owner.goto(`/admin/workspace/audit?range=all&targetType=member&targetId=${leaverId}`);
  const log = owner.getByRole("listitem");
  await expect(log.filter({ hasText: "xoá dữ liệu cá nhân của một thành viên đã nghỉ" }).first()).toBeVisible();
  await expect(log.filter({ hasText: "bàn giao công việc của" }).first()).toBeVisible();
  await expect(owner.getByText(LEAVER)).toHaveCount(0);
  await shot(owner, "audit-erased");
});
