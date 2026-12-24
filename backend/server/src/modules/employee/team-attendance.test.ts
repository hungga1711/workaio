import { describe, expect, it } from "vitest";
import { decodeTeamCursor, encodeTeamCursor, teamPageSize, TEAM_PAGE_DEFAULT, TEAM_PAGE_MAX } from "./team-attendance.js";

describe("team attendance paging", () => {
  it("keeps the page size within bounds", () => {
    expect(teamPageSize(undefined)).toBe(TEAM_PAGE_DEFAULT);
    expect(teamPageSize("abc")).toBe(TEAM_PAGE_DEFAULT);
    expect(teamPageSize("0")).toBe(TEAM_PAGE_DEFAULT);
    expect(teamPageSize("7")).toBe(7);
    expect(teamPageSize("100000")).toBe(TEAM_PAGE_MAX);
  });

  it("round-trips a cursor and refuses anything else", () => {
    expect(decodeTeamCursor(encodeTeamCursor("late", "Trần Thị Ánh", "u1"))).toEqual({ rank: 2, name: "Trần Thị Ánh", userId: "u1" });
    expect(decodeTeamCursor("not a cursor")).toBeNull();
    expect(decodeTeamCursor(Buffer.from(JSON.stringify([9, "a", "b"])).toString("base64url"))).toBeNull();
    expect(decodeTeamCursor(Buffer.from(JSON.stringify({ rank: 1 })).toString("base64url"))).toBeNull();
  });
});
