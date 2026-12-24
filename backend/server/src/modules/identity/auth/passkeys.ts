import type { Pool } from "pg";
import type { AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { newId } from "@workaio/shared";
import type { MemoryKv } from "@workaio/service-kit";
import { describeDevice } from "./devices.js";
import type { UserRow } from "./users.js";

/**
 * Passkeys (WebAuthn): a key pair made by the person's device or password manager; only the public key is kept
 * (auth_passkeys). Signing in with one needs the device and its screen lock or biometrics (user verification is
 * required), so it stands for the password and the second step together.
 *
 * The relying party is this installation: its id is the host of APP_URL and the only origin accepted is APP_URL's,
 * so a passkey made here cannot be asked for by any other site. Browsers offer passkeys on https and on localhost.
 * Challenges live five minutes in the server's memory and are spent on first use.
 *
 * Adding one is a sensitive change (it signs in without the password): the person first proves it is them, with
 * their password or a passkey they already have, and that proof holds for five minutes on the session it was given
 * on. A session left open is then not enough to plant a passkey.
 */
const CHALLENGE_TTL_MS = 5 * 60_000;
const CONFIRMED_TTL_MS = 5 * 60_000;
export const MAX_PASSKEYS = 20;
const NAME_MAX = 60;

export interface RelyingParty {
  id: string;
  origin: string;
  name: string;
}

export function relyingParty(appUrl: string, name = "Workaio"): RelyingParty {
  const u = new URL(appUrl);
  return { id: u.hostname, origin: u.origin, name };
}

export interface PasskeyRow {
  id: string;
  user_id: string;
  credential_id: string;
  public_key: Buffer;
  counter: string;
  transports: string[];
  device_type: "singleDevice" | "multiDevice";
  backed_up: boolean;
  name: string;
  created_at: Date;
  last_used_at: Date | null;
}

export class PasskeyError extends Error {
  constructor(readonly code: "limit" | "expired" | "invalid" | "exists" | "not_found" | "confirm") {
    super(code);
    this.name = "PasskeyError";
  }
}

// ~900 kB with its ASN.1 and CBOR readers: loaded on the first passkey request, not at start.
const lib = () => import("@simplewebauthn/server");
const cleanName = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, NAME_MAX);

export class Passkeys {
  constructor(
    private readonly pool: Pool,
    private readonly cache: MemoryKv,
    readonly rp: RelyingParty,
  ) {}

  async list(userId: string): Promise<PasskeyRow[]> {
    return (await this.pool.query<PasskeyRow>("SELECT * FROM auth_passkeys WHERE user_id = $1 ORDER BY created_at", [userId])).rows;
  }

  async count(userId: string): Promise<number> {
    return (await this.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM auth_passkeys WHERE user_id = $1", [userId])).rows[0]!.n;
  }

  // ---- "is it really you?" before adding one ----

  private confirmedKey = (userId: string, sessionId: string | undefined) => `passkey:confirmed:${userId}:${sessionId ?? "-"}`;

  /** Whether this session proved who it is in the last five minutes. */
  confirmed(userId: string, sessionId: string | undefined): boolean {
    return this.cache.get(this.confirmedKey(userId, sessionId)) !== null;
  }

  markConfirmed(userId: string, sessionId: string | undefined): void {
    this.cache.set(this.confirmedKey(userId, sessionId), "1", { ttlMs: CONFIRMED_TTL_MS });
  }

  /** A challenge only the account's own passkeys can answer (the other way to confirm, besides the password). */
  async confirmOptions(userId: string): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const mine = await this.list(userId);
    if (!mine.length) throw new PasskeyError("not_found");
    const { generateAuthenticationOptions } = await lib();
    const options = await generateAuthenticationOptions({
      rpID: this.rp.id,
      userVerification: "required",
      allowCredentials: mine.map((p) => ({ id: p.credential_id, transports: p.transports as never })),
    });
    this.cache.set(`passkey:confirm:${userId}`, options.challenge, { ttlMs: CHALLENGE_TTL_MS });
    return options;
  }

  /** Whether the answer is one of this account's passkeys signing the pending challenge (spent either way). */
  async confirm(userId: string, response: AuthenticationResponseJSON): Promise<boolean> {
    const key = `passkey:confirm:${userId}`;
    const challenge = this.cache.get(key);
    this.cache.del(key);
    const row = await this.owner(response);
    if (!challenge || !row || row.user_id !== userId) return false;
    return this.verify(row, response, challenge);
  }

  // ---- adding one (signed in, confirmed) ----

  /**
   * What the browser needs to make a passkey for this account; the ones it already has are excluded. The browser's
   * prompt shows `displayName` (the person's name as the workspace knows it) and `email`: built from the account's
   * family and given names it read "Olive Olive" for someone who chose their own first name as what the app calls them.
   */
  async registrationOptions(u: Pick<UserRow, "id" | "email">, displayName?: string | null): Promise<PublicKeyCredentialCreationOptionsJSON> {
    const existing = await this.list(u.id);
    if (existing.length >= MAX_PASSKEYS) throw new PasskeyError("limit");
    const { generateRegistrationOptions } = await lib();
    const options = await generateRegistrationOptions({
      rpName: this.rp.name,
      rpID: this.rp.id,
      userName: u.email,
      userDisplayName: displayName?.trim() || u.email,
      // The account id (opaque, not the email): what a discoverable credential hands back at sign-in.
      userID: new TextEncoder().encode(u.id) as Uint8Array<ArrayBuffer>,
      attestationType: "none",
      excludeCredentials: existing.map((p) => ({ id: p.credential_id, transports: p.transports })),
      // Discoverable (no email typed at sign-in) and verified by the device (PIN, fingerprint, face).
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
    });
    this.cache.set(`passkey:reg:${u.id}`, options.challenge, { ttlMs: CHALLENGE_TTL_MS });
    return options;
  }

  /** Checks what the browser made against the pending challenge and keeps the public key. */
  async register(u: Pick<UserRow, "id">, response: RegistrationResponseJSON, opts: { name?: string | undefined; userAgent?: string | null | undefined } = {}): Promise<PasskeyRow> {
    const key = `passkey:reg:${u.id}`;
    const challenge = this.cache.get(key);
    if (!challenge) throw new PasskeyError("expired");
    this.cache.del(key);
    const { verifyRegistrationResponse } = await lib();
    const v = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: this.rp.origin,
      expectedRPID: this.rp.id,
      requireUserVerification: true,
    }).catch(() => null);
    if (!v?.verified) throw new PasskeyError("invalid");
    const { credential, credentialDeviceType, credentialBackedUp, aaguid } = v.registrationInfo;
    if ((await this.count(u.id)) >= MAX_PASSKEYS) throw new PasskeyError("limit");
    const d = describeDevice(opts.userAgent);
    const name = cleanName(opts.name ?? "") || [d.browser, d.os].filter(Boolean).join(" · ") || "Passkey";
    const r = await this.pool.query<PasskeyRow>(
      `INSERT INTO auth_passkeys (id, user_id, credential_id, public_key, counter, transports, device_type, backed_up, aaguid, name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (credential_id) DO NOTHING RETURNING *`,
      [
        newId(),
        u.id,
        credential.id,
        Buffer.from(credential.publicKey),
        credential.counter,
        (credential.transports ?? []).map(String).slice(0, 10),
        credentialDeviceType,
        credentialBackedUp,
        aaguid,
        name,
      ],
    );
    if (!r.rows[0]) throw new PasskeyError("exists");
    return r.rows[0];
  }

  async rename(userId: string, id: string, name: string): Promise<boolean> {
    const n = cleanName(name);
    if (!n) throw new PasskeyError("invalid");
    return !!(await this.pool.query("UPDATE auth_passkeys SET name = $3 WHERE id = $1 AND user_id = $2", [id, userId, n])).rowCount;
  }

  async remove(userId: string, id: string): Promise<PasskeyRow | null> {
    return (await this.pool.query<PasskeyRow>("DELETE FROM auth_passkeys WHERE id = $1 AND user_id = $2 RETURNING *", [id, userId])).rows[0] ?? null;
  }

  /** The passkey an answer claims to come from (by its credential id), before anything is verified. */
  async owner(response: AuthenticationResponseJSON): Promise<PasskeyRow | undefined> {
    if (typeof response?.id !== "string") return undefined;
    return (await this.pool.query<PasskeyRow>("SELECT * FROM auth_passkeys WHERE credential_id = $1", [response.id])).rows[0];
  }

  /**
   * Checks a signed answer against its passkey; the signature counter moves forward (an authenticator that counts
   * and goes backwards was cloned: refused).
   */
  private async verify(row: PasskeyRow, response: AuthenticationResponseJSON, expectedChallenge: string | ((challenge: string) => boolean)): Promise<boolean> {
    const { verifyAuthenticationResponse } = await lib();
    const v = await verifyAuthenticationResponse({
      response,
      expectedChallenge,
      expectedOrigin: this.rp.origin,
      expectedRPID: this.rp.id,
      requireUserVerification: true,
      credential: { id: row.credential_id, publicKey: new Uint8Array(row.public_key), counter: Number(row.counter), transports: row.transports as never },
    }).catch(() => null);
    if (!v?.verified) return false;
    await this.pool.query("UPDATE auth_passkeys SET counter = $2, backed_up = $3, last_used_at = now() WHERE id = $1", [
      row.id,
      v.authenticationInfo.newCounter,
      v.authenticationInfo.credentialBackedUp,
    ]);
    return true;
  }

  // ---- signing in (nobody is signed in yet) ----

  /** A challenge for whichever passkey the browser offers: no account is named, so nothing says who has one. */
  async authenticationOptions(): Promise<PublicKeyCredentialRequestOptionsJSON> {
    const { generateAuthenticationOptions } = await lib();
    const options = await generateAuthenticationOptions({ rpID: this.rp.id, userVerification: "required" });
    this.cache.set(`passkey:auth:${options.challenge}`, "1", { ttlMs: CHALLENGE_TTL_MS });
    return options;
  }

  /** Whether the sign-in challenge an answer was made for is still pending; it is spent by the asking. */
  private spend(challenge: string): boolean {
    const k = `passkey:auth:${challenge}`;
    const known = this.cache.get(k) !== null;
    this.cache.del(k);
    return known;
  }

  /** Spends the challenge an answer names without checking the answer (unknown passkey, or the account is locked). */
  discard(response: AuthenticationResponseJSON): boolean {
    try {
      return this.spend((JSON.parse(Buffer.from(response.response.clientDataJSON, "base64url").toString("utf8")) as { challenge: string }).challenge);
    } catch {
      return false; // not a WebAuthn answer at all
    }
  }

  /**
   * The account a signed challenge belongs to, or why not. The challenge is spent whatever the outcome. `row` is
   * the passkey the answer names (owner()), looked up by the caller when it had to count the attempt first.
   */
  async authenticate(
    response: AuthenticationResponseJSON,
    row: PasskeyRow | undefined,
  ): Promise<{ ok: true; userId: string; passkeyId: string } | { ok: false; error: "expired" | "invalid"; userId?: string }> {
    if (!row) return { ok: false, error: this.discard(response) ? "invalid" : "expired" };
    let known = false;
    const ok = await this.verify(row, response, (challenge) => (known = this.spend(challenge)));
    if (!ok) return { ok: false, error: known ? "invalid" : "expired", userId: row.user_id };
    return { ok: true, userId: row.user_id, passkeyId: row.id };
  }
}
