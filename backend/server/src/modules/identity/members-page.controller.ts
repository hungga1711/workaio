import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req } from "@nestjs/common";
import { assertAllowed, decodeNameCursor, encodeNameCursor, parse, requirePrincipal } from "@workaio/service-kit";
import { withTransaction } from "@workaio/shared";
import type { Request } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { POOL } from "./identity.controller.js";

const query = z.object({
  /** Part of a name or e-mail. */
  q: z.string().trim().max(120).optional(),
  /** A role's name. */
  role: z.string().trim().min(1).max(120).optional(),
  status: z.enum(["active", "invited", "disabled"]).optional(),
  /** A department's id, or "-" for people in none. */
  department: z.string().trim().min(1).max(64).optional(),
  cursor: z.string().min(1).max(600).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** LIKE's wildcards in what the person typed are letters to find, not patterns. */
const literal = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export interface MemberPageRow {
  userId: string;
  email: string;
  displayName: string;
  status: string;
  departmentId: string | null;
  isOwner: boolean;
  erased: boolean;
  roles: string[];
}

/**
 * Admin › Members, a page at a time: the table a company of thousands opens without loading every account.
 * Filtered and ordered here (name, then id), with the workspace's totals per status beside it so the screen's
 * counts never depend on what is loaded. `GET members` (everyone, for exports and small pickers) stays as it is.
 */
@Controller()
export class MembersPageController {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  @Get("members/page")
  async page(@Req() req: Request, @Query() raw: unknown) {
    const p = requirePrincipal(req);
    assertAllowed(p, "member.read");
    const f = parse(query, raw);
    const cursor = f.cursor ? decodeNameCursor(f.cursor) : null;
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, v: unknown) => {
      params.push(v);
      where.push(sql.replaceAll("?", `$${params.length}`));
    };
    if (f.q) add("(m.display_name ILIKE '%' || ? || '%' OR m.email ILIKE '%' || ? || '%')", literal(f.q));
    if (f.status) add("m.status = ?", f.status);
    if (f.department === "-") where.push("m.department_id IS NULL");
    else if (f.department) add("m.department_id = ?", f.department);
    if (f.role) add("EXISTS (SELECT 1 FROM member_roles fr JOIN roles r2 ON r2.id = fr.role_id WHERE fr.user_id = m.user_id AND r2.name = ?)", f.role);
    const filter = where.length ? where.join(" AND ") : "true";
    const at = (n: number) => `$${params.length + n}`;
    return withTransaction(this.pool, async (c) => {
      // Page first, roles after: the join to roles runs for the rows sent, not for every member that matches.
      const rows = await c.query<MemberPageRow>(
        `WITH page AS (
           SELECT m.user_id, m.email, m.display_name, m.status, m.department_id, m.is_owner, m.erased_at
             FROM members m
            WHERE ${filter} AND (${at(1)}::text IS NULL OR (m.display_name, m.user_id) > (${at(1)}, ${at(2)}))
            ORDER BY m.display_name, m.user_id LIMIT ${at(3)})
         SELECT p.user_id AS "userId", p.email, p.display_name AS "displayName", p.status, p.department_id AS "departmentId", p.is_owner AS "isOwner",
                p.erased_at IS NOT NULL AS erased,
                coalesce((SELECT array_agg(r.name ORDER BY r.name) FROM member_roles mr JOIN roles r ON r.id = mr.role_id WHERE mr.user_id = p.user_id), '{}') AS roles
           FROM page p ORDER BY p.display_name, p.user_id`,
        [...params, cursor?.name ?? null, cursor?.userId ?? null, f.limit + 1],
      );
      const total = await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM members m WHERE ${filter}`, params);
      const counts = await c.query<{ status: string; n: number }>("SELECT status, count(*)::int AS n FROM members GROUP BY status");
      const me = await c.query<{ isOwner: boolean }>(`SELECT is_owner AS "isOwner" FROM members WHERE user_id = $1`, [p.id]);
      const members = rows.rows.slice(0, f.limit);
      const last = members.at(-1);
      const by = Object.fromEntries(counts.rows.map((r) => [r.status, r.n]));
      return {
        members,
        nextCursor: rows.rows.length > f.limit && last ? encodeNameCursor(last.displayName, last.userId) : null,
        /** Members matching the filters, whatever the page. */
        total: total.rows[0]!.n,
        /** The whole workspace by status, whatever the filters. */
        counts: { active: by.active ?? 0, invited: by.invited ?? 0, disabled: by.disabled ?? 0 },
        /** Whether the person asking owns the workspace (the owner's row may be on a later page). */
        meIsOwner: me.rows[0]?.isOwner ?? false,
      };
    });
  }

  /**
   * The members a pasted list names, by e-mail or full name (case ignored): what the bulk invite's preview needs to
   * say "already a member" and to find a manager, without the browser loading every account first.
   */
  @Post("members/lookup")
  @HttpCode(200)
  async lookup(@Req() req: Request, @Body() body: unknown) {
    const p = requirePrincipal(req);
    assertAllowed(p, "member.read");
    const b = parse(z.object({ keys: z.array(z.string().max(320)).max(1000) }), body);
    const keys = [...new Set(b.keys.map((k) => k.trim().toLowerCase()).filter(Boolean))];
    if (!keys.length) return { members: [] };
    return withTransaction(this.pool, async (c) => ({
      members: (
        await c.query<{ userId: string; email: string; displayName: string; status: string }>(
          `SELECT user_id AS "userId", email, display_name AS "displayName", status FROM members
            WHERE erased_at IS NULL AND (lower(email) = ANY($1::text[]) OR lower(display_name) = ANY($1::text[]))
            ORDER BY display_name, user_id`,
          [keys],
        )
      ).rows,
    }));
  }
}
