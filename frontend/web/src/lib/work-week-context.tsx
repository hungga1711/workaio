"use client";

import { createContext, useContext, useMemo } from "react";
import { INTL_TAG } from "./i18n/config";
import { useLocale } from "./i18n/client";
import { DEFAULT_WORK_WEEK, normalizeWorkWeek, workWeekLabel, type WorkWeek } from "./work-week";

/**
 * The company's work week for client components, set once in the app layout from the employee module's answer (no
 * client fetch). Outside the provider it is Monday to Friday.
 */
const Ctx = createContext<WorkWeek>(DEFAULT_WORK_WEEK);

export function WorkWeekProvider({ week, children }: { week: readonly number[] | null | undefined; children: React.ReactNode }) {
  const value = useMemo(() => normalizeWorkWeek(week), [week]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** The working days of the week as ISO weekdays (1 = Monday … 7 = Sunday); use with lib/work-week.ts. */
export const useWorkWeek = (): WorkWeek => useContext(Ctx);

/** The work week in the reader's language ("Mon–Fri", "CN–Th 5"). */
export function useWorkWeekLabel(): string {
  const week = useWorkWeek();
  const locale = useLocale();
  return useMemo(() => workWeekLabel(week, INTL_TAG[locale]), [week, locale]);
}
