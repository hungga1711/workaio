import { describe, expect, it } from "vitest";
import { dayBreaks, mergeHistory } from "./chatHistory";

const TZ = "Asia/Ho_Chi_Minh";

describe("dayBreaks", () => {
  it("adds none when the thread stays within one day", () => {
    expect(
      dayBreaks(
        [
          { id: "a", at: "2026-11-10T02:00:00Z" },
          { id: "b", at: "2026-11-10T09:00:00Z" },
        ],
        TZ,
      ).size,
    ).toBe(0);
  });
  it("marks the first message and each new day, in the workspace's zone", () => {
    // 16:30 UTC on the 10th is already the 11th in Ho Chi Minh City.
    const rows = [
      { id: "a", at: "2026-11-10T02:00:00Z" },
      { id: "b", at: "2026-11-10T03:00:00Z" },
      { id: "c", at: "2026-11-10T17:30:00Z" },
      { id: "d", at: "2026-11-11T01:00:00Z" },
    ];
    expect([...dayBreaks(rows, TZ)].sort()).toEqual(["a", "c"]);
  });
  it("skips messages without a time", () => {
    expect([...dayBreaks([{ id: "a", at: "2026-11-09T02:00:00Z" }, { id: "b" }, { id: "c", at: "2026-11-10T02:00:00Z" }], TZ)].sort()).toEqual(["a", "c"]);
  });
});

describe("mergeHistory", () => {
  const row = (id: string, minute: number) => ({ id, lastAt: new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString() });
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id).join(" ");

  it("puts the fresh page on top of the older rows already loaded", () => {
    const have = [row("e", 50), row("d", 40), row("c", 30), row("b", 20), row("a", 10)];
    // A new conversation pushed "c" off a three-row first page; "d" was renamed.
    const fresh = [row("new", 60), row("e", 50), { ...row("d", 40), title: "renamed" }];
    const out = mergeHistory(fresh, have);
    expect(ids(out)).toBe("new e d c b a");
    expect(out[2]).toMatchObject({ title: "renamed" });
  });

  it("moves a conversation that was asked in again to the top, once", () => {
    const have = [row("c", 30), row("b", 20), row("a", 10)];
    expect(ids(mergeHistory([row("a", 99), row("c", 30)], have))).toBe("a c b");
  });

  it("is the fresh page when nothing else was loaded", () => {
    expect(ids(mergeHistory([row("b", 2), row("a", 1)], [row("b", 2), row("a", 1)]))).toBe("b a");
    expect(mergeHistory([], [])).toEqual([]);
  });
});
