"use client";

import { useState } from "react";
import { featureLabel, topicLabel } from "@/lib/ai-labels";
import { usd } from "@/lib/ai-spend";
import { INTL_TAG } from "@/lib/i18n/config";
import { useFormat, useT } from "@/lib/i18n/client";
import { ListIcon } from "@/components/app/icons";
import { panel, PanelHead } from "./progressUi";
import { Segmented } from "@/components/ui/Segmented";
import type { AiOversight } from "./AiOversightView";
import { MIN_COMPARE_SAMPLE } from "@/lib/metrics";

/*
 * Công việc › AI, the boss's second question: does the AI the company pays for go with getting work done?
 * AI use (ai module oversight) next to outcomes (work module followup/outcomes) for the same people: frequent AI
 * users against the rest, and what AI was used for. Tasks with AI against tasks without it is AI › Processes' job,
 * measured per process, so it is not repeated here.
 */

export interface TaskGroup {
  done: number;
  dated: number;
  onTime: number;
  cycleDays: number | null;
}
export interface Outcomes {
  days: number;
  people: { userId: string; done: number; dated: number; onTime: number; cycleDays: number | null; open: number; overdue: number }[];
  weekly: { week: string; done: number; dated: number; onTime: number; aiDone?: number }[];
  /** Tasks finished in the window with the company AI's help (before they were done) and without. */
  withAi?: { assisted: TaskGroup; other: TaskGroup };
}
export type Outcome = Outcomes["people"][number];

/** Uses per week from which someone counts as a frequent AI user in the comparison. */
const HEAVY_PER_WEEK = 3;
const uses = (p: { prompts: number; inApp: { calls: number } }) => p.prompts + p.inApp.calls;
/** A share as "75%", or null when there is nothing to divide (shown as "chưa có", never "0%" or a dash). */
export const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : null);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
/** Sums a group's outcomes: tasks done per person, on-time share of dated tasks, median days to finish. */
export function sumUp(all: (Outcome | undefined)[]) {
  // People with no outcome row are outside the work module's answer (not "did nothing"): leave them out.
  const list = all.filter((o): o is Outcome => !!o);
  const done = list.reduce((n, o) => n + (o?.done ?? 0), 0);
  const dated = list.reduce((n, o) => n + (o?.dated ?? 0), 0);
  const onTime = list.reduce((n, o) => n + (o?.onTime ?? 0), 0);
  const cycle = median(list.flatMap((o) => (o?.cycleDays == null ? [] : [o.cycleDays])));
  return { people: list.length, done, dated, onTime, perPerson: list.length ? done / list.length : 0, cycle };
}
/** Frequent AI users (3+ uses a week) against everyone else: tasks done per person, on time, days to finish. */
export function HeavyLight({ data, work }: { data: AiOversight; work: Map<string, Outcome> }) {
  const t = useT();
  const heavyAt = Math.ceil((HEAVY_PER_WEEK * data.days) / 7);
  const heavy = data.people.filter((p) => uses(p) >= heavyAt);
  const light = data.people.filter((p) => uses(p) < heavyAt);
  const groups = [
    { key: "heavy", label: t("aiw.o.groupHeavy"), ...sumUp(heavy.map((p) => work.get(p.userId))) },
    { key: "light", label: t("aiw.o.groupLight"), ...sumUp(light.map((p) => work.get(p.userId))) },
  ];
  const rows: { label: string; value: (g: (typeof groups)[number]) => string }[] = [
    { label: t("aiw.o.donePer"), value: (g) => (g.people ? g.perPerson.toFixed(1) : t("ui.noData")) },
    { label: t("aiw.o.onTime"), value: (g) => (g.done >= MIN_COMPARE_SAMPLE ? (pct(g.onTime, g.dated) ?? t("ui.noData")) : t("ui.noData")) },
    { label: t("aiw.o.cycle"), value: (g) => (g.done < MIN_COMPARE_SAMPLE || g.cycle == null || g.cycle === 0 ? t("ui.noData") : g.cycle.toFixed(1)) },
  ];
  if (!heavy.length || !light.length) return <p className="text-ink-2 m-0 text-sm">{t("aiw.o.effectEmpty")}</p>;
  return (
    <table className="w-full max-w-xl border-collapse text-left text-sm">
      <thead>
        <tr className="border-hairline border-b text-xs">
          <th className="py-2 pr-2 font-medium">
            <span className="sr-only">{t("aiw.o.effect")}</span>
          </th>
          {groups.map((g) => (
            <th key={g.key} className="px-2 py-2 text-right font-medium">
              <span className="text-ink block">{g.label}</span>
              <span className="text-ink-2 block font-normal tabular-nums">{t("aiw.o.groupPeople", { count: g.people })}</span>
              <span className="text-ink-2 block font-normal tabular-nums">{t("aiw.o.tasksDone", { count: g.done })}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label} className="border-hairline border-b last:border-0">
            <th scope="row" className="text-ink-2 py-2.5 pr-2 font-normal">
              {r.label}
            </th>
            {groups.map((g) => (
              <td key={g.key} className="px-2 py-2.5 text-right text-base font-semibold tabular-nums">
                {r.value(g)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * What AI is used for, in one card: the company AI's features inside workspace (and on what work), or the topics
 * people ask outside tools about; a switch picks which, starting with whichever has data.
 */
export function UsedFor({
  features,
  subjects = [],
  topics,
  custom,
}: {
  features: AiOversight["features"];
  subjects?: AiOversight["subjects"];
  topics: [string, number][];
  custom?: Record<string, string>;
}) {
  const t = useT();
  const { locale } = useFormat();
  const number = (n: number) => n.toLocaleString(INTL_TAG[locale]);
  const shown = features.filter((f) => f.calls > 0).slice(0, 5);
  const [view, setView] = useState<"company" | "outside">(shown.length || !topics.length ? "company" : "outside");
  const rows =
    view === "company"
      ? shown.map((f) => ({
          key: f.feature,
          label: featureLabel(t, f.feature),
          value: f.calls,
          title: [t("aiw.o.featurePeople", { count: f.people }), t("aiw.o.tokens", { value: number(f.tokens) }), f.cost ? usd(f.cost, locale) : null].filter(Boolean).join(" · "),
        }))
      : topics.slice(0, 5).map(([k, v]) => ({ key: k, label: topicLabel(t, k, custom), value: v, title: undefined }));
  const max = Math.max(1, ...rows.map((r) => r.value));
  const title = view === "company" ? t("aiw.o.featuresTitle") : t("aiw.o.whatFor");
  return (
    <section aria-labelledby="ai-used-h" className={panel}>
      <PanelHead id="ai-used-h" hue="violet" icon={<ListIcon />} title={t("aiw.o.usedFor")}>
        <Segmented
          size="sm"
          label={t("aiw.o.usedFor")}
          value={view}
          onChange={setView}
          options={[
            { value: "company", label: t("aiw.o.segCompany") },
            { value: "outside", label: t("aiw.o.segOutside") },
          ]}
        />
      </PanelHead>
      <section aria-label={title} className="grid gap-2.5">
        {rows.length === 0 ? (
          <p className="text-ink-2 m-0 text-sm">{view === "company" ? t("aiw.o.featuresEmpty") : t("aiw.o.noData")}</p>
        ) : (
          rows.map((r) => (
            <div key={r.key} className="grid grid-cols-[9.5rem_minmax(0,1fr)_2rem] items-center gap-3 text-sm max-sm:grid-cols-[7.5rem_minmax(0,1fr)_2rem]" title={r.title}>
              <span className="min-w-0 leading-snug">{r.label}</span>
              <span className="bg-hover block h-1.5 overflow-hidden rounded-full">
                <span className="bg-accent block h-full rounded-full" style={{ width: `${(r.value / max) * 100}%` }} />
              </span>
              <span className="text-ink-2 text-right text-xs tabular-nums">{r.value}</span>
            </div>
          ))
        )}
        {view === "company" && subjects.length ? (
          <ul className="border-hairline m-0 mt-1 flex list-none flex-wrap items-center gap-1.5 border-t p-0 pt-3 text-xs">
            <li className="text-ink-2 mr-1">{t("aiw.o.subjectsTitle")}</li>
            {subjects.filter(isSubject).map((x) => (
              <li key={x.type} className="bg-hover rounded-sm px-1.5 py-0.5" title={t("aiw.o.calls", { count: x.calls })}>
                {t(`aiw.o.subject.${x.type}`)} <span className="tabular-nums">{x.items}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </section>
  );
}

const SUBJECTS = ["task", "document", "meeting", "message", "channel"] as const;
const isSubject = (x: { type: string }): x is { type: (typeof SUBJECTS)[number]; calls: number; items: number } => (SUBJECTS as readonly string[]).includes(x.type);
