import { describe, expect, it } from "vitest";
import { stepWaitMs, stepWorkMs } from "./agent-map.js";
import type { RunStep } from "./workflows.js";

const at = (min: number) => new Date(Date.parse("2026-12-01T09:00:00Z") + min * 60_000).toISOString();
const now = Date.parse(at(60));
const step = (s: Partial<RunStep>): RunStep => ({ key: "s", title: "Step", kind: "ai", state: "done", ...s }) as RunStep;

describe("a step's time on the agent map", () => {
  it("adds up its attempts", () => {
    const s = step({
      history: [
        { at: at(0), kind: "attempt", outcome: "failed", end: at(2) },
        { at: at(3), kind: "retry" },
        { at: at(3), kind: "attempt", outcome: "done", end: at(8) },
      ],
    });
    expect(stepWorkMs(s, now)).toBe(7 * 60_000);
  });

  it("counts an attempt in progress up to now", () => {
    const s = step({ state: "running", history: [{ at: at(50), kind: "attempt" }] });
    expect(stepWorkMs(s, now)).toBe(10 * 60_000);
  });

  it("leaves the wait for people out of the work time and counts it as waiting", () => {
    const s = step({ startedAt: at(0), finishedAt: at(30), waitedMs: 20 * 60_000 });
    expect(stepWorkMs(s, now)).toBe(10 * 60_000);
    expect(stepWaitMs(s, now)).toBe(20 * 60_000);
  });

  it("adds a wait still open", () => {
    const s = step({ state: "waiting", startedAt: at(0), waitedMs: 5 * 60_000, waitingSince: at(40) });
    expect(stepWaitMs(s, now)).toBe(25 * 60_000);
  });

  it("treats an approval as waiting only, until it is decided", () => {
    expect(stepWorkMs(step({ kind: "approval", state: "waiting", startedAt: at(10) }), now)).toBe(0);
    expect(stepWaitMs(step({ kind: "approval", state: "waiting", startedAt: at(10) }), now)).toBe(50 * 60_000);
    expect(stepWaitMs(step({ kind: "approval", startedAt: at(10), finishedAt: at(25) }), now)).toBe(15 * 60_000);
  });

  it("is zero for a step that never started", () => {
    expect(stepWorkMs(step({ state: "pending" }), now)).toBe(0);
    expect(stepWaitMs(step({ state: "pending" }), now)).toBe(0);
  });
});
