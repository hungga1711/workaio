import type { PoolClient } from "pg";
import type { Principal } from "@workspace/shared";
import { canReadTask, getTask, TASK_COLS, type TaskRow } from "./tasks.js";
import type { RunRow, RunStep } from "./workflows.js";
import { NotFound } from "./errors.js";

/*
 * The agent map (AI › Map): who and what worked on a piece of work, as a tree to look at, the way a deployment tool
 * draws an application and its resources. Three roots:
 *
 *   workspace → projects (and "no project") → tasks agents worked on in the window → runs → steps → questions
 *   project   → its tasks with agent work first → runs → steps → questions
 *   task      → its subtasks, the tasks it waits on and that wait on it, its linked work (PRs, issues) → runs → steps → questions
 *
 * Only the shape and the states travel here: titles, people, times, counts. What a step was given and gave back, its
 * log and the answers to its questions are read when someone opens the node (runs/:id, runs/:id/activity,
 * runs/:id/questions), so a big map stays small and nothing is shown that the run's own page would not show.
 * Every task goes through the same rule as a task read (`canReadTask`); a task the reader may not open is left out,
 * edges to it too.
 */

export type MapNode =
  | { kind: "workspace"; id: string; tasks: number; runs: number }
  | { kind: "project"; id: string; code: string; name: string; tasks: number; runs: number; active: number }
  | { kind: "group"; id: string; label: "no_project"; tasks: number; runs: number }
  | {
      kind: "task";
      id: string;
      code: string;
      title: string;
      status: TaskRow["status"];
      priority: string;
      assigneeId: string | null;
      ownerId: string;
      dueAt: Date | null;
      progress: number | null;
      projectId: string | null;
      parentId: string | null;
      workflowId: string | null;
      runs: number;
      /** The run the task's map would draw first: the latest. */
      lastRun: { status: RunRow["status"]; at: Date } | null;
      /** Opening it in the map shows more than this map does (its own subtasks, dependencies, links or runs). */
      more: boolean;
    }
  | {
      kind: "run";
      id: string;
      taskId: string;
      workflowId: string | null;
      workflowName: string;
      status: RunRow["status"];
      runner: RunRow["runner"];
      host: RunRow["host"];
      startedBy: string;
      claimedBy: string | null;
      createdAt: Date;
      finishedAt: Date | null;
      workMs: number;
      tokens: number;
      steps: number;
      stepsDone: number;
      currentStep: number;
      trigger: string | null;
      error: string | null;
    }
  | {
      kind: "step";
      id: string;
      runId: string;
      index: number;
      title: string;
      stepKind: RunStep["kind"];
      state: RunStep["state"];
      startedAt: string | null;
      finishedAt: string | null;
      workMs: number;
      waitedMs: number;
      waitingSince: string | null;
      /** approval: who decides; the person when the workflow names one. */
      approver: string | null;
      approverId: string | null;
      /** Who acted on it: answered, approved, sent back (the step's log). */
      people: string[];
      attempts: number;
      sentBack: number;
      model: string | null;
    }
  | {
      kind: "ask";
      id: string;
      runId: string;
      step: number;
      round: number;
      questions: number;
      outcome: "answered" | "skipped" | "cancelled" | null;
      askedAt: Date;
      answeredBy: string | null;
      answeredAt: Date | null;
    }
  | { kind: "link"; id: string; taskId: string; provider: string; linkKind: string; url: string; title: string; state: string | null };

export interface MapEdge {
  from: string;
  to: string;
  /** contains, subtask, run, step, ask and link draw the tree; blocks is drawn over it (from waits on nothing, to waits on from). */
  kind: "contains" | "subtask" | "run" | "step" | "ask" | "link" | "blocks";
}

export interface AgentMap {
  root: string;
  scope: "workspace" | "project" | "task";
  days: number | null;
  nodes: MapNode[];
  edges: MapEdge[];
  /** Tasks left out to keep the map readable (the most recently active are kept). */
  more: number;
}

export const MAP_WINDOWS = [7, 30, 90] as const;
/** At most this many tasks on a workspace or project map, the busiest first; runs per task, the latest first. */
export const MAP_LIMITS = { tasks: 80, runsPerTask: 5, taskRuns: 20, subtasks: 60 } as const;

interface QuestionLite {
  id: string;
  run_id: string;
  step_index: number;
  round: number;
  questions: unknown[];
  outcome: "answered" | "skipped" | "cancelled" | null;
  asked_at: Date;
  answered_by: string | null;
  answered_at: Date | null;
}

type RunLite = Pick<
  RunRow,
  | "id"
  | "task_id"
  | "workflow_id"
  | "workflow_name"
  | "status"
  | "runner"
  | "host"
  | "started_by"
  | "claimed_by"
  | "created_at"
  | "finished_at"
  | "current_step"
  | "steps"
  | "error"
  | "usage"
  | "trigger"
>;

/** Work time of one step: its attempts, or start to finish less the waits for people; an approval is all wait. */
export function stepWorkMs(s: RunStep, now = Date.now()): number {
  if (s.kind === "approval") return 0;
  const attempts = (s.history ?? []).filter((h) => h.kind === "attempt");
  if (attempts.length) return attempts.reduce((ms, a) => ms + Math.max(0, (a.end ? Date.parse(a.end) : s.state === "running" ? now : Date.parse(a.at)) - Date.parse(a.at)), 0);
  if (!s.startedAt) return 0;
  const end = s.finishedAt ? Date.parse(s.finishedAt) : s.state === "running" ? now : Date.parse(s.startedAt);
  return Math.max(0, end - Date.parse(s.startedAt) - (s.waitedMs ?? 0));
}

/** Time a step stood waiting for people: recorded waits, the wait in progress, and an approval from start to decision. */
export function stepWaitMs(s: RunStep, now = Date.now()): number {
  if (s.kind === "approval" && s.startedAt) return Math.max(0, (s.finishedAt ? Date.parse(s.finishedAt) : now) - Date.parse(s.startedAt));
  return (s.waitedMs ?? 0) + (s.waitingSince ? Math.max(0, now - Date.parse(s.waitingSince)) : 0);
}

const taskNode = (t: TaskRow, runs: RunLite[], more: boolean): MapNode => ({
  kind: "task",
  id: t.id,
  code: t.code,
  title: t.title,
  status: t.status,
  priority: t.priority,
  assigneeId: t.assignee_id,
  ownerId: t.owner_id,
  dueAt: t.due_at,
  progress: t.progress,
  projectId: t.project_id,
  parentId: t.parent_id,
  workflowId: t.workflow_id,
  runs: runs.length,
  lastRun: runs[0] ? { status: runs[0].status, at: runs[0].created_at } : null,
  more,
});

function runNode(r: RunLite, now: number): MapNode {
  const steps = r.steps ?? [];
  const trig = r.trigger as { kind?: string } | null;
  return {
    kind: "run",
    id: r.id,
    taskId: r.task_id,
    workflowId: r.workflow_id,
    workflowName: r.workflow_name,
    status: r.status,
    runner: r.runner,
    host: r.host,
    startedBy: r.started_by,
    claimedBy: r.claimed_by,
    createdAt: r.created_at,
    finishedAt: r.finished_at,
    workMs: steps.reduce((ms, s) => ms + stepWorkMs(s, now), 0),
    tokens: (r.usage?.inputTokens ?? 0) + (r.usage?.outputTokens ?? 0),
    steps: steps.length,
    stepsDone: steps.filter((s) => s.state === "done" || s.state === "skipped").length,
    currentStep: r.current_step,
    trigger: trig?.kind ?? null,
    error: r.error ? r.error.slice(0, 300) : null,
  };
}

function stepNodes(r: RunLite, now: number): MapNode[] {
  return (r.steps ?? []).map((s, i) => {
    const people = new Set<string>();
    for (const h of s.history ?? []) if (h.by && h.kind !== "attempt") people.add(h.by);
    if (s.rework?.by) people.add(s.rework.by);
    return {
      kind: "step",
      id: `${r.id}:${i}`,
      runId: r.id,
      index: i,
      title: s.title,
      stepKind: s.kind,
      state: s.state,
      startedAt: s.startedAt ?? null,
      finishedAt: s.finishedAt ?? null,
      workMs: stepWorkMs(s, now),
      waitedMs: stepWaitMs(s, now),
      waitingSince: s.waitingSince ?? null,
      approver: s.kind === "approval" ? (s.approver ?? "editors") : null,
      approverId: s.kind === "approval" ? (s.approverId ?? null) : null,
      people: [...people],
      attempts: (s.history ?? []).filter((h) => h.kind === "attempt").length,
      sentBack: s.sentBack ?? 0,
      model: s.ran?.model ?? s.model ?? null,
    } satisfies MapNode;
  });
}

const askNode = (q: QuestionLite): MapNode => ({
  kind: "ask",
  id: q.id,
  runId: q.run_id,
  step: q.step_index,
  round: q.round,
  questions: Array.isArray(q.questions) ? q.questions.length : 0,
  outcome: q.outcome,
  askedAt: q.asked_at,
  answeredBy: q.answered_by,
  answeredAt: q.answered_at,
});

const RUN_COLS = "id, task_id, workflow_id, workflow_name, status, runner, host, started_by, claimed_by, created_at, finished_at, current_step, steps, error, usage, trigger";

/** Runs of these tasks, the latest `perTask` of each, newest first. */
async function runsOf(c: PoolClient, taskIds: string[], perTask: number, sinceDays: number | null): Promise<Map<string, RunLite[]>> {
  const out = new Map<string, RunLite[]>();
  if (!taskIds.length) return out;
  const r = await c.query<RunLite>(
    `SELECT ${RUN_COLS} FROM (
       SELECT r.*, row_number() OVER (PARTITION BY r.task_id ORDER BY r.created_at DESC) AS n FROM task_agent_runs r
        WHERE r.task_id = ANY($1) AND ($3::int IS NULL OR r.created_at > now() - make_interval(days => $3::int) OR r.status IN ('queued','running','waiting_approval','waiting_input','paused'))
     ) x WHERE n <= $2 ORDER BY created_at DESC`,
    [taskIds, perTask, sinceDays],
  );
  for (const x of r.rows) out.set(x.task_id, [...(out.get(x.task_id) ?? []), x]);
  return out;
}

async function questionsOf(c: PoolClient, runIds: string[]): Promise<QuestionLite[]> {
  if (!runIds.length) return [];
  return (
    await c.query<QuestionLite>(
      `SELECT id, run_id, step_index, round, questions, outcome, asked_at, answered_by, answered_at FROM task_agent_run_questions WHERE run_id = ANY($1) ORDER BY step_index, round`,
      [runIds],
    )
  ).rows;
}

/** Each run with its steps and the steps' rounds of questions, hung under the task. */
async function addRuns(c: PoolClient, map: AgentMap, byTask: Map<string, RunLite[]>, withSteps: boolean) {
  const now = Date.now();
  const all = [...byTask.values()].flat();
  const asks = withSteps
    ? await questionsOf(
        c,
        all.map((r) => r.id),
      )
    : [];
  for (const [taskId, runs] of byTask)
    for (const r of runs) {
      map.nodes.push(runNode(r, now));
      map.edges.push({ from: taskId, to: r.id, kind: "run" });
      if (!withSteps) continue;
      for (const s of stepNodes(r, now)) {
        map.nodes.push(s);
        map.edges.push({ from: r.id, to: s.id, kind: "step" });
      }
      for (const q of asks.filter((a) => a.run_id === r.id)) {
        map.nodes.push(askNode(q));
        map.edges.push({ from: `${r.id}:${q.step_index}`, to: q.id, kind: "ask" });
      }
    }
}

/** Dependencies among the tasks on the map, drawn over the tree. */
async function addBlocks(c: PoolClient, map: AgentMap, ids: string[]) {
  if (ids.length < 2) return;
  const r = await c.query<{ from: string; to: string }>(
    `SELECT predecessor_id AS "from", successor_id AS "to" FROM task_dependencies WHERE predecessor_id = ANY($1) AND successor_id = ANY($1)`,
    [ids],
  );
  for (const d of r.rows) map.edges.push({ from: d.from, to: d.to, kind: "blocks" });
}

/**
 * The workspace (no project id) or one project: tasks with agent runs in the window first, the latest active, then
 * (a project only) its other open tasks, so a project with no agent work yet is not an empty map. Steps are left to
 * each task's own map.
 */
export async function scopeMap(c: PoolClient, p: Principal, opts: { projectId?: string; days: number }): Promise<AgentMap> {
  const { projectId, days } = opts;
  const withRuns = await c.query<TaskRow & { last_run: Date }>(
    `SELECT ${TASK_COLS.split(", ")
      .map((x) => `t.${x}`)
      .join(", ")}, max(r.created_at) AS last_run
       FROM tasks t JOIN task_agent_runs r ON r.task_id = t.id
      WHERE ($1::text IS NULL OR t.project_id = $1)
        AND (r.created_at > now() - make_interval(days => $2::int) OR r.status IN ('queued','running','waiting_approval','waiting_input','paused'))
      GROUP BY t.id ORDER BY last_run DESC LIMIT 2000`,
    [projectId ?? null, days],
  );
  let tasks: TaskRow[] = withRuns.rows.filter((t) => canReadTask(p, t));
  if (projectId && tasks.length < MAP_LIMITS.tasks) {
    const have = new Set(tasks.map((t) => t.id));
    const open = await c.query<TaskRow>(
      `SELECT ${TASK_COLS} FROM tasks WHERE project_id = $1 AND parent_id IS NULL AND status NOT IN ('done','cancelled') ORDER BY updated_at DESC LIMIT 200`,
      [projectId],
    );
    tasks = [...tasks, ...open.rows.filter((t) => !have.has(t.id) && canReadTask(p, t))];
  }
  const more = Math.max(0, tasks.length - MAP_LIMITS.tasks);
  tasks = tasks.slice(0, MAP_LIMITS.tasks);
  const ids = tasks.map((t) => t.id);
  const runs = await runsOf(c, ids, MAP_LIMITS.runsPerTask, days);
  const extras = await c.query<{ id: string }>(
    `SELECT t.id FROM tasks t WHERE t.id = ANY($1) AND (
       EXISTS (SELECT 1 FROM tasks s WHERE s.parent_id = t.id) OR EXISTS (SELECT 1 FROM task_dependencies d WHERE d.predecessor_id = t.id OR d.successor_id = t.id)
       OR EXISTS (SELECT 1 FROM task_work_links l WHERE l.task_id = t.id AND NOT l.dismissed))`,
    [ids],
  );
  const hasMore = new Set(extras.rows.map((x) => x.id));
  const runCount = (id: string) => runs.get(id)?.length ?? 0;
  const map: AgentMap = { root: "", scope: projectId ? "project" : "workspace", days, nodes: [], edges: [], more };

  if (projectId) {
    const pr = await c.query<{ id: string; code: string; name: string }>("SELECT id, code, name FROM projects WHERE id = $1", [projectId]);
    if (!pr.rows[0]) throw new NotFound("project not found");
    map.root = projectId;
    map.nodes.push({
      kind: "project",
      ...pr.rows[0],
      tasks: tasks.length,
      runs: ids.reduce((n, id) => n + runCount(id), 0),
      active: tasks.filter((t) => runs.get(t.id)?.some((r) => ["queued", "running", "waiting_approval", "waiting_input", "paused"].includes(r.status))).length,
    });
    for (const t of tasks) {
      map.nodes.push(taskNode(t, runs.get(t.id) ?? [], hasMore.has(t.id) || runCount(t.id) > 0));
      map.edges.push({ from: projectId, to: t.id, kind: "contains" });
    }
  } else {
    map.root = "workspace";
    map.nodes.push({ kind: "workspace", id: "workspace", tasks: tasks.length, runs: ids.reduce((n, id) => n + runCount(id), 0) });
    const projIds = [...new Set(tasks.map((t) => t.project_id).filter((x): x is string => !!x))];
    const projects = projIds.length
      ? (await c.query<{ id: string; code: string; name: string }>("SELECT id, code, name FROM projects WHERE id = ANY($1) ORDER BY name", [projIds])).rows
      : [];
    for (const pr of projects) {
      const mine = tasks.filter((t) => t.project_id === pr.id);
      map.nodes.push({
        kind: "project",
        ...pr,
        tasks: mine.length,
        runs: mine.reduce((n, t) => n + runCount(t.id), 0),
        active: mine.filter((t) => runs.get(t.id)?.some((r) => ["queued", "running", "waiting_approval", "waiting_input", "paused"].includes(r.status))).length,
      });
      map.edges.push({ from: "workspace", to: pr.id, kind: "contains" });
    }
    const loose = tasks.filter((t) => !t.project_id);
    if (loose.length) {
      map.nodes.push({ kind: "group", id: "no-project", label: "no_project", tasks: loose.length, runs: loose.reduce((n, t) => n + runCount(t.id), 0) });
      map.edges.push({ from: "workspace", to: "no-project", kind: "contains" });
    }
    for (const t of tasks) {
      map.nodes.push(taskNode(t, runs.get(t.id) ?? [], true));
      map.edges.push({ from: t.project_id ?? "no-project", to: t.id, kind: "contains" });
    }
  }
  await addRuns(c, map, runs, false);
  await addBlocks(c, map, ids);
  return map;
}

/** One task: its subtasks, the tasks around it by dependency, its linked work, and every run with steps and questions. */
export async function taskMap(c: PoolClient, p: Principal, taskId: string): Promise<AgentMap> {
  const root = await getTask(c, p, taskId);
  const map: AgentMap = { root: root.id, scope: "task", days: null, nodes: [], edges: [], more: 0 };
  const subs = (await c.query<TaskRow>(`SELECT ${TASK_COLS} FROM tasks WHERE parent_id = $1 ORDER BY rank, created_at LIMIT ${MAP_LIMITS.subtasks + 1}`, [root.id])).rows.filter(
    (t) => canReadTask(p, t),
  );
  if (subs.length > MAP_LIMITS.subtasks) map.more = subs.length - MAP_LIMITS.subtasks;
  const deps = await c.query<{ id: string; dir: "before" | "after" }>(
    `SELECT predecessor_id AS id, 'before' AS dir FROM task_dependencies WHERE successor_id = $1
     UNION ALL SELECT successor_id AS id, 'after' AS dir FROM task_dependencies WHERE predecessor_id = $1`,
    [root.id],
  );
  const depRows = deps.rows.length
    ? (await c.query<TaskRow>(`SELECT ${TASK_COLS} FROM tasks WHERE id = ANY($1)`, [deps.rows.map((d) => d.id)])).rows.filter((t) => canReadTask(p, t))
    : [];
  const around = [...subs.slice(0, MAP_LIMITS.subtasks), ...depRows.filter((d) => !subs.some((s) => s.id === d.id))];
  const runs = await runsOf(c, [root.id, ...subs.map((s) => s.id)], MAP_LIMITS.runsPerTask, null);
  // The task itself keeps more history than its subtasks.
  const own = await runsOf(c, [root.id], MAP_LIMITS.taskRuns, null);
  runs.set(root.id, own.get(root.id) ?? []);
  const grand = await c.query<{ parent_id: string; n: number }>("SELECT parent_id, count(*)::int AS n FROM tasks WHERE parent_id = ANY($1) GROUP BY parent_id", [
    around.map((t) => t.id),
  ]);
  const hasKids = new Set(grand.rows.map((g) => g.parent_id));

  map.nodes.push(taskNode(root, runs.get(root.id) ?? [], false));
  for (const s of subs.slice(0, MAP_LIMITS.subtasks)) {
    map.nodes.push(taskNode(s, runs.get(s.id) ?? [], hasKids.has(s.id)));
    map.edges.push({ from: root.id, to: s.id, kind: "subtask" });
  }
  for (const d of depRows) {
    if (subs.some((s) => s.id === d.id)) continue;
    map.nodes.push(taskNode(d, [], true));
    const dir = deps.rows.find((x) => x.id === d.id)?.dir;
    // Hung off the task so the tree stays a tree; the dependency itself is the "blocks" edge drawn over it.
    map.edges.push({ from: root.id, to: d.id, kind: "link" });
    map.edges.push(dir === "before" ? { from: d.id, to: root.id, kind: "blocks" } : { from: root.id, to: d.id, kind: "blocks" });
  }
  const links = await c.query<{ id: string; provider: string; kind: string; url: string; ref: { title?: string } | null; card: { title?: string; state?: string } | null }>(
    "SELECT id, provider, kind, url, ref, card FROM task_work_links WHERE task_id = $1 AND NOT dismissed ORDER BY created_at LIMIT 30",
    [root.id],
  );
  for (const l of links.rows) {
    map.nodes.push({
      kind: "link",
      id: l.id,
      taskId: root.id,
      provider: l.provider,
      linkKind: l.kind,
      url: l.url,
      title: l.card?.title ?? l.ref?.title ?? l.url,
      state: l.card?.state ?? null,
    });
    map.edges.push({ from: root.id, to: l.id, kind: "link" });
  }
  // Subtasks' runs without their steps (open the subtask for those); the task's own runs in full.
  const subRuns = new Map([...runs].filter(([id]) => id !== root.id));
  await addRuns(c, map, new Map([[root.id, runs.get(root.id) ?? []]]), true);
  await addRuns(c, map, subRuns, false);
  await addBlocks(
    c,
    map,
    subs.map((s) => s.id),
  );
  return map;
}
