"use client";

import Link from "next/link";
import { useLocale, useT } from "@/lib/i18n/client";
import { INTL_TAG } from "@/lib/i18n/config";
import { api } from "@/lib/client";
import { cx, table, tableScroll } from "@/lib/ui";
import { MoreRows } from "@/components/ui/MoreRows";
import { usePaged } from "@/components/ui/usePaged";
import type { AttendanceReport, AttendanceRow } from "./attendance";

/** The month's rows, a page at a time (by name): a company of thousands opens with the first page, the rest on scroll. */
export function AttendanceReportTable({ month, shift, rows, nextCursor }: { month: string; shift: boolean; rows: AttendanceRow[]; nextCursor: string | null }) {
  const tx = useT();
  const intlTag = INTL_TAG[useLocale()];
  const list = usePaged<AttendanceRow>({
    initial: { items: rows, nextCursor },
    fetchPage: async (cursor) => {
      const r = await api<AttendanceReport>(`employee/attendance/report?month=${month}&cursor=${encodeURIComponent(cursor)}`);
      return { items: r.employees, nextCursor: r.nextCursor ?? null };
    },
    keyOf: (e) => e.userId,
    resetKey: rows,
  });
  return (
    <>
      <div className="bg-surface shadow-card overflow-x-auto rounded-xl">
        {/* Below 1024px the department goes under the name and the number headings wrap, so every column fits a tablet. */}
        <table className={cx(table, tableScroll, "max-lg:[&_th]:!whitespace-normal")}>
          <thead>
            <tr>
              <th>{tx("admin.attendancePage.nhan_vien")}</th>
              <th className="max-lg:hidden">{tx("admin.attendancePage.phong_ban")}</th>
              <th className="text-right!">{tx("admin.attendancePage.ngay_cong")}</th>
              <th className="text-right!">{tx("admin.attendancePage.gio_lam")}</th>
              <th className="text-right!">{tx("admin.attendancePage.quen_cham_ra")}</th>
              {shift ? <th className="text-right!">{tx("admin.people.di_muon_ngay")}</th> : null}
              <th className="text-right!">{tx("admin.attendancePage.nghi_phep_ngay")}</th>
            </tr>
          </thead>
          <tbody>
            {list.items.map((e) => (
              <tr key={e.userId}>
                <td>
                  <Link href={`/admin/workspace/attendance/${e.userId}?month=${month}`} className="text-ink block font-medium no-underline hover:underline">
                    {e.displayName}
                  </Link>
                  <span className="text-ink-2 font-mono text-xs">{e.code}</span>
                  {e.department ? <span className="text-ink-2 block text-xs lg:hidden">{e.department}</span> : null}
                </td>
                <td className="max-lg:hidden">{e.department ?? <span className="text-ink-2">—</span>}</td>
                <td className="text-right tabular-nums">{e.days}</td>
                <td className="text-right tabular-nums">{e.hours.toLocaleString(intlTag, { maximumFractionDigits: 1 })}</td>
                <td className={cx("text-right tabular-nums", e.open ? "text-warn" : "text-ink-2")}>{e.open}</td>
                {shift ? <td className={cx("text-right tabular-nums", e.lateDays ? "text-warn" : "text-ink-2")}>{e.lateDays}</td> : null}
                <td className="text-right tabular-nums">{e.leaveDays}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <MoreRows hasMore={list.hasMore} state={list.state} onMore={list.loadMore} />
    </>
  );
}
