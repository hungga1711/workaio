import { describe, expect, it } from "vitest";
import { GAP, SIZE, curve, layout, merge, type AgentMap, type MapNode } from "./model";

const task = (id: string, more = false): MapNode => ({
  kind: "task",
  id,
  code: id,
  title: id,
  status: "todo",
  priority: "medium",
  assigneeId: null,
  ownerId: "u",
  dueAt: null,
  progress: null,
  projectId: null,
  parentId: null,
  workflowId: null,
  runs: 0,
  lastRun: null,
  more,
});
const run = (id: string, at: string): MapNode => ({
  kind: "run",
  id,
  taskId: "t",
  workflowId: null,
  workflowName: id,
  status: "done",
  runner: "server",
  host: "company",
  startedBy: "u",
  claimedBy: null,
  createdAt: at,
  finishedAt: null,
  workMs: 0,
  tokens: 0,
  steps: 2,
  stepsDone: 2,
  currentStep: 1,
  trigger: null,
  error: null,
});
const step = (runId: string, index: number): MapNode => ({
  kind: "step",
  id: `${runId}:${index}`,
  runId,
  index,
  title: `s${index}`,
  stepKind: "ai",
  state: "done",
  startedAt: null,
  finishedAt: null,
  workMs: 0,
  waitedMs: 0,
  waitingSince: null,
  approver: null,
  approverId: null,
  people: [],
  attempts: 1,
  sentBack: 0,
  model: null,
});

const map: AgentMap = {
  root: "t",
  more: 0,
  nodes: [task("t"), task("s1"), run("r-old", "2026-12-01T00:00:00Z"), run("r-new", "2026-12-02T00:00:00Z"), step("r-new", 1), step("r-new", 0), task("dep")],
  edges: [
    { from: "t", to: "r-old", kind: "run" },
    { from: "t", to: "r-new", kind: "run" },
    { from: "t", to: "s1", kind: "subtask" },
    { from: "r-new", to: "r-new:1", kind: "step" },
    { from: "r-new", to: "r-new:0", kind: "step" },
    { from: "t", to: "dep", kind: "link" },
    { from: "dep", to: "t", kind: "blocks" },
  ],
};

describe("agent map layout", () => {
  const L = layout(map);
  const at = (id: string) => L.placed.get(id)!;

  it("puts each level in its own column, left to right", () => {
    expect(at("t").depth).toBe(0);
    expect(at("r-new").depth).toBe(1);
    expect(at("r-new:0").depth).toBe(2);
    expect(at("r-new").x).toBeGreaterThan(at("t").x + at("t").w);
    expect(at("r-new:0").x).toBeGreaterThan(at("r-new").x + at("r-new").w);
  });

  it("orders children: tasks, then runs newest first, steps in order", () => {
    const ys = ["s1", "dep", "r-new", "r-old"].map((id) => at(id).y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(at("r-new:0").y).toBeLessThan(at("r-new:1").y);
  });

  it("centres a parent on its children and never overlaps cards in a column", () => {
    const r = at("r-new");
    const mid = (at("r-new:0").y + at("r-new:0").h / 2 + at("r-new:1").y + at("r-new:1").h / 2) / 2;
    expect(r.y + r.h / 2).toBeCloseTo(mid);
    const col = [...L.placed.values()].filter((p) => p.depth === 1).sort((a, b) => a.y - b.y);
    for (let i = 1; i < col.length; i++) expect(col[i]!.y).toBeGreaterThanOrEqual(col[i - 1]!.y + col[i - 1]!.h + GAP.y - 0.001);
  });

  it("draws a dependency over the tree", () => {
    expect(L.edges.some((e) => e.kind === "blocks" && e.from.node.id === "dep" && e.to.node.id === "t")).toBe(true);
    expect(L.edges.filter((e) => e.kind !== "blocks")).toHaveLength(6);
  });

  it("leaves out what a collapsed card holds", () => {
    const C = layout(map, new Set(["r-new"]));
    expect(C.placed.has("r-new:0")).toBe(false);
    expect(C.placed.get("r-new")!.h).toBe(SIZE.run.h);
    expect(C.height).toBeLessThan(L.height);
  });
});

describe("merging a task's own map", () => {
  it("adds its nodes and edges once and keeps the root", () => {
    const base: AgentMap = { root: "p", more: 0, nodes: [task("p"), task("t", true)], edges: [{ from: "p", to: "t", kind: "subtask" }] };
    const m = merge(base, map);
    expect(m.root).toBe("p");
    expect(m.nodes.filter((n) => n.id === "t")).toHaveLength(1);
    expect(merge(m, map).edges).toHaveLength(map.edges.length + base.edges.length);
  });
});

describe("connectors", () => {
  it("runs from the right edge of one card to the left edge of the next", () => {
    expect(curve({ x: 0, y: 0, w: 100, h: 40 }, { x: 200, y: 100, w: 100, h: 40 })).toBe("M 100 20 C 150 20, 150 120, 200 120");
  });
});
