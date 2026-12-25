import { createHash, randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { emailLayout, type Mailer } from "@workaio/service-kit";

export type TokenPurpose = "reset" | "activate";
const TTL: Record<TokenPurpose, number> = { reset: 60 * 60_000, activate: 7 * 24 * 3600_000 };

const hash = (t: string) => createHash("sha256").update(t).digest("hex");

/** One-time token; only its hash is stored. Issuing a new one revokes older unused ones of the same purpose. */
export async function issueToken(pool: Pool, input: { userId: string; email: string; purpose: TokenPurpose }): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await pool.query("UPDATE account_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL", [input.userId, input.purpose]);
  await pool.query("INSERT INTO account_tokens (token_hash, user_id, email, purpose, expires_at) VALUES ($1,$2,$3,$4, now() + $5 * interval '1 millisecond')", [
    hash(token),
    input.userId,
    input.email,
    input.purpose,
    TTL[input.purpose],
  ]);
  return token;
}

/** Returns the token's account if it is valid; does not consume it (the caller does after success). */
export async function peekToken(pool: Pool, token: string): Promise<{ userId: string; email: string; purpose: TokenPurpose } | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const r = await pool.query<{ user_id: string; email: string; purpose: TokenPurpose }>(
    "SELECT user_id, email, purpose FROM account_tokens WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()",
    [hash(token)],
  );
  const row = r.rows[0];
  return row ? { userId: row.user_id, email: row.email, purpose: row.purpose } : null;
}

/** Spends the token; false when it was already spent or expired (a second request with the same link). */
export async function consumeToken(pool: Pool, token: string): Promise<boolean> {
  const r = await pool.query("UPDATE account_tokens SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()", [hash(token)]);
  return (r.rowCount ?? 0) > 0;
}

/** Email language: the UI language of whoever triggered the email (x-locale); English unless that is Vietnamese. */
export type MailLocale = "vi" | "en";
export const mailLocale = (v: unknown): MailLocale => (v === "vi" ? "vi" : "en");

const MAIL = {
  vi: {
    resetTitle: "Đặt lại mật khẩu",
    resetBody:
      "Chúng tôi vừa nhận được yêu cầu đặt lại mật khẩu cho tài khoản Workaio của bạn.\nLiên kết chỉ dùng được một lần và hết hạn sau 60 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này; mật khẩu hiện tại vẫn giữ nguyên.",
    resetButton: "Đặt mật khẩu mới",
    resetSubject: "Đặt lại mật khẩu Workaio",
    inviteTitle: (inviter: string, ws: string) => `${inviter} mời bạn vào ${ws}`,
    inviteBody: (ws: string) =>
      `${ws} dùng Workaio để trao đổi, quản lý công việc và nhận bản tóm tắt mỗi sáng.\nBấm nút bên dưới để đặt mật khẩu và kích hoạt tài khoản. Liên kết có hiệu lực trong 7 ngày.`,
    inviteButton: "Kích hoạt tài khoản",
    inviteSubject: (ws: string) => `Lời mời tham gia ${ws} trên Workaio`,
    addedTitle: (inviter: string, ws: string) => `${inviter} đã thêm bạn vào ${ws}`,
    addedBody: (to: string, ws: string) => `Bạn đã có tài khoản Workaio nên không cần đăng ký lại.\nĐăng nhập bằng email ${to} và chọn workspace ${ws} ở góc trên bên trái.`,
    addedButton: "Đăng nhập",
    addedSubject: (ws: string) => `Bạn đã được thêm vào ${ws} trên Workaio`,
    newDeviceSubject: "Đăng nhập mới vào tài khoản Workaio của bạn",
    newDeviceTitle: "Tài khoản của bạn vừa đăng nhập trên thiết bị mới",
    newDeviceBody: (to: string, device: string, when: string, from: string) =>
      `Tài khoản ${to} vừa đăng nhập từ một thiết bị chúng tôi chưa thấy trước đây.\nThiết bị: ${device}\nThời gian: ${when}\nTừ: ${from}\nNếu đó là bạn thì không cần làm gì. Nếu không phải, hãy đổi mật khẩu ngay và đăng xuất khỏi mọi thiết bị trong Của tôi › Bảo mật.`,
    newDeviceButton: "Xem các phiên đăng nhập",
    passkeySubject: "Một passkey vừa được thêm vào tài khoản Workaio của bạn",
    passkeyTitle: "Một passkey vừa được thêm vào tài khoản của bạn",
    passkeyBody: (to: string, name: string) =>
      `Passkey “${name}” vừa được thêm vào tài khoản ${to}. Passkey đăng nhập được mà không cần mật khẩu.\nNếu đó là bạn thì không cần làm gì. Nếu không phải, hãy gỡ passkey này trong Của tôi › Bảo mật rồi đổi mật khẩu.`,
    passkeyButton: "Xem passkey của tôi",
    unknownDevice: "Không rõ thiết bị",
    unknownOrigin: "không rõ địa chỉ",
    localNetwork: (ip: string) => `mạng nội bộ (${ip})`,
    address: (ip: string) => `địa chỉ IP ${ip}`,
    colleague: "Đồng nghiệp",
    yourWorkspace: "workspace của bạn",
  },
  en: {
    resetTitle: "Reset your password",
    resetBody:
      "We received a request to reset the password for your Workaio account.\nThe link works once and expires in 60 minutes. If you did not ask for this, ignore this email; your current password stays the same.",
    resetButton: "Set a new password",
    resetSubject: "Reset your Workaio password",
    inviteTitle: (inviter: string, ws: string) => `${inviter} invited you to ${ws}`,
    inviteBody: (ws: string) =>
      `${ws} uses Workaio for chat, task management and a daily morning summary.\nClick the button below to set your password and activate your account. The link is valid for 7 days.`,
    inviteButton: "Activate account",
    inviteSubject: (ws: string) => `Invitation to join ${ws} on Workaio`,
    addedTitle: (inviter: string, ws: string) => `${inviter} added you to ${ws}`,
    addedBody: (to: string, ws: string) =>
      `You already have a Workaio account, so you don't need to sign up again.\nSign in with ${to} and pick the ${ws} workspace at the top left.`,
    addedButton: "Sign in",
    addedSubject: (ws: string) => `You were added to ${ws} on Workaio`,
    newDeviceSubject: "New sign-in to your Workaio account",
    newDeviceTitle: "Your account was signed in to on a new device",
    newDeviceBody: (to: string, device: string, when: string, from: string) =>
      `The account ${to} was just signed in to from a device we have not seen before.\nDevice: ${device}\nTime: ${when}\nFrom: ${from}\nIf this was you, there is nothing to do. If not, change your password now and sign out of all devices in Me › Security.`,
    newDeviceButton: "Review sign-ins",
    passkeySubject: "A passkey was added to your Workaio account",
    passkeyTitle: "A passkey was added to your account",
    passkeyBody: (to: string, name: string) =>
      `The passkey “${name}” was just added to the account ${to}. A passkey signs in without your password.\nIf this was you, there is nothing to do. If not, remove this passkey in Me › Security, then change your password.`,
    passkeyButton: "Review my passkeys",
    unknownDevice: "Unknown device",
    unknownOrigin: "unknown address",
    localNetwork: (ip: string) => `the local network (${ip})`,
    address: (ip: string) => `IP address ${ip}`,
    colleague: "A colleague",
    yourWorkspace: "your workspace",
  },
};
export const mailText = (l: MailLocale) => MAIL[l];

export async function sendResetEmail(mailer: Mailer, appUrl: string, to: string, token: string, locale: MailLocale = "en") {
  const m = MAIL[locale];
  const { html, text } = emailLayout(m.resetTitle, m.resetBody, { label: m.resetButton, url: `${appUrl}/reset-password?token=${token}` }, locale);
  await mailer.send({ to, subject: m.resetSubject, html, text });
}

/**
 * "Your account was signed in to on a new device": what, when and from which address (no place lookup: the server
 * asks nobody where an address is), and what to do if it was someone else.
 */
export async function sendNewDeviceEmail(
  mailer: Mailer,
  appUrl: string,
  input: { to: string; browser: string | null; os: string | null; ip: string | null; localNetwork: boolean; at: string },
  locale: MailLocale = "en",
) {
  const m = MAIL[locale];
  const device = [input.browser, input.os].filter(Boolean).join(" · ") || m.unknownDevice;
  const when = `${new Intl.DateTimeFormat(locale === "vi" ? "vi-VN" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(input.at))} UTC`;
  const from = !input.ip ? m.unknownOrigin : input.localNetwork ? m.localNetwork(input.ip) : m.address(input.ip);
  const { html, text } = emailLayout(m.newDeviceTitle, m.newDeviceBody(input.to, device, when, from), { label: m.newDeviceButton, url: `${appUrl}/app/me?tab=security` }, locale);
  await mailer.send({ to: input.to, subject: m.newDeviceSubject, html, text });
}

/** "A passkey was added to your account": it signs in without the password, so its owner hears of every one. */
export async function sendPasskeyAddedEmail(mailer: Mailer, appUrl: string, input: { to: string; name: string }, locale: MailLocale = "en") {
  const m = MAIL[locale];
  const { html, text } = emailLayout(m.passkeyTitle, m.passkeyBody(input.to, input.name), { label: m.passkeyButton, url: `${appUrl}/app/me?tab=security` }, locale);
  await mailer.send({ to: input.to, subject: m.passkeySubject, html, text });
}

export async function sendInviteEmail(mailer: Mailer, appUrl: string, input: { to: string; inviter: string; workspace: string; token: string }, locale: MailLocale = "en") {
  const m = MAIL[locale];
  const { html, text } = emailLayout(
    m.inviteTitle(input.inviter, input.workspace),
    m.inviteBody(input.workspace),
    {
      label: m.inviteButton,
      url: `${appUrl}/activate?token=${input.token}`,
    },
    locale,
  );
  await mailer.send({ to: input.to, subject: m.inviteSubject(input.workspace), html, text });
}

export async function sendAddedEmail(mailer: Mailer, appUrl: string, input: { to: string; inviter: string; workspace: string }, locale: MailLocale = "en") {
  const m = MAIL[locale];
  const { html, text } = emailLayout(
    m.addedTitle(input.inviter, input.workspace),
    m.addedBody(input.to, input.workspace),
    {
      label: m.addedButton,
      url: `${appUrl}/login?email=${encodeURIComponent(input.to)}`,
    },
    locale,
  );
  await mailer.send({ to: input.to, subject: m.addedSubject(input.workspace), html, text });
}

/** The password rule lives in @workaio/shared: platform checks it too, when `/setup` creates the first account. */
export { passwordProblem, passwordRejection } from "@workaio/shared";
