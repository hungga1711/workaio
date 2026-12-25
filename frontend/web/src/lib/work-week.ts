import { dateFormat } from "./intl";

/**
 * The company's work week on the web: which weekdays are working days (Admin › Holidays; `GET employee/holidays`
 * answers it as `workWeek`). Every screen that mutes days off, counts working days or picks "the next working day"
 * asks here, so a Sunday–Thursday or a six-day company reads right everywhere. The server's twin is
 * backend/packages/shared/src/work-week.ts.
 *
 * Weekdays are ISO numbers: 1 = Monday … 7 = Sunday. Days are "YYYY-MM-DD" keys (already in the workspace's zone).
 */
export type WorkWeek = readonly number[];

/** Monday to Friday: what a workspace has until its admin says otherwise. */
export const DEFAULT_WORK_WEEK: WorkWeek = [1, 2, 3, 4, 5];

/** A received work week made safe to use: ISO weekdays, unique, in order; the default when nothing valid is left. */
export function normalizeWorkWeek(value: unknown): number[] {
  const days = Array.isArray(value) ? [...new Set(value.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b) : [];
  return days.length ? days : [...DEFAULT_WORK_WEEK];
}

/** The ISO weekday (1 = Monday … 7 = Sunday) of a "YYYY-MM-DD" day. */
export function isoWeekday(day: string): number {
  return new Date(`${day.slice(0, 10)}T00:00:00Z`).getUTCDay() || 7;
}

/** Whether a weekday as `Date.getDay()` numbers it (0 = Sunday … 6 = Saturday) is worked. */
export const worksOn = (jsWeekday: number, workWeek: WorkWeek = DEFAULT_WORK_WEEK): boolean => workWeek.includes(jsWeekday || 7);

/** Whether a day is worked: in the work week and not a company holiday. */
export function isWorkingDay(day: string, workWeek: WorkWeek = DEFAULT_WORK_WEEK, holidays?: { has(day: string): boolean }): boolean {
  return workWeek.includes(isoWeekday(day)) && !holidays?.has(day);
}

const addDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** `day` itself when it is worked, else the next day that is. */
export function nextWorkingDay(day: string, workWeek: WorkWeek = DEFAULT_WORK_WEEK, holidays?: { has(day: string): boolean }): string {
  let d = day;
  for (let i = 0; i < 366 && !isWorkingDay(d, workWeek, holidays); i++) d = addDay(d, 1);
  return d;
}

/**
 * The weekday the working week ends on: the working day before the longest run of days off (Friday for Monday–Friday,
 * Thursday for Sunday–Thursday, Saturday for a six-day week). A week with no day off ends on Sunday.
 */
export function lastWorkingWeekday(workWeek: WorkWeek = DEFAULT_WORK_WEEK): number {
  const week = normalizeWorkWeek(workWeek);
  let best = week[week.length - 1]!;
  let longest = 0;
  for (const d of week) {
    let off = 0;
    while (off < 7 && !week.includes(((d + off) % 7) + 1)) off++;
    if (off > longest || (off === longest && off > 0 && d > best)) {
      longest = off;
      best = d;
    }
  }
  return best;
}

/** The weekday the working week starts on: the first working day after the longest run of days off. */
export function firstWorkingWeekday(workWeek: WorkWeek = DEFAULT_WORK_WEEK): number {
  const week = normalizeWorkWeek(workWeek);
  const last = lastWorkingWeekday(week);
  for (let i = 1; i <= 7; i++) {
    const d = ((last - 1 + i) % 7) + 1;
    if (week.includes(d)) return d;
  }
  return last;
}

const VI_SHORT_WEEKDAYS = ["Th 2", "Th 3", "Th 4", "Th 5", "Th 6", "Th 7", "CN"];

/**
 * The work week in a few characters, in the reader's language: "Mon–Fri", "Sun–Thu", "Mon–Sat" when the days follow
 * one another (around the week's edge too), else each day ("Mon, Wed, Fri"). `tag` is the locale's Intl tag.
 */
export function workWeekLabel(workWeek: WorkWeek, tag: string): string {
  const week = normalizeWorkWeek(workWeek);
  // Vietnamese names are written out: Intl's short weekday differs between ICU versions ("Th 5", "Thứ 5"), so the
  // server and the browser would not agree. 2024-01-01 was a Monday.
  const name = (iso: number) =>
    tag.startsWith("vi") ? VI_SHORT_WEEKDAYS[iso - 1]! : dateFormat(tag, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, iso)));
  if (week.length === 7) return `${name(1)}–${name(7)}`;
  const first = firstWorkingWeekday(week);
  const last = lastWorkingWeekday(week);
  const span = ((last - first + 7) % 7) + 1;
  return span === week.length && week.length > 1 ? `${name(first)}–${name(last)}` : week.map(name).join(", ");
}
