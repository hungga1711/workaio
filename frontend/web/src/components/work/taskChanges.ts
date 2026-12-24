import { useEffect, useMemo, useRef } from "react";
import type { Task } from "./types";

/**
 * A task saved in one place, told to the screens that show it elsewhere. The task opened over a list or a board (the
 * peek) saves a field and says so here; the list or board underneath changes that one row, instead of the whole page
 * being read again from the server for every field. In this browser tab only, nothing is sent anywhere.
 */
type Listener = (task: Task) => void;
const listeners = new Set<Listener>();

/** Says a task now reads like this (the server's answer to the save). */
export function taskChanged(task: Task): void {
  for (const fn of [...listeners]) fn(task);
}

/** Hears every task saved elsewhere on the page; returns how to stop. */
export function onTaskChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** `onTaskChanged` for a component: always calls the latest `fn`, stops when the component goes. */
export function useTaskChanged(fn: Listener): void {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => onTaskChanged((t) => latest.current(t)), []);
}

/** A row of a task list with a saved task's fields put in; rows of other tasks come back as they are. */
export function patchRows<R extends { id: string; version: number }>(rows: R[], task: Task): R[] {
  let changed = false;
  const next = rows.map((r) => {
    // An older answer arriving late (two saves in flight) never undoes a newer one.
    if (r.id !== task.id || task.version < r.version) return r;
    changed = true;
    return { ...r, ...task };
  });
  return changed ? next : rows;
}

/** What a board needs to know of a column to place a card. */
interface BoardColumn<C> {
  id: string;
  status: string;
  count: number;
  total?: number;
  tasks: C[];
}
interface BoardCard {
  id: string;
  status: string;
  version: number;
}

/**
 * The column a task of this status stands in, as the server chooses it (`work_column_for`): the first column of that
 * status; a task in review with no review column stays with the work in progress; cancelled work with the done; then
 * the first to-do column; then the first column.
 */
export function columnFor<C>(columns: BoardColumn<C>[], status: string): BoardColumn<C> | undefined {
  const rank = (c: BoardColumn<C>) =>
    c.status === status
      ? 0
      : (status === "review" && c.status === "in_progress") || ((status === "done" || status === "cancelled") && c.status === "done")
        ? 1
        : c.status === "todo"
          ? 2
          : 3;
  return columns.reduce<BoardColumn<C> | undefined>((best, c) => (!best || rank(c) < rank(best) ? c : best), undefined);
}

/**
 * A board with a saved task put in: its card takes the new title, assignee, priority, due date… and, when the status
 * changed, moves to the foot of that status's column (the counts follow). A task that left the board (another
 * project, made a subtask, cancelled) loses its card. A task with no card here changes nothing: what the filters would
 * now let in is the server's to say, on the next read. Returns the same array when nothing changed.
 */
export function patchBoard<C extends BoardCard, Col extends BoardColumn<C>>(columns: Col[], task: Task, projectId: string): Col[] {
  const from = columns.find((c) => c.tasks.some((t) => t.id === task.id));
  if (!from) return columns;
  const card = from.tasks.find((t) => t.id === task.id)!;
  if (task.version < card.version) return columns;
  const without = (c: Col): Col => ({
    ...c,
    tasks: c.tasks.filter((t) => t.id !== task.id),
    count: Math.max(0, c.count - 1),
    ...(c.total !== undefined ? { total: Math.max(0, c.total - 1) } : {}),
  });
  if (task.projectId !== projectId || task.parentId || task.status === "cancelled") return columns.map((c) => (c.id === from.id ? without(c) : c));
  const next: C = {
    ...card,
    title: task.title,
    status: task.status,
    priority: task.priority,
    version: task.version,
    assigneeId: task.assigneeId,
    dueAt: task.dueAt,
    labels: task.labels,
    blockedReason: task.blockedReason ?? null,
    ...(task.progress !== undefined ? { progress: task.progress } : {}),
  };
  const to = from.status === task.status ? from : ((columnFor(columns, task.status) as Col | undefined) ?? from);
  if (to.id === from.id) return columns.map((c) => (c.id === from.id ? { ...c, tasks: c.tasks.map((t) => (t.id === task.id ? next : t)) } : c));
  return columns.map((c) =>
    c.id === from.id ? without(c) : c.id === to.id ? { ...c, tasks: [...c.tasks, next], count: c.count + 1, ...(c.total !== undefined ? { total: c.total + 1 } : {}) } : c,
  );
}

/**
 * For a task opened over another page (the peek): `saved` tells that page's list or board about the task as it now
 * reads, with no read from the server. The page is read again once, when the task closes, if anything was changed
 * meanwhile, so what a single row cannot show (counts, order, what a filter lets in) is right again. `touched` is for
 * changes that are not the task's own fields (a subtask ticked, a comment).
 */
export function usePageBehind(open: boolean, refresh: () => void): { saved(task: Task): void; touched(): void } {
  const state = useRef({ mounted: false, dirty: false, open, refresh });
  state.current.open = open;
  state.current.refresh = refresh;
  useEffect(() => {
    const s = state.current;
    s.mounted = true;
    return () => {
      s.mounted = false;
      if (s.open && s.dirty) {
        s.dirty = false;
        s.refresh();
      }
    };
  }, []);
  return useMemo(() => {
    const touched = () => {
      const s = state.current;
      if (!s.open) return;
      // A save that answers after the task was closed: the page behind is read now.
      if (s.mounted) s.dirty = true;
      else s.refresh();
    };
    return {
      saved(task: Task) {
        taskChanged(task);
        touched();
      },
      touched,
    };
  }, []);
}
