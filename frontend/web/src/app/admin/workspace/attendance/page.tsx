import { INTL_TAG } from "@/lib/i18n/config";
import { getLocale } from "@/lib/i18n/server";
import Link from "next/link";
import { getT } from "@/lib/i18n/server";
import { gw, GatewayError } from "@/lib/gateway";
import { adminLoad, sectionGate } from "@/components/admin/guard";
import { AdminHeader } from "@/components/admin/AdminNav";
import { btn, cx } from "@/lib/ui";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/app/icons";
import { monthLabel, recentMonths, type AttendanceReport } from "@/components/admin/attendance";
import { AttendanceReportTable } from "@/components/admin/AttendanceReportTable";
import { AttendanceSettings } from "@/components/admin/AttendanceSettings";
import { AttendanceCorrections, type CorrectionAnswer, type CorrectionPage } from "@/components/admin/AttendanceCorrections";
import type { EmployeeSettings } from "@/components/admin/people-settings";
import { LoadFailed } from "@/components/ui/LoadFailed";
import { workWeekLabel } from "@/lib/work-week";

/** HR monthly attendance: worked days and hours per person, open check-outs, approved leave; CSV for payroll. */
export default async function AttendancePage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const gate = await sectionGate("/admin/workspace/attendance");
  if (gate) return gate;
  const intlTag = INTL_TAG[await getLocale()];
  const tx = await getT();
  const { month } = await searchParams;
  const months = recentMonths();
  const m = month && months.includes(month) ? month : months[0]!;
  const r = await adminLoad(() =>
    Promise.all([
      gw<AttendanceReport>(`/api/employee/attendance/report?month=${m}`),
      // The shift settings and the correction queue are sections of their own: a failed read shows a retry there and
      // the month's report still renders. A 403 on corrections only means this admin approves none.
      gw<EmployeeSettings>("/api/employee/settings").catch(() => null),
      gw<CorrectionAnswer>("/api/employee/attendance/corrections?role=approver&status=pending").catch((e: unknown) =>
        e instanceof GatewayError && e.status === 403 ? ({ corrections: [], total: 0, nextCursor: null } satisfies CorrectionPage) : null,
      ),
    ]),
  );
  if ("denied" in r) return r.denied;
  const [rep, settings, corr] = r.data;
  // The whole company's, not only the page shown.
  const open = rep.openTotal ?? rep.employees.reduce((n, e) => n + e.open, 0);
  const at = months.indexOf(rep.month);
  const older = months[at + 1];
  const newer = at > 0 ? months[at - 1] : undefined;
  const step = "text-ink-2 hover:text-ink grid h-8 w-8 place-items-center no-underline";
  return (
    <>
      <AdminHeader
        title={tx("admin.attendancePage.bang_cham_cong")}
        sub={tx("admin.attendancePage.ngay_lam_viec_t2t6", { p0: monthLabel(tx, rep.month), p1: rep.workingDays, p2: workWeekLabel(rep.workWeek, intlTag) })}
        actions={
          <>
            {/* Month switch like Phép năm's year switch: the last twelve months, newest on the right. */}
            <nav aria-label={tx("admin.attendancePage.thang")} className="border-hairline bg-surface flex items-center rounded-md border">
              {older ? (
                <Link className={step} href={`?month=${older}`} aria-label={monthLabel(tx, older)}>
                  <ChevronLeftIcon className="size-4" />
                </Link>
              ) : (
                <span className={cx(step, "opacity-40")} aria-hidden="true">
                  <ChevronLeftIcon className="size-4" />
                </span>
              )}
              <span className="px-1 text-sm font-medium tabular-nums">{monthLabel(tx, rep.month)}</span>
              {newer ? (
                <Link className={step} href={`?month=${newer}`} aria-label={monthLabel(tx, newer)}>
                  <ChevronRightIcon className="size-4" />
                </Link>
              ) : (
                <span className={cx(step, "opacity-40")} aria-hidden="true">
                  <ChevronRightIcon className="size-4" />
                </span>
              )}
            </nav>
            <a className={btn} href={`/admin/workspace/attendance/export?month=${rep.month}`} download>
              {tx("admin.attendancePage.xuat_csv")}
            </a>
          </>
        }
      />
      {open ? <p className="text-warn -mt-2 mb-4 text-sm">{tx("admin.attendancePage.ngay_quen_cham_cong", { p0: open })}</p> : null}
      {settings ? <AttendanceSettings settings={settings} /> : <LoadFailed what={tx("admin.people.ca_lam")} className="mb-6" />}
      {corr ? (
        <AttendanceCorrections corrections={corr.corrections} total={corr.total ?? corr.corrections.length} nextCursor={corr.nextCursor ?? null} />
      ) : (
        <LoadFailed what={tx("admin.people.yeu_cau_sua")} className="mb-6" />
      )}
      {rep.employees.length === 0 ? (
        <p className="text-ink-2">{tx("admin.attendancePage.chua_co_nhan_vien")}</p>
      ) : (
        <AttendanceReportTable month={rep.month} shift={!!rep.shift} rows={rep.employees} nextCursor={rep.nextCursor ?? null} />
      )}
    </>
  );
}
