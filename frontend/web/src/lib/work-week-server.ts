import "server-only";
import { cache } from "react";
import { gw } from "./gateway";
import { DEFAULT_WORK_WEEK, normalizeWorkWeek } from "./work-week";

/** The week as last read: it changes a few times in a company's life, so a failed read keeps the last answer. */
let last: number[] | null = null;

/**
 * The company's work week (ISO weekdays) for server components, read once per request from the employee module
 * (`GET holidays` answers it to every member). Monday to Friday when it was never read and cannot be now.
 */
export const workWeek = cache((): Promise<number[]> =>
  gw<{ workWeek?: unknown }>("/api/employee/holidays").then(
    (r) => (last = normalizeWorkWeek(r.workWeek)),
    () => last ?? [...DEFAULT_WORK_WEEK],
  ),
);
