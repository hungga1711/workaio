"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePaged } from "@/components/ui/usePaged";
import { api } from "@/lib/client";
import type { Page } from "@/lib/paged";

export interface MemberRow {
  userId: string;
  email: string;
  displayName: string;
  status: string;
  roles: string[];
  isOwner: boolean;
  erased?: boolean;
}
export interface MemberEmp {
  userId: string;
  title: string;
  department: string | null;
  managerId: string | null;
}
/** What `GET identity/members/page` answers. */
export interface MembersPage {
  members: MemberRow[];
  nextCursor: string | null;
  /** Members matching the filters, whatever is loaded. */
  total: number;
  /** The whole workspace by status. */
  counts: { active: number; invited: number; disabled: number };
  meIsOwner: boolean;
}
export interface MemberFilters {
  q: string;
  role: string;
  /** A department's id, or "-" for people in none. */
  department: string;
  status: string;
}

export const MEMBERS_PAGE = 50;
const NO_FILTERS: MemberFilters = { q: "", role: "", department: "", status: "" };

/** The address of one page of the member list for these filters. */
export function membersPagePath(f: MemberFilters, cursor?: string | null): string {
  const qs = new URLSearchParams({ limit: String(MEMBERS_PAGE) });
  if (f.q.trim()) qs.set("q", f.q.trim());
  if (f.role) qs.set("role", f.role);
  if (f.department) qs.set("department", f.department);
  if (f.status) qs.set("status", f.status);
  if (cursor) qs.set("cursor", cursor);
  return `identity/members/page?${qs}`;
}

const sameFilters = (a: MemberFilters, b: MemberFilters) => a.q.trim() === b.q.trim() && a.role === b.role && a.department === b.department && a.status === b.status;

/**
 * Admin › Members' list: filtered and paged by the server (`identity/members/page`), so a company of thousands opens
 * with fifty rows and the counts still describe everyone. The first unfiltered page comes with the server render;
 * a filter change asks again (typing waits for a pause), "show more" appends the next page, and the job details
 * shown beside each person are fetched for the rows on screen only.
 */
export function useMembersPage(first: MembersPage, firstEmployees: MemberEmp[]) {
  const [filters, setFilters] = useState<MemberFilters>(NO_FILTERS);
  // The filters the rows on screen answer (a search waits for a pause in typing, so it trails `filters`).
  const [applied, setApplied] = useState<MemberFilters>(NO_FILTERS);
  const [meta, setMeta] = useState({ total: first.total, counts: first.counts, meIsOwner: first.meIsOwner });
  const [failed, setFailed] = useState(false);
  const [emp, setEmp] = useState<Record<string, MemberEmp>>(() => Object.fromEntries(firstEmployees.map((e) => [e.userId, e])));
  const appliedRef = useRef(applied);
  appliedRef.current = applied;

  const fetchPage = useCallback(async (cursor: string): Promise<Page<MemberRow>> => {
    const r = await api<MembersPage>(membersPagePath(appliedRef.current, cursor));
    setMeta({ total: r.total, counts: r.counts, meIsOwner: r.meIsOwner });
    return { items: r.members, nextCursor: r.nextCursor };
  }, []);
  const list = usePaged<MemberRow>({ initial: { items: first.members, nextCursor: first.nextCursor }, fetchPage, keyOf: (m) => m.userId });
  const { reset } = list;

  // Asks the server for the first page of `f`; a slower answer for older filters is dropped.
  const asked = useRef(0);
  const load = useCallback(
    (f: MemberFilters) => {
      const mine = ++asked.current;
      setFailed(false);
      api<MembersPage>(membersPagePath(f)).then(
        (r) => {
          if (mine !== asked.current) return;
          setApplied(f);
          setMeta({ total: r.total, counts: r.counts, meIsOwner: r.meIsOwner });
          reset({ items: r.members, nextCursor: r.nextCursor });
        },
        () => mine === asked.current && setFailed(true),
      );
    },
    [reset],
  );

  // A filter changed: pickers apply at once, typing after a pause.
  useEffect(() => {
    if (sameFilters(filters, appliedRef.current)) return;
    const t = setTimeout(() => load(filters), filters.q.trim() !== appliedRef.current.q.trim() ? 250 : 0);
    return () => clearTimeout(t);
  }, [filters, load]);

  // The page was refreshed (an invite, a role change): `first` is the new unfiltered first page. Show it, or ask
  // again for the filtered view on screen.
  const seen = useRef(first);
  useEffect(() => {
    if (seen.current === first) return;
    seen.current = first;
    setEmp((have) => ({ ...have, ...Object.fromEntries(firstEmployees.map((e) => [e.userId, e])) }));
    if (sameFilters(appliedRef.current, NO_FILTERS)) {
      asked.current++;
      setMeta({ total: first.total, counts: first.counts, meIsOwner: first.meIsOwner });
      reset({ items: first.members, nextCursor: first.nextCursor });
    } else load(appliedRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);

  // Title, department and manager for the rows on screen that do not have them yet (200 ids a request).
  const wanted = useRef(new Set<string>(first.members.map((m) => m.userId)));
  useEffect(() => {
    const missing = list.items.map((m) => m.userId).filter((id) => !wanted.current.has(id));
    if (!missing.length) return;
    for (const id of missing) wanted.current.add(id);
    for (let i = 0; i < missing.length; i += 200) {
      const ids = missing.slice(i, i + 200);
      api<{ employees: MemberEmp[] }>(`employee/employees?ids=${ids.map(encodeURIComponent).join(",")}`).then(
        (r) => setEmp((have) => ({ ...have, ...Object.fromEntries(r.employees.map((e) => [e.userId, e])) })),
        // The table stands without them; the next page or refresh asks again.
        () => ids.forEach((id) => wanted.current.delete(id)),
      );
    }
  }, [list.items]);

  return {
    rows: list.items,
    emp,
    total: meta.total,
    counts: meta.counts,
    meIsOwner: meta.meIsOwner,
    hasMore: list.hasMore,
    moreState: list.state,
    loadMore: list.loadMore,
    filters,
    setFilter: (patch: Partial<MemberFilters>) => setFilters((f) => ({ ...f, ...patch })),
    clearFilters: () => setFilters(NO_FILTERS),
    filtered: !sameFilters(filters, NO_FILTERS),
    failed,
    retry: () => load(filters),
  };
}
