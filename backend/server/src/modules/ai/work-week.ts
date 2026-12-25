import type { ServiceClient } from "@workaio/service-kit";
import { DEFAULT_WORK_WEEK, firstWorkingWeekday, lastWorkingWeekday, normalizeWorkWeek, type Principal, type WorkWeek } from "@workaio/shared";

/**
 * The company's working days of the week for what the AI says and does about dates ("by the end of the week", a
 * deadline "next week"): read from the employee module as the person asking and kept a minute (it changes when an
 * admin edits Admin › Holidays, a few times in a company's life). Monday to Friday when it cannot be read.
 */
const KEEP_MS = 60_000;
let kept: { at: number; week: number[] } | null = null;

export async function workWeekFor(employee: ServiceClient, principal: Principal, now = Date.now()): Promise<number[]> {
  if (kept && now - kept.at < KEEP_MS) return kept.week;
  const r = await employee.request<{ workWeek?: unknown }>("GET", "/holidays", undefined, principal).catch(() => null);
  if (!r) return [...DEFAULT_WORK_WEEK];
  kept = { at: now, week: normalizeWorkWeek(r.workWeek) };
  return kept.week;
}

/** Tests only: forget the kept week. */
export const forgetWorkWeek = () => void (kept = null);

const NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const weekdayName = (iso: number) => NAMES[iso - 1] ?? "";

/** Whether this is the usual Monday to Friday (prompts say nothing about the week then). */
export const isDefaultWeek = (week: WorkWeek) => normalizeWorkWeek(week).join() === DEFAULT_WORK_WEEK.join();

/**
 * One sentence for a prompt when the company does not work Monday to Friday, empty otherwise. The numbers are there
 * for the built-in model (providers.ts reads them back); the words for every other.
 */
export function workWeekLine(week: WorkWeek): string {
  if (isDefaultWeek(week)) return "";
  const days = normalizeWorkWeek(week);
  return `Working days: ${days.join(",")} (${days.map(weekdayName).join(", ")}); the working week runs ${weekdayName(firstWorkingWeekday(days))} to ${weekdayName(lastWorkingWeekday(days))}, so "the end of the week" is ${weekdayName(lastWorkingWeekday(days))}.`;
}

/** The week a prompt carries (workWeekLine), read back. */
export function workWeekIn(prompt: string): number[] | undefined {
  const m = prompt.match(/Working days: ([1-7](?:,[1-7])*) \(/);
  return m ? normalizeWorkWeek(m[1]!.split(",")) : undefined;
}
