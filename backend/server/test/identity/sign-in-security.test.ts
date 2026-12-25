import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { migrate, readOutbox, signInternalToken, PRINCIPAL_HEADER } from "@workaio/service-kit";
import { newId, type Principal } from "@workaio/shared";
import { createIdentityApp, depsFromEnv } from "../../src/modules/identity/app.js";
import { resetTestDatabase } from "../test-db.js";

/**
 * Sign-in security against the real database: common passwords refused wherever one is set, the "new device signed
 * in" notice, and passkeys end to end with a software authenticator (a P-256 key pair that builds the attestation
 * and assertions a browser's WebAuthn call would return).
 */
const SECRET = "dev-internal-secret-change-me-32bytes!";
const gateway: Principal = {
  type: "service",
  id: "gateway",
  teamIds: [],
  departmentId: null,
  grants: [
    { permission: "workspace.provision", scope: "PLATFORM" },
    { permission: "principal.resolve", scope: "PLATFORM" },
    { permission: "account.recover", scope: "PLATFORM" },
    { permission: "auth.session", scope: "PLATFORM" },
  ],
};
const run = newId().toLowerCase().slice(-8);
const PW = "Passw0rd!dev";
const ownerEmail = `sis-owner-${run}@example.com`;
const deps = depsFromEnv();
const ORIGIN = deps.passkeys.rp.origin;
const RP_ID = deps.passkeys.rp.id;
let app: INestApplication;
let base: string;
let owner: Principal;

async function call(p: Principal | null, method: string, path: string, body?: unknown, sessionId?: string) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (p)
    headers[PRINCIPAL_HEADER] = await signInternalToken({ principal: p, requestId: newId(), origin: { userAgent: UA.chromeMac }, ...(sessionId ? { sessionId } : {}) }, SECRET);
  const res = await fetch(`${base}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}

const UA = {
  chromeMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  firefoxWin: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
  safariIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
};
const device = () => randomBytes(24).toString("base64url");
const signIn = (email: string, password: string, client: { deviceId?: string; userAgent?: string; ip?: string; locale?: string } = {}) =>
  call(gateway, "POST", "/internal/auth/login", { email, password, ip: "203.0.113.7", ...client });

/** New-device events written for an account (the outbox row the home module turns into a notification). */
async function newDeviceEvents(userId: string) {
  const r = await deps.pool.query<{ payload: { payload: Record<string, unknown> } }>(
    "SELECT payload FROM outbox WHERE type = 'identity.member.signed_in_new_device.v1' AND aggregateid = $1 ORDER BY created_at",
    [userId],
  );
  return r.rows.map((x) => x.payload.payload ?? x.payload);
}
async function mailsTo(to: string, subject: RegExp, wait = true) {
  for (let i = 0; i < (wait ? 20 : 1); i++) {
    const m = (await readOutbox(to)).filter((x) => subject.test(x.subject));
    if (m.length || !wait) return m;
    await new Promise((r) => setTimeout(r, 150));
  }
  return [];
}
async function member(email: string, name: string) {
  const r = await call(owner, "POST", "/members/invite", { email, displayName: name, roleNames: ["Employee"], password: PW });
  expect(r.status).toBe(201);
  return (await call(gateway, "POST", "/internal/resolve", { userId: r.body.userId })).body as Principal;
}

// ---- a software authenticator ----

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
/** The few CBOR shapes an attestation needs: small ints, byte and text strings, maps. */
function cbor(v: unknown): Buffer {
  const head = (major: number, n: number) =>
    n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 0xff]);
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("unsupported");
}

class SoftAuthenticator {
  private readonly key: KeyObject;
  private readonly cose: Buffer;
  readonly credentialId = randomBytes(32);
  counter = 0;
  constructor(private readonly opts: { synced?: boolean; origin?: string; rpId?: string; userVerification?: boolean } = {}) {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.key = privateKey;
    const jwk = publicKey.export({ format: "jwk" });
    // COSE_Key: EC2 (kty 2), ES256 (alg -7), P-256 (crv 1), x, y.
    this.cose = cbor(
      new Map<number, unknown>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x!, "base64url")],
        [-3, Buffer.from(jwk.y!, "base64url")],
      ]),
    );
  }
  private authData(attested: boolean): Buffer {
    // UP, UV (unless switched off), backup eligible + backed up for a synced passkey, AT when the key is attached.
    const flags = 0x01 | (this.opts.userVerification === false ? 0 : 0x04) | (this.opts.synced ? 0x18 : 0) | (attested ? 0x40 : 0);
    const count = Buffer.alloc(4);
    count.writeUInt32BE(this.counter);
    const len = Buffer.alloc(2);
    len.writeUInt16BE(this.credentialId.length);
    return Buffer.concat([sha256(this.opts.rpId ?? RP_ID), Buffer.from([flags]), count, ...(attested ? [Buffer.alloc(16), len, this.credentialId, this.cose] : [])]);
  }
  private clientData(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.opts.origin ?? ORIGIN, crossOrigin: false }));
  }
  /** What navigator.credentials.create() returns, as JSON (attestation "none"). */
  create(options: { challenge: string }) {
    const attestationObject = cbor(
      new Map<string, unknown>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", this.authData(true)],
      ]),
    );
    return {
      id: b64u(this.credentialId),
      rawId: b64u(this.credentialId),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: { clientDataJSON: b64u(this.clientData("webauthn.create", options.challenge)), attestationObject: b64u(attestationObject), transports: ["internal"] },
    };
  }
  /** What navigator.credentials.get() returns for a discoverable credential. */
  get(options: { challenge: string }, userHandle: string) {
    this.counter++;
    const authData = this.authData(false);
    const clientDataJSON = this.clientData("webauthn.get", options.challenge);
    const signature = createSign("SHA256")
      .update(Buffer.concat([authData, sha256(clientDataJSON)]))
      .sign(this.key);
    return {
      id: b64u(this.credentialId),
      rawId: b64u(this.credentialId),
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(signature), userHandle: b64u(Buffer.from(userHandle)) },
    };
  }
}

/** "Is it really you?" with the password: what adding a passkey asks for first. */
const confirm = (p: Principal, password = PW, sessionId?: string) => call(p, "POST", "/me/passkeys/confirm", { password }, sessionId);
async function addPasskey(p: Principal, a: SoftAuthenticator, name?: string) {
  expect((await confirm(p)).status).toBe(204);
  const o = await call(p, "POST", "/me/passkeys/options");
  expect(o.status).toBe(200);
  return call(p, "POST", "/me/passkeys", { response: a.create(o.body.options), ...(name ? { name } : {}) });
}
async function passkeySignIn(a: SoftAuthenticator, userId: string, client: Record<string, unknown> = {}) {
  const o = await call(gateway, "POST", "/internal/auth/passkey/options", {});
  expect(o.status).toBe(200);
  return call(gateway, "POST", "/internal/auth/passkey/verify", { response: a.get(o.body.options, userId), ip: "203.0.113.7", userAgent: UA.chromeMac, ...client });
}

beforeAll(async () => {
  await resetTestDatabase();
  await migrate(process.env.OWNER_DATABASE_URL!, fileURLToPath(new URL("../../migrations/identity", import.meta.url)), "identity");
  app = await createIdentityApp(deps);
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
  const r = await call(gateway, "POST", "/internal/workspace/bootstrap", { name: "Sign-in Security Co", owner: { email: ownerEmail, displayName: "Trần Minh", password: PW } });
  owner = (await call(gateway, "POST", "/internal/resolve", { userId: r.body.ownerUserId })).body;
});
afterAll(async () => {
  await app?.close();
});

describe("common passwords are refused wherever a password is set", () => {
  it("change password: refused with the reason and what to do; the old password keeps working", async () => {
    const r = await call(owner, "POST", "/me/password", { current: PW, next: "Password123" });
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ error: "weak_password", reason: "common" });
    expect(r.body.message).toMatch(/harder to guess/);
    expect((await signIn(ownerEmail, PW)).status).toBe(200);
  });

  it("reset link: refused, and the link is not spent by the refusal", async () => {
    await call(gateway, "POST", "/internal/accounts/password-reset", { email: ownerEmail });
    const mail = (await mailsTo(ownerEmail, /Reset/i)).at(-1)!;
    const token = mail.text.match(/token=([A-Za-z0-9_-]{43})/)![1]!;
    const bad = await call(gateway, "POST", "/internal/accounts/password-set", { token, password: "qwerty123" });
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ error: "weak_password", reason: "common" });
    expect((await call(gateway, "POST", "/internal/accounts/token", { token })).status).toBe(200);
    expect((await call(gateway, "POST", "/internal/accounts/password-set", { token, password: PW })).status).toBe(200);
  });

  it("an admin's temporary password and an inviter's typed password follow the same rule", async () => {
    const m = await member(`sis-weak-${run}@example.com`, "Lê Thu");
    const reset = await call(owner, "POST", `/members/${m.id}/password/reset`, { password: "abc12345" });
    expect(reset.status).toBe(400);
    expect(reset.body.reason).toBe("common");
    const invite = await call(owner, "POST", "/members/invite", { email: `sis-weak2-${run}@example.com`, displayName: "Phạm An", roleNames: ["Employee"], password: "iloveyou1" });
    expect(invite.status).toBe(400);
    expect(invite.body.reason).toBe("common");
    expect(await deps.users.findUserByEmail(`sis-weak2-${run}@example.com`)).toBeNull();
  });
});

describe("new device signed in", () => {
  it("says nothing for the account's first sign-in, nor for the same device again", async () => {
    const email = `sis-first-${run}@example.com`;
    const m = await member(email, "Ngô Hà");
    const laptop = device();
    expect((await signIn(email, PW, { deviceId: laptop, userAgent: UA.chromeMac })).status).toBe(200);
    expect((await signIn(email, PW, { deviceId: laptop, userAgent: UA.chromeMac })).status).toBe(200);
    expect(await newDeviceEvents(m.id)).toEqual([]);
    expect(await mailsTo(email, /sign-in|Đăng nhập mới/i, false)).toEqual([]);
  });

  it("tells the person, in the app and by email, when a device they have not used signs in", async () => {
    const email = `sis-new-${run}@example.com`;
    const m = await member(email, "Đỗ Quân");
    await signIn(email, PW, { deviceId: device(), userAgent: UA.chromeMac });
    const phone = device();
    const before = Date.now();
    expect((await signIn(email, PW, { deviceId: phone, userAgent: UA.safariIphone, ip: "198.51.100.24", locale: "en" })).status).toBe(200);
    const events = await newDeviceEvents(m.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ userId: m.id, browser: "Safari", os: "iOS", ip: "198.51.100.24", localNetwork: false });
    expect(Date.parse(String(events[0]!.at))).toBeGreaterThanOrEqual(before - 1000);
    const mail = (await mailsTo(email, /New sign-in/)).at(-1)!;
    expect(mail.text).toContain("Safari · iOS");
    expect(mail.text).toContain("IP address 198.51.100.24");
    expect(mail.text).toMatch(/Time: .* UTC/);
    expect(mail.text).toMatch(/change your password now and sign out of all devices/);
    expect(mail.text).toContain("/app/me?tab=security");
    // The same phone again: known now.
    await signIn(email, PW, { deviceId: phone, userAgent: UA.safariIphone });
    expect(await newDeviceEvents(m.id)).toHaveLength(1);
    // A failed sign-in from yet another device is not a sign-in.
    expect((await signIn(email, "wrong-password1", { deviceId: device(), userAgent: UA.firefoxWin })).status).toBe(401);
    expect(await newDeviceEvents(m.id)).toHaveLength(1);
  });

  it("writes the email in the sign-in screen's language and calls a private address the local network", async () => {
    const email = `sis-vi-${run}@example.com`;
    const m = await member(email, "Vũ Lan");
    await signIn(email, PW, { deviceId: device(), userAgent: UA.chromeMac });
    await signIn(email, PW, { deviceId: device(), userAgent: UA.firefoxWin, ip: "192.168.1.20", locale: "vi" });
    expect((await newDeviceEvents(m.id))[0]).toMatchObject({ browser: "Firefox", os: "Windows", ip: "192.168.1.20", localNetwork: true });
    const mail = (await mailsTo(email, /Đăng nhập mới/)).at(-1)!;
    expect(mail.text).toContain("Firefox · Windows");
    expect(mail.text).toContain("mạng nội bộ (192.168.1.20)");
  });

  it("recognises a client that sends no device cookie by its browser and system", async () => {
    const email = `sis-nocookie-${run}@example.com`;
    const m = await member(email, "Bùi Sơn");
    await signIn(email, PW, { userAgent: UA.chromeMac });
    await signIn(email, PW, { userAgent: UA.chromeMac.replace("131.0.0.0", "132.0.0.0") });
    expect(await newDeviceEvents(m.id)).toHaveLength(0);
    await signIn(email, PW, { userAgent: UA.firefoxWin });
    expect(await newDeviceEvents(m.id)).toHaveLength(1);
  });

  it("with two-step sign-in, the notice follows the code, not the password", async () => {
    const email = `sis-mfa-${run}@example.com`;
    const m = await member(email, "Hồ Mai");
    await signIn(email, PW, { deviceId: device(), userAgent: UA.chromeMac });
    await deps.pool.query("UPDATE users SET totp_enabled = true, totp_secret_enc = 'unreadable' WHERE id = $1", [m.id]);
    const r = await signIn(email, PW, { deviceId: device(), userAgent: UA.firefoxWin });
    expect(r.body).toMatchObject({ mfa: true });
    expect(await newDeviceEvents(m.id)).toEqual([]);
  });
});

describe("passkeys", () => {
  it("adds a passkey, lists it, renames it and removes it; each change is audited", async () => {
    const email = `sis-pk-${run}@example.com`;
    const m = await member(email, "Lý Khoa");
    expect((await call(m, "GET", "/me/passkeys")).body).toMatchObject({ passkeys: [], rpId: RP_ID, origin: ORIGIN, max: 20 });
    const a = new SoftAuthenticator({ synced: true });
    expect((await confirm(m)).status).toBe(204);
    const o = await call(m, "POST", "/me/passkeys/options");
    // Discoverable, verified by the device, named after the account; the handle is the account id, not the email.
    expect(o.body.options).toMatchObject({
      rp: { id: RP_ID },
      user: { name: email, displayName: "Lý Khoa", id: b64u(Buffer.from(m.id)) },
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      attestation: "none",
    });
    const added = await call(m, "POST", "/me/passkeys", { response: a.create(o.body.options) });
    expect(added.status).toBe(201);
    // No name given: the browser and system the request came from.
    expect(added.body.passkey).toMatchObject({ name: "Chrome · macOS", synced: true, lastUsedAt: null });
    const id = added.body.passkey.id as string;
    // A passkey signs in without the password: its owner is told, in the app (the event) and by email.
    const told = await deps.pool.query<{ payload: { payload: unknown } }>("SELECT payload FROM outbox WHERE type = 'identity.member.passkey_added.v1' AND aggregateid = $1", [
      m.id,
    ]);
    expect(told.rows.map((r) => r.payload.payload)).toEqual([{ userId: m.id, passkeyId: id, name: "Chrome · macOS" }]);
    const mail = (await mailsTo(email, /passkey was added/)).at(-1)!;
    expect(mail.text).toContain("“Chrome · macOS”");
    expect(mail.text).toMatch(/remove this passkey in Me › Security, then change your password/);
    // The same answer again: its challenge is spent.
    expect((await call(m, "POST", "/me/passkeys", { response: a.create(o.body.options) })).body.error).toBe("passkey_expired");
    // The same authenticator again is excluded by the options, and refused if it answers anyway.
    const again = await call(m, "POST", "/me/passkeys/options");
    expect(again.body.options.excludeCredentials).toEqual([expect.objectContaining({ id: b64u(a.credentialId) })]);
    expect((await call(m, "POST", "/me/passkeys", { response: a.create(again.body.options) })).body.error).toBe("passkey_exists");

    expect((await call(m, "PUT", `/me/passkeys/${id}`, { name: "  MacBook   của Khoa " })).status).toBe(204);
    expect((await call(m, "PUT", `/me/passkeys/${id}`, { name: " " })).status).toBe(400);
    expect((await call(m, "GET", "/me/passkeys")).body.passkeys).toEqual([expect.objectContaining({ id, name: "MacBook của Khoa" })]);
    // Someone else can neither rename nor remove it.
    expect((await call(owner, "PUT", `/me/passkeys/${id}`, { name: "Mine now" })).status).toBe(404);
    expect((await call(owner, "DELETE", `/me/passkeys/${id}`)).status).toBe(404);
    expect((await call(m, "DELETE", `/me/passkeys/${id}`)).status).toBe(204);
    expect((await call(m, "GET", "/me/passkeys")).body.passkeys).toEqual([]);
    const audit = await deps.pool.query<{ action: string }>("SELECT action FROM audit_log WHERE resource_id = $1 AND action LIKE 'account.passkey%' ORDER BY at", [m.id]);
    expect(audit.rows.map((r) => r.action)).toEqual(["account.passkey_added", "account.passkey_removed"]);
    // Only a signed-in person has passkeys: a service or an agent does not.
    expect((await call(gateway, "GET", "/me/passkeys")).status).toBe(403);
  });

  it("signs in with a passkey: a two-step session, no email typed, the challenge spent, the counter kept", async () => {
    const email = `sis-pk2-${run}@example.com`;
    const m = await member(email, "Tạ Bình");
    const laptop = device();
    await signIn(email, PW, { deviceId: laptop, userAgent: UA.chromeMac });
    const a = new SoftAuthenticator();
    expect((await addPasskey(m, a, "YubiKey")).status).toBe(201);

    const o = await call(gateway, "POST", "/internal/auth/passkey/options", {});
    // Nothing in the options names an account or lists credentials.
    expect(o.body.options).toMatchObject({ rpId: RP_ID, userVerification: "required" });
    expect(o.body.options.allowCredentials ?? []).toEqual([]);
    const answer = a.get(o.body.options, m.id);
    const ok = await call(gateway, "POST", "/internal/auth/passkey/verify", { response: answer, ip: "203.0.113.7", userAgent: UA.chromeMac, deviceId: laptop });
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({ id: m.id, email });
    expect(ok.body.accessToken).toBeTruthy();
    const claims = JSON.parse(Buffer.from(String(ok.body.accessToken).split(".")[1]!, "base64url").toString()) as { mfa: boolean; sub: string };
    expect(claims).toMatchObject({ sub: m.id, mfa: true });
    const session = (await deps.pool.query("SELECT method, mfa FROM auth_sessions WHERE id = $1", [ok.body.sessionId])).rows[0];
    expect(session).toEqual({ method: "passkey", mfa: true });
    expect((await deps.pool.query("SELECT passkey_id FROM auth_sessions WHERE id = $1", [ok.body.sessionId])).rows[0].passkey_id).toBe(
      (await call(m, "GET", "/me/passkeys")).body.passkeys[0].id,
    );
    expect((await call(gateway, "POST", "/internal/auth/session-state", { sid: ok.body.sessionId })).body).toMatchObject({ active: true, mfa: true });
    expect((await call(m, "GET", "/me/passkeys")).body.passkeys[0].lastUsedAt).toBeTruthy();
    // A known device: no notice. Sign-in history has the line.
    expect(await newDeviceEvents(m.id)).toEqual([]);

    // The same answer replayed: its challenge is gone.
    const replay = await call(gateway, "POST", "/internal/auth/passkey/verify", { response: answer });
    expect(replay.status).toBe(401);
    expect(replay.body.error).toBe("expired");
    // A fresh challenge works again; a passkey sign-in from a new device is told like any other.
    expect((await passkeySignIn(a, m.id, { deviceId: device(), userAgent: UA.firefoxWin })).status).toBe(200);
    expect(await newDeviceEvents(m.id)).toHaveLength(1);
    // An authenticator whose counter went backwards was cloned.
    a.counter = 0;
    expect((await passkeySignIn(a, m.id)).status).toBe(401);
  });

  it("refuses a passkey made for another site, one without user verification, an unknown one and a switched-off account", async () => {
    const email = `sis-pk3-${run}@example.com`;
    const m = await member(email, "Dương Yến");
    // Registration from another origin (a phishing page relaying the challenge) or without the device checking its owner.
    for (const bad of [
      new SoftAuthenticator({ origin: "https://evil.example" }),
      new SoftAuthenticator({ rpId: "evil.example" }),
      new SoftAuthenticator({ userVerification: false }),
    ]) {
      const r = await addPasskey(m, bad);
      expect(r.status).toBe(400);
      expect(r.body.error).toBe("passkey_invalid");
    }
    expect((await call(m, "GET", "/me/passkeys")).body.passkeys).toEqual([]);

    const a = new SoftAuthenticator();
    expect((await addPasskey(m, a)).status).toBe(201);
    // A passkey nobody registered.
    const stranger = await passkeySignIn(new SoftAuthenticator(), m.id);
    expect(stranger.status).toBe(401);
    expect(stranger.body.error).toBe("invalid_passkey");
    // The right credential id, signed by another key.
    const forged = new SoftAuthenticator();
    Object.defineProperty(forged, "credentialId", { value: a.credentialId });
    expect((await passkeySignIn(forged, m.id)).status).toBe(401);
    // A failed attempt is in the sign-in history.
    const failures = await deps.pool.query("SELECT error FROM auth_events WHERE user_id = $1 AND type = 'LOGIN_ERROR'", [m.id]);
    expect(failures.rows.map((r) => r.error)).toContain("invalid_passkey");

    // An account that is switched off is refused like its password would be.
    await deps.pool.query("UPDATE users SET enabled = false WHERE id = $1", [m.id]);
    const off = await passkeySignIn(a, m.id);
    expect(off.status).toBe(403);
    expect(off.body.error).toBe("disabled");
  });

  it("adding a passkey asks who you are first: the password or a passkey you have, for five minutes on that session", async () => {
    const email = `sis-pk4-${run}@example.com`;
    const m = await member(email, "Olive Nguyen");
    // A session left open is not enough: no challenge is handed out, and an answer has nothing to answer.
    const cold = await call(m, "POST", "/me/passkeys/options", undefined, "sid-a");
    expect(cold.status).toBe(403);
    expect(cold.body.error).toBe("confirm_required");
    expect((await call(m, "POST", "/me/passkeys", { response: new SoftAuthenticator().create({ challenge: "x" }) }, "sid-a")).status).toBe(403);
    expect((await call(m, "POST", "/me/passkeys/confirm", {}, "sid-a")).status).toBe(400);
    // 403, not 401: the session itself is fine.
    const wrong = await confirm(m, "not-my-password1", "sid-a");
    expect(wrong.status).toBe(403);
    expect(wrong.body.error).toBe("wrong_password");
    expect((await call(m, "POST", "/me/passkeys/options", undefined, "sid-a")).status).toBe(403);
    expect((await confirm(m, PW, "sid-a")).status).toBe(204);
    // The confirmation belongs to the session it was given on.
    expect((await call(m, "POST", "/me/passkeys/options", undefined, "sid-b")).status).toBe(403);
    const o = await call(m, "POST", "/me/passkeys/options", undefined, "sid-a");
    expect(o.status).toBe(200);
    const first = new SoftAuthenticator();
    expect((await call(m, "POST", "/me/passkeys", { response: first.create(o.body.options) }, "sid-b")).status).toBe(403);
    expect((await call(m, "POST", "/me/passkeys", { response: first.create(o.body.options) }, "sid-a")).status).toBe(201);

    // The browser's prompt shows the person's name once: what the app calls them ("Olive") is not appended to it.
    expect((await call(m, "PUT", "/me/name", { givenName: "Olive" })).status).toBe(204);
    const named = await call(m, "POST", "/me/passkeys/options", undefined, "sid-a");
    expect(named.body.options.user).toMatchObject({ name: email, displayName: "Olive Nguyen" });

    // On another session: a passkey of the account confirms as well as the password does.
    const c = await call(m, "POST", "/me/passkeys/confirm/options", undefined, "sid-c");
    expect(c.status).toBe(200);
    expect(c.body.options.allowCredentials).toEqual([expect.objectContaining({ id: b64u(first.credentialId) })]);
    // Someone else's passkey, or a passkey nobody registered, does not.
    const other = await member(`sis-pk4b-${run}@example.com`, "Mạc Vy");
    const theirs = new SoftAuthenticator();
    expect((await addPasskey(other, theirs)).status).toBe(201);
    const bad = await call(m, "POST", "/me/passkeys/confirm", { response: theirs.get(c.body.options, other.id) }, "sid-c");
    expect(bad.status).toBe(403);
    expect(bad.body.error).toBe("invalid_passkey");
    // The challenge was spent by that try.
    expect((await call(m, "POST", "/me/passkeys/confirm", { response: first.get(c.body.options, m.id) }, "sid-c")).status).toBe(403);
    const c2 = await call(m, "POST", "/me/passkeys/confirm/options", undefined, "sid-c");
    expect((await call(m, "POST", "/me/passkeys/confirm", { response: first.get(c2.body.options, m.id) }, "sid-c")).status).toBe(204);
    expect((await call(m, "POST", "/me/passkeys/options", undefined, "sid-c")).status).toBe(200);
    // Nothing to confirm with for an account that has no passkey.
    const none = await member(`sis-pk4c-${run}@example.com`, "Kiều Anh");
    expect((await call(none, "POST", "/me/passkeys/confirm/options")).status).toBe(404);

    // Wrong answers are counted per account: after five, even the right password waits.
    for (let i = 0; i < 3; i++) expect((await confirm(none, `guess-number-${i}`)).status).toBe(403);
    expect((await confirm(none)).status).toBe(204);
    for (let i = 0; i < 5; i++) expect((await confirm(none, `guess-number-${i}`)).status).toBe(403);
    const stopped = await confirm(none);
    expect(stopped.status).toBe(429);
    expect(stopped.body.error).toBe("too_many_attempts");
  });

  it("failed passkey answers lock passkey sign-in for the account, like wrong passwords do; the password is not locked with it", async () => {
    const email = `sis-pk5-${run}@example.com`;
    const m = await member(email, "Thân Đức");
    const a = new SoftAuthenticator();
    expect((await addPasskey(m, a)).status).toBe(201);
    const forged = new SoftAuthenticator();
    Object.defineProperty(forged, "credentialId", { value: a.credentialId });
    for (let i = 0; i < 4; i++) expect((await passkeySignIn(forged, m.id)).status).toBe(401);
    // The fifth starts the lock and says for how long.
    const fifth = await passkeySignIn(forged, m.id);
    expect(fifth.status).toBe(423);
    expect(fifth.body).toMatchObject({ error: "locked", retryAfter: 30 });
    // Locked: the real passkey waits too, and its challenge is spent by the refusal.
    const o = await call(gateway, "POST", "/internal/auth/passkey/options", {});
    const answer = a.get(o.body.options, m.id);
    const locked = await call(gateway, "POST", "/internal/auth/passkey/verify", { response: answer });
    expect(locked.status).toBe(423);
    expect(locked.body.retryAfter).toBeGreaterThan(0);
    const history = await deps.pool.query<{ error: string }>("SELECT error FROM auth_events WHERE user_id = $1 AND type = 'LOGIN_ERROR'", [m.id]);
    expect(history.rows.map((r) => r.error)).toContain("user_temporarily_disabled");
    // Another account's passkey and this account's password are not part of that lock.
    expect((await signIn(email, PW)).status).toBe(200);
    // Once the lock has run out the passkey works again, and a good sign-in clears the count.
    const key = `authlock:passkey:${createHash("sha256").update(m.id).digest("hex")}`;
    deps.users.cache.del(`${key}:until`);
    const replayed = await call(gateway, "POST", "/internal/auth/passkey/verify", { response: answer });
    expect(replayed.status).toBe(423); // sixth failure (a spent challenge): locked again, for longer
    expect(replayed.body.retryAfter).toBe(60);
    deps.users.cache.del(`${key}:until`);
    expect((await passkeySignIn(a, m.id)).status).toBe(200);
    expect(deps.users.cache.get(`${key}:fails`)).toBeNull();
    // A passkey nobody registered names no account: nothing to count, nothing locks.
    for (let i = 0; i < 6; i++) expect((await passkeySignIn(new SoftAuthenticator(), m.id)).status).toBe(401);
    expect((await passkeySignIn(a, m.id)).status).toBe(200);
  });

  it("sign out everywhere ends passkey sessions too; removing a passkey ends the sessions it opened", async () => {
    const email = `sis-pk6-${run}@example.com`;
    const m = await member(email, "Giang Hải");
    const a = new SoftAuthenticator();
    const added = await addPasskey(m, a);
    const active = async (sid: string) => (await call(gateway, "POST", "/internal/auth/session-state", { sid })).body.active as boolean;
    const byPasskey = await passkeySignIn(a, m.id);
    const byPassword = await signIn(email, PW);
    expect((await call(m, "POST", "/me/sessions/logout-all")).status).toBe(204);
    expect(await active(byPasskey.body.sessionId)).toBe(false);
    expect(await active(byPassword.body.sessionId)).toBe(false);
    expect((await call(gateway, "POST", "/internal/auth/refresh", { refreshToken: byPasskey.body.refreshToken })).status).toBe(401);
    // Signing out is not losing the account: the passkey still signs in, like the password.
    const again = await passkeySignIn(a, m.id);
    expect(again.status).toBe(200);
    // An admin signing the member out does the same.
    expect((await call(owner, "POST", `/members/${m.id}/sessions/logout`)).status).toBe(204);
    expect(await active(again.body.sessionId)).toBe(false);
    expect((await call(m, "GET", "/me/passkeys")).body.passkeys).toHaveLength(1);

    // Removing the passkey signs out whoever came in with it; the session doing the removing carries on.
    const here = await passkeySignIn(a, m.id);
    const elsewhere = await passkeySignIn(a, m.id);
    const other = await signIn(email, PW);
    expect((await call(m, "DELETE", `/me/passkeys/${added.body.passkey.id}`, undefined, here.body.sessionId)).status).toBe(204);
    expect(await active(elsewhere.body.sessionId)).toBe(false);
    expect(await active(here.body.sessionId)).toBe(true);
    expect(await active(other.body.sessionId)).toBe(true);
    expect((await deps.pool.query("SELECT revoke_reason FROM auth_sessions WHERE id = $1", [elsewhere.body.sessionId])).rows[0].revoke_reason).toBe("passkey_removed");
    expect((await passkeySignIn(a, m.id)).status).toBe(401);
  });

  it("a password reset removes the passkeys; a change made by the person who knows the password keeps them", async () => {
    const email = `sis-pk7-${run}@example.com`;
    const m = await member(email, "Quách Tú");
    const a = new SoftAuthenticator();
    expect((await addPasskey(m, a)).status).toBe(201);
    // Changed while signed in: the passkey stays.
    const mine = await passkeySignIn(a, m.id);
    expect((await call(m, "POST", "/me/password", { current: PW, next: "kd8#mQp2vL-xanh" }, mine.body.sessionId)).status).toBe(204);
    expect((await call(m, "GET", "/me/passkeys")).body.passkeys).toHaveLength(1);
    expect((await passkeySignIn(a, m.id)).status).toBe(200);
    // Reset from the emailed link ("I lost control of my account"): passkeys and their sessions go.
    const session = await passkeySignIn(a, m.id);
    await call(gateway, "POST", "/internal/accounts/password-reset", { email });
    const token = (await mailsTo(email, /Reset/i)).at(-1)!.text.match(/token=([A-Za-z0-9_-]{43})/)![1]!;
    const set = await call(gateway, "POST", "/internal/accounts/password-set", { token, password: PW });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ purpose: "reset", passkeysRemoved: 1 });
    expect((await call(m, "GET", "/me/passkeys")).body.passkeys).toEqual([]);
    expect((await call(gateway, "POST", "/internal/auth/session-state", { sid: session.body.sessionId })).body.active).toBe(false);
    const refused = await passkeySignIn(a, m.id);
    expect(refused.status).toBe(401);
    expect(refused.body.error).toBe("invalid_passkey");
    expect((await signIn(email, PW)).status).toBe(200);
    const audit = await deps.pool.query<{ metadata: Record<string, unknown> }>("SELECT metadata FROM audit_log WHERE resource_id = $1 AND action = 'account.password_reset'", [
      m.id,
    ]);
    expect(audit.rows[0]!.metadata).toMatchObject({ passkeysRemoved: 1 });
  });

  it("an admin's password reset, two-step reset and deactivation each leave the member no working passkey", async () => {
    const m = await member(`sis-pk8-${run}@example.com`, "Ông Lộc");
    const fresh = async () => {
      const a = new SoftAuthenticator();
      expect((await addPasskey(m, a)).status).toBe(201);
      expect((await passkeySignIn(a, m.id)).status).toBe(200);
      return a;
    };
    const gone = async (a: SoftAuthenticator) => {
      expect((await call(m, "GET", "/me/passkeys")).body.passkeys).toEqual([]);
      expect((await passkeySignIn(a, m.id)).status).toBe(401);
      expect((await deps.pool.query("SELECT 1 FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL", [m.id])).rowCount).toBe(0);
    };

    let a = await fresh();
    const reset = await call(owner, "POST", `/members/${m.id}/password/reset`, { password: PW });
    expect(reset.status).toBe(200);
    expect(reset.body.passkeysRemoved).toBe(1);
    await gone(a);

    a = await fresh();
    expect((await call(owner, "POST", `/members/${m.id}/mfa/reset`)).status).toBe(204);
    await gone(a);

    a = await fresh();
    expect((await call(owner, "POST", `/members/${m.id}/disable`)).status).toBe(204);
    expect((await deps.pool.query("SELECT 1 FROM auth_passkeys WHERE user_id = $1", [m.id])).rowCount).toBe(0);
    expect((await passkeySignIn(a, m.id)).status).toBe(401);
    // Brought back: the password signs in, the old passkey does not come back with the membership.
    expect((await call(owner, "POST", `/members/${m.id}/enable`)).status).toBe(204);
    expect((await passkeySignIn(a, m.id)).status).toBe(401);
  });

  it("only the gateway may ask for a sign-in challenge or present an answer", async () => {
    expect((await call(owner, "POST", "/internal/auth/passkey/options", {})).status).toBe(403);
    expect((await call(owner, "POST", "/internal/auth/passkey/verify", { response: {} })).status).toBe(403);
    expect((await call(gateway, "POST", "/internal/auth/passkey/verify", { response: { id: "x" } })).status).toBe(400);
  });
});
