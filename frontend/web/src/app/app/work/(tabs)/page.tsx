import { redirect } from "next/navigation";
import { legacyWorkHref } from "@/components/work/workTabAlias";

/**
 * /app/work itself: Việc, and every old `?tab=` link (emails, chat messages, bookmarks) at its tab's own address
 * (/app/work/tasks, /app/work/calendar…), its other parameters kept.
 */
export default async function WorkIndex({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) q.append(k, x);
  redirect(legacyWorkHref(q));
}
