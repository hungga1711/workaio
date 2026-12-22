"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client";
import { useFormat, useT } from "@/lib/i18n/client";
import { btn, btnPrimary, btnSm, cx } from "@/lib/ui";
import { Modal } from "@/components/ui/Modal";
import { ArrowRightIcon, BotIcon, CheckIcon, ClockIcon, PlusIcon } from "@/components/app/icons";
import { KpiStrip } from "@/components/ui/KpiStrip";
import { Delta, useLocalTemplate, VerdictChip, WhoBadge, WhoStrip } from "./bits";
import { aiPart, change, departmentFor, type Process, type ProcessTemplate } from "./model";

export interface Department {
  id: string;
  name: string;
}

/**
 * AI › Processes: the company's recurring work, redesigned with AI. Each card is one job: how it was done, how it is
 * done now (each step's who as a coloured tile), since when, and what it changed (time to done, on time, done with AI).
 * "New process" starts from a department's template (the work before and a redesign) or from nothing.
 */
export function ProcessesView({
  processes,
  templates,
  departments,
  canCreate,
}: {
  processes: Process[];
  templates: ProcessTemplate[];
  departments: Department[];
  canCreate: boolean;
}) {
  const t = useT();
  const [picking, setPicking] = useState(false);
  const deptName = (id: string | null) => (id ? (departments.find((d) => d.id === id)?.name ?? t("processes.noDepartment")) : t("processes.noDepartment"));
  const f = useFormat();
  const live = processes.filter((p) => p.liveAt);
  const better = live.filter((p) => p.results.verdict === "better").length;
  // Across the processes that have a before and an after: the average change in time to done, and how much of the
  // work AI does now.
  const mean = (xs: (number | null)[]) => {
    const ok = xs.filter((x): x is number => x != null);
    return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null;
  };
  const faster = mean(live.map((p) => change(p.results.before.cycleDays, p.results.after?.cycleDays)));
  const aiNow = mean(live.map((p) => (p.results.after ?? p.results.before).aiShare));
  // Templates not used yet: the next jobs to redesign, under the company's own.
  const used = new Set(processes.map((p) => p.template).filter(Boolean));
  const unused = templates.filter((tpl) => !used.has(tpl.key));

  return (
    <div className="grid gap-6">
      <section className="bg-surface shadow-card grid gap-4 rounded-xl px-5 py-5 md:grid-cols-[1fr_auto] md:items-center">
        <div className="grid max-w-3xl gap-1.5">
          <h2 className="text-ink m-0 text-base font-semibold">{t("processes.leadTitle")}</h2>
          <p className="text-ink-2 m-0 text-sm">{t("processes.lead")}</p>
          <ol className="text-ink-soft m-0 mt-1 flex list-none flex-wrap gap-x-5 gap-y-1 p-0 text-sm">
            <li>
              <span className="text-ink font-medium">1.</span> {t("processes.loop.design")}
            </li>
            <li>
              <span className="text-ink font-medium">2.</span> {t("processes.loop.assign")}
            </li>
            <li>
              <span className="text-ink font-medium">3.</span> {t("processes.loop.measure")}
            </li>
          </ol>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {canCreate ? (
            <button type="button" className={btnPrimary} onClick={() => setPicking(true)}>
              <PlusIcon aria-hidden="true" />
              {t("processes.new")}
            </button>
          ) : null}
        </div>
      </section>

      {processes.length === 0 ? (
        <section className="grid gap-3">
          <h2 className="text-ink m-0 text-sm font-semibold">{t("processes.startWith")}</h2>
          <TemplateGrid templates={templates} departments={departments} />
        </section>
      ) : (
        <>
          <KpiStrip
            label={t("processes.kpi.label")}
            keepZeros
            items={[
              { label: t("processes.kpi.live"), value: live.length, unit: t("processes.kpi.of", { total: processes.length }), icon: <CheckIcon />, hue: "blue" },
              { label: t("processes.kpi.better"), value: better, icon: <CheckIcon />, hue: "green" },
              {
                label: t("processes.kpi.faster"),
                value: faster == null ? null : f.percent(Math.abs(faster)),
                unit: faster == null ? undefined : faster <= 0 ? t("processes.kpi.quicker") : t("processes.kpi.slower"),
                icon: <ClockIcon />,
                hue: "orange",
              },
              { label: t("processes.kpi.ai"), value: aiNow == null ? null : f.percent(aiNow), icon: <BotIcon />, hue: "violet" },
            ]}
          />
          <section className="grid gap-3">
            <h2 className="text-ink m-0 text-sm font-semibold">{t("processes.yours", { count: processes.length })}</h2>
            <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2 2xl:grid-cols-3">
              {processes.map((p) => (
                <li key={p.id}>
                  <ProcessCard p={p} dept={deptName(p.departmentId)} />
                </li>
              ))}
            </ul>
          </section>
          {canCreate && unused.length ? (
            <section className="grid gap-3">
              <h2 className="text-ink m-0 text-sm font-semibold">{t("processes.more")}</h2>
              <TemplateGrid templates={unused} departments={departments} />
            </section>
          ) : null}
        </>
      )}

      {picking ? (
        <Modal title={t("processes.new")} onClose={() => setPicking(false)} wide>
          <div className="max-h-[70dvh] overflow-auto p-5">
            <TemplateGrid templates={templates} departments={departments} />
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

function ProcessCard({ p, dept }: { p: Process; dept: string }) {
  const t = useT();
  const f = useFormat();
  const r = p.results;
  return (
    <Link
      href={`/app/ai/processes/${p.id}`}
      className="bg-surface shadow-card hover:shadow-lift grid h-full gap-3 rounded-xl px-4 py-4 no-underline transition-[box-shadow,transform] duration-200 motion-safe:hover:-translate-y-px"
    >
      <span className="flex min-w-0 items-start gap-3">
        <span className="min-w-0 flex-1">
          <span className="text-ink-2 block truncate text-[11px] font-medium uppercase tracking-[0.08em]">{dept}</span>
          <span className="text-ink block truncate text-[15px] font-semibold">{p.name}</span>
          <span className="text-ink-2 block text-xs">
            {p.liveAt ? t("processes.liveSince", { date: f.shortDate(p.liveAt) }) : t("processes.designing")} · {t("processes.aiPart", { pct: f.percent(aiPart(p.steps)) })}
          </span>
        </span>
        <VerdictChip verdict={r.verdict} />
      </span>
      <span className="grid gap-1.5">
        {p.beforeSteps?.length ? (
          <span className="flex items-center gap-2">
            <span className="text-ink-2 w-12 shrink-0 text-xs">{t("processes.before")}</span>
            <WhoStrip steps={p.beforeSteps} label={t("processes.before")} />
          </span>
        ) : null}
        <span className="flex items-center gap-2">
          <span className="text-ink-2 w-12 shrink-0 text-xs">{t("processes.now")}</span>
          <WhoStrip steps={p.steps} label={t("processes.now")} />
        </span>
      </span>
      <span className="grid grid-cols-3 gap-3">
        <Delta compact k="cycleDays" before={r.before} after={r.after} />
        <Delta compact k="onTimeRate" before={r.before} after={r.after} />
        <Delta compact k="aiShare" before={r.before} after={r.after} />
      </span>
      <span className="text-ink-2 text-xs">
        {r.after ? t("processes.sample", { before: r.before.done, after: r.after.done, days: r.days }) : t("processes.sampleNow", { count: r.before.done, days: r.days })}
      </span>
    </Link>
  );
}

/** Department templates: the work as it is usually done, and the redesign, side by side; one click makes it. */
function TemplateGrid({ templates: raw, departments }: { templates: ProcessTemplate[]; departments: Department[] }) {
  const t = useT();
  const local = useLocalTemplate();
  // Shown, and created, in the reader's language.
  const templates = raw.map(local);
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const create = async (tpl: ProcessTemplate | null) => {
    setBusy(tpl?.key ?? "blank");
    setError(false);
    try {
      const workflows = tpl ? await api<{ workflows: { id: string; template: string | null }[] }>("work/workflows").catch(() => ({ workflows: [] })) : { workflows: [] };
      const dept = tpl ? departmentFor(tpl.department, departments) : undefined;
      const p = await api<Process>("work/processes", {
        method: "POST",
        body: tpl
          ? {
              name: tpl.name,
              description: tpl.description,
              steps: tpl.after,
              beforeSteps: tpl.before,
              match: { words: tpl.words, labels: [], projectIds: [] },
              workflowId: workflows.workflows.find((w) => w.template === tpl.workflow)?.id ?? null,
              departmentId: dept?.id ?? null,
              template: tpl.key,
            }
          : { name: t("processes.blankName"), steps: [{ title: t("processes.blankStep"), who: "person" }] },
      });
      router.push(`/app/ai/processes/${p.id}${tpl ? "" : "?edit=1"}`);
    } catch {
      setError(true);
      setBusy(null);
    }
  };
  return (
    <div className="grid gap-3">
      {error ? <p className="text-block m-0 text-sm">{t("processes.createFailed")}</p> : null}
      <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2 2xl:grid-cols-3">
        {templates.map((tpl) => (
          <li key={tpl.key} className="bg-surface shadow-card ring-hairline grid gap-2.5 rounded-xl px-4 py-3.5 ring-1">
            <span className="text-ink-2 text-xs font-medium uppercase tracking-[0.08em]">{t(`processes.dept.${tpl.department as "support"}`)}</span>
            <span className="text-ink text-sm font-semibold">{tpl.name}</span>
            <span className="text-ink-2 text-xs">{tpl.description}</span>
            <span className="flex items-center gap-2">
              <span className="text-ink-2 w-12 shrink-0 text-xs">{t("processes.before")}</span>
              <WhoStrip steps={tpl.before} label={t("processes.before")} />
            </span>
            <span className="flex items-center gap-2">
              <span className="text-ink-2 w-12 shrink-0 text-xs">{t("processes.after")}</span>
              <WhoStrip steps={tpl.after} label={t("processes.after")} />
            </span>
            <button type="button" className={cx(btn, btnSm, "w-fit")} disabled={!!busy} onClick={() => void create(tpl)}>
              {busy === tpl.key ? t("processes.creating") : t("processes.useTemplate")}
              <ArrowRightIcon aria-hidden="true" />
            </button>
          </li>
        ))}
        <li className="ring-hairline grid content-center justify-items-start gap-2 rounded-xl border border-dashed px-4 py-3.5">
          <span className="text-ink text-sm font-semibold">{t("processes.blank")}</span>
          <span className="text-ink-2 text-xs">{t("processes.blankHint")}</span>
          <span className="flex flex-wrap gap-1.5">
            {(["ai", "together", "person", "approval"] as const).map((w) => (
              <WhoBadge key={w} who={w} />
            ))}
          </span>
          <button type="button" className={cx(btn, btnSm)} disabled={!!busy} onClick={() => void create(null)}>
            {busy === "blank" ? t("processes.creating") : t("processes.startBlank")}
          </button>
        </li>
      </ul>
    </div>
  );
}
