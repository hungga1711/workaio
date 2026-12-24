import { describe, expect, it } from "vitest";
import { firstWorkingWeekday, isoWeekday, isWorkingDay, lastWorkingWeekday, nextWorkingDay, normalizeWorkWeek, worksOn, workWeekLabel } from "./work-week";

const SUN_THU = [1, 2, 3, 4, 7];
const SIX_DAYS = [1, 2, 3, 4, 5, 6];

describe("work week", () => {
  it("is Monday to Friday by default", () => {
    expect(isoWeekday("2026-10-11")).toBe(7);
    expect(isWorkingDay("2026-10-09")).toBe(true);
    expect(isWorkingDay("2026-10-10")).toBe(false);
    expect(nextWorkingDay("2026-10-10")).toBe("2026-10-12");
    expect(workWeekLabel([1, 2, 3, 4, 5], "en-US")).toBe("Mon–Fri");
  });

  it("follows a Sunday–Thursday week", () => {
    expect(isWorkingDay("2026-10-11", SUN_THU)).toBe(true); // Sunday
    expect(isWorkingDay("2026-10-09", SUN_THU)).toBe(false); // Friday
    expect(nextWorkingDay("2026-10-09", SUN_THU)).toBe("2026-10-11");
    expect(worksOn(0, SUN_THU)).toBe(true);
    expect(worksOn(5, SUN_THU)).toBe(false);
    expect([firstWorkingWeekday(SUN_THU), lastWorkingWeekday(SUN_THU)]).toEqual([7, 4]);
    expect(workWeekLabel(SUN_THU, "en-US")).toBe("Sun–Thu");
  });

  it("follows a six-day week", () => {
    expect(isWorkingDay("2026-10-10", SIX_DAYS)).toBe(true); // Saturday
    expect(isWorkingDay("2026-10-11", SIX_DAYS)).toBe(false);
    expect(nextWorkingDay("2026-10-11", SIX_DAYS)).toBe("2026-10-12");
    expect([firstWorkingWeekday(SIX_DAYS), lastWorkingWeekday(SIX_DAYS)]).toEqual([1, 6]);
    expect(workWeekLabel(SIX_DAYS, "en-US")).toBe("Mon–Sat");
  });

  it("steps over holidays", () => {
    expect(nextWorkingDay("2026-10-10", [1, 2, 3, 4, 5], new Set(["2026-10-12"]))).toBe("2026-10-13");
  });

  it("names days that do not follow one another, and a week with no day off", () => {
    expect(workWeekLabel([1, 3, 5], "en-US")).toBe("Mon, Wed, Fri");
    expect(workWeekLabel([1, 2, 3, 4, 5, 6, 7], "en-US")).toBe("Mon–Sun");
    expect(workWeekLabel(SUN_THU, "vi-VN")).toBe("CN–Th 5");
  });

  it("repairs what it is given", () => {
    expect(normalizeWorkWeek([7, 1, "2", 0, 8])).toEqual([1, 2, 7]);
    expect(normalizeWorkWeek(undefined)).toEqual([1, 2, 3, 4, 5]);
  });
});
