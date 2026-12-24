import { describe, expect, it } from "vitest";
import {
  countWorkingDays,
  DEFAULT_WORK_WEEK,
  firstWorkingWeekday,
  isoWeekday,
  isoWeekdayIn,
  isWorkingDay,
  lastWorkingWeekday,
  nextWorkingDay,
  normalizeWorkWeek,
  workingDayList,
} from "./work-week.js";

const SUN_THU = [1, 2, 3, 4, 7];
const SIX_DAYS = [1, 2, 3, 4, 5, 6];

describe("work week", () => {
  it("numbers weekdays the ISO way, Sunday as 7", () => {
    expect(isoWeekday("2026-10-05")).toBe(1); // Monday
    expect(isoWeekday("2026-10-10")).toBe(6);
    expect(isoWeekday("2026-10-11")).toBe(7);
    // Sunday 23:30 UTC is already Monday in Vietnam.
    expect(isoWeekdayIn(new Date("2026-10-11T23:30:00Z"), "Asia/Ho_Chi_Minh")).toBe(1);
    expect(isoWeekdayIn(new Date("2026-10-11T23:30:00Z"), "UTC")).toBe(7);
  });

  it("counts Monday to Friday unless told otherwise", () => {
    expect(countWorkingDays("2026-10-09", "2026-10-13")).toBe(3); // Fri, Mon, Tue
    expect(isWorkingDay("2026-10-10")).toBe(false);
    expect(nextWorkingDay("2026-10-10")).toBe("2026-10-12");
    expect(nextWorkingDay("2026-10-12")).toBe("2026-10-12");
  });

  it("follows a Sunday–Thursday week", () => {
    expect(isWorkingDay("2026-10-11", SUN_THU)).toBe(true); // Sunday
    expect(isWorkingDay("2026-10-09", SUN_THU)).toBe(false); // Friday
    expect(workingDayList("2026-10-08", "2026-10-12", SUN_THU)).toEqual(["2026-10-08", "2026-10-11", "2026-10-12"]);
    expect(nextWorkingDay("2026-10-09", SUN_THU)).toBe("2026-10-11");
    expect(lastWorkingWeekday(SUN_THU)).toBe(4);
    expect(firstWorkingWeekday(SUN_THU)).toBe(7);
  });

  it("follows a six-day week", () => {
    expect(isWorkingDay("2026-10-10", SIX_DAYS)).toBe(true); // Saturday
    expect(countWorkingDays("2026-10-05", "2026-10-11", SIX_DAYS)).toBe(6);
    expect(lastWorkingWeekday(SIX_DAYS)).toBe(6);
    expect(firstWorkingWeekday(SIX_DAYS)).toBe(1);
  });

  it("leaves holidays out and steps over them", () => {
    const holidays = new Set(["2026-10-12"]);
    expect(countWorkingDays("2026-10-09", "2026-10-13", DEFAULT_WORK_WEEK, holidays)).toBe(2);
    expect(nextWorkingDay("2026-10-10", DEFAULT_WORK_WEEK, holidays)).toBe("2026-10-13");
  });

  it("knows where the working week starts and ends", () => {
    expect([firstWorkingWeekday(), lastWorkingWeekday()]).toEqual([1, 5]);
    expect([firstWorkingWeekday([1, 2, 3, 4, 5, 6, 7]), lastWorkingWeekday([1, 2, 3, 4, 5, 6, 7])]).toEqual([1, 7]);
    // Tuesday to Saturday: the break is Sunday and Monday.
    expect([firstWorkingWeekday([2, 3, 4, 5, 6]), lastWorkingWeekday([2, 3, 4, 5, 6])]).toEqual([2, 6]);
  });

  it("repairs a stored week", () => {
    expect(normalizeWorkWeek([7, "1", 1, 9, 2.5])).toEqual([1, 7]);
    expect(normalizeWorkWeek([])).toEqual([1, 2, 3, 4, 5]);
    expect(normalizeWorkWeek(null)).toEqual([1, 2, 3, 4, 5]);
  });
});
