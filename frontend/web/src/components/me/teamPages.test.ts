import { describe, expect, it } from "vitest";
import { appendPage, stateOf, teamPath, type TeamTodayData, type TeamTodayMember } from "./teamPages";

const person = (userId: string, over: Partial<TeamTodayMember> = {}): TeamTodayMember => ({
  userId,
  displayName: userId,
  title: null,
  departmentId: null,
  department: null,
  checkIn: null,
  checkOut: null,
  lateMinutes: null,
  missedCheckout: false,
  missedYesterday: false,
  onLeave: false,
  ...over,
});
const page = (members: TeamTodayMember[], over: Partial<TeamTodayData> = {}): TeamTodayData => ({
  day: "2026-10-07",
  workingDay: true,
  members,
  departments: [],
  scope: "team",
  total: 5,
  counts: { notIn: 5 },
  nextCursor: null,
  ...over,
});

describe("team today", () => {
  it("reads the server's state, and works one out when an older answer has none", () => {
    expect(stateOf(person("a", { state: "late" }))).toBe("late");
    expect(stateOf(person("a", { onLeave: true, checkIn: "x" }))).toBe("leave");
    expect(stateOf(person("a", { missedYesterday: true }))).toBe("missed");
    expect(stateOf(person("a"))).toBe("notIn");
    expect(stateOf(person("a"), false)).toBe("off");
    expect(stateOf(person("a", { checkIn: "x", checkOut: "y" }))).toBe("left");
    expect(stateOf(person("a", { checkIn: "x", lateMinutes: 3 }))).toBe("late");
    expect(stateOf(person("a", { checkIn: "x" }))).toBe("in");
  });

  it("asks for a page, a department and what comes after a cursor", () => {
    expect(teamPath({ limit: 50 })).toBe("employee/attendance/team?limit=50");
    expect(teamPath({ limit: 100, department: "dep a", cursor: "abc" })).toBe("employee/attendance/team?limit=100&department=dep+a&cursor=abc");
  });

  it("adds a page without showing anyone twice, and takes the newer summary", () => {
    const first = page([person("a"), person("b")], { nextCursor: "c1" });
    // b checked in between the two requests and came again further down.
    const second = page([person("b", { state: "in" }), person("c")], { counts: { notIn: 4, in: 1 }, nextCursor: null });
    const merged = appendPage(first, second);
    expect(merged.members.map((m) => m.userId)).toEqual(["a", "b", "c"]);
    expect(merged.counts).toEqual({ notIn: 4, in: 1 });
    expect(merged.nextCursor).toBeNull();
  });
});
