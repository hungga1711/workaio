import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { api, axe, PASSWORD, resetTestDatabase, signIn } from "./helpers";

/**
 * Sign-in security: the password strength meter and the refusal of a common password at first-run setup and on a
 * password change, passkeys (added in Me › Security, then used to sign in, through Chromium's virtual
 * authenticator), and the notice after a sign-in from a new device.
 */
const run = Date.now().toString(36);
const OWNER = `sis-${run}@example.com`;
const SHOTS = process.env.SHOTS;
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
};

async function signOut(page: Page) {
  await page.getByRole("button", { name: /Tài khoản/ }).click();
  await page.getByRole("menuitem", { name: "Đăng xuất" }).click();
  await page.waitForURL(/\/login/);
}

test.describe.serial("sign-in security", () => {
  test("setup: the meter rates the password as it is typed, and a common one is refused with what to do", async ({ page }) => {
    await resetTestDatabase();
    await page.goto("/setup");
    await page.getByLabel("Tên công ty").fill(`Sis ${run}`);
    await page.getByLabel("Họ tên của bạn").fill("Trần Minh");
    await page.getByLabel("Email công việc").fill(OWNER);
    const pw = page.getByLabel("Mật khẩu");
    const meter = page.locator("#setup-password-hint");
    await expect(meter).toHaveText("Ít nhất 8 ký tự.");
    // The field's name stays "Mật khẩu": the meter describes it, it is not part of the label.
    await expect(pw).toHaveAttribute("aria-describedby", "setup-password-hint");
    await pw.fill("abc1");
    await expect(meter).toContainText("Chưa được chấp nhận · cần ít nhất 8 ký tự");
    await pw.fill("matkhaudai");
    await expect(meter).toContainText("Chưa được chấp nhận · cần có cả chữ và số");
    await pw.fill("password1");
    await expect(meter).toContainText("Yếu · dựa trên một mật khẩu rất phổ biến");
    await shot(page, "setup-meter-weak");
    await pw.fill("Minh2024tran");
    await expect(meter).toContainText("Yếu · đừng dùng tên, email hay tên công ty của bạn");
    await pw.fill("song-Den-42-yen-lang");
    await expect(meter).toContainText("Mạnh");
    await shot(page, "setup-meter-strong");
    await axe(page, "setup with the strength meter");

    // The server's built-in list has the last word: no network involved.
    await pw.fill("password1");
    await page.getByRole("button", { name: "Tạo không gian làm việc" }).click();
    await expect(meter).toContainText("nằm trong số những mật khẩu phổ biến nhất");
    await expect(meter).toContainText("Hãy chọn mật khẩu khác");
    await expect(pw).toHaveAttribute("aria-invalid", "true");
    await shot(page, "setup-common-refused");
    // Editing it brings the meter back; a good one goes through.
    await pw.fill(PASSWORD);
    await expect(meter).not.toContainText("phổ biến nhất");
    await page.getByRole("button", { name: "Tạo không gian làm việc" }).click();
    await page.waitForURL(/\/app\/welcome/);
  });

  test("change password: the same meter, and the same refusal", async ({ page }) => {
    await signIn(page, OWNER);
    await page.goto("/app/me?tab=security");
    await page.getByRole("button", { name: "Đổi mật khẩu" }).click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Mật khẩu hiện tại").fill(PASSWORD);
    const next = dlg.getByLabel("Mật khẩu mới", { exact: true });
    await next.fill("Qwerty12345");
    await expect(dlg.locator("#change-password-strength")).toContainText("Yếu");
    await dlg.getByLabel("Nhập lại mật khẩu mới").fill("Qwerty12345");
    await shot(page, "change-password-meter");
    await dlg.getByRole("button", { name: "Đổi mật khẩu" }).click();
    // "qwerty12345" is on the built-in list.
    await expect(dlg.getByRole("alert")).toContainText("nằm trong số những mật khẩu phổ biến nhất");
    await next.fill("kd8#mQp2vL-xanh");
    await expect(dlg.locator("#change-password-strength")).toContainText("Mạnh");
    await axe(page, "change password with the strength meter");
  });

  test("a passkey is added in Me › Security, renamed, and signs in as two-step; removed, it stops working", async ({ page }) => {
    // Two sign-ins, a registration and a removal in one go: long on a development server.
    test.setTimeout(240_000);
    // Chromium's virtual authenticator: a platform passkey that verifies its user (as Touch ID would).
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    await signIn(page, OWNER);
    await page.goto("/app/me?tab=security");
    const panel = page.getByRole("region", { name: "Passkey" });
    await expect(panel).toContainText("Chưa có passkey nào.");
    await panel.getByRole("button", { name: "Thêm passkey" }).click();
    // A passkey signs in without the password: adding one asks who is at the keyboard first.
    const who = page.getByRole("dialog", { name: "Xác nhận đó là bạn" });
    await who.getByLabel("Mật khẩu hiện tại").fill("khong-phai-mat-khau-1");
    await who.getByRole("button", { name: "Tiếp tục" }).click();
    await expect(who.getByRole("alert")).toContainText("Mật khẩu chưa đúng.");
    // No passkey yet, so the password is the only way to confirm.
    await expect(who.getByRole("button", { name: "Dùng passkey thay thế" })).toHaveCount(0);
    // The button is back from its busy state before the screen is measured.
    await expect(who.getByRole("button", { name: "Tiếp tục" })).toBeEnabled();
    await shot(page, "passkey-confirm");
    await axe(page, "confirm it is you before adding a passkey", '[role="dialog"]');
    await who.getByLabel("Mật khẩu hiện tại").fill(PASSWORD);
    await who.getByRole("button", { name: "Tiếp tục" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Đã thêm passkey" })).toBeVisible();
    // Named after the browser and system it was made on, until the person names it.
    await expect(panel.getByRole("listitem")).toContainText(/Chrome · (macOS|Linux|Windows)/);
    await expect(panel.getByRole("listitem")).toContainText("chưa dùng");
    await panel.getByRole("button", { name: /^Đổi tên/ }).click();
    await panel.getByLabel("Tên passkey").fill("Máy tính của Minh");
    await panel.getByRole("button", { name: "Lưu" }).click();
    await expect(panel.getByRole("listitem")).toContainText("Máy tính của Minh");
    await shot(page, "passkeys-panel");
    // The panel only: what is scrolled half under the top bar above it is not what this step is about.
    await axe(page, "Me › Security with a passkey", 'section[aria-label="Passkey"], [role="region"][aria-label="Passkey"]');

    // Sign out, then back in without typing anything.
    await signOut(page);
    await expect(page.getByRole("button", { name: "Đăng nhập bằng passkey" })).toBeVisible();
    await shot(page, "login-with-passkey");
    await axe(page, "sign-in with the passkey button");
    await page.getByRole("button", { name: "Đăng nhập bằng passkey" }).click();
    await page.waitForURL(/\/app\/home/);
    // The session counts as two-step, and was opened with the passkey.
    const mfa = await api(page, "GET", "identity/me/mfa");
    expect(mfa.body.thisSession).toBe(true);
    const sessions = await api(page, "GET", "identity/me/sessions");
    expect(sessions.body.sessions.find((s: { current: boolean }) => s.current).method).toBe("passkey");
    await page.goto("/app/me?tab=security");
    await expect(panel.getByRole("listitem")).toContainText("dùng lần cuối");
    // A new session: adding another asks again, and a passkey of the account answers as well as the password.
    await panel.getByRole("button", { name: "Thêm passkey" }).click();
    await who.getByRole("button", { name: "Dùng passkey thay thế" }).click();
    // Confirmed, and on to the device: it already holds a passkey for this account, so nothing new is made.
    await expect(panel.getByRole("alert")).toContainText("Passkey này đã có trong tài khoản của bạn.");
    await expect(who).toHaveCount(0);

    // Removed from the account: the device still offers it, the server no longer takes it.
    await panel.getByRole("button", { name: /^Gỡ/ }).click();
    const confirm = page.getByRole("dialog");
    await expect(confirm).toContainText("Mật khẩu của bạn vẫn dùng được.");
    await confirm.getByRole("button", { name: "Gỡ" }).click();
    await expect(panel).toContainText("Chưa có passkey nào.");
    await signOut(page);
    await page.getByRole("button", { name: "Đăng nhập bằng passkey" }).click();
    const refused = page.getByRole("alert").filter({ hasText: "Passkey" });
    await expect(refused).toContainText("Passkey đó không dùng được.");
    await expect(refused).toContainText("Hãy đăng nhập bằng mật khẩu.");
    await shot(page, "login-passkey-refused");
    // The password still works.
    await page.getByLabel("Email công việc").fill(OWNER);
    await page.getByLabel("Mật khẩu").fill(PASSWORD);
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await page.waitForURL(/\/app\/home/);
  });

  test("a sign-in from a browser the account has not used is told in the inbox and by email", async ({ page, browser }) => {
    await signIn(page, OWNER);
    const kinds = async () => {
      const r = await api(page, "GET", "home/notifications");
      return [...(r.body?.action ?? []), ...(r.body?.updates ?? [])].filter((n: { kind: string }) => n.kind === "security.new_device") as {
        title: string;
        body: string;
        url: string;
      }[];
    };
    // The earlier tests signed in from fresh browser contexts: the suite's shared device cookie kept them quiet.
    expect((await kinds()).length).toBe(0);
    // Another browser, on a phone: without the device cookie the suite's browsers share (playwright.config.ts).
    const phone = await browser.newContext({
      storageState: { cookies: [], origins: [] },
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
      locale: "vi-VN",
      extraHTTPHeaders: { "accept-language": "vi-VN,vi;q=0.9" },
    });
    const other = await phone.newPage();
    await signIn(other, OWNER);
    await expect.poll(async () => (await kinds()).length, { timeout: 20_000 }).toBe(1);
    const notice = (await kinds())[0]!;
    expect(notice.title).toBe("Tài khoản của bạn vừa đăng nhập trên thiết bị mới: Safari · iOS");
    expect(notice.body).toContain("Nếu không phải bạn, hãy đổi mật khẩu và đăng xuất khỏi mọi thiết bị.");
    expect(notice.url).toBe("/app/me?tab=security");
    // The same phone signing in again is not news.
    await signOut(other);
    await signIn(other, OWNER);
    await other.waitForTimeout(1500);
    expect((await kinds()).length).toBe(1);
    await phone.close();

    // In the inbox it opens Me › Security.
    await page.goto("/app/home");
    await page
      .getByRole("button", { name: /Thông báo/ })
      .first()
      .click();
    const row = page.getByRole("link", { name: /đăng nhập trên thiết bị mới: Safari · iOS/ }).first();
    await expect(row).toBeVisible();
    await shot(page, "inbox-new-device");
    await row.click();
    await page.waitForURL(/\/app\/me\?tab=security/);

    const OUTBOX = process.env.MAIL_OUTBOX_DIR;
    if (OUTBOX) {
      await expect
        .poll(async () => {
          const names = (await readdir(OUTBOX).catch(() => [] as string[])).filter((n) => n.endsWith(".json"));
          const mails = await Promise.all(names.map(async (n) => JSON.parse(await readFile(join(OUTBOX, n), "utf8")) as { to: string; subject: string; text: string }));
          return mails.filter((m) => m.to === OWNER && /Đăng nhập mới/.test(m.subject)).map((m) => m.text)[0] ?? "";
        })
        .toContain("Safari · iOS");
    }
  });
});
