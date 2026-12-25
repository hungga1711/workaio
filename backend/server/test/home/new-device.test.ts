import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { EventEnvelope } from "@workaio/contracts";
import { migrate } from "@workaio/service-kit";
import { newId, runWithContext, withTransaction } from "@workaio/shared";
import { project } from "../../src/modules/home/projector.js";
import { present, type NotificationRow } from "../../src/modules/home/notifications.js";
import { texts } from "../../src/modules/home/texts.js";

/**
 * "New device signed in" in the inbox (projector.ts): identity reports the sign-in, the person gets one line that
 * opens Me › Security, written in whichever language they read it in.
 */
let pool: pg.Pool;
const signedIn = (userId: string, p: { browser: string | null; os: string | null; ip: string | null; localNetwork: boolean }): EventEnvelope => ({
  eventId: newId(),
  eventType: "identity.member.signed_in_new_device.v1",
  version: 1,
  aggregateType: "identity.member",
  aggregateId: userId,
  actorId: "service:gateway",
  occurredAt: new Date().toISOString(),
  payload: { userId, ...p, at: new Date().toISOString() },
});
const run = (ev: EventEnvelope) => runWithContext({ actorId: "test", requestId: newId() }, () => withTransaction(pool, (c) => project(ev, c)));
const inbox = async (userId: string) =>
  (
    await pool.query<{ kind: string; grp: string; title: string; body: string; url: string }>(
      "SELECT kind, grp, title, body, url FROM notifications WHERE user_id = $1 ORDER BY created_at, id",
      [userId],
    )
  ).rows;

beforeAll(async () => {
  await migrate(process.env.MIGRATE_DATABASE_URL!, fileURLToPath(new URL("../../migrations/home", import.meta.url)), "home");
  pool = new pg.Pool({ connectionString: process.env.HOME_DATABASE_URL!, max: 4 });
  await pool.query("INSERT INTO user_prefs (user_id, locale) VALUES ('quan', 'en'), ('lan', 'vi') ON CONFLICT (user_id) DO UPDATE SET locale = EXCLUDED.locale");
});
afterAll(async () => {
  await pool?.end();
});

describe("new device signed in, in the inbox", () => {
  it("one line with the device and the address, opening Me › Security; a replayed event adds nothing", async () => {
    const ev = signedIn("quan", { browser: "Safari", os: "iOS", ip: "198.51.100.24", localNetwork: false });
    await run(ev);
    await run(ev);
    expect(await inbox("quan")).toEqual([
      {
        kind: "security.new_device",
        grp: "update",
        title: "Your account was signed in to on a new device: Safari · iOS",
        body: "From IP address 198.51.100.24. If this was not you, change your password and sign out of all devices.",
        url: "/app/me?tab=security",
      },
    ]);
  });

  it("is written in the reader's language, names a private address as the local network, and copes with an unknown device", async () => {
    await run(signedIn("lan", { browser: "Firefox", os: "Windows", ip: "192.168.1.20", localNetwork: true }));
    await run(signedIn("lan", { browser: null, os: null, ip: null, localNetwork: false }));
    expect((await inbox("lan")).map((n) => [n.title, n.body])).toEqual([
      [
        "Tài khoản của bạn vừa đăng nhập trên thiết bị mới: Firefox · Windows",
        "Từ mạng nội bộ (192.168.1.20). Nếu không phải bạn, hãy đổi mật khẩu và đăng xuất khỏi mọi thiết bị.",
      ],
      ["Tài khoản của bạn vừa đăng nhập trên thiết bị mới", "Nếu không phải bạn, hãy đổi mật khẩu và đăng xuất khỏi mọi thiết bị."],
    ]);
    // Read later in English, the stored message is written again in English.
    const row = (
      await pool.query<NotificationRow>(
        `SELECT id, grp, kind, title, body, url, title_msg AS "titleMsg", body_msg AS "bodyMsg", actor_id AS "actorId", group_key AS "groupKey", params FROM notifications WHERE user_id = 'lan' ORDER BY created_at, id LIMIT 1`,
      )
    ).rows[0]!;
    expect(present(texts("en"), row)).toMatchObject({
      title: "Your account was signed in to on a new device: Firefox · Windows",
      body: "From the local network (192.168.1.20). If this was not you, change your password and sign out of all devices.",
    });
  });

  it("a passkey added to the account is told once, with what to do if it was someone else", async () => {
    const ev: EventEnvelope = {
      eventId: newId(),
      eventType: "identity.member.passkey_added.v1",
      version: 1,
      aggregateType: "identity.member",
      aggregateId: "khoa",
      actorId: "user:khoa",
      occurredAt: new Date().toISOString(),
      payload: { userId: "khoa", passkeyId: "pk-1", name: "MacBook của Khoa" },
    };
    await pool.query("INSERT INTO user_prefs (user_id, locale) VALUES ('khoa', 'en') ON CONFLICT (user_id) DO UPDATE SET locale = 'en'");
    await run(ev);
    await run({ ...ev, eventId: newId() });
    expect(await inbox("khoa")).toEqual([
      {
        kind: "security.passkey_added",
        grp: "update",
        title: "A passkey was added to your account: MacBook của Khoa",
        body: "A passkey signs in without your password. If you did not add it, remove it in Me › Security, then change your password.",
        url: "/app/me?tab=security",
      },
    ]);
  });

  it("cannot be muted: muting every category still delivers it", async () => {
    await pool.query(
      "INSERT INTO user_prefs (user_id, locale, muted) VALUES ('huy', 'en', '{mention,dm,task,meeting,decision,leave,doc}') ON CONFLICT (user_id) DO UPDATE SET muted = EXCLUDED.muted",
    );
    await run(signedIn("huy", { browser: "Chrome", os: "macOS", ip: "203.0.113.7", localNetwork: false }));
    expect(await inbox("huy")).toHaveLength(1);
  });
});
