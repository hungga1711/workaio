/** Requests (Work › Requests) come a page at a time from two places, approvals and leave. Framework-free. */

/** Requests of each source on the first page (the server render) and on each one after it. */
export const REQUESTS_PAGE = 40;

/** One source's rows so far, in the list's order, and whether the server holds more after them. */
export interface Source<T> {
  items: readonly T[];
  hasMore: boolean;
}

/**
 * Two (or more) paged sources shown as one ordered list. Everything loaded is merged, then cut at the earliest
 * point where a source still has rows on the server: past it, a row not fetched yet could belong between two
 * that are, and the list would reorder under the reader when the next page arrives. `held` rows wait behind that
 * point and show once the lagging source catches up.
 */
export function mergeSources<T>(sources: readonly Source<T>[], compare: (a: T, b: T) => number): { rows: T[]; held: number } {
  const all = sources.flatMap((s) => s.items).sort(compare);
  let bound: T | undefined;
  let open = false;
  for (const s of sources) {
    if (!s.hasMore) continue;
    const last = s.items.at(-1);
    // A source with more to come and nothing loaded could start anywhere: nothing is safe to show yet.
    if (last === undefined) return { rows: [], held: all.length };
    if (!open || compare(last, bound as T) < 0) bound = last;
    open = true;
  }
  if (!open) return { rows: all, held: 0 };
  const rows = all.filter((x) => compare(x, bound as T) <= 0);
  return { rows, held: all.length - rows.length };
}

/** What a batch decision answered for each id (`POST work/approvals/decisions`, `POST employee/leave/decisions`). */
export interface BatchResult {
  id: string;
  ok: boolean;
  already?: boolean;
  error?: string;
  status?: string;
}

/** The ids of a batch that were not decided: refused by the server, or missing from its answer. */
export function failedIds(sent: readonly string[], results: readonly BatchResult[] | undefined): string[] {
  const ok = new Set((results ?? []).filter((r) => r.ok).map((r) => r.id));
  return sent.filter((id) => !ok.has(id));
}
