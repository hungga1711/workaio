"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client";
import { useFormat, useT } from "@/lib/i18n/client";
import { Avatar, useDirectory } from "@/lib/people";
import { btn, btnGhost, btnPrimary, btnSm, cx, input } from "@/lib/ui";
import { ArrowDownIcon, ArrowUpIcon, BotIcon, PlusIcon, TrashIcon } from "@/components/app/icons";
import { useToast } from "@/components/ui/Toast";
import { Compare, VerdictChip, WHO_ICON, WHO_TONE, WhoStrip, useFigure } from "./bits";
import { InfoTip } from "@/components/ui/InfoTip";
import { WHO, type Process, type ProcessStep } from "./model";
import type { Department } from "./ProcessesView";

interface Option {
  id: string;
  name: string;
}

/**
 * One process: who does each step now and how it was done before (side by side), which tasks are this work and the
 * workflow that runs its AI part, and what the new way changed: the same figures for the weeks before and since,
 * each person's, and the latest tasks. Its owner (or an AI manager) edits it and starts the new way.
 */
export function ProcessDetail({
  initial,
  departments,
  workflows,
  projects,
  startEditing,
}: {
  initial: Process;
  departments: Department[];
  workflows: Option[];
  projects: Option[];
  startEditing: boolean;
}) {
  const t = useT();
  const f = useFormat();
  const router = useRouter();
  const toast = useToast();
  const [p, setP] = useState(initial);
  const [editing, setEditing] = useState(startEditing && initial.canEdit);
  const [busy, setBusy] = useState(false);
  const r = p.results;
  const dept = departments.find((d) => d.id === p.departmentId)?.name;
  const wf = workflows.find((w) => w.id === p.workflowId);
  const dir = useDirectory();

  const goLive = async (live: boolean) => {
    // Going live again starts a new "after" from today: the period measured so far is set aside, so say so first.
    if (!live && !window.confirm(t("processes.stopConfirm"))) return;
    setBusy(true);
    try {
      setP(await api<Process>(`work/processes/${p.id}/live`, { method: "POST", body: { live } }));
      toast({ message: live ? t("processes.wentLive") : t("processes.paused") });
    } catch {
      toast({ message: t("processes.saveFailed") });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm(t("processes.removeConfirm", { name: p.name }))) return;
    try {
      await api(`work/processes/${p.id}`, { method: "DELETE" });
      router.push("/app/ai/processes");
    } catch {
      toast({ message: t("processes.saveFailed") });
    }
  };

  if (editing)
    return (
      <Editor
        p={p}
        departments={departments}
        workflows={workflows}
        projects={projects}
        onCancel={() => setEditing(false)}
        onSaved={(x) => {
          setP(x);
          setEditing(false);
          router.replace(`/app/ai/processes/${x.id}`);
        }}
      />
    );

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <Link href="/app/ai/processes" className="text-ink-2 hover:text-ink text-xs">
            ← {t("processes.all")}
          </Link>
          <h2 className="font-display text-ink m-0 mt-1 flex items-center gap-2 text-xl font-semibold tracking-[-0.02em]">
            {p.name}
            {p.description ? <InfoTip text={p.description} /> : null}
          </h2>
          {/* One line: department, since when, and the verdict (what it means and the sample behind the ⓘ). */}
          <p className="text-ink-2 m-0 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            {[dept, p.liveAt ? t("processes.liveSince", { date: f.shortDate(p.liveAt) }) : t("processes.designing")].filter(Boolean).join(" · ")}
            <VerdictChip verdict={r.verdict} />
            <InfoTip
              text={`${t(`processes.verdictLead.${r.verdict}`)} ${
                r.after ? t("processes.sample", { before: r.before.done, after: r.after.done, days: r.days }) : t("processes.sampleNow", { count: r.before.done, days: r.days })
              }.`}
            />
          </p>
        </div>
        {p.canEdit ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} onClick={() => setEditing(true)}>
              {t("processes.edit")}
            </button>
            {p.liveAt ? (
              <button type="button" className={btn} disabled={busy} onClick={() => void goLive(false)}>
                {t("processes.stop")}
              </button>
            ) : (
              <button type="button" className={btnPrimary} disabled={busy} onClick={() => void goLive(true)}>
                {t("processes.goLive")}
              </button>
            )}
            <button type="button" className={cx(btnGhost, "text-block")} onClick={() => void remove()} aria-label={t("processes.remove")}>
              <TrashIcon aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>

      {/* What it changed: four figures, nothing else. */}
      <section aria-label={t("processes.changed")} className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Compare k="cycleDays" before={r.before} after={r.after} />
        <Compare k="onTimeRate" before={r.before} after={r.after} />
        <Compare k="aiShare" before={r.before} after={r.after} />
        <Compare k="reopenRate" before={r.before} after={r.after} />
      </section>

      {/* Who does what: the steps now as a row of tiles; before as a strip of icons (titles on hover). */}
      <section aria-labelledby="pr-steps" className="grid gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h3 id="pr-steps" className="text-ink m-0 text-sm font-semibold">
            {t("processes.whoDoesWhat")}
          </h3>
          {p.beforeSteps?.length ? (
            <span className="text-ink-2 flex items-center gap-2 text-xs">
              {t("processes.before")}
              <WhoStrip steps={p.beforeSteps} label={t("processes.before")} />
            </span>
          ) : null}
          {wf ? (
            <Link
              href={`/app/ai/workflows/${wf.id}`}
              title={`${t("processes.workflow")}: ${wf.name}`}
              className="text-ink-2 hover:text-ink ml-auto inline-flex items-center gap-1 text-xs [&_svg]:size-3.5"
            >
              <BotIcon aria-hidden="true" />
              {t("processes.openWorkflow")}
            </Link>
          ) : null}
        </div>
        <ol className="m-0 grid list-none grid-cols-2 gap-2 p-0 md:grid-cols-3 xl:grid-cols-5">
          {p.steps.map((s) => (
            <li key={s.key} className="bg-surface shadow-card grid content-start gap-2 rounded-xl px-3 py-3" title={t(`processes.who.${s.who}`)}>
              <span className="flex items-center justify-between gap-2">
                <span className={cx("grid size-7 place-items-center rounded-lg [&_svg]:size-4", WHO_TONE[s.who])}>{WHO_ICON[s.who]}</span>
                {s.personId ? <Avatar id={s.personId} size="xs" name={dir.name(s.personId)} /> : null}
              </span>
              <span className="text-ink line-clamp-2 text-sm">{s.title}</span>
              <span className="sr-only">{t(`processes.who.${s.who}`)}</span>
            </li>
          ))}
        </ol>
      </section>

      {r.people?.length ? <People people={r.people} /> : null}
      {r.recent?.length ? <Recent recent={r.recent} /> : null}
    </div>
  );
}

/** Each person: avatar, name, and how much of their work in this process is done with AI, as a bar. */
function People({ people }: { people: NonNullable<Process["results"]["people"]> }) {
  const t = useT();
  const dir = useDirectory();
  const fig = useFigure();
  return (
    <section aria-labelledby="pr-people" className="grid gap-3">
      <h3 id="pr-people" className="text-ink m-0 text-sm font-semibold">
        {t("processes.people")}
      </h3>
      <ul className="m-0 grid list-none gap-2 p-0 md:grid-cols-2 xl:grid-cols-3">
        {people.map((x) => (
          <li
            key={x.userId}
            className="bg-surface shadow-card flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm"
            title={`${t("processes.measure.done")}: ${fig("done", x.done)} · ${t("processes.measure.cycleDays")}: ${fig("cycleDays", x.cycleDays)}`}
          >
            <Avatar id={x.userId} size="sm" />
            <span className="text-ink min-w-0 flex-1 truncate">{dir.name(x.userId)}</span>
            <span className="bg-progress-track h-1.5 w-20 overflow-hidden rounded-full" aria-hidden="true">
              <span className="bg-accent block h-full rounded-full" style={{ width: `${(x.aiShare ?? 0) * 100}%` }} />
            </span>
            <span className="text-ink-2 w-16 text-right text-xs tabular-nums">
              <BotIcon className="mr-0.5 inline size-3" aria-label={t("processes.measure.aiShare")} />
              {fig("aiShare", x.aiShare)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Recent({ recent }: { recent: NonNullable<Process["results"]["recent"]> }) {
  const t = useT();
  const f = useFormat();
  const dir = useDirectory();
  // The new way's tasks, five at first; everything (the old way's too) on request.
  const after = recent.filter((x) => x.after);
  const first = (after.length ? after : recent).slice(0, 5);
  const [all, setAll] = useState(false);
  const shown = all ? recent : first;
  return (
    <section aria-labelledby="pr-recent" className="grid gap-3">
      <h3 id="pr-recent" className="text-ink m-0 text-sm font-semibold">
        {t("processes.recent")}
      </h3>
      <ul className="divide-divider-soft bg-surface shadow-card m-0 list-none divide-y overflow-hidden rounded-xl p-0">
        {shown.map((x) => (
          <li key={x.id} className={cx("flex min-h-11 items-center gap-3 px-4 py-2 text-sm", x.after ? "" : "bg-panel/60")}>
            {x.assigneeId ? <Avatar id={x.assigneeId} size="xs" name={dir.name(x.assigneeId)} /> : <span className="size-5" />}
            <Link href={`/app/work/tasks/${x.code}`} className="text-ink min-w-0 flex-1 truncate hover:underline">
              {x.title}
            </Link>
            {x.reopened ? <span className="bg-warn size-1.5 rounded-full" title={t("processes.reopened")} aria-label={t("processes.reopened")} /> : null}
            {x.ai ? (
              <Link
                href={`/app/work/tasks/${x.code}/map`}
                className={cx("grid size-6 place-items-center rounded-md [&_svg]:size-3.5", WHO_TONE.ai)}
                title={`${t("processes.withAi")} · ${t("agentMap.onMapHint")}`}
                aria-label={t("processes.withAi")}
              >
                <BotIcon aria-hidden="true" />
              </Link>
            ) : (
              <span className="size-6" />
            )}
            <span className="text-ink-2 w-12 text-right text-xs tabular-nums">{t("processes.daysValue", { n: f.number(x.cycleDays, 1) })}</span>
          </li>
        ))}
      </ul>
      {recent.length > first.length ? (
        <button type="button" className={cx(btnGhost, btnSm, "text-ink-2 w-fit")} onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? t("processes.showLess") : t("processes.showAll", { count: recent.length })}
        </button>
      ) : null}
    </section>
  );
}

// ── Editing ─────────────────────────────────────────────────────────────────────────────────────────────────────

function Editor({
  p,
  departments,
  workflows,
  projects,
  onCancel,
  onSaved,
}: {
  p: Process;
  departments: Department[];
  workflows: Option[];
  projects: Option[];
  onCancel: () => void;
  onSaved: (p: Process) => void;
}) {
  const t = useT();
  const [name, setName] = useState(p.name);
  const [description, setDescription] = useState(p.description);
  const [departmentId, setDepartmentId] = useState(p.departmentId ?? "");
  const [steps, setSteps] = useState<ProcessStep[]>(p.steps);
  const [before, setBefore] = useState<ProcessStep[]>(p.beforeSteps ?? []);
  const [workflowId, setWorkflowId] = useState(p.workflowId ?? "");
  const [words, setWords] = useState(p.match.words.join(", "));
  const [labels, setLabels] = useState(p.match.labels.join(", "));
  const [projectIds, setProjectIds] = useState(p.match.projectIds);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = (s: string) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      onSaved(
        await api<Process>(`work/processes/${p.id}`, {
          method: "PUT",
          body: {
            name,
            description,
            departmentId: departmentId || null,
            steps: steps.filter((s) => s.title.trim()),
            beforeSteps: before.filter((s) => s.title.trim()),
            workflowId: workflowId || null,
            match: { words: list(words), labels: list(labels), projectIds },
          },
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : t("processes.saveFailed"));
      setSaving(false);
    }
  };

  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="bg-surface shadow-card grid gap-3 rounded-xl px-4 py-4 md:grid-cols-2">
        <label className="grid gap-1 text-sm">
          <span className="text-ink-2 text-xs">{t("processes.f.name")}</span>
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-ink-2 text-xs">{t("processes.f.department")}</span>
          <select className={input} value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
            <option value="">{t("processes.noDepartment")}</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm md:col-span-2">
          <span className="text-ink-2 text-xs">{t("processes.f.description")}</span>
          <textarea rows={2} className={cx(input, "py-2")} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
        </label>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <StepsEditor title={t("processes.before")} hint={t("processes.beforeHint")} steps={before} onChange={setBefore} />
        <StepsEditor title={t("processes.after")} hint={t("processes.afterHint")} steps={steps} onChange={setSteps} required />
      </div>

      <div className="bg-surface shadow-card grid gap-3 rounded-xl px-4 py-4 md:grid-cols-2">
        <label className="grid gap-1 text-sm md:col-span-2">
          <span className="text-ink-2 text-xs">{t("processes.f.workflow")}</span>
          <select className={input} value={workflowId} onChange={(e) => setWorkflowId(e.target.value)}>
            <option value="">{t("processes.noWorkflow")}</option>
            {workflows.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          <span className="text-ink-2 text-xs">{t("processes.f.workflowHint")}</span>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-ink-2 text-xs">{t("processes.f.words")}</span>
          <input className={input} value={words} onChange={(e) => setWords(e.target.value)} placeholder={t("processes.f.wordsPlaceholder")} />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-ink-2 text-xs">{t("processes.f.labels")}</span>
          <input className={input} value={labels} onChange={(e) => setLabels(e.target.value)} placeholder={t("processes.f.labelsPlaceholder")} />
        </label>
        <fieldset className="m-0 grid gap-1 border-0 p-0 text-sm md:col-span-2">
          <legend className="text-ink-2 mb-1 text-xs">{t("processes.f.projects")}</legend>
          <div className="flex flex-wrap gap-1.5">
            {projects.map((x) => {
              const on = projectIds.includes(x.id);
              return (
                <button
                  key={x.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setProjectIds((ids) => (on ? ids.filter((i) => i !== x.id) : [...ids, x.id]))}
                  className={cx("h-7 rounded-full px-2.5 text-xs", on ? "bg-accent-wash text-accent-text font-medium" : "bg-hover text-ink-soft hover:text-ink")}
                >
                  {x.name}
                </button>
              );
            })}
          </div>
          <span className="text-ink-2 text-xs">{t("processes.f.matchHint")}</span>
        </fieldset>
      </div>

      {error ? <p className="text-block m-0 text-sm">{error}</p> : null}
      <div className="flex gap-2">
        <button type="submit" className={btnPrimary} disabled={saving || !name.trim() || !steps.some((s) => s.title.trim())}>
          {saving ? t("processes.saving") : t("processes.save")}
        </button>
        <button type="button" className={btn} onClick={onCancel}>
          {t("processes.cancel")}
        </button>
      </div>
    </form>
  );
}

function StepsEditor({ title, hint, steps, onChange, required }: { title: string; hint: string; steps: ProcessStep[]; onChange: (s: ProcessStep[]) => void; required?: boolean }) {
  const t = useT();
  const dir = useDirectory();
  const set = (i: number, patch: Partial<ProcessStep>) => onChange(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, d: -1 | 1) => {
    const n = [...steps];
    const [s] = n.splice(i, 1);
    n.splice(i + d, 0, s!);
    onChange(n);
  };
  return (
    <fieldset className="bg-surface shadow-card m-0 grid content-start gap-2 rounded-xl border-0 px-4 py-4">
      <legend className="sr-only">{title}</legend>
      <p className="text-ink m-0 text-sm font-semibold">{title}</p>
      <p className="text-ink-2 m-0 text-xs">{hint}</p>
      <ol className="m-0 grid list-none gap-2 p-0">
        {steps.map((s, i) => (
          <li key={i} className="ring-hairline grid gap-2 rounded-lg px-3 py-2.5 ring-1">
            <div className="flex items-center gap-2">
              <span className="text-ink-2 w-4 text-right text-xs tabular-nums">{i + 1}</span>
              <input
                className={cx(input, "flex-1")}
                value={s.title}
                onChange={(e) => set(i, { title: e.target.value })}
                aria-label={t("processes.f.stepTitle", { n: i + 1 })}
                maxLength={120}
                required={required && i === 0}
              />
              <button type="button" className={cx(btnGhost, "size-8 p-0")} disabled={i === 0} onClick={() => move(i, -1)} aria-label={t("processes.up")}>
                <ArrowUpIcon aria-hidden="true" />
              </button>
              <button type="button" className={cx(btnGhost, "size-8 p-0")} disabled={i === steps.length - 1} onClick={() => move(i, 1)} aria-label={t("processes.down")}>
                <ArrowDownIcon aria-hidden="true" />
              </button>
              <button type="button" className={cx(btnGhost, "size-8 p-0")} onClick={() => onChange(steps.filter((_, j) => j !== i))} aria-label={t("processes.removeStep")}>
                <TrashIcon aria-hidden="true" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pl-6">
              <div role="radiogroup" aria-label={t("processes.f.who")} className="flex flex-wrap gap-1">
                {WHO.map((w) => (
                  <button
                    key={w}
                    type="button"
                    role="radio"
                    aria-checked={s.who === w}
                    onClick={() => set(i, { who: w, ...(w === "ai" ? { personId: undefined } : {}) })}
                    className={cx(
                      "inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs [&_svg]:size-3.5",
                      s.who === w ? cx(WHO_TONE[w], "ring-current/30 font-medium ring-1") : "bg-hover text-ink-2 hover:text-ink",
                    )}
                  >
                    {WHO_ICON[w]}
                    {t(`processes.who.${w}`)}
                  </button>
                ))}
              </div>
              {s.who !== "ai" ? (
                <select
                  className={cx(input, "h-7 min-h-7 max-w-60 py-0 text-xs")}
                  value={s.personId ?? ""}
                  onChange={(e) => set(i, { personId: e.target.value || undefined })}
                  aria-label={t("processes.f.person")}
                >
                  <option value="">{t("processes.f.anyone")}</option>
                  {dir.people.map((x) => (
                    <option key={x.userId} value={x.userId}>
                      {x.displayName}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <button type="button" className={cx(btn, btnSm, "w-fit")} onClick={() => onChange([...steps, { key: "", title: "", who: "ai" }])} disabled={steps.length >= 20}>
        <PlusIcon aria-hidden="true" />
        {t("processes.addStep")}
      </button>
    </fieldset>
  );
}
