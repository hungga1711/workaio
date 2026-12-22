"use client";

import { useFormat, useT } from "@/lib/i18n/client";
import { Avatar, useDirectory } from "@/lib/people";
import { cx } from "@/lib/ui";
import { ApprovalIcon, BotIcon, MeIcon, SparkleIcon } from "@/components/app/icons";
import { change, lowerIsBetter, type Measure, type ProcessStep, type ProcessTemplate, type Verdict, type Who } from "./model";

/** Who does a step, as a tinted tile: AI violet, a person with AI blue, a person grey, an approval orange. */
export const WHO_TONE: Record<Who, string> = {
  ai: "bg-violet-wash text-violet-text",
  together: "bg-accent-wash text-accent-text",
  person: "bg-selected text-ink-soft",
  approval: "bg-warn-wash text-warn",
};
export const WHO_ICON: Record<Who, React.ReactNode> = { ai: <BotIcon />, together: <SparkleIcon />, person: <MeIcon />, approval: <ApprovalIcon /> };

export function WhoBadge({ who, className }: { who: Who; className?: string }) {
  const t = useT();
  return (
    <span className={cx("inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-xs font-medium [&_svg]:size-3.5", WHO_TONE[who], className)}>
      {WHO_ICON[who]}
      {t(`processes.who.${who}`)}
    </span>
  );
}

/** A process's steps as a strip of small tiles, one per step, coloured by who does it. */
export function WhoStrip({ steps, label }: { steps: Pick<ProcessStep, "who" | "title">[]; label: string }) {
  const t = useT();
  return (
    <ol aria-label={label} className="m-0 flex list-none flex-wrap items-center gap-1 p-0">
      {steps.map((s, i) => (
        <li key={i} title={`${s.title} · ${t(`processes.who.${s.who}`)}`} className={cx("grid size-6 place-items-center rounded-md [&_svg]:size-3.5", WHO_TONE[s.who])}>
          {WHO_ICON[s.who]}
          <span className="sr-only">
            {s.title} · {t(`processes.who.${s.who}`)}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** One step in a list: its number, title, who does it and (a person's step) who that is. */
export function StepRow({ step, index }: { step: ProcessStep; index: number }) {
  const dir = useDirectory();
  return (
    <li className="flex min-h-12 items-center gap-3 py-2">
      <span className="text-ink-2 w-5 shrink-0 text-right text-xs tabular-nums">{index + 1}</span>
      <span className="min-w-0 flex-1">
        <span className="text-ink block text-sm">{step.title}</span>
        {step.note ? <span className="text-ink-2 block text-xs">{step.note}</span> : null}
      </span>
      {step.personId ? (
        <span className="text-ink-2 hidden items-center gap-1.5 text-xs sm:inline-flex">
          <Avatar id={step.personId} size="xs" />
          {dir.short(step.personId)}
        </span>
      ) : null}
      <WhoBadge who={step.who} />
    </li>
  );
}

export const VERDICT_TONE: Record<Verdict, string> = {
  better: "bg-ok-wash text-ok",
  worse: "bg-block-wash text-block",
  same: "bg-selected text-ink-soft",
  early: "bg-hover text-ink-2",
  not_live: "bg-hover text-ink-2",
};

export function VerdictChip({ verdict }: { verdict: Verdict }) {
  const t = useT();
  return <span className={cx("inline-flex h-6 shrink-0 items-center rounded-full px-2 text-xs font-medium", VERDICT_TONE[verdict])}>{t(`processes.verdict.${verdict}`)}</span>;
}

/** How a figure reads: days, a share, tokens, a count per task. */
export function useFigure() {
  const f = useFormat();
  const t = useT();
  return (key: keyof Measure, v: number | null | undefined): string => {
    if (v == null) return "–";
    if (key === "cycleDays" || key === "workDays") return t("processes.daysValue", { n: f.number(v, 1) });
    if (key === "onTimeRate" || key === "reopenRate" || key === "aiShare") return f.percent(v);
    if (key === "tokensPerTask") return f.number(v, 0);
    return f.number(v, key === "sentBackPerTask" ? 2 : 0);
  };
}

/** A figure before → after, with the change, green when it went the right way. */
export function Delta({ k, before, after, compact }: { k: keyof Measure; before: Measure; after: Measure | null; compact?: boolean }) {
  const t = useT();
  const f = useFormat();
  const fig = useFigure();
  const b = before[k];
  const a = after ? after[k] : null;
  const rate = k === "onTimeRate" || k === "reopenRate" || k === "aiShare";
  // Shares move in points (62% → 81% is +19 pts); amounts by how much they changed.
  const diff = after && a != null && b != null ? (rate ? a - b : change(b, a)) : null;
  const good = diff == null || Math.abs(diff) < 0.005 ? null : lowerIsBetter.has(k) ? diff < 0 : diff > 0;
  return (
    <div className={cx("grid min-w-0 gap-0.5", compact ? "" : "bg-surface shadow-card rounded-xl px-4 py-3")}>
      <span className="text-ink-2 truncate text-xs">{t(`processes.measure.${k}`)}</span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        {after ? (
          <>
            <span className="text-ink-2 text-sm tabular-nums line-through decoration-1">{fig(k, b)}</span>
            <span className="text-ink text-lg font-semibold tabular-nums">{fig(k, a)}</span>
          </>
        ) : (
          <span className="text-ink text-lg font-semibold tabular-nums">{fig(k, b)}</span>
        )}
        {diff != null && good != null ? (
          <span className={cx("text-xs font-medium tabular-nums", good ? "text-ok" : "text-block")}>
            {diff > 0 ? "+" : "−"}
            {rate ? t("processes.points", { n: f.number(Math.abs(diff) * 100, 0) }) : f.percent(Math.abs(diff))}
          </span>
        ) : null}
      </span>
    </div>
  );
}

/**
 * One headline figure as a picture: the value now, how much it moved, and two bars (before, now) on one scale, so
 * the change reads at a glance instead of from struck-through numbers. Before the new way starts: the value alone.
 */
export function Compare({ k, before, after }: { k: keyof Measure; before: Measure; after: Measure | null }) {
  const t = useT();
  const f = useFormat();
  const fig = useFigure();
  const b = before[k];
  const a = after ? after[k] : null;
  const rate = k === "onTimeRate" || k === "reopenRate" || k === "aiShare";
  const diff = after && a != null && b != null ? (rate ? a - b : change(b, a)) : null;
  const good = diff == null || Math.abs(diff) < 0.005 ? null : lowerIsBetter.has(k) ? diff < 0 : diff > 0;
  const top = rate ? 1 : Math.max(b ?? 0, a ?? 0) || 1;
  const bar = (v: number | null | undefined, tone: string, label: string) => (
    <span className="grid grid-cols-[3rem_1fr_3.5rem] items-center gap-2 text-xs">
      <span className="text-ink-2">{label}</span>
      <span className="bg-progress-track h-1.5 overflow-hidden rounded-full">
        <span className={cx("block h-full rounded-full", tone)} style={{ width: `${Math.max(2, ((v ?? 0) / top) * 100)}%` }} />
      </span>
      <span className="text-ink-2 text-right tabular-nums">{fig(k, v)}</span>
    </span>
  );
  return (
    <div className="bg-surface shadow-card grid min-w-0 content-start gap-2 rounded-xl px-4 py-3.5">
      <span className="flex items-center justify-between gap-2">
        <span className="text-ink-2 truncate text-xs">{t(`processes.measure.${k}`)}</span>
        {diff != null && good != null ? (
          <span className={cx("rounded-full px-1.5 text-xs font-medium tabular-nums leading-5", good ? "bg-ok-wash text-ok" : "bg-block-wash text-block")}>
            {diff > 0 ? "+" : "−"}
            {rate ? t("processes.points", { n: f.number(Math.abs(diff) * 100, 0) }) : f.percent(Math.abs(diff))}
          </span>
        ) : null}
      </span>
      <span className="font-display text-ink text-2xl font-semibold tabular-nums tracking-[-0.02em]">{fig(k, after ? a : b)}</span>
      {after ? (
        <span className="grid gap-1">
          {bar(b, "bg-ink-2/35", t("processes.before"))}
          {bar(a, "bg-accent", t("processes.now"))}
        </span>
      ) : null}
    </div>
  );
}

/**
 * A department template in the reader's language: its name, description and steps read from the catalogs
 * (processes.tpl.<key>), the server's English where a text is missing (a template newer than the catalogs).
 */
export function useLocalTemplate() {
  const t = useT();
  const tx = (path: string, fallback: string) => {
    const v = t(path as never);
    return v === path ? fallback : v;
  };
  return (tpl: ProcessTemplate): ProcessTemplate => {
    const base = `processes.tpl.${tpl.key}`;
    const step = (side: "before" | "after") => (s: ProcessStep) => ({
      ...s,
      title: tx(`${base}.${side}.${s.key}`, s.title),
      ...(s.note ? { note: tx(`${base}.notes.${s.key}`, s.note) } : {}),
    });
    return {
      ...tpl,
      name: tx(`${base}.name`, tpl.name),
      description: tx(`${base}.description`, tpl.description),
      before: tpl.before.map(step("before")),
      after: tpl.after.map(step("after")),
    };
  };
}
