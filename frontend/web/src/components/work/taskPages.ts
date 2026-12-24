import { api } from "@/lib/client";
import { appendPage } from "@/lib/paged";
import type { Task } from "./types";

/**
 * The pages of a task list after the first (`GET work/tasks…` answers `nextCursor`), read one after the other and
 * handed over as they arrive. Loaded on demand by TaskList: only a list longer than its first page needs it.
 */
export async function restOfTasks(path: string, cursor: string, onPage: (rows: Task[]) => void): Promise<void> {
  for (let next: string | null = cursor, i = 0; next && i < 10_000; i++) {
    const r: { tasks: Task[]; nextCursor?: string | null } = await api(`${path}${path.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(next)}`);
    onPage(r.tasks);
    next = r.nextCursor && r.nextCursor !== next ? r.nextCursor : null;
  }
}

/** The rows on screen with a later page added, each task once. */
export const addTaskRows = (have: Task[], more: Task[]): Task[] => appendPage(have, more, (t) => t.id);

/** Every task of a list, first page included (a picker that offers them all). */
export async function allTasksOf(path: string): Promise<Task[]> {
  const first: { tasks: Task[]; nextCursor?: string | null } = await api(path);
  const all = [...first.tasks];
  if (first.nextCursor) await restOfTasks(path, first.nextCursor, (rows) => all.push(...rows));
  return all;
}

/**
 * TaskList's background read: adds each later page to the rows on screen and reports how it ended. `live` is
 * false once the list moved on (another scope, a refresh), and nothing is written after that.
 */
export function readRest(path: string, cursor: string, live: () => boolean, setList: (f: (cur: Task[]) => Task[]) => void, setRest: (s: "" | "failed") => void): void {
  restOfTasks(path, cursor, (rows) => live() && setList((cur) => addTaskRows(cur, rows))).then(
    () => live() && setRest(""),
    () => live() && setRest("failed"),
  );
}
