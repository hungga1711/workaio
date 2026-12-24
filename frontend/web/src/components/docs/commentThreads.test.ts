import { describe, expect, it } from "vitest";
import { threadsOf, visibleThreads, type DocComment } from "./commentThreads";

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const c = (id: string, n: number, over: Partial<DocComment> = {}): DocComment => ({
  id,
  parentId: null,
  authorId: "u",
  body: id,
  quote: null,
  resolvedAt: null,
  resolvedBy: null,
  createdAt: at(n),
  ...over,
});
const ids = (ts: { comments: DocComment[] }[]) => ts.map((t) => t.comments.map((x) => x.id).join(">"));

describe("page comment threads", () => {
  const list = [
    c("a", 1, { quote: "first passage" }),
    c("b", 2, { resolvedAt: at(9), quote: "settled passage" }),
    c("a1", 3, { parentId: "a" }),
    c("d", 4),
    c("b1", 5, { parentId: "b" }),
    c("a2", 6, { parentId: "a" }),
    c("x1", 7, { parentId: "gone" }),
  ];

  it("groups replies under their root, open apart from resolved, and lists the open quotes", () => {
    const g = threadsOf(list);
    expect(ids(g.open)).toEqual(["a>a1>a2", "d"]);
    expect(ids(g.resolved)).toEqual(["b>b1"]);
    expect(g.quotes).toEqual(["first passage"]);
  });

  it("a reply listed before its root still joins it", () => {
    expect(ids(threadsOf([c("r", 1, { parentId: "root" }), c("root", 1)]).open)).toEqual(["root>r"]);
  });

  it("draws open threads, or all of them in the order written when resolved ones are asked for", () => {
    const g = threadsOf(list);
    expect(ids(visibleThreads(g, false, 30).threads)).toEqual(["a>a1>a2", "d"]);
    expect(ids(visibleThreads(g, true, 30).threads)).toEqual(["a>a1>a2", "b>b1", "d"]);
    expect(visibleThreads(g, true, 30)).toMatchObject({ earlier: 0, total: 3 });
  });

  it("keeps the latest threads and counts the earlier ones", () => {
    const many = Array.from({ length: 100 }, (_, i) => c(`t${i}`, i));
    const v = visibleThreads(threadsOf(many), false, 30);
    expect(v.earlier).toBe(70);
    expect(v.threads[0]!.root.id).toBe("t70");
    expect(v.threads.at(-1)!.root.id).toBe("t99");
    expect(visibleThreads(threadsOf(many), false, 60).earlier).toBe(40);
  });

  it("is linear: 5,000 comments, and 100,000, group in one pass", () => {
    const build = (n: number) =>
      Array.from({ length: n }, (_, i) => (i % 5 === 0 ? c(`t${i}`, i, i % 50 === 0 ? { resolvedAt: at(i) } : {}) : c(`r${i}`, i, { parentId: `t${i - (i % 5)}` })));
    const small = build(5_000);
    let t = performance.now();
    const g = threadsOf(small);
    const v = visibleThreads(g, true, 30);
    const smallMs = performance.now() - t;
    expect(g.open.length + g.resolved.length).toBe(1_000);
    expect(g.open.every((x) => x.comments.length === 5)).toBe(true);
    expect(v.threads).toHaveLength(30);
    // The filter-per-root it replaces made 5,000,000 comparisons here; this is a few thousand map operations.
    expect(smallMs).toBeLessThan(100);
    const big = build(100_000);
    t = performance.now();
    expect(threadsOf(big).open.length).toBe(18_000);
    expect(performance.now() - t).toBeLessThan(500);
  });
});
