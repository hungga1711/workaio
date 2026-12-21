"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { useFormat, useT } from "@/lib/i18n/client";
import { Avatar, useDirectory } from "@/lib/people";
import { btn, btnSm, cx } from "@/lib/ui";
import { Drawer } from "@/components/ui/Drawer";
import { AskHistory } from "@/components/workflows/AskHistory";
import { RunStatusChip, StepNode } from "@/components/workflows/bits";
import { duration, useKindLabel } from "@/components/workflows/Graph";
import { RunLog } from "@/components/workflows/run/RunLog";
import { StepActivityFeed, useStepActivity } from "@/components/workflows/run/StepActivity";
import type { TaskRun } from "@/components/workflows/run/helpers";
import { StepLog } from "@/components/workflows/StepLog";
import { ACTIVE } from "@/components/workflows/types";
import { ACTIVE_RUN, type AgentMap, type MapNode } from "./model";

/**
 * A card of the agent map opened in the drawer: for a run its whole log (what it was given, every step's attempts,
 * what people and checks did, copy or download); for a step its log, what the agent is doing (live), the questions it
 * asked with the answers, and its times; for a task, project or linked item what it is, with the way to its page and
 * its own map. The run is read when the card is opened (GET work/runs/:id), with the same rule as the task's page.
 */
export default function NodeDetail({ node, map, onClose }: { node: MapNode; map: AgentMap; onClose: () => void }) {
  const t = useT();
  const runId = node.kind === "run" ? node.id : node.kind === "step" || node.kind === "ask" ? node.runId : null;
  const [run, setRun] = useState<TaskRun | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!runId) return;
    let stop = false;
    let timer = 0;
    setFailed(false);
    setRun(null);
    const load = async () => {
      const r = await api<TaskRun>(`work/runs/${runId}`).catch(() => null);
      if (stop) return;
      if (r) setRun(r);
      else setFailed(true);
      // A run at work is read again while its card is open.
      if (r && ACTIVE.includes(r.status)) timer = window.setTimeout(() => void load(), 5000);
    };
    void load();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [runId]);

  const taskOf = (id: string | undefined) => map.nodes.find((n) => n.kind === "task" && n.id === id) as Extract<MapNode, { kind: "task" }> | undefined;
  const runNode = runId ? (map.nodes.find((n) => n.id === runId) as Extract<MapNode, { kind: "run" }> | undefined) : undefined;
  const task = node.kind === "task" ? node : taskOf(runNode?.taskId ?? (node.kind === "link" ? node.taskId : undefined));

  const title =
    node.kind === "task"
      ? `${node.code} · ${node.title}`
      : node.kind === "run"
        ? node.workflowName
        : node.kind === "step"
          ? node.title
          : node.kind === "ask"
            ? t("agentMap.questions", { count: node.questions })
            : node.kind === "project"
              ? `${node.code} · ${node.name}`
              : node.kind === "link"
                ? node.title
                : node.kind === "group"
                  ? t("agentMap.noProject")
                  : t("agentMap.workspace");

  return (
    <Drawer title={title} onClose={onClose} href={task ? `/app/work/tasks/${task.code}` : undefined} label={t("agentMap.detail")}>
      <div className="grid gap-4 px-5 py-4 max-sm:px-4">
        {task && node.kind !== "task" ? (
          <Link href={`/app/work/tasks/${task.code}`} className="text-ink-2 hover:text-ink truncate text-xs">
            <span className="font-mono">{task.code}</span> · {task.title}
          </Link>
        ) : null}
        {node.kind === "task" ? <TaskFacts node={node} /> : null}
        {node.kind === "project" ? <ProjectFacts node={node} /> : null}
        {node.kind === "link" ? <LinkFacts node={node} /> : null}
        {node.kind === "workspace" || node.kind === "group" ? <p className="text-ink-2 text-sm">{t("agentMap.counts", { tasks: node.tasks, runs: node.runs })}</p> : null}
        {runId && failed && !run ? <p className="text-block text-sm">{t("agentMap.loadFailed")}</p> : null}
        {runId && !run && !failed ? <div className="bg-hover h-40 animate-pulse rounded-xl" /> : null}
        {node.kind === "run" && run ? <RunFacts node={node} run={run} /> : null}
        {node.kind === "step" && run ? <StepFacts node={node} run={run} /> : null}
        {node.kind === "ask" && run ? <AskHistory rounds={(run.asks ?? []).filter((a) => a.id === node.id)} /> : null}
      </div>
      {node.kind === "run" && run ? (
        <div className="border-divider border-t">
          <RunLog run={run} />
        </div>
      ) : null}
    </Drawer>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] items-center gap-2 text-sm">
      <dt className="text-ink-2">{label}</dt>
      <dd className="text-ink min-w-0">{children}</dd>
    </div>
  );
}

function Person({ id }: { id: string }) {
  const dir = useDirectory();
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Avatar id={id} size="xs" />
      <span className="truncate">{dir.name(id)}</span>
    </span>
  );
}

function TaskFacts({ node }: { node: Extract<MapNode, { kind: "task" }> }) {
  const t = useT();
  const f = useFormat();
  return (
    <>
      <dl className="grid gap-2">
        <Fact label={t("agentMap.f.status")}>{f.status(node.status)}</Fact>
        <Fact label={t("agentMap.f.assignee")}>{node.assigneeId ? <Person id={node.assigneeId} /> : t("agentMap.unassigned")}</Fact>
        <Fact label={t("agentMap.f.owner")}>
          <Person id={node.ownerId} />
        </Fact>
        {node.dueAt ? <Fact label={t("agentMap.f.due")}>{f.dateTime(node.dueAt)}</Fact> : null}
        {node.progress !== null ? <Fact label={t("agentMap.f.progress")}>{f.percent(node.progress / 100)}</Fact> : null}
        <Fact label={t("agentMap.f.runs")}>{node.runs ? t("agentMap.runsCount", { count: node.runs }) : t("agentMap.noRuns")}</Fact>
      </dl>
      <div className="flex flex-wrap gap-2">
        <Link href={`/app/work/tasks/${node.code}`} className={cx(btn, btnSm)}>
          {t("agentMap.openTask")}
        </Link>
        <Link href={`/app/ai/map?task=${node.code}`} className={cx(btn, btnSm)}>
          {t("agentMap.taskMap")}
        </Link>
      </div>
    </>
  );
}

function ProjectFacts({ node }: { node: Extract<MapNode, { kind: "project" }> }) {
  const t = useT();
  return (
    <>
      <p className="text-ink-2 text-sm">
        {t("agentMap.counts", { tasks: node.tasks, runs: node.runs })}
        {node.active ? ` · ${t("agentMap.activeCount", { count: node.active })}` : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        <Link href={`/app/work/projects/${node.id}`} className={cx(btn, btnSm)}>
          {t("agentMap.openProject")}
        </Link>
        <Link href={`/app/ai/map?project=${node.code}`} className={cx(btn, btnSm)}>
          {t("agentMap.projectMap")}
        </Link>
      </div>
    </>
  );
}

function LinkFacts({ node }: { node: Extract<MapNode, { kind: "link" }> }) {
  const t = useT();
  return (
    <>
      <dl className="grid gap-2">
        <Fact label={t("agentMap.f.source")}>{node.provider}</Fact>
        <Fact label={t("agentMap.f.kind")}>{node.linkKind}</Fact>
        {node.state ? <Fact label={t("agentMap.f.state")}>{node.state}</Fact> : null}
      </dl>
      <a href={node.url} target="_blank" rel="noreferrer noopener" className={cx(btn, btnSm, "w-fit")}>
        {t("agentMap.openLink")}
      </a>
    </>
  );
}

function RunFacts({ node, run }: { node: Extract<MapNode, { kind: "run" }>; run: TaskRun }) {
  const t = useT();
  const f = useFormat();
  const dir = useDirectory();
  const tokens = (run.usage?.inputTokens ?? 0) + (run.usage?.outputTokens ?? 0);
  return (
    <dl className="grid gap-2">
      <Fact label={t("agentMap.f.status")}>
        <RunStatusChip status={run.status} />
      </Fact>
      <Fact label={t("agentMap.f.where")}>
        {node.host === "company" || node.runner === "server" ? t("agentMap.companyAi") : t("agentMap.computerOf", { name: dir.name(node.claimedBy ?? node.startedBy) })}
      </Fact>
      <Fact label={t("agentMap.f.startedBy")}>{node.trigger ? t("agentMap.byTrigger", { trigger: node.trigger }) : <Person id={run.startedBy} />}</Fact>
      <Fact label={t("agentMap.f.started")}>{f.dateTime(run.createdAt)}</Fact>
      {run.finishedAt ? <Fact label={t("agentMap.f.finished")}>{f.dateTime(run.finishedAt)}</Fact> : null}
      <Fact label={t("agentMap.f.worked")}>{duration((run.usage?.workMs ?? node.workMs) / 1000)}</Fact>
      {tokens ? <Fact label={t("agentMap.f.tokens")}>{f.number(tokens, 0)}</Fact> : null}
      <Fact label={t("agentMap.f.steps")}>
        {node.stepsDone}/{node.steps}
      </Fact>
      {run.error ? (
        <Fact label={t("agentMap.f.error")}>
          <span className="text-block">{run.error}</span>
        </Fact>
      ) : null}
    </dl>
  );
}

function StepFacts({ node, run }: { node: Extract<MapNode, { kind: "step" }>; run: TaskRun }) {
  const t = useT();
  const f = useFormat();
  const kindLabel = useKindLabel();
  const step = run.steps[node.index];
  const live = ACTIVE_RUN.includes(run.status) && (step?.state === "running" || step?.state === "waiting");
  const activity = useStepActivity(run.id, node.index, live && step?.state === "running");
  const rounds = (run.asks ?? []).filter((a) => a.stepIndex === node.index);
  if (!step) return null;
  return (
    <>
      <div className="flex items-center gap-2">
        <StepNode kind={step.kind} />
        <span className="text-ink-2 text-sm">{kindLabel(step)}</span>
      </div>
      <dl className="grid gap-2">
        <Fact label={t("agentMap.f.state")}>{t(`agentMap.state.${node.state}`)}</Fact>
        {node.startedAt ? <Fact label={t("agentMap.f.started")}>{f.dateTime(node.startedAt)}</Fact> : null}
        {node.finishedAt ? <Fact label={t("agentMap.f.finished")}>{f.dateTime(node.finishedAt)}</Fact> : null}
        {node.workMs ? <Fact label={t("agentMap.f.worked")}>{duration(node.workMs / 1000)}</Fact> : null}
        {node.waitedMs >= 1000 ? <Fact label={t("agentMap.f.waited")}>{duration(node.waitedMs / 1000)}</Fact> : null}
        {node.attempts > 1 ? <Fact label={t("agentMap.f.attempts")}>{node.attempts}</Fact> : null}
        {node.sentBack ? <Fact label={t("agentMap.f.sentBack")}>{node.sentBack}</Fact> : null}
        {node.model ? <Fact label={t("agentMap.f.model")}>{node.model}</Fact> : null}
        {node.approverId ? (
          <Fact label={t("agentMap.f.approver")}>
            <Person id={node.approverId} />
          </Fact>
        ) : null}
        {node.people.length ? (
          <Fact label={t("agentMap.f.people")}>
            <span className="flex flex-wrap gap-2">
              {node.people.map((id) => (
                <Person key={id} id={id} />
              ))}
            </span>
          </Fact>
        ) : null}
      </dl>
      {rounds.length ? (
        <section className="grid gap-2">
          <h3 className="text-ink text-sm font-semibold">{t("agentMap.qa")}</h3>
          <AskHistory rounds={rounds} />
        </section>
      ) : null}
      {activity.events.length ? (
        <section className="grid gap-2">
          <h3 className="text-ink text-sm font-semibold">{t("agentMap.activity")}</h3>
          <StepActivityFeed events={activity.events} live={live} earlier={activity.earlier} className="max-h-80 overflow-auto" />
        </section>
      ) : null}
      <section className="grid gap-2">
        <h3 className="text-ink text-sm font-semibold">{t("agentMap.log")}</h3>
        <StepLog step={step} live={live} />
      </section>
    </>
  );
}
