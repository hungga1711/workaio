import { describe, expect, it } from "vitest";
import { nextDue } from "./tasks.js";

const VN = "Asia/Ho_Chi_Minh";

const d = (s: string) => new Date(s);
const now = d("2026-10-09T03:00:00Z");

describe("nextDue", () => {
  it("steps weekly / biweekly / daily from the previous due date", () => {
    expect(nextDue(d("2026-10-10T10:00:00Z"), "weekly", VN, now).toISOString()).toBe("2026-10-17T10:00:00.000Z");
    expect(nextDue(d("2026-10-10T10:00:00Z"), "biweekly", VN, now).toISOString()).toBe("2026-10-24T10:00:00.000Z");
    expect(nextDue(d("2026-10-10T10:00:00Z"), "daily", VN, now).toISOString()).toBe("2026-10-11T10:00:00.000Z");
  });
  it("skips forward past now when finished late (no overdue backlog)", () => {
    expect(nextDue(d("2026-09-01T10:00:00Z"), "weekly", VN, now).toISOString()).toBe("2026-10-13T10:00:00.000Z");
  });
  it("weekdays skips the weekend in Vietnam time", () => {
    expect(nextDue(d("2026-10-09T10:00:00Z"), "weekdays", VN, now).toISOString()).toBe("2026-10-12T10:00:00.000Z"); // Fri → Mon
  });
  it("weekdays follows the company's work week: Sunday to Thursday, or six days", () => {
    // Thursday 8 Oct → Sunday 11 Oct when Friday and Saturday are the days off.
    expect(nextDue(d("2026-10-08T10:00:00Z"), "weekdays", VN, now, [1, 2, 3, 4, 7]).toISOString()).toBe("2026-10-11T10:00:00.000Z");
    // Friday 9 Oct → Saturday 10 Oct in a six-day week, and Saturday → Monday.
    expect(nextDue(d("2026-10-09T10:00:00Z"), "weekdays", VN, now, [1, 2, 3, 4, 5, 6]).toISOString()).toBe("2026-10-10T10:00:00.000Z");
    expect(nextDue(d("2026-10-10T10:00:00Z"), "weekdays", VN, d("2026-10-10T03:00:00Z"), [1, 2, 3, 4, 5, 6]).toISOString()).toBe("2026-10-12T10:00:00.000Z");
    // The weekday is the workspace's: 18:00 UTC on Saturday is already Sunday in Vietnam, a working day there.
    expect(nextDue(d("2026-10-09T18:00:00Z"), "weekdays", VN, now, [1, 2, 3, 4, 7]).toISOString()).toBe("2026-10-10T18:00:00.000Z");
  });
  it("monthly keeps the day, or the last day of a shorter month", () => {
    expect(nextDue(d("2026-10-31T10:00:00Z"), "monthly", VN, now).toISOString()).toBe("2026-11-30T10:00:00.000Z");
    expect(nextDue(d("2026-11-15T02:00:00Z"), "monthly", VN, now).toISOString()).toBe("2026-12-15T02:00:00.000Z");
  });
});
