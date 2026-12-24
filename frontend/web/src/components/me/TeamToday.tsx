"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { useFormat, useT } from "@/lib/i18n/client";
import { Avatar } from "@/lib/people";
import { cx } from "@/lib/ui";
import { UsersIcon } from "@/components/app/icons";
import { LoadFailed } from "@/components/ui/LoadFailed";
import { appendPage, stateOf, TEAM_FIRST_PAGE, TEAM_ORDER, TEAM_PAGE, teamPath, type TeamState, type TeamTodayData, type TeamTodayMember } from "./teamPages";

export type { TeamTodayData, TeamTodayMember } from "./teamPages";

/** Rows shown before "Show all": a company list is long, the worst come first. */
const ROWS = 12;
const TONE: Record<TeamState, string> = {
  in: "bg-ok-wash text-ok",
  late: "bg-warn-wash text-warn",
  left: "bg-ink/[0.06] text-ink-soft",
  leave: "bg-accent-wash text-accent-text",
  missed: "bg-block-wash text-block",
  notIn: "bg-ink/[0.06] text-ink-2",
  off: "bg-ink/[0.04] text-ink-2",
};

/**
 * Team today (Chấm công, for managers and HR): who is in, late, on leave, who missed yesterday's check-out and who is
 * not in yet, worst first. HR sees the company and can narrow it to one department.
 */
export function TeamToday({ initial }: { initial: TeamTodayData }) {
  const t = useT();
  const { time } = useFormat();
  const [data, setData] = useState(initial);
  const [dept, setDept] = useState("");
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  const [more, setMore] = useState<"idle" | "loading" | "failed">("idle");
  // Answers to a department that is no longer the chosen one are dropped.
  const asked = useRef(0);
  const st = (m: TeamTodayMember) => stateOf(m, data.workingDay);
  const pick = (id: string) => {
    const mine = ++asked.current;
    setDept(id);
    setFailed(false);
    setMore("idle");
    api<TeamTodayData>(teamPath({ department: id, limit: TEAM_FIRST_PAGE })).then(
      (d) => mine === asked.current && setData(d),
      () => mine === asked.current && setFailed(true),
    );
  };
  const loadMore = useCallback(() => {
    if (!data.nextCursor || more === "loading") return;
    const mine = asked.current;
    setMore("loading");
    api<TeamTodayData>(teamPath({ department: dept, cursor: data.nextCursor, limit: TEAM_PAGE })).then(
      (d) => {
        if (mine !== asked.current) return;
        setData((have) => appendPage(have, d));
        setMore("idle");
      },
      () => mine === asked.current && setMore("failed"),
    );
  }, [data.nextCursor, dept, more]);
  // The open list fetches its next page as its end comes near; the button under it does the same by hand.
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const el = end.current;
    if (!all || !el || !data.nextCursor || more !== "idle" || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && loadMore(), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [all, data.nextCursor, more, loadMore]);
  // The server counts and orders the whole team; a page is only what is on screen so far.
  const counts = TEAM_ORDER.map((s) => ({ s, n: data.counts[s] ?? 0 }));
  const rows = all ? data.members : data.members.slice(0, ROWS);
  return (
    <section id="team" aria-labelledby="team-today-h" className="scroll-mt-20">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="team-today-h" className="m-0 flex items-center gap-2 text-base font-semibold">
          <UsersIcon className="text-ink-2 size-4" />
          {t(data.scope === "company" ? "teamToday.titleCompany" : "teamToday.title")}
        </h2>
        {data.scope === "company" && data.departments.length ? (
          <label className="text-ink-2 flex items-center gap-2 text-sm">
            <span className="sr-only">{t("teamToday.department")}</span>
            <select id="team-today-dept" value={dept} onChange={(e) => pick(e.target.value)} className="border-hairline bg-surface text-ink h-8 rounded-lg border px-2 text-sm">
              <option value="">{t("teamToday.allDepartments")}</option>
              {data.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {!data.workingDay ? <p className="text-ink-2 m-0 mb-3 text-sm">{t("teamToday.dayOff")}</p> : null}
      {failed ? (
        <LoadFailed />
      ) : (
        <>
          <ul className="m-0 mb-3 flex list-none flex-wrap gap-1.5 p-0" aria-label={t("teamToday.summary")}>
            {counts
              .filter((c) => c.n > 0)
              .map((c) => (
                <li key={c.s} className={cx("inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium", TONE[c.s])}>
                  <b className="tabular-nums">{c.n}</b> {t(`teamToday.state.${c.s}`)}
                </li>
              ))}
          </ul>
          {rows.length === 0 ? (
            <p className="text-ink-2 m-0 text-sm">{t("teamToday.empty")}</p>
          ) : (
            <ul className="divide-divider-soft border-hairline bg-surface m-0 list-none divide-y rounded-xl border p-0">
              {rows.map((m) => {
                const s = st(m);
                return (
                  // Rows far off screen are not laid out or painted: a company list stays quick to scroll.
                  <li key={m.userId} className="flex min-w-0 items-center gap-3 px-4 py-2.5 [contain-intrinsic-size:auto_3.25rem] [content-visibility:auto] max-sm:px-3">
                    <Avatar id={m.userId} name={m.displayName} size="sm" />
                    <span className="min-w-0 flex-1">
                      <Link href={`/app/work/people/${m.userId}`} className="text-ink block truncate text-sm font-medium no-underline hover:underline">
                        {m.displayName}
                      </Link>
                      <span className="text-ink-2 block truncate text-xs">{[m.title, m.department].filter(Boolean).join(" · ")}</span>
                    </span>
                    <span className="text-ink-2 shrink-0 text-xs tabular-nums max-sm:hidden">
                      {m.checkIn ? (m.checkOut && !m.missedCheckout ? `${time(m.checkIn)}–${time(m.checkOut)}` : time(m.checkIn)) : null}
                    </span>
                    <span className={cx("inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-md px-2 text-xs font-medium", TONE[s])}>
                      {s === "late" ? t("teamToday.lateBy", { count: m.lateMinutes ?? 0 }) : t(`teamToday.state.${s}`)}
                    </span>
                  </li>
                );
              })}
              {all && data.nextCursor ? <li ref={end} aria-hidden="true" className="h-px border-0" /> : null}
            </ul>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            {data.total > ROWS ? (
              <button type="button" className="text-ink-2 hover:text-ink text-sm font-medium" aria-expanded={all} onClick={() => setAll((x) => !x)}>
                {all ? t("teamToday.showFewer") : t("teamToday.showAll", { count: data.total })}
              </button>
            ) : null}
            {all && data.nextCursor ? (
              <button type="button" className="text-ink-2 hover:text-ink text-sm font-medium" disabled={more === "loading"} onClick={loadMore}>
                {more === "loading" ? t("teamToday.loadingMore") : t("teamToday.showMore", { count: data.total - data.members.length })}
              </button>
            ) : null}
            {more === "failed" ? (
              <span role="status" className="text-block text-sm">
                {t("teamToday.moreFailed")}
              </span>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
