import { describe, expect, it, vi } from "vitest";
import { columnFor, onTaskChanged, patchBoard, patchRows, taskChanged } from "./taskChanges";
import type { Task } from "./types";

const task = (over: Partial<Task> = {}): Task => ({
  id: "t1",
  code: "T-001",
  title: "Viết tài liệu",
  description: "",
  ownerId: "lan",
  assigneeId: null,
  projectId: "p1",
  status: "todo",
  priority: "medium",
  dueAt: null,
  labels: [],
  customFields: {},
  parentId: null,
  source: null,
  version: 2,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-02T00:00:00Z",
  ...over,
});
const card = (id: string, status: string, version = 1) => ({
  id,
  code: id,
  title: id,
  status,
  priority: "medium",
  version,
  assigneeId: null,
  dueAt: null,
  labels: [] as string[],
  comments: 3,
});
const board = () => [
  { id: "c-todo", name: "Cần làm", status: "todo", count: 2, total: 2, tasks: [card("t1", "todo"), card("t2", "todo")] },
  { id: "c-doing", name: "Đang làm", status: "in_progress", count: 1, total: 1, tasks: [card("t3", "in_progress")] },
  { id: "c-done", name: "Xong", status: "done", count: 0, total: 5, tasks: [] },
];

describe("a task saved elsewhere on the page", () => {
  it("is told to whoever listens, until they stop", () => {
    const heard = vi.fn();
    const stop = onTaskChanged(heard);
    taskChanged(task());
    stop();
    taskChanged(task());
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("changes its row in a list and no other", () => {
    const rows = [task({ version: 1 }), task({ id: "t2", version: 1 })];
    const next = patchRows(rows, task({ title: "Mới", version: 2 }));
    expect(next[0]).toMatchObject({ title: "Mới", version: 2 });
    expect(next[1]).toBe(rows[1]);
    // Not in the list, or an older answer arriving late: the same array, so nothing re-renders.
    expect(patchRows(rows, task({ id: "nope" }))).toBe(rows);
    expect(patchRows([task({ version: 5 })], task({ version: 4 }))[0]!.version).toBe(5);
  });

  it("changes its card in place when the status stays", () => {
    const cols = board();
    const next = patchBoard(cols, task({ title: "Tên mới", priority: "high", assigneeId: "huy", labels: ["web"] }), "p1");
    expect(next[0]!.tasks[0]).toMatchObject({ id: "t1", title: "Tên mới", priority: "high", assigneeId: "huy", labels: ["web"], version: 2, comments: 3 });
    expect(next[0]!.tasks.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(next[1]).toBe(cols[1]);
  });

  it("moves its card to the new status's column, and the counts follow", () => {
    const next = patchBoard(board(), task({ status: "in_progress" }), "p1");
    expect(next.map((c) => c.tasks.map((t) => t.id))).toEqual([["t2"], ["t3", "t1"], []]);
    expect(next.map((c) => [c.count, c.total])).toEqual([
      [1, 1],
      [2, 2],
      [0, 5],
    ]);
    expect(next[1]!.tasks[1]).toMatchObject({ status: "in_progress", version: 2 });
  });

  it("keeps a task in review with the work in progress when the board has no review column", () => {
    const cols = board();
    expect(columnFor(cols, "review")?.id).toBe("c-doing");
    expect(columnFor(cols, "done")?.id).toBe("c-done");
    expect(columnFor([cols[0]!], "done")?.id).toBe("c-todo");
    const next = patchBoard(cols, task({ id: "t3", status: "review" }), "p1");
    expect(next[1]!.tasks[0]).toMatchObject({ id: "t3", status: "review" });
  });

  it("takes the card off the board when the task left it", () => {
    for (const gone of [task({ projectId: "p2" }), task({ parentId: "t9" }), task({ status: "cancelled" })]) {
      const next = patchBoard(board(), gone, "p1");
      expect(next[0]!.tasks.map((t) => t.id)).toEqual(["t2"]);
      expect(next[0]!.count).toBe(1);
    }
  });

  it("leaves the board alone for a task with no card on it, or an older answer", () => {
    const cols = board();
    expect(patchBoard(cols, task({ id: "elsewhere" }), "p1")).toBe(cols);
    expect(patchBoard(cols, task({ version: 0 }), "p1")).toBe(cols);
  });
});
