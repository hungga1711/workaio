import { describe, expect, it } from "vitest";
import { appendPage } from "./paged";

const id = (x: { id: string }) => x.id;

describe("appendPage", () => {
  it("adds the next page after what is shown", () => {
    expect(appendPage([{ id: "a" }, { id: "b" }], [{ id: "c" }], id).map(id)).toEqual(["a", "b", "c"]);
  });

  it("keeps a row that arrives again where it was, with its newer copy", () => {
    const out = appendPage(
      [
        { id: "a", n: 1 },
        { id: "b", n: 1 },
      ],
      [
        { id: "b", n: 2 },
        { id: "c", n: 2 },
      ],
      id,
    );
    expect(out).toEqual([
      { id: "a", n: 1 },
      { id: "b", n: 2 },
      { id: "c", n: 2 },
    ]);
  });

  it("drops a key repeated inside one page", () => {
    expect(appendPage([], [{ id: "a" }, { id: "a" }, { id: "b" }], id).map(id)).toEqual(["a", "b"]);
  });

  it("is linear: 20,000 rows merge at once", () => {
    const have = Array.from({ length: 10_000 }, (_, i) => ({ id: `r${i}` }));
    const more = Array.from({ length: 10_000 }, (_, i) => ({ id: `r${i + 9_000}` }));
    const t = performance.now();
    expect(appendPage(have, more, id)).toHaveLength(19_000);
    expect(performance.now() - t).toBeLessThan(250);
  });
});
