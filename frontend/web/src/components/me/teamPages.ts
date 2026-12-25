/** Team today's data (`GET employee/attendance/team`) and how its pages are put together. Framework-free. */

export type TeamState = "in" | "late" | "left" | "leave" | "missed" | "notIn" | "off";
/** The order the server lists people in: what a manager acts on first. */
export const TEAM_ORDER: TeamState[] = ["missed", "late", "notIn", "in", "left", "leave", "off"];

export interface TeamTodayMember {
  userId: string;
  displayName: string;
  title: string | null;
  departmentId: string | null;
  department: string | null;
  checkIn: string | null;
  checkOut: string | null;
  lateMinutes: number | null;
  missedCheckout: boolean;
  missedYesterday: boolean;
  onLeave: boolean;
  /** The server's reading of the fields above; the list is ordered by it. */
  state?: TeamState;
}
export interface TeamTodayData {
  day: string;
  workingDay: boolean;
  /** One page of people, worst first. */
  members: TeamTodayMember[];
  departments: { id: string; name: string }[];
  scope: "team" | "company" | "none";
  /** Everyone in the team (or the chosen department), whatever the page. */
  total: number;
  counts: Partial<Record<TeamState, number>>;
  nextCursor: string | null;
}

/** People on the first page (the server render) and on each one after it. */
export const TEAM_FIRST_PAGE = 50;
export const TEAM_PAGE = 100;

/** One state per person today, the one a manager acts on first: a missed check-out, then late, leave, in, gone, not in. */
export function stateOf(m: TeamTodayMember, workingDay = true): TeamState {
  if (m.state) return m.state;
  if (m.onLeave) return "leave";
  if (m.missedCheckout || (!m.checkIn && m.missedYesterday)) return "missed";
  // A weekend or holiday: not clocking in is the day off, not someone missing.
  if (!m.checkIn) return workingDay ? "notIn" : "off";
  if (m.checkOut) return "left";
  return (m.lateMinutes ?? 0) > 0 ? "late" : "in";
}

export function teamPath(opts: { department?: string; cursor?: string | null; limit: number }): string {
  const q = new URLSearchParams({ limit: String(opts.limit) });
  if (opts.department) q.set("department", opts.department);
  if (opts.cursor) q.set("cursor", opts.cursor);
  return `employee/attendance/team?${q.toString()}`;
}

/**
 * The list with its next page added. Someone who checked in between two requests moves up the order and can come
 * again on a later page: they keep their first place, so no one shows twice. The summary is the newest answer's.
 */
export function appendPage(have: TeamTodayData, next: TeamTodayData): TeamTodayData {
  const seen = new Set(have.members.map((m) => m.userId));
  return { ...next, members: [...have.members, ...next.members.filter((m) => !seen.has(m.userId))] };
}
