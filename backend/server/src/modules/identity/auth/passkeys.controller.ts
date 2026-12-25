import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Put, Req } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { authorize, maybeRequestContext, withTransaction, type Principal } from "@workaio/shared";
import { logger, parse, requirePrincipal } from "@workaio/service-kit";
import { audit } from "../repo.js";
import { AUTH, type AuthDeps } from "./auth.controller.js";
import { MAX_PASSKEYS, PasskeyError, type PasskeyRow } from "./passkeys.js";

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => new HttpException({ error, ...extra }, status);

/** What the browser's WebAuthn call returned: checked by the library; here only its outline and size. */
const credential = z
  .object({ id: z.string().min(1).max(1400), rawId: z.string().max(1400), type: z.literal("public-key"), response: z.record(z.unknown()) })
  .passthrough()
  .refine((v) => JSON.stringify(v).length < 20_000, "too large");
const name = z.string().trim().min(1).max(60);
/** Wrong answers to "is it really you?" per account: five in fifteen minutes, like the owner's confirmation. */
const CONFIRM_ATTEMPTS = 5;
const CONFIRM_WINDOW_MS = 15 * 60_000;

const view = (p: PasskeyRow) => ({
  id: p.id,
  name: p.name,
  createdAt: p.created_at.toISOString(),
  lastUsedAt: p.last_used_at?.toISOString() ?? null,
  /** Synced by a password manager or a platform account (it survives losing the device). */
  synced: p.backed_up,
});

function refuse(e: unknown): never {
  if (e instanceof PasskeyError) {
    if (e.code === "limit") throw fail(409, "passkey_limit", { message: `an account can have at most ${MAX_PASSKEYS} passkeys: remove one first`, max: MAX_PASSKEYS });
    if (e.code === "expired") throw fail(400, "passkey_expired", { message: "this took too long: start again" });
    if (e.code === "exists") throw fail(409, "passkey_exists", { message: "this passkey is already on an account" });
    if (e.code === "not_found") throw new NotFoundException("passkey not found");
    if (e.code === "confirm") throw fail(403, "confirm_required", { message: "confirm it is you first: your password, or a passkey you already have" });
    throw fail(400, "passkey_invalid", { message: "the passkey could not be verified" });
  }
  throw e;
}

/**
 * Passkeys: signing in with one (through the gateway, like the password), and a person's own list in Me › Security
 * (add, rename, remove). A passkey sign-in opens a session that counts as two-step. Adding one asks the person to
 * confirm it is them first (password, or a passkey they have); removing one ends the sessions it opened.
 */
@Controller()
export class PasskeysController {
  constructor(@Inject(AUTH) private readonly d: AuthDeps) {}

  // ---- sign-in (gateway only) ----

  @Post("internal/auth/passkey/options")
  @HttpCode(200)
  async signInOptions(@Req() req: Request) {
    this.gateway(req);
    return { options: await this.d.passkeys.authenticationOptions() };
  }

  @Post("internal/auth/passkey/verify")
  @HttpCode(200)
  async signIn(@Req() req: Request, @Body() body: unknown) {
    this.gateway(req);
    const b = parse(
      z.object({
        response: credential,
        ip: z.string().max(100).nullish(),
        userAgent: z.string().max(500).nullish(),
        deviceId: z.string().max(128).nullish(),
        locale: z.string().max(10).nullish(),
      }),
      body,
    );
    const response = b.response as unknown as AuthenticationResponseJSON;
    const { auth, passkeys } = this.d;
    // The passkey names its account, so attempts are counted against it like wrong passwords are against an email:
    // locked first, then counted before the check (no await in between: answers sent in parallel cannot outrun it).
    const row = await passkeys.owner(response);
    let lockedNow = 0;
    if (row) {
      const locked = auth.passkeyLockedFor(row.user_id);
      if (locked > 0) {
        passkeys.discard(response);
        await auth.event("LOGIN_ERROR", { userId: row.user_id, error: "user_temporarily_disabled", ip: b.ip, userAgent: b.userAgent });
        throw fail(423, "locked", { retryAfter: locked });
      }
      lockedNow = auth.passkeyAttempt(row.user_id);
    }
    const r = await passkeys.authenticate(response, row);
    if (!r.ok) {
      await auth.event("LOGIN_ERROR", { userId: r.userId, error: r.error === "expired" ? "passkey_expired" : "invalid_passkey", ip: b.ip, userAgent: b.userAgent });
      if (lockedNow > 0) throw fail(423, "locked", { retryAfter: lockedNow });
      throw fail(401, r.error === "expired" ? "expired" : "invalid_passkey");
    }
    auth.passkeyAttemptPassed(r.userId);
    const u = await auth.users.byId(r.userId);
    if (!u) throw fail(401, "invalid_passkey");
    if (!u.enabled) {
      await auth.event("LOGIN_ERROR", { userId: u.id, email: u.email, error: "user_disabled", ip: b.ip, userAgent: b.userAgent });
      throw fail(403, "disabled");
    }
    return auth.completeSignIn(u, { method: "passkey", mfa: true, passkeyId: r.passkeyId }, b);
  }

  // ---- my passkeys ----

  @Get("me/passkeys")
  async mine(@Req() req: Request) {
    const p = this.user(req);
    return { passkeys: (await this.d.passkeys.list(p.id)).map(view), max: MAX_PASSKEYS, rpId: this.d.passkeys.rp.id, origin: this.d.passkeys.rp.origin };
  }

  /** Confirming with a passkey the account already has: the challenge for it (the other way is the password). */
  @Post("me/passkeys/confirm/options")
  @HttpCode(200)
  async confirmOptions(@Req() req: Request) {
    const p = this.user(req);
    return { options: await this.d.passkeys.confirmOptions(p.id).catch(refuse) };
  }

  /**
   * "Is it really you?" before a passkey is added: the current password, or a passkey of the account. It holds
   * five minutes for this session. Wrong answers are counted per account, so a session left open is not a way to
   * guess the password.
   */
  @Post("me/passkeys/confirm")
  @HttpCode(204)
  async confirm(@Req() req: Request, @Body() body: unknown) {
    const p = this.user(req);
    const b = parse(z.object({ password: z.string().min(1).max(1024).optional(), response: credential.optional() }), body);
    if (!b.password === !b.response) throw fail(400, "invalid_request", { message: "send the password or a passkey answer" });
    const u = await this.d.auth.users.byId(p.id);
    if (!u) throw new NotFoundException();
    const cache = this.d.auth.users.cache;
    const key = `passkeyconfirm:${p.id}`;
    if (Number(cache.get(key) ?? 0) >= CONFIRM_ATTEMPTS) throw fail(429, "too_many_attempts", { message: "too many wrong answers; try again in 15 minutes" });
    const ok = b.password ? await this.d.auth.users.verifyPassword(u.email, b.password) : await this.d.passkeys.confirm(p.id, b.response as unknown as AuthenticationResponseJSON);
    if (!ok) {
      cache.incr(key, CONFIRM_WINDOW_MS);
      // 403, not 401: the session is fine, the web app must not try to renew it.
      throw fail(403, b.password ? "wrong_password" : "invalid_passkey", { message: b.password ? "the password is wrong" : "the passkey could not be verified" });
    }
    cache.del(key);
    this.d.passkeys.markConfirmed(p.id, req.sessionId);
  }

  /** Step 1: what the browser needs to make a passkey (a challenge kept five minutes). Needs a fresh confirmation. */
  @Post("me/passkeys/options")
  @HttpCode(200)
  async addOptions(@Req() req: Request) {
    const p = this.user(req);
    if (!this.d.passkeys.confirmed(p.id, req.sessionId)) refuse(new PasskeyError("confirm"));
    const u = await this.d.auth.users.byId(p.id);
    if (!u) throw new NotFoundException();
    // The name the workspace shows for the person; the account's own names are a greeting and what is left of it.
    const member = await withTransaction(
      this.d.pool,
      async (c) => (await c.query<{ display_name: string }>("SELECT display_name FROM members WHERE user_id = $1", [p.id])).rows[0],
    );
    return { options: await this.d.passkeys.registrationOptions(u, member?.display_name).catch(refuse) };
  }

  /** Step 2: what the browser made, checked against the challenge; the public key is kept. */
  @Post("me/passkeys")
  @HttpCode(201)
  async add(@Req() req: Request, @Body() body: unknown) {
    const p = this.user(req);
    // The challenge alone would do (it is only given after a confirmation); this keeps the two steps on one session.
    if (!this.d.passkeys.confirmed(p.id, req.sessionId)) refuse(new PasskeyError("confirm"));
    const b = parse(z.object({ response: credential, name: name.optional() }), body);
    const u = await this.d.auth.users.byId(p.id);
    if (!u) throw new NotFoundException();
    const row = await this.d.passkeys
      .register(u, b.response as unknown as RegistrationResponseJSON, { name: b.name, userAgent: maybeRequestContext()?.origin?.userAgent })
      .catch(refuse);
    await this.d.auth.event("PASSKEY_ADDED", { userId: u.id, email: u.email });
    await withTransaction(this.d.pool, (c) => audit(c, "account.passkey_added", "member", p.id, { passkeyId: row.id, name: row.name }));
    // Never in the way of the passkey itself.
    await this.d.auth.noticePasskeyAdded(u, row, req.header("x-locale")).catch((err) => logger.warn({ err }, "passkey notice failed"));
    return { passkey: view(row) };
  }

  @Put("me/passkeys/:id")
  @HttpCode(204)
  async rename(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const p = this.user(req);
    const b = parse(z.object({ name }), body);
    if (!(await this.d.passkeys.rename(p.id, id, b.name).catch(refuse))) throw new NotFoundException("passkey not found");
  }

  @Delete("me/passkeys/:id")
  @HttpCode(204)
  async remove(@Req() req: Request, @Param("id") id: string) {
    const p = this.user(req);
    const row = await this.d.passkeys.remove(p.id, id);
    if (!row) throw new NotFoundException("passkey not found");
    // Whoever signed in with it is signed out (a passkey someone else planted, or one on a device that is gone);
    // the session doing the removing carries on, even when this passkey opened it.
    const ended = await this.d.auth.users.revokePasskeySessions(p.id, row.id, req.sessionId);
    const u = await this.d.auth.users.byId(p.id);
    await this.d.auth.event("PASSKEY_REMOVED", { userId: p.id, email: u?.email });
    await withTransaction(this.d.pool, (c) => audit(c, "account.passkey_removed", "member", p.id, { passkeyId: row.id, name: row.name, sessionsEnded: ended }));
  }

  private gateway(req: Request): void {
    const p = requirePrincipal(req);
    if (p.type !== "service" || !authorize(p, "auth.session").allowed) throw new ForbiddenException("gateway only");
  }

  private user(req: Request): Principal {
    const p = requirePrincipal(req);
    if (p.type !== "user") throw new ForbiddenException();
    return p;
  }
}
