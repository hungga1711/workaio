/**
 * Lists that grow a page at a time (`{ items, nextCursor }` from the server). Framework-free; the hook that drives
 * it is `components/ui/usePaged.ts`, the footer under the rows `components/ui/MoreRows.tsx`.
 */

export interface Page<T> {
  items: T[];
  /** Opaque; null when nothing follows. */
  nextCursor: string | null;
}

/**
 * Rows already shown followed by the next page, each key once. A row that moved between two reads (a new message
 * pushed everything down by one) arrives twice: the copy already on screen stays where it is, updated in place.
 */
export function appendPage<T>(have: readonly T[], more: readonly T[], keyOf: (item: T) => string): T[] {
  const fresh = new Map(more.map((m) => [keyOf(m), m]));
  const out = have.map((h) => {
    const k = keyOf(h);
    const again = fresh.get(k);
    if (again === undefined) return h;
    fresh.delete(k);
    return again;
  });
  for (const m of more) if (fresh.delete(keyOf(m))) out.push(m);
  return out;
}
