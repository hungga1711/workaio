import type { T } from "@/lib/i18n/core";
import { useT } from "@/lib/i18n/client";
import { useWorkWeekLabel } from "@/lib/work-week-context";

/**
 * Labels for what repeats (the work module's recurrence rules, tasks and meetings alike). "weekdays" repeats on the
 * company's working days, so its label names them (`days`: "Mon–Fri", "Sun–Thu"…).
 */
export const REPEAT = (tx: T, days: string): Record<string, string> => ({
  daily: tx("labels.repeat.daily"),
  weekdays: tx("labels.repeat.weekdays", { days }),
  weekly: tx("labels.repeat.weekly"),
  biweekly: tx("labels.repeat.biweekly"),
  monthly: tx("labels.repeat.monthly"),
});

/** REPEAT for a client component, with the company's work week filled in. */
export function useRepeatLabels(): Record<string, string> {
  return REPEAT(useT(), useWorkWeekLabel());
}
