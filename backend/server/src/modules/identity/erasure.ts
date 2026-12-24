import {
  BadRequestException,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  ServiceUnavailableException,
  Body,
} from "@nestjs/common";
import type { Request } from "express";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { withTransaction, type Principal } from "@workaio/shared";
import { assertAllowed, logger, parse, requirePrincipal, type ServiceClient } from "@workaio/service-kit";
import { POOL } from "./identity.controller.js";
import { audit, emit } from "./repo.js";
import { dropCached } from "./oauth-store.js";
import type { UserDirectory } from "./auth/users.js";

/**
 * Member erasure: an admin answers a former member's privacy request (docs/compliance.md, "Erasing a former
 * member"). Identity removes the account and everything that names the person, keeps the member row under the
 * same id as "Deleted member" (what they wrote keeps an author), and tells the other modules with
 * `identity.member.erased.v1`, which carries the id only.
 */
export const ERASURE = Symbol("ERASURE");

/** The modules whose hand-over must be empty before an erasure: read as the admin who asks. */
export interface ErasureDeps {
  users: UserDirectory;
  work: ServiceClient;
  chat: ServiceClient;
  employee: ServiceClient;
}

/** The name an erased member is stored under; the web shows its own translation (`common.deletedMember`). */
export const ERASED_NAME = "Deleted member";
/** A placeholder address: unique (members.email is), in a domain that can never receive mail (RFC 2606). */
export const erasedEmail = (userId: string) => `deleted-${userId.toLowerCase()}@deleted.invalid`;

export class ErasureError extends Error {
  constructor(readonly code: "not_found" | "self" | "owner" | "not_disabled" | "confirmation") {
    super(code);
    this.name = "ErasureError";
  }
}

interface MemberRow {
  status: string;
  is_owner: boolean;
  email: string;
  erased_at: Date | null;
}

const memberRow = async (c: PoolClient, userId: string, lock = false) =>
  (await c.query<MemberRow>(`SELECT status, is_owner, email, erased_at FROM members WHERE user_id = $1${lock ? " FOR UPDATE" : ""}`, [userId])).rows[0];

/** Why this member cannot be erased yet, or null. The typed confirmation is checked by `eraseMember`. */
function refusal(m: MemberRow | undefined, userId: string, actorId: string): ErasureError["code"] | null {
  if (!m) return "not_found";
  if (userId === actorId) return "self";
  if (m.is_owner) return "owner";
  // Invited people have no data yet (cancel the invitation); active people are deactivated and handed over first.
  if (m.status !== "disabled") return "not_disabled";
  return null;
}

/**
 * Erases the person's data in identity, in the caller's transaction. Safe to repeat: a second call finds nothing
 * left to remove and announces the erasure again, so a module that missed it catches up.
 * `confirmation` is the member's email as the admin typed it (not asked again once erased: it no longer exists).
 */
export async function eraseMember(c: PoolClient, actorId: string, userId: string, confirmation: string): Promise<{ already: boolean }> {
  const m = await memberRow(c, userId, true);
  const no = refusal(m, userId, actorId);
  if (no) throw new ErasureError(no);
  const already = m!.erased_at !== null;
  if (!already && confirmation.trim().toLowerCase() !== m!.email.toLowerCase()) throw new ErasureError("confirmation");
  const email = m!.email;
  const placeholder = erasedEmail(userId);

  // The account: nothing to sign in with, nothing that names them.
  await c.query(
    `UPDATE users SET email = $2, given_name = '', family_name = '', password_hash = NULL, password_changed_at = NULL, password_must_change = false,
            enabled = false, totp_secret_enc = NULL, totp_pending_enc = NULL, totp_enabled = false, totp_last_step = NULL,
            auth_version = auth_version + 1, updated_at = now()
      WHERE id = $1`,
    [userId, placeholder],
  );
  await c.query("DELETE FROM auth_refresh_tokens WHERE session_id IN (SELECT id FROM auth_sessions WHERE user_id = $1)", [userId]);
  await c.query("DELETE FROM auth_sessions WHERE user_id = $1", [userId]);
  await c.query("DELETE FROM auth_recovery_codes WHERE user_id = $1", [userId]);
  await c.query("DELETE FROM auth_challenges WHERE user_id = $1", [userId]);
  await c.query("DELETE FROM account_tokens WHERE user_id = $1", [userId]);
  // Passkeys and the devices they signed in from (label, address).
  await c.query("DELETE FROM auth_passkeys WHERE user_id = $1", [userId]);
  await c.query("DELETE FROM auth_devices WHERE user_id = $1", [userId]);
  // Personal API keys and connected apps (they act as the person).
  await c.query("DELETE FROM api_keys WHERE personal AND created_by = $1", [userId]);
  await c.query("DELETE FROM oauth_grants WHERE user_id = $1", [userId]);

  // The membership: the row stays under its id, as "Deleted member".
  await c.query(
    `UPDATE members SET email = $2, display_name = $3, department_id = NULL, avatar_version = 0, last_seen_at = NULL,
            erased_at = coalesce(erased_at, now()), updated_at = now()
      WHERE user_id = $1`,
    [userId, placeholder, ERASED_NAME],
  );
  await c.query("DELETE FROM member_avatars WHERE user_id = $1", [userId]);
  await c.query("DELETE FROM member_roles WHERE user_id = $1", [userId]);
  await c.query("DELETE FROM team_members WHERE user_id = $1", [userId]);

  // Logs: the sign-in history loses the address, browser and typed email (also of failed tries with their email);
  // identity's own admin log loses the email and names it kept about them.
  await c.query("UPDATE auth_events SET email = NULL, ip = NULL, user_agent = NULL WHERE user_id = $1 OR email = lower($2)", [userId, email]);
  await c.query(
    `UPDATE audit_log SET metadata = metadata - ARRAY['email', 'name', 'displayName', 'from', 'to', 'label']
      WHERE resource = 'member' AND resource_id = $1`,
    [userId],
  );

  // The entry names nobody: no label, no email (docs/architecture/audit-log.md).
  await audit(c, "member.erased", "member", userId, { again: already }, { label: null });
  await emit(c, "identity.member.erased.v1", "identity.member", userId, { userId });
  return { already };
}

type Held = Record<string, number>;
const total = (h: Held) => Object.values(h).reduce((n, v) => n + (typeof v === "number" ? v : 0), 0);

@Controller()
export class ErasureController {
  constructor(
    @Inject(POOL) private readonly pool: Pool,
    @Inject(ERASURE) private readonly d: ErasureDeps,
  ) {}

  /** What the member still holds in each module (each module's own hand-over summary, read as this admin). */
  private async held(p: Principal, userId: string): Promise<{ work: Held; chat: Held; employee: Held; total: number }> {
    const path = `/handover/${encodeURIComponent(userId)}`;
    try {
      const [work, chat, employee] = await Promise.all([
        this.d.work.request<Held>("GET", path, undefined, p),
        this.d.chat.request<Held>("GET", path, undefined, p),
        this.d.employee.request<Held>("GET", path, undefined, p),
      ]);
      return { work, chat, employee, total: total(work) + total(chat) + total(employee) };
    } catch (err) {
      // Erasing without knowing what is left would orphan it: refuse rather than guess.
      logger.error({ err, userId }, "erasure: hand-over summary unavailable");
      throw new ServiceUnavailableException({ error: "handover_unknown", message: "could not check what this person still holds; try again" });
    }
  }

  /** Admin: can this former member be erased, and what stands in the way. */
  @Get("members/:userId/erasure")
  async preview(@Req() req: Request, @Param("userId") userId: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "member.manage");
    const m = await withTransaction(this.pool, (c) => memberRow(c, userId));
    if (!m) throw new NotFoundException("member not found");
    const erased = m.erased_at !== null;
    const held = await this.held(p, userId);
    const blocked = refusal(m, userId, p.id);
    return {
      status: m.status,
      erased,
      erasedAt: m.erased_at?.toISOString() ?? null,
      // The typed confirmation: shown so the admin can read what to type; null once erased.
      email: erased ? null : m.email,
      held,
      blocked: blocked ?? (held.total > 0 && !erased ? "handover_required" : null),
    };
  }

  /**
   * Admin: erases a deactivated, handed-over member's personal data. The body repeats the member's email (a typed
   * confirmation). Not undoable.
   */
  @Post("members/:userId/erase")
  async erase(@Req() req: Request, @Param("userId") userId: string, @Body() body: unknown) {
    const p = requirePrincipal(req);
    assertAllowed(p, "member.manage");
    if (p.type !== "user") throw new ForbiddenException({ error: "person_only", message: "only a signed-in person can erase a member" });
    const b = parse(z.object({ confirm: z.string().max(320).default("") }), body);
    const before = await withTransaction(this.pool, (c) => memberRow(c, userId));
    const no = refusal(before, userId, p.id);
    if (no) throw this.http(no);
    if (!before!.erased_at) {
      const held = await this.held(p, userId);
      if (held.total > 0) throw new ConflictException({ error: "handover_required", message: "hand over what this person still holds before erasing them", held });
    }
    // Sessions end in the gateway's cache before their rows go (a disabled member has none left as a rule).
    await this.d.users.logoutAll(userId, "erased");
    try {
      const out = await withTransaction(this.pool, (c) => eraseMember(c, p.id, userId, b.confirm));
      dropCached();
      // The fact, never the person: stdout is kept by the operator's log system, outside the app's retention.
      logger.info({ userId, by: p.id, again: out.already }, "member erased");
      return { erased: true, already: out.already };
    } catch (e) {
      if (e instanceof ErasureError) throw this.http(e.code);
      throw e;
    }
  }

  private http(code: ErasureError["code"]) {
    switch (code) {
      case "not_found":
        return new NotFoundException("member not found");
      case "self":
        return new BadRequestException({ error: "cannot_erase_self", message: "you cannot erase your own account" });
      case "owner":
        return new ConflictException({ error: "owner_cannot_be_erased", message: "the workspace owner cannot be erased: transfer ownership first" });
      case "not_disabled":
        return new ConflictException({ error: "member_not_disabled", message: "deactivate this member before erasing them" });
      case "confirmation":
        return new BadRequestException({ error: "confirmation_mismatch", message: "type the member's email to confirm" });
    }
  }
}
