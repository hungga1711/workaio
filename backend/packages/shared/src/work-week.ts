/**
 * The workspace's work week: which weekdays are working days. An admin sets it in Admin › Holidays (the employee
 * module stores it); every count of working days, "weekdays" recurrence and working-day reasoning goes through this
 * file, so a Sunday–Thursday or a six-day company is handled in one place.
 *
 * Weekdays are ISO numbers: 1 = Monday … 7 = Sunday. Days are "YYYY-MM-DD" keys (already in the workspace's zone).
 */
export type WorkWeek = readonly number[];

/** Monday to Friday: what a workspace has until its admin says otherwise. */
export const DEFAULT_WORK_WEEK: WorkWeek = [1, 2, 3, 4, 5];

/** A stored or received work week made safe to use: ISO weekdays, unique, in order; the default when nothing valid is left. */
export function normalizeWorkWeek(value: unknown): number[] {
  const days = Array.isArray(value) ? [...new Set(value.map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b) : [];
  return days.length ? days : [...DEFAULT_WORK_WEEK];
}

/** The ISO weekday (1 = Monday … 7 = Sunday) of a "YYYY-MM-DD" day. */
export function isoWeekday(day: string): number {
  return new Date(`${String(day).slice(0, 10)}T00:00:00Z`).getUTCDay() || 7;
}

/** The ISO weekday an instant falls on in a time zone. */
export function isoWeekdayIn(at: Date, timeZone: string): number {
  return isoWeekday(new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at));
}

/** Whether a day is worked: in the work week and not a company holiday. */
export function isWorkingDay(day: string, workWeek: WorkWeek = DEFAULT_WORK_WEEK, holidays?: ReadonlySet<string>): boolean {
  return workWeek.includes(isoWeekday(day)) && !holidays?.has(day);
}

const addDay = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);

/** The working days in [start, end], in order. */
export function workingDayList(start: string, end: string, workWeek: WorkWeek = DEFAULT_WORK_WEEK, holidays?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (let day = start; day <= end; day = addDay(day, 1)) if (isWorkingDay(day, workWeek, holidays)) out.push(day);
  return out;
}

/** How many working days [start, end] holds. */
export function countWorkingDays(start: string, end: string, workWeek: WorkWeek = DEFAULT_WORK_WEEK, holidays?: ReadonlySet<string>): number {
  let n = 0;
  for (let day = start; day <= end; day = addDay(day, 1)) if (isWorkingDay(day, workWeek, holidays)) n++;
  return n;
}

/** `day` itself when it is worked, else the next day that is (at most a year ahead, for a calendar that is all holidays). */
export function nextWorkingDay(day: string, workWeek: WorkWeek = DEFAULT_WORK_WEEK, holidays?: ReadonlySet<string>): string {
  let d = day;
  for (let i = 0; i < 366 && !isWorkingDay(d, workWeek, holidays); i++) d = addDay(d, 1);
  return d;
}

/**
 * The weekday the working week ends on: the working day before the longest run of days off (Friday for Monday–Friday,
 * Thursday for Sunday–Thursday, Saturday for a six-day week). What "by the end of the week" means. A week with no day
 * off ends on Sunday.
 */
export function lastWorkingWeekday(workWeek: WorkWeek = DEFAULT_WORK_WEEK): number {
  const week = normalizeWorkWeek(workWeek);
  let best = week[week.length - 1]!;
  let longest = 0;
  for (const d of week) {
    let off = 0;
    while (off < 7 && !week.includes(((d - 1 + off + 1) % 7) + 1)) off++;
    // On a tie the later weekday wins, so two equal breaks still end the week nearest the calendar's weekend.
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
