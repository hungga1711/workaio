import type { Page } from "./paged";

/**
 * Every row of a paged list, for a reader that needs the whole set (an export, a match against every member):
 * `read` is given null, then each `nextCursor`, until none follows. `maxPages` stops a server that never ends.
 */
export async function allPages<T>(read: (cursor: string | null) => Promise<Page<T>>, maxPages = 10_000): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < maxPages; i++) {
    const page = await read(cursor);
    out.push(...page.items);
    if (!page.nextCursor || page.nextCursor === cursor) return out;
    cursor = page.nextCursor;
  }
  throw new Error("the list did not end");
}
