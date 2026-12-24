/** How a page's comments (a flat list, oldest first) become threads. Framework-free. */

export interface DocComment {
  id: string;
  parentId: string | null;
  authorId: string;
  body: string;
  quote: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  createdAt: string;
}

export interface DocThread<T extends DocComment = DocComment> {
  root: T;
  /** The root, then its replies in the order they were written: what `CommentThread` draws. */
  comments: T[];
}

/** Threads drawn at first, and added by each "show earlier": a page with thousands of comments opens on the latest. */
export const THREADS_STEP = 30;

/**
 * One pass over the list (a Map by root id), whatever its length: each top-level comment with its replies, open
 * threads apart from resolved ones, and the passages open threads quote (the page marks them). A reply whose root is
 * not in the list is dropped, as before.
 */
export function threadsOf<T extends DocComment>(list: readonly T[]): { open: DocThread<T>[]; resolved: DocThread<T>[]; quotes: string[] } {
  const byRoot = new Map<string, DocThread<T>>();
  const open: DocThread<T>[] = [];
  const resolved: DocThread<T>[] = [];
  const quotes: string[] = [];
  for (const c of list) {
    if (c.parentId) continue;
    const thread = { root: c, comments: [c] };
    byRoot.set(c.id, thread);
    (c.resolvedAt ? resolved : open).push(thread);
    if (!c.resolvedAt && c.quote) quotes.push(c.quote);
  }
  // Replies in a second pass, so one that sorts before its root (equal timestamps) still finds it.
  for (const c of list) if (c.parentId) byRoot.get(c.parentId)?.comments.push(c);
  return { open, resolved, quotes };
}

/**
 * The threads to draw: every one in the order written (resolved ones only when asked for), cut to the latest
 * `shown`. `earlier` is how many stay folded above.
 */
export function visibleThreads<T extends DocComment>(
  grouped: { open: DocThread<T>[]; resolved: DocThread<T>[] },
  showResolved: boolean,
  shown: number,
): { threads: DocThread<T>[]; earlier: number; total: number } {
  let all = grouped.open;
  if (showResolved && grouped.resolved.length) {
    // Both lists are already in written order: merge them back into it.
    all = [];
    let i = 0;
    let j = 0;
    const { open, resolved } = grouped;
    while (i < open.length || j < resolved.length) {
      if (j >= resolved.length || (i < open.length && open[i]!.root.createdAt <= resolved[j]!.root.createdAt)) all.push(open[i++]!);
      else all.push(resolved[j++]!);
    }
  }
  const earlier = Math.max(0, all.length - shown);
  return { threads: earlier ? all.slice(earlier) : all, earlier, total: all.length };
}
