import { BadRequestException, Controller, Get, Inject, Param, Query, Req } from "@nestjs/common";
import { assertAllowed, decodeKeyCursor, decodeNameCursor, encodeKeyCursor, encodeNameCursor, requirePrincipal } from "@workaio/service-kit";
import { authorize, withTransaction } from "@workaio/shared";
import type { Request } from "express";
import type { Pool } from "pg";
import { holidaysBetween, localDay, workingDays } from "./days.js";
import { employeeSettings } from "./settings.js";
import { pageSize, POOL } from "./http/common.js";
import { workspaceTz } from "./time-zone.js";
import { decodeTeamCursor, encodeTeamCursor, teamPageSize, TEAM_STATES, type TeamState } from "./team-attendance.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Me views beyond one's own record: team attendance for managers and who is off.
 * Employees see their own information; managers
 * see their direct reports; HR (WORKSPACE scope) sees everyone.
 */
@Controller()
export class PeopleController {
  constructor(@Inject(POOL) private readonly pool: Pool) {}

  /**
   * Team today: one day's attendance for the caller's people. Managers get their whole reporting line (direct and
   * indirect reports, and the people of departments they head, as Follow-up does); HR and admins with attendance.read
   * at WORKSPACE get everyone, optionally one department. Each row says checked in (late or not), on leave, a missed
   * check-out (yesterday's open day closed for them) or not in yet; `workingDay` is false on weekends and holidays.
   *
   * Paged: `limit` (default 100, at most 500) and `cursor` (the previous answer's `nextCursor`), ordered by what a
   * manager acts on first (TEAM_STATES), then name. `total` and `counts` cover the whole team, whatever the page.
   */
  @Get("attendance/team")
  async teamAttendance(
    @Req() req: Request,
    @Query("day") day?: string,
    @Query("department") department?: string,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
  ) {
    const p = requirePrincipal(req);
    const tz = await workspaceTz(this.pool);
    const d = day && DATE.test(day) ? day : localDay(tz);
    const size = teamPageSize(limit);
    const after = cursor ? decodeTeamCursor(cursor) : null;
    if (cursor && !after) throw new BadRequestException({ error: "invalid_cursor", message: "cursor is not a nextCursor of this list" });
    const everyone = authorize(p, "attendance.read").allowed;
    // Managers read their people's attendance through a team-scoped grant (Manager role); without one, nothing.
    if (!everyone && !p.grants.some((g) => g.permission === "attendance.read" && g.scope !== "SELF"))
      return { day: d, workingDay: true, shift: null, members: [], departments: [], scope: "none", total: 0, counts: {}, nextCursor: null };
    return withTransaction(this.pool, async (c) => {
      const { workWeek, shift } = await employeeSettings(c);
      const holidays = await holidaysBetween(c, d, d);
      const workingDay = workingDays(d, d, holidays, workWeek) === 1;
      const departments = everyone ? (await c.query<{ id: string; name: string }>("SELECT id, name FROM departments ORDER BY name")).rows : [];
      // One person's state, as the screen names it; the counts and the page read the same rows.
      const team = `WITH RECURSIVE down(id, depth) AS (
             SELECT user_id, 1 FROM employees
              WHERE active AND (manager_id = $1 OR department_id IN (SELECT id FROM departments WHERE head_id = $1))
             UNION
             SELECT e.user_id, d.depth + 1 FROM employees e JOIN down d ON e.manager_id = d.id WHERE e.active AND d.depth < 10
           ),
           team AS (
           SELECT e.user_id AS "userId", e.display_name AS "displayName", e.title, dp.id AS "departmentId", dp.name AS department,
                  a.check_in AS "checkIn", a.check_out AS "checkOut", a.late_minutes AS "lateMinutes",
                  coalesce(a.missed_checkout, false) AS "missedCheckout",
                  EXISTS (SELECT 1 FROM attendance m WHERE m.user_id = e.user_id AND m.missed_checkout AND m.day = $2::date - 1) AS "missedYesterday",
                  EXISTS (SELECT 1 FROM leave_requests l WHERE l.user_id = e.user_id AND l.status = 'approved' AND $2::date BETWEEN l.start_date AND l.end_date) AS "onLeave"
             FROM employees e
             LEFT JOIN departments dp ON dp.id = e.department_id
             LEFT JOIN LATERAL (SELECT * FROM attendance x WHERE x.user_id = e.user_id AND x.day = $2::date ORDER BY x.check_in LIMIT 1) a ON true
            WHERE e.active AND e.user_id <> $1
              AND ($3 OR e.user_id IN (SELECT id FROM down))
              AND ($4::text IS NULL OR e.department_id = $4)
           ),
           stated AS (
           SELECT t.*, CASE WHEN t."onLeave" THEN 'leave'
                            WHEN t."missedCheckout" OR (t."checkIn" IS NULL AND t."missedYesterday") THEN 'missed'
                            WHEN t."checkIn" IS NULL THEN CASE WHEN $5::boolean THEN 'notIn' ELSE 'off' END
                            WHEN t."checkOut" IS NOT NULL THEN 'left'
                            WHEN coalesce(t."lateMinutes", 0) > 0 THEN 'late'
                            ELSE 'in' END AS state
             FROM team t
           )`;
      const scopeArgs = [p.id, d, everyone, everyone && department ? department : null, workingDay];
      const counted = (await c.query<{ state: TeamState; n: number }>(`${team} SELECT state, count(*)::int AS n FROM stated GROUP BY state`, scopeArgs)).rows;
      const total = counted.reduce((n, r) => n + r.n, 0);
      const rows = (
        await c.query<{ userId: string; displayName: string; state: TeamState }>(
          `${team}
           SELECT s.* FROM stated s
            WHERE $7::int IS NULL OR (array_position($6::text[], s.state), s."displayName", s."userId") > ($7::int, $8::text, $9::text)
            ORDER BY array_position($6::text[], s.state), s."displayName", s."userId" LIMIT $10`,
          [...scopeArgs, TEAM_STATES, after?.rank ?? null, after?.name ?? null, after?.userId ?? null, size + 1],
        )
      ).rows;
      const members = rows.slice(0, size);
      const last = members.at(-1);
      return {
        day: d,
        workingDay,
        shift,
        members,
        departments,
        scope: everyone ? "company" : total ? "team" : "none",
        total,
        counts: Object.fromEntries(counted.map((r) => [r.state, r.n])),
        nextCursor: rows.length > size && last ? encodeTeamCursor(last.state, last.displayName, last.userId) : null,
      };
    });
  }

  /**
   * Monthly attendance report for HR / payroll: per active employee, days with a
   * check-in, hours worked (closed days only), days missing a check-out, and approved leave working days
   * in the month. Company-wide attendance.read only.
   *
   * Paged by name: `limit` (default 200, at most 500) and `cursor` (the previous answer's `nextCursor`, null on the
   * last page). `total` (people) and `openTotal` (missed check-outs) cover the whole company whatever the page, so
   * the screen's warning and a payroll export that reads every page agree.
   */
  @Get("attendance/report")
  async attendanceReport(@Req() req: Request, @Query("month") month?: string, @Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "attendance.read");
    const tz = await workspaceTz(this.pool);
    const m = typeof month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : localDay(tz).slice(0, 7);
    const first = `${m}-01`;
    const last = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
    const size = pageSize(limit, 200, 500);
    const after = cursor ? decodeNameCursor(cursor) : null;
    return withTransaction(this.pool, async (c) => {
      // Page the people first, then count their month: the join to attendance runs for the rows sent only.
      const rows = (
        await c.query<{ userId: string; code: string; displayName: string; department: string | null; days: number; hours: string; open: number; lateDays: number }>(
          `WITH page AS (
             SELECT e.user_id, e.code, e.display_name, e.department_id FROM employees e
              WHERE e.active AND ($4::text IS NULL OR (e.display_name, e.user_id) > ($4, $5))
              ORDER BY e.display_name, e.user_id LIMIT $6)
           SELECT e.user_id AS "userId", e.code, e.display_name AS "displayName", d.name AS department,
                count(DISTINCT a.day)::int AS days, coalesce(sum(extract(epoch FROM a.check_out - a.check_in)) / 3600, 0)::numeric(10,2)::text AS hours,
                count(a.id) FILTER (WHERE a.missed_checkout OR (a.check_out IS NULL AND a.day < (now() AT TIME ZONE $3)::date))::int AS open,
                count(DISTINCT a.day) FILTER (WHERE a.late_minutes > 0)::int AS "lateDays"
           FROM page e
           LEFT JOIN departments d ON d.id = e.department_id
           LEFT JOIN attendance a ON a.user_id = e.user_id AND a.day BETWEEN $1::date AND $2::date
          GROUP BY e.user_id, e.code, e.display_name, d.name ORDER BY e.display_name, e.user_id`,
          [first, last, tz, after?.name ?? null, after?.userId ?? null, size + 1],
        )
      ).rows;
      const employees = rows.slice(0, size);
      const ids = employees.map((r) => r.userId);
      const totals = (
        await c.query<{ total: number; open: number }>(
          `SELECT (SELECT count(*) FROM employees WHERE active)::int AS total,
                  (SELECT count(*) FROM attendance a JOIN employees e ON e.user_id = a.user_id AND e.active
                    WHERE a.day BETWEEN $1::date AND $2::date
                      AND (a.missed_checkout OR (a.check_out IS NULL AND a.day < (now() AT TIME ZONE $3)::date)))::int AS open`,
          [first, last, tz],
        )
      ).rows[0]!;
      const leaves = ids.length
        ? (
            await c.query<{ user_id: string; start: string; end: string }>(
              `SELECT user_id, greatest(start_date, $1::date)::text AS start, least(end_date, $2::date)::text AS "end" FROM leave_requests
          WHERE user_id = ANY($3) AND status = 'approved' AND daterange(start_date, end_date, '[]') && daterange($1::date, $2::date, '[]')`,
              [first, last, ids],
            )
          ).rows
        : [];
      const holidays = await holidaysBetween(c, first, last);
      const { workWeek, shift } = await employeeSettings(c);
      const leaveDays = new Map<string, number>();
      for (const l of leaves) leaveDays.set(l.user_id, (leaveDays.get(l.user_id) ?? 0) + workingDays(l.start, l.end, holidays, workWeek));
      const tail = employees.at(-1);
      return {
        month: m,
        workWeek,
        shift,
        workingDays: workingDays(first, last, holidays, workWeek),
        holidays: [...holidays].sort(),
        employees: employees.map((r) => ({ ...r, hours: Number(r.hours), leaveDays: leaveDays.get(r.userId) ?? 0 })),
        total: totals.total,
        openTotal: totals.open,
        nextCursor: rows.length > size && tail ? encodeNameCursor(tail.displayName, tail.userId) : null,
      };
    });
  }

  /**
   * Leave overlapping a date range for the caller and their direct reports only (names and dates, no reasons). Colleagues
   * never see each other's leave; HR and admins have the leave screens for the company.
   *
   * Paged by start date: `limit` (default 200, at most 500) and `cursor`; `nextCursor` is null on the last page.
   */
  @Get("leave/out")
  async whoIsOut(@Req() req: Request, @Query("from") from?: string, @Query("to") to?: string, @Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "employee.profile.read");
    if (!from || !to || !DATE.test(from) || !DATE.test(to) || to < from) throw new BadRequestException("from/to required (YYYY-MM-DD)");
    const size = pageSize(limit, 200, 500);
    let after: { start: string; id: string } | null = null;
    if (cursor) {
      const [start, id] = decodeKeyCursor(cursor, 2);
      if (typeof start !== "string" || typeof id !== "string" || !DATE.test(start)) throw new BadRequestException("bad cursor");
      after = { start, id };
    }
    return withTransaction(this.pool, async (c) => {
      const rows = (
        await c.query<{ id: string; startDate: string }>(
          `SELECT l.id, l.user_id AS "userId", e.display_name AS "displayName", l.leave_type AS "type", l.start_date::text AS "startDate", l.end_date::text AS "endDate", l.status
           FROM leave_requests l JOIN employees e ON e.user_id = l.user_id
          WHERE l.status IN ('approved', 'pending') AND daterange(l.start_date, l.end_date, '[]') && daterange($2::date, $3::date, '[]')
            AND (e.manager_id = $1 OR l.user_id = $1)
            AND ($4::date IS NULL OR (l.start_date, l.id) > ($4::date, $5))
          ORDER BY l.start_date, l.id LIMIT $6`,
          [p.id, from, to, after?.start ?? null, after?.id ?? null, size + 1],
        )
      ).rows;
      const page = rows.slice(0, size);
      const tail = page.at(-1);
      return { out: page.map(({ id: _id, ...x }) => x), nextCursor: rows.length > size && tail ? encodeKeyCursor(tail.startDate, tail.id) : null };
    });
  }

  /** Reference lists for forms (leave types, job levels…), from the platform projection. */
  @Get("master-data/:kind")
  async masterData(@Req() req: Request, @Param("kind") kind: string) {
    requirePrincipal(req);
    const v = (await this.pool.query<{ version: number }>("SELECT version FROM master_data_versions WHERE kind = $1", [kind])).rows[0];
    const items = (await this.pool.query(`SELECT code, label, active FROM master_data WHERE kind = $1 AND active ORDER BY code`, [kind])).rows;
    return { kind, version: v?.version ?? 0, items };
  }
}
