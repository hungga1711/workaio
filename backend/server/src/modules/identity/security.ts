import { BadRequestException, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import type { Pool } from "pg";
import { withTransaction } from "@workaio/shared";
import { assertAllowed, cutAt, decodeKeyCursor, pageByKey, pageOf, pageSize, requirePrincipal } from "@workaio/service-kit";
import { POOL } from "./identity.controller.js";
import { audit, MemberStateError } from "./repo.js";
import { setMembershipEnabled } from "./members.js";
import { AUTH, type AuthDeps } from "./auth/auth.controller.js";

/** Rows of a person's own security page: the devices signed in now, and their latest sign-ins. */
const SESSIONS_SHOWN = 50;
const HISTORY_SHOWN = 30;

const SIGN_IN_TYPES = ["LOGIN", "LOGIN_ERROR", "LOGOUT", "UPDATE_PASSWORD", "RESET_PASSWORD"];

interface EventRow {
  at: Date;
  type: string;
  user_id: string | null;
  email: string | null;
  ip: string | null;
  error: string | null;
}

/**
 * Security: a person's own sessions and sign-in history, and for admins the workspace's sign-in log and "sign this
 * member out everywhere" (auth_sessions, auth_events).
 */
@Controller()
export class SecurityController {
  constructor(
    @Inject(POOL) private readonly pool: Pool,
    @Inject(AUTH) private readonly a: AuthDeps,
  ) {}

  @Get("me/sessions")
  async mySessions(@Req() req: Request) {
    const p = requirePrincipal(req);
    if (p.type !== "user") throw new ForbiddenException();
    // Both are windows by design (the devices signed in now, the latest sign-ins): each says when it was cut.
    const { items: sessions, truncated: sessionsTruncated } = cutAt(await this.a.auth.listSessions(p.id, SESSIONS_SHOWN + 1), SESSIONS_SHOWN);
    const { items: events, truncated: historyTruncated } = cutAt(
      (
        await this.pool.query<EventRow>("SELECT at, type, ip, error FROM auth_events WHERE user_id = $1 AND type = ANY($2) ORDER BY at DESC LIMIT $3", [
          p.id,
          SIGN_IN_TYPES,
          HISTORY_SHOWN + 1,
        ])
      ).rows,
      HISTORY_SHOWN,
    );
    return {
      sessionsTruncated,
      historyTruncated,
      sessions: sessions.map((s) => ({
        id: s.id,
        ip: s.ip,
        startedAt: s.created_at.toISOString(),
        lastSeenAt: s.last_seen_at.toISOString(),
        current: s.id === req.sessionId,
        method: s.method,
        userAgent: s.user_agent,
      })),
      history: events.map((e) => ({ at: e.at.toISOString(), type: e.type, ip: e.ip, error: e.error })),
    };
  }

  @Delete("me/sessions/:id")
  @HttpCode(204)
  async endMine(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    if (p.type !== "user" || !(await this.a.auth.endSession(p.id, id))) throw new NotFoundException("session not found");
    await withTransaction(this.pool, (c) => audit(c, "account.session_ended", "member", p.id, {}));
  }

  @Post("me/sessions/logout-all")
  @HttpCode(204)
  async logoutAllMine(@Req() req: Request) {
    const p = requirePrincipal(req);
    if (p.type !== "user") throw new ForbiddenException();
    await this.a.auth.users.logoutAll(p.id);
    await withTransaction(this.pool, (c) => audit(c, "account.logout_all", "member", p.id, {}));
  }

  /**
   * Admin: sign-ins of this workspace's members (successes, failures, sign-outs), newest first. Paged: `limit`
   * (default 200, at most 500) and `cursor` (the previous answer's `nextCursor`, null on the last page). The
   * summary counts every event of the last day, whatever the page.
   */
  @Get("security/sign-ins")
  async signIns(@Req() req: Request, @Query("failed") failed?: string, @Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "audit.read");
    const size = pageSize(limit, 200, 500);
    const after = cursor ? decodeKeyCursor(cursor, 2) : null;
    if (after && (typeof after[0] !== "string" || Number.isNaN(Date.parse(after[0])) || typeof after[1] !== "string" || !/^\d+$/.test(after[1])))
      throw new BadRequestException("bad cursor");
    // Only the workspace's members: an account outlives a cancelled invite and keeps its sign-in history. An event
    // belongs to the member it names, or (a failed attempt names no account) to the member with that email.
    const member = `coalesce((SELECT m.user_id FROM members m WHERE m.user_id = e.user_id), (SELECT m.user_id FROM members m WHERE lower(m.email) = lower(e.email) LIMIT 1))`;
    const events = (
      await this.pool.query<EventRow & { id: string; k: string; member_id: string; member_email: string }>(
        // Walks the events newest first (auth_events_at_idx) and stops at the page: nothing is read past it.
        `SELECT e.id::text AS id, e.at, e.at::text AS k, e.type, e.ip, e.error, mm.member_id, m.email AS member_email
           FROM auth_events e
           CROSS JOIN LATERAL (SELECT ${member} AS member_id) mm
           JOIN members m ON m.user_id = mm.member_id
          WHERE e.type = ANY($1) AND ($2::timestamptz IS NULL OR (e.at, e.id) < ($2::timestamptz, $3::bigint))
          ORDER BY e.at DESC, e.id DESC LIMIT $4`,
        [failed === "1" ? ["LOGIN_ERROR"] : SIGN_IN_TYPES, after?.[0] ?? null, after?.[1] ?? null, size + 1],
      )
    ).rows;
    const page = pageOf(events, size, (e) => [e.k, e.id]);
    const day = (
      await this.pool.query<{ logins: number; failures: number }>(
        `SELECT count(*) FILTER (WHERE e.type = 'LOGIN')::int AS logins, count(*) FILTER (WHERE e.type = 'LOGIN_ERROR')::int AS failures
           FROM auth_events e WHERE e.at > now() - interval '1 day' AND e.type IN ('LOGIN', 'LOGIN_ERROR') AND ${member} IS NOT NULL`,
      )
    ).rows[0]!;
    return {
      signIns: page.items.map((e) => ({ at: e.at.toISOString(), type: e.type, userId: e.member_id, email: e.member_email, ip: e.ip, error: e.error })),
      nextCursor: page.nextCursor,
      summary: {
        logins24h: day.logins,
        failures24h: day.failures,
        activeUsers7d: (
          await withTransaction(this.pool, (c) =>
            c.query<{ n: number }>("SELECT count(*)::int AS n FROM members WHERE status = 'active' AND last_seen_at > now() - interval '7 days'"),
          )
        ).rows[0]!.n,
      },
    };
  }

  /**
   * Access review (SOC 2 style): every member with roles, admin rights and last activity, plus API keys, so an admin
   * can confirm who still needs access and disable the rest.
   *
   * Both lists are paged, least recently seen (or used) first: `limit` (default 200, at most 500) with `cursor` for
   * the members after `nextCursor`, `keysCursor` for the keys after `apiKeysNextCursor`. A request with one of the
   * cursors answers that list only; `totals` counts both lists whole.
   */
  @Get("security/access-review")
  async accessReview(@Req() req: Request, @Query("limit") limit?: string, @Query("cursor") cursor?: string, @Query("keysCursor") keysCursor?: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "audit.read");
    const size = pageSize(limit, 200, 500);
    const stamp = (v: unknown) => typeof v === "string" && (v === "-infinity" || !Number.isNaN(Date.parse(v)));
    const after = cursor ? decodeKeyCursor(cursor, 3) : null;
    if (after && !(stamp(after[0]) && typeof after[1] === "string" && typeof after[2] === "string")) throw new BadRequestException("bad cursor");
    const keysAfter = keysCursor ? decodeKeyCursor(keysCursor, 2) : null;
    if (keysAfter && !(stamp(keysAfter[0]) && typeof keysAfter[1] === "string")) throw new BadRequestException("bad cursor");
    return withTransaction(this.pool, async (c) => {
      // Page the members first, then read the roles of those sent only.
      const members = keysCursor
        ? null
        : pageOf(
            (
              await c.query<{ userId: string; displayName: string; k: string; admin: boolean | null }>(
                `WITH page AS (
                   SELECT m.*, coalesce(m.last_seen_at, '-infinity') AS seen FROM members m
                    WHERE $1::text IS NULL OR (coalesce(m.last_seen_at, '-infinity'), m.display_name, m.user_id) > ($1::timestamptz, $2, $3)
                    ORDER BY coalesce(m.last_seen_at, '-infinity'), m.display_name, m.user_id LIMIT $4)
                 SELECT m.user_id AS "userId", m.email, m.display_name AS "displayName", m.status, m.is_owner AS "isOwner", m.created_at AS "createdAt", m.last_seen_at AS "lastSeenAt",
                        m.seen::text AS k,
                        coalesce(array_agg(DISTINCT r.name) FILTER (WHERE r.name IS NOT NULL), '{}') AS roles,
                        bool_or(g.permission IN ('member.manage', 'role.manage', 'workspace.configure')) AS admin
                   FROM page m
                   LEFT JOIN member_roles mr ON mr.user_id = m.user_id
                   LEFT JOIN roles r ON r.id = mr.role_id
                   LEFT JOIN role_grants g ON g.role_id = r.id
                  GROUP BY m.user_id, m.email, m.display_name, m.status, m.is_owner, m.created_at, m.last_seen_at, m.seen
                  ORDER BY m.seen, m.display_name, m.user_id`,
                [after?.[0] ?? null, after?.[1] ?? null, after?.[2] ?? null, size + 1],
              )
            ).rows,
            size,
            (r) => [r.k, r.displayName, r.userId],
          );
      const keys =
        cursor && !keysCursor
          ? null
          : pageByKey(
              (
                await c.query<{ id: string; k: string }>(
                  `SELECT id, name, permissions, created_by AS "createdBy", created_at AS "createdAt", last_used_at AS "lastUsedAt", expires_at AS "expiresAt",
                          coalesce(last_used_at, '-infinity')::text AS k
                     FROM api_keys WHERE revoked_at IS NULL
                      AND ($1::text IS NULL OR (coalesce(last_used_at, '-infinity'), id) > ($1::timestamptz, $2))
                    ORDER BY coalesce(last_used_at, '-infinity'), id LIMIT $3`,
                  [keysAfter?.[0] ?? null, keysAfter?.[1] ?? null, size + 1],
                )
              ).rows,
              size,
              (r) => r.id,
            );
      const totals = (
        await c.query<{ members: number; apiKeys: number }>(
          `SELECT (SELECT count(*)::int FROM members) AS members, (SELECT count(*)::int FROM api_keys WHERE revoked_at IS NULL) AS "apiKeys"`,
        )
      ).rows[0]!;
      return {
        members: (members?.items ?? []).map(({ k, ...r }) => (void k, { ...r, admin: !!r.admin })),
        nextCursor: members?.nextCursor ?? null,
        apiKeys: keys?.items ?? [],
        apiKeysNextCursor: keys?.nextCursor ?? null,
        totals,
      };
    });
  }

  /**
   * Admin › Members › one person: account facts the member list does not show (two-step sign-in, last seen), their
   * live sessions, recent sign-ins and the latest audit entries by or about them. Job, leave and attendance come from
   * the employee module.
   */
  @Get("members/:userId/overview")
  async memberOverview(@Req() req: Request, @Param("userId") userId: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "member.manage");
    const m = (
      await this.pool.query<{ email: string; displayName: string; status: string; isOwner: boolean; createdAt: Date; lastSeenAt: Date | null; roles: string[] }>(
        `SELECT m.email, m.display_name AS "displayName", m.status, m.is_owner AS "isOwner", m.created_at AS "createdAt", m.last_seen_at AS "lastSeenAt",
                coalesce(array_agg(r.name ORDER BY r.name) FILTER (WHERE r.name IS NOT NULL), '{}') AS roles
           FROM members m LEFT JOIN member_roles mr ON mr.user_id = m.user_id LEFT JOIN roles r ON r.id = mr.role_id
          WHERE m.user_id = $1 GROUP BY m.user_id`,
        [userId],
      )
    ).rows[0];
    if (!m) throw new NotFoundException("member not found");
    const [mfa, sessions, signIns, activity] = await Promise.all([
      this.pool.query<{ on: boolean }>("SELECT coalesce(totp_enabled, false) AS on FROM users WHERE id = $1", [userId]),
      this.a.auth.listSessions(userId),
      this.pool.query<EventRow>("SELECT at, type, ip, error FROM auth_events WHERE user_id = $1 AND type = ANY($2) ORDER BY at DESC LIMIT 8", [userId, SIGN_IN_TYPES]),
      this.pool.query<{ id: string; actor: string; action: string; at: Date }>(
        "SELECT id, actor, action, at FROM audit_log WHERE resource_id = $1 OR actor = $1 ORDER BY at DESC LIMIT 15",
        [userId],
      ),
    ]);
    return {
      member: { ...m, twoStep: mfa.rows[0]?.on ?? false },
      sessions: sessions.map((s) => ({
        id: s.id,
        ip: s.ip,
        startedAt: s.created_at.toISOString(),
        lastSeenAt: s.last_seen_at.toISOString(),
        method: s.method,
        userAgent: s.user_agent,
      })),
      signIns: signIns.rows.map((e) => ({ at: e.at.toISOString(), type: e.type, ip: e.ip, error: e.error })),
      activity: activity.rows.map((a) => ({ id: a.id, actor: a.actor, action: a.action, at: a.at.toISOString() })),
    };
  }

  /** Admin: ends every session of a member (lost laptop, departure). */
  @Post("members/:userId/sessions/logout")
  @HttpCode(204)
  async logoutMember(@Req() req: Request, @Param("userId") userId: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "member.manage");
    await withTransaction(this.pool, async (c) => {
      const target = (await c.query<{ is_owner: boolean }>("SELECT is_owner FROM members WHERE user_id = $1", [userId])).rows[0];
      if (!target) throw new NotFoundException("member not found");
      // Like the owner's password and two-step resets: only the owner may end the owner's sessions.
      if (target.is_owner && userId !== p.id) throw new ForbiddenException({ error: "owner_only", message: "only the owner can sign the owner out" });
      await this.a.auth.users.logoutAll(userId, "admin_logout");
      await audit(c, "member.logout_all", "member", userId, {});
    });
  }

  /** Admin: offboarding. Disables the membership and signs the person out everywhere. */
  @Post("members/:userId/disable")
  @HttpCode(204)
  async disableMember(@Req() req: Request, @Param("userId") userId: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "member.manage");
    if (userId === p.id) throw new BadRequestException({ error: "cannot_disable_self", message: "you cannot deactivate your own account" });
    await this.setEnabled(userId, false);
  }

  /** Admin: brings a disabled member back. */
  @Post("members/:userId/enable")
  @HttpCode(204)
  async enableMember(@Req() req: Request, @Param("userId") userId: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "member.manage");
    await this.setEnabled(userId, true);
  }

  private async setEnabled(userId: string, enabled: boolean): Promise<boolean> {
    try {
      return await setMembershipEnabled({ pool: this.pool, users: this.a.auth.users }, userId, enabled);
    } catch (e) {
      if (e instanceof MemberStateError) {
        if (e.code === "not_found") throw new NotFoundException("member not found");
        if (e.code === "owner") throw new ConflictException({ error: "owner_cannot_be_disabled", message: "the workspace owner cannot be deactivated" });
        if (e.code === "erased") throw new ConflictException({ error: "member_erased", message: "this member's data was erased: invite the person again instead" });
        throw new ConflictException({ error: "member_invited", message: "this person has not accepted the invitation yet: cancel the invitation instead" });
      }
      throw e;
    }
  }
}
