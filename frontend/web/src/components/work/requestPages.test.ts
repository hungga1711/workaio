import { describe, expect, it } from "vitest";
import { failedIds, mergeSources } from "./requestPages";

const asc = (a: number, b: number) => a - b;

describe("mergeSources", () => {
  it("merges complete sources whole", () => {
    expect(
      mergeSources(
        [
          { items: [1, 4, 9], hasMore: false },
          { items: [2, 3, 10], hasMore: false },
        ],
        asc,
      ),
    ).toEqual({ rows: [1, 2, 3, 4, 9, 10], held: 0 });
  });

  it("stops where a source with more on the server ends, and holds the rest", () => {
    // Approvals are loaded up to 4 and have more; leave is complete. 9 and 10 may be preceded by an approval not fetched yet.
    expect(
      mergeSources(
        [
          { items: [1, 4], hasMore: true },
          { items: [2, 3, 9, 10], hasMore: false },
        ],
        asc,
      ),
    ).toEqual({ rows: [1, 2, 3, 4], held: 2 });
  });

  it("uses the earliest end when both have more", () => {
    expect(
      mergeSources(
        [
          { items: [1, 4, 8], hasMore: true },
          { items: [2, 3, 6], hasMore: true },
        ],
        asc,
      ),
    ).toEqual({ rows: [1, 2, 3, 4, 6], held: 1 });
  });

  it("never reorders what is shown when the next page arrives", () => {
    const before = mergeSources(
      [
        { items: [1, 4], hasMore: true },
        { items: [2, 3, 9], hasMore: false },
      ],
      asc,
    ).rows;
    const after = mergeSources(
      [
        { items: [1, 4, 5, 7], hasMore: false },
        { items: [2, 3, 9], hasMore: false },
      ],
      asc,
    ).rows;
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after).toEqual([1, 2, 3, 4, 5, 7, 9]);
  });

  it("shows nothing while a source has not sent its first rows", () => {
    expect(
      mergeSources(
        [
          { items: [], hasMore: true },
          { items: [2, 3], hasMore: false },
        ],
        asc,
      ),
    ).toEqual({ rows: [], held: 2 });
  });

  it("keeps rows that sort equal to the end of a page", () => {
    expect(
      mergeSources(
        [
          { items: [1, 4], hasMore: true },
          { items: [4, 5], hasMore: false },
        ],
        asc,
      ).rows,
    ).toEqual([1, 4, 4]);
  });

  it("works newest first", () => {
    expect(
      mergeSources(
        [
          { items: [9, 5], hasMore: true },
          { items: [8, 2], hasMore: false },
        ],
        (a, b) => b - a,
      ),
    ).toEqual({ rows: [9, 8, 5], held: 1 });
  });
});

describe("failedIds", () => {
  it("lists what the server refused and what it did not answer for", () => {
    expect(
      failedIds(
        ["a", "b", "c", "d"],
        [
          { id: "a", ok: true },
          { id: "b", ok: false, error: "forbidden" },
          { id: "c", ok: true, already: true },
        ],
      ),
    ).toEqual(["b", "d"]);
  });

  it("is everything when the request itself failed", () => {
    expect(failedIds(["a", "b"], undefined)).toEqual(["a", "b"]);
  });
});
