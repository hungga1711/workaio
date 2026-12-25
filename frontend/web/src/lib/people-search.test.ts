import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPeopleSearcher, matchesPerson, mergePeople, pickerPeople } from "./people-search";
import type { Person } from "./people";

const person = (userId: string, displayName: string, more: Partial<Person> = {}): Person => ({ userId, displayName, ...more });
const lan = person("u1", "Nguyễn Thị Lan");
const hung = person("u2", "Trần Minh Hưng", { nickname: "Bin", email: "hung@example.com" });
const maya = person("u3", "Maya Patel");

describe("matchesPerson", () => {
  it("matches the name without accents or case, a nickname, and the start of an e-mail", () => {
    expect(matchesPerson(hung, "hung")).toBe(true);
    expect(matchesPerson(hung, "  MINH ")).toBe(true);
    expect(matchesPerson(hung, "bin")).toBe(true);
    expect(matchesPerson(hung, "hung@ex")).toBe(true);
    expect(matchesPerson(hung, "example.com")).toBe(false);
    expect(matchesPerson(lan, "hung")).toBe(false);
    expect(matchesPerson(lan, "")).toBe(true);
  });
});

describe("mergePeople", () => {
  it("lists each person once, in the order first seen", () => {
    expect(mergePeople([lan, hung], [hung, maya], [lan]).map((p) => p.userId)).toEqual(["u1", "u2", "u3"]);
  });
});

describe("pickerPeople", () => {
  it("puts the people already chosen first while nothing is typed, even when they are not on the page", () => {
    const beyond = person("u900", "Zoë Beyond");
    expect(pickerPeople({ query: "", selected: [beyond, hung], onHand: [lan, hung, maya], found: [] }).map((p) => p.userId)).toEqual(["u900", "u2", "u1", "u3"]);
  });

  it("with a query lists who matches on the page, then who the server found, once each", () => {
    const beyond = person("u901", "Lan Beyond");
    const byEmail = person("u902", "Someone Else");
    expect(pickerPeople({ query: "lan", selected: [hung], onHand: [lan, hung, maya], found: [lan, beyond, byEmail] }).map((p) => p.userId)).toEqual(["u1", "u901", "u902"]);
  });
});

describe("createPeopleSearcher", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A fetch whose answers the test settles by hand, recording each call and whether it was aborted. */
  function harness() {
    const calls: { query: string; signal: AbortSignal; answer: (p: Person[]) => void; fail: () => void }[] = [];
    const results: [string, string[]][] = [];
    const pending: boolean[] = [];
    const searcher = createPeopleSearcher({
      delayMs: 200,
      fetch: (query, signal) => new Promise<Person[]>((answer, fail) => calls.push({ query, signal, answer, fail: () => fail(new Error("offline")) })),
      onResult: (q, people) => results.push([q, people.map((p) => p.userId)]),
      onPending: (p) => pending.push(p),
    });
    return { calls, results, pending, searcher };
  }
  const settled = () => vi.advanceTimersByTimeAsync(0);

  it("asks once per pause in typing, not once per keystroke", async () => {
    const h = harness();
    h.searcher.search("l");
    vi.advanceTimersByTime(100);
    h.searcher.search("la");
    vi.advanceTimersByTime(100);
    h.searcher.search("lan");
    expect(h.calls).toHaveLength(0);
    vi.advanceTimersByTime(200);
    expect(h.calls.map((c) => c.query)).toEqual(["lan"]);
    h.calls[0]!.answer([lan]);
    await settled();
    expect(h.results).toEqual([["lan", ["u1"]]]);
    expect(h.pending.at(-1)).toBe(false);
  });

  it("aborts the request a newer query replaces and never reports its late answer", async () => {
    const h = harness();
    h.searcher.search("lan");
    vi.advanceTimersByTime(200);
    h.searcher.search("hung");
    expect(h.calls[0]!.signal.aborted).toBe(true);
    vi.advanceTimersByTime(200);
    // The old request answers after the new one was sent: ignored.
    h.calls[0]!.answer([lan]);
    await settled();
    expect(h.results).toEqual([]);
    expect(h.pending.at(-1)).toBe(true);
    h.calls[1]!.answer([hung]);
    await settled();
    expect(h.results).toEqual([["hung", ["u2"]]]);
  });

  it("answers an emptied box at once with nobody, cancelling what was in flight", async () => {
    const h = harness();
    h.searcher.search("lan");
    vi.advanceTimersByTime(200);
    h.searcher.search("   ");
    expect(h.calls[0]!.signal.aborted).toBe(true);
    expect(h.results).toEqual([["", []]]);
    expect(h.pending.at(-1)).toBe(false);
    h.calls[0]!.answer([lan]);
    await settled();
    expect(h.results).toEqual([["", []]]);
  });

  it("trims the query, and a failed request ends the wait with no one found", async () => {
    const h = harness();
    h.searcher.search("  maya ");
    vi.advanceTimersByTime(200);
    expect(h.calls[0]!.query).toBe("maya");
    h.calls[0]!.fail();
    await settled();
    expect(h.results).toEqual([["maya", []]]);
    expect(h.pending.at(-1)).toBe(false);
  });

  it("cancel drops the pending request (the picker closed)", async () => {
    const h = harness();
    h.searcher.search("lan");
    h.searcher.cancel();
    vi.advanceTimersByTime(500);
    expect(h.calls).toHaveLength(0);
    h.searcher.search("lan");
    vi.advanceTimersByTime(200);
    h.searcher.cancel();
    h.calls[0]!.answer([lan]);
    await settled();
    expect(h.results).toEqual([]);
  });
});
