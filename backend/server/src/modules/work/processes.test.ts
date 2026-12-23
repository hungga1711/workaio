import { describe, expect, it } from "vitest";
import { belongs, ENOUGH, measure, PROCESS_TEMPLATES, validSteps, verdict, windows, type Measure, type TaskFact } from "./processes.js";

const proc = (match: object, id = "p1") => ({ id, match });
const task = (title: string, labels: string[] = [], project_id: string | null = null, process_id: string | null = null) => ({ title, labels, project_id, process_id });

describe("which tasks are a process's work", () => {
  it("takes a task said to be this process, and never one said to be another", () => {
    expect(belongs(task("Anything", [], null, "p1"), proc({}))).toBe(true);
    expect(belongs(task("Refund ticket #42", [], null, "p2"), proc({ words: ["ticket"] }))).toBe(false);
  });

  it("matches a label, or a whole word of the title, in any case", () => {
    const p = proc({ labels: ["Support"], words: ["ticket", "refund"] });
    expect(belongs(task("Call back", ["support"]), p)).toBe(true);
    expect(belongs(task("Ticket: app crashes on login"), p)).toBe(true);
    expect(belongs(task("Refund for order 1182"), p)).toBe(true);
    // A short word matches only whole ("bug" is not in "debugger"); a longer one also inside a word (plurals).
    expect(belongs(task("Set up the debugger"), proc({ words: ["bug"] }))).toBe(false);
    expect(belongs(task("Answer three tickets"), proc({ words: ["ticket"] }))).toBe(true);
    expect(belongs(task("Two refunds to send"), p)).toBe(true);
    expect(belongs(task("Plan the offsite"), p)).toBe(false);
  });

  it("keeps a project rule as a filter, and alone takes the whole project", () => {
    expect(belongs(task("Fix crash", [], "A"), proc({ words: ["crash"], projectIds: ["B"] }))).toBe(false);
    expect(belongs(task("Fix crash", [], "B"), proc({ words: ["crash"], projectIds: ["B"] }))).toBe(true);
    expect(belongs(task("Anything", [], "B"), proc({ projectIds: ["B"] }))).toBe(true);
    expect(belongs(task("Anything"), proc({}))).toBe(false);
  });
});

const day = (n: number) => new Date(Date.parse("2026-11-01T00:00:00Z") + n * 86_400_000);
const fact = (over: Partial<TaskFact>): TaskFact => ({
  id: Math.random().toString(36),
  assigneeId: "u1",
  createdAt: day(0),
  startedAt: null,
  completedAt: day(4),
  dueAt: null,
  onTime: null,
  reopened: false,
  ai: false,
  tokens: 0,
  sentBack: 0,
  ...over,
});

describe("measuring a set of finished tasks", () => {
  it("gives medians, rates and per-AI-task costs", () => {
    const m = measure([
      fact({ completedAt: day(2), onTime: true, ai: true, tokens: 1000, sentBack: 1 }),
      fact({ completedAt: day(4), onTime: false, reopened: true }),
      fact({ completedAt: day(10), startedAt: day(8), ai: true, tokens: 3000 }),
    ]);
    expect(m).toEqual({
      done: 3,
      cycleDays: 4,
      workDays: 2,
      dated: 2,
      onTimeRate: 0.5,
      reopenRate: 1 / 3,
      aiShare: 2 / 3,
      tokensPerTask: 2000,
      sentBackPerTask: 0.5,
    });
  });

  it("says nothing it cannot know", () => {
    expect(measure([])).toMatchObject({ done: 0, cycleDays: null, onTimeRate: null, aiShare: null, tokensPerTask: null });
  });
});

describe("the windows compared", () => {
  const now = day(100);
  it("is the last quarter before the new way starts", () => {
    const w = windows(null, now);
    expect(w.after).toBeNull();
    expect(w.days).toBe(90);
  });
  it("is as long as the new way has run, at most a quarter, the same length on both sides", () => {
    expect(windows(day(70), now)).toEqual({ before: [day(40), day(70)], after: [day(70), now], days: 30 });
    expect(windows(day(97), now)).toEqual({ before: [day(94), day(97)], after: [day(97), now], days: 3 });
    // Older than a quarter: its latest quarter against the quarter before it started.
    expect(windows(day(-200), now)).toEqual({ before: [day(-290), day(-200)], after: [day(10), now], days: 90 });
  });
});

const m = (over: Partial<Measure>): Measure => ({
  done: 10,
  cycleDays: 5,
  workDays: null,
  dated: 10,
  onTimeRate: 0.6,
  reopenRate: 0.1,
  aiShare: 0,
  tokensPerTask: null,
  sentBackPerTask: null,
  ...over,
});

describe("did the new way help", () => {
  it("is better when faster or more on time without more rework", () => {
    expect(verdict(m({}), m({ cycleDays: 3 }))).toBe("better");
    expect(verdict(m({}), m({ onTimeRate: 0.8 }))).toBe("better");
    expect(verdict(m({}), m({ cycleDays: 3, reopenRate: 0.3 }))).toBe("same");
  });
  it("is worse when slower or later", () => {
    expect(verdict(m({}), m({ cycleDays: 7 }))).toBe("worse");
    expect(verdict(m({}), m({ onTimeRate: 0.4 }))).toBe("worse");
  });
  it("waits for enough tasks, and for the new way to start", () => {
    expect(verdict(m({}), m({ done: ENOUGH - 1, cycleDays: 1 }))).toBe("early");
    expect(verdict(m({}), null)).toBe("not_live");
  });
});

describe("process steps and templates", () => {
  it("gives each step a unique key and drops a person on an AI step", () => {
    const s = validSteps([
      { key: "", title: "Draft reply", who: "ai", personId: "u1" },
      { key: "", title: "Draft reply", who: "approval", personId: "u2" },
    ]);
    expect(s.map((x) => x.key)).toEqual(["draft-reply", "draft-reply-2"]);
    expect(s[0]).not.toHaveProperty("personId");
    expect(s[1]).toMatchObject({ personId: "u2" });
  });
  it("keeps a key within 40 characters, suffix included, however long and alike the titles", () => {
    const long = "AI drafts the reply for the customer and attaches the policy";
    const s = validSteps([long, long, long].map((title) => ({ key: "", title, who: "ai" as const })));
    expect(new Set(s.map((x) => x.key)).size).toBe(3);
    for (const x of s) expect(x.key.length).toBeLessThanOrEqual(40);
    // Saved again as the editor sends it back: the same keys.
    expect(validSteps(s).map((x) => x.key)).toEqual(s.map((x) => x.key));
  });
  it("rejects an empty process", () => {
    expect(() => validSteps([])).toThrow();
  });
  it("ships templates that are valid and give work to AI while keeping a person's decision", () => {
    for (const t of PROCESS_TEMPLATES) {
      expect(() => validSteps(t.before)).not.toThrow();
      expect(() => validSteps(t.after)).not.toThrow();
      expect(t.before.every((s) => s.who !== "ai")).toBe(true);
      expect(t.after.some((s) => s.who === "ai")).toBe(true);
      expect(t.after.some((s) => s.who === "approval" || s.who === "together")).toBe(true);
    }
  });
});
