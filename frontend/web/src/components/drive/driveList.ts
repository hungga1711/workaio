/** How a Drive folder's rows are ordered and kept in step with what is done on screen. Framework-free. */

interface Listed {
  id: string;
  kind: "folder" | "file";
  name: string;
}

const vi = new Intl.Collator("vi");

/** The server's order (`work/drive`): folders, then files, by name as Vietnamese sorts it, then id. */
export function compareDriveItems(a: Listed, b: Listed): number {
  if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  return vi.compare(a.name, b.name) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * A new folder or a finished upload takes its place among the rows already loaded. When more pages are still on
 * the server and it sorts after the last row shown, it is left out: it arrives with its own page.
 */
export function placeDriveItem<T extends Listed>(items: readonly T[], item: T, hasMore: boolean): T[] {
  const rest = items.filter((x) => x.id !== item.id);
  let lo = 0;
  let hi = rest.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (compareDriveItems(rest[mid]!, item) < 0) lo = mid + 1;
    else hi = mid;
  }
  if (hasMore && lo === rest.length && rest.length > 0) return rest;
  return [...rest.slice(0, lo), item, ...rest.slice(lo)];
}
