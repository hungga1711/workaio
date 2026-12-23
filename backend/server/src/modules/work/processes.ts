import type { PoolClient } from "pg";
import { newId, type Principal } from "@workaio/shared";
import { activity, allowedAny, requireAny } from "./common.js";
import { Forbidden, Invalid, NotFound } from "./errors.js";
import { canReadTask, getTask, TASK_COLS, type TaskRow } from "./tasks.js";
import { setTaskWorkflow } from "./workflows.js";
import { TZ_SQL } from "./settings.js";

/*
 * Processes (AI › Processes): buying ChatGPT or Claude seats changes nothing by itself. A company gets something from
 * AI when it redesigns the work: writes down how a recurring job is done, decides which steps AI does, which a person
 * does with AI and where a person decides, hands the AI part to a workflow, and then checks whether the work got
 * faster, better or cheaper. This file is that loop:
 *
 *   design   the steps before and after, each with who does it (person, AI, together, approval)
 *   assign   which tasks are this work (labels, words in the title, a project, or picked on the task), and on such a
 *            task the suggestion to hand it to the process's workflow
 *   measure  the tasks of the process finished since the new way started against the same length of time before it:
 *            how many, how fast, on time, reopened, sent back by a reviewer, done with AI, tokens per task; per person
 *
 * Every number is read from the work itself (tasks, their status history, agent runs, the company AI's use on the
 * task); nothing is entered by hand. Tasks the reader may not open are not counted.
 */

export const WHO = ["person", "ai", "together", "approval"] as const;
export type Who = (typeof WHO)[number];
export interface ProcessStep {
  key: string;
  title: string;
  who: Who;
  personId?: string | undefined;
  note?: string | undefined;
}
export interface Match {
  labels: string[];
  words: string[];
  projectIds: string[];
}
export interface ProcessRow {
  id: string;
  name: string;
  description: string;
  department_id: string | null;
  owner_id: string;
  steps: ProcessStep[];
  before_steps: ProcessStep[] | null;
  workflow_id: string | null;
  match: Partial<Match>;
  live_at: Date | null;
  template: string | null;
  archived: boolean;
  created_at: Date;
  updated_at: Date;
}

/** A step's key, as stored and as the API accepts it back. */
export const KEY_MAX = 40;
export const PROCESS_LIMITS = { steps: 20, labels: 10, words: 10, projects: 10, title: 120, note: 500 } as const;
/** The comparison window: as long as the new way has run, at most a quarter, the same length on both sides. */
export const WINDOW_DAYS = { max: 90 } as const;
/** Fewer finished tasks than this on either side and the comparison says it is too early to tell. */
export const ENOUGH = 5;

const S = (key: string, title: string, who: Who, note?: string): ProcessStep => ({ key, title, who, ...(note ? { note } : {}) });

/**
 * Ready-made processes by department: how the work is usually done today (all by hand) and a redesign that gives the
 * reading, searching and first drafts to AI, keeps judgement with people, and puts an approval where a mistake is
 * expensive. Each names the workflow template that runs its AI part, and the words that find its tasks.
 */
export const PROCESS_TEMPLATES: {
  key: string;
  department: string;
  name: string;
  description: string;
  workflow: string;
  words: string[];
  before: ProcessStep[];
  after: ProcessStep[];
}[] = [
  {
    key: "support-reply",
    department: "support",
    name: "Answer a customer ticket",
    description: "From a new ticket to a reply sent, refunds and exceptions decided by a lead.",
    workflow: "support-reply",
    words: ["ticket", "customer", "refund", "complaint"],
    before: [
      S("read", "Read the ticket and the customer's history", "person"),
      S("search", "Look up the policy and similar answers", "person"),
      S("write", "Write the reply", "person"),
      S("check", "Lead checks refunds and exceptions", "approval"),
      S("send", "Send and close the ticket", "person"),
    ],
    after: [
      S("understand", "AI reads the ticket, the history and the policy", "ai", "Finds similar answered tickets and the policy lines that apply."),
      S("draft", "AI drafts the reply", "ai", "Asks the agent when the policy does not decide."),
      S("edit", "Agent checks and makes it personal", "together"),
      S("approve", "Lead approves refunds and exceptions", "approval"),
      S("send", "Send and close the ticket", "person"),
    ],
  },
  {
    key: "launch-content",
    department: "marketing",
    name: "Launch post",
    description: "One story for the blog, the newsletter and social, checked against the facts.",
    workflow: "launch-content",
    words: ["launch", "post", "newsletter", "announcement", "blog"],
    before: [
      S("facts", "Collect the facts from the team", "person"),
      S("draft", "Write the post", "person"),
      S("review", "Team checks the numbers", "person"),
      S("channels", "Rewrite for email and social", "person"),
      S("approve", "Head of marketing approves", "approval"),
    ],
    after: [
      S("facts", "AI builds the fact sheet from tasks and docs", "ai"),
      S("angle", "Pick the angle from three AI proposals", "together"),
      S("draft", "AI drafts, then fact-checks every number", "ai"),
      S("channels", "AI writes the email and social versions", "ai"),
      S("approve", "Head of marketing approves", "approval"),
    ],
  },
  {
    key: "fix-bug",
    department: "engineering",
    name: "Fix a reported bug",
    description: "From a bug report to a reviewed pull request with a test.",
    workflow: "fix-bug",
    words: ["bug", "crash", "fix", "error", "broken"],
    before: [
      S("reproduce", "Reproduce the bug", "person"),
      S("fix", "Find the cause and fix it", "person"),
      S("test", "Write a test", "person"),
      S("review", "Code review", "approval"),
    ],
    after: [
      S("reproduce", "AI reproduces it with a failing test", "ai"),
      S("plan", "Developer approves the plan", "approval"),
      S("fix", "AI fixes it; the test now passes", "ai"),
      S("review", "Developer reviews the pull request", "together"),
    ],
  },
  {
    key: "budget-variance",
    department: "finance",
    name: "Monthly budget variance",
    description: "Actuals against budget, explained, every month.",
    workflow: "budget-variance",
    words: ["budget", "variance", "actuals", "month-end", "forecast"],
    before: [
      S("export", "Export actuals and budget", "person"),
      S("table", "Build the variance table", "person"),
      S("explain", "Ask owners about the big gaps", "person"),
      S("write", "Write the commentary", "person"),
      S("approve", "CFO approves", "approval"),
    ],
    after: [
      S("table", "AI builds the variance table and flags the big gaps", "ai"),
      S("explain", "Owners explain their gaps (AI asks them)", "together"),
      S("write", "AI writes the commentary", "ai"),
      S("approve", "CFO approves", "approval"),
    ],
  },
  {
    key: "onboarding-plan",
    department: "hr",
    name: "Onboard a new hire",
    description: "A 30-60-90 plan and the first week's tasks, ready before day one.",
    workflow: "onboarding-plan",
    words: ["onboarding", "new hire", "joiner", "first day"],
    before: [S("plan", "Manager writes the plan", "person"), S("tasks", "HR creates the first week's tasks", "person"), S("access", "IT sets up accounts", "person")],
    after: [
      S("plan", "AI drafts the 30-60-90 plan from the role and team docs", "ai"),
      S("review", "Manager adjusts and approves", "approval"),
      S("tasks", "AI creates the first week's tasks", "ai"),
      S("access", "IT sets up accounts", "person"),
    ],
  },
  {
    key: "proposal",
    department: "sales",
    name: "Write a proposal",
    description: "From a qualified lead to a proposal the customer can sign.",
    workflow: "proposal",
    words: ["proposal", "quote", "offer", "rfp"],
    before: [
      S("research", "Research the customer", "person"),
      S("write", "Write the proposal", "person"),
      S("price", "Sales lead sets the price", "approval"),
      S("send", "Send it", "person"),
    ],
    after: [
      S("research", "AI researches the account", "ai"),
      S("write", "AI drafts the proposal from the call notes", "ai"),
      S("edit", "Account manager edits", "together"),
      S("price", "Sales lead sets the price", "approval"),
      S("send", "Send it", "person"),
    ],
  },
  {
    key: "contract-review",
    department: "legal",
    name: "Review a contract",
    description: "Clauses checked against the company's playbook, risks marked, redlines proposed.",
    workflow: "contract-review",
    words: ["contract", "agreement", "nda", "dpa", "terms"],
    before: [
      S("read", "Read the contract", "person"),
      S("risks", "Mark the risky clauses", "person"),
      S("redline", "Write the redlines", "person"),
      S("approve", "Legal approves", "approval"),
    ],
    after: [
      S("read", "AI compares every clause with the playbook", "ai"),
      S("risks", "AI marks the risks and proposes redlines", "ai"),
      S("decide", "Lawyer decides on each redline", "together"),
      S("approve", "Legal approves", "approval"),
    ],
  },
];

const clean = (xs: unknown, max: number, len = 60) =>
  [
    ...new Set(
      (Array.isArray(xs) ? xs : [])
        .map((x) => String(x).trim())
        .filter(Boolean)
        .map((x) => x.slice(0, len)),
    ),
  ].slice(0, max);
const matchOf = (m: Partial<Match> | null | undefined): Match => ({
  labels: clean(m?.labels, PROCESS_LIMITS.labels).map((x) => x.toLowerCase()),
  words: clean(m?.words, PROCESS_LIMITS.words).map((x) => x.toLowerCase()),
  projectIds: clean(m?.projectIds, PROCESS_LIMITS.projects, 40),
});

export function validSteps(steps: ProcessStep[]): ProcessStep[] {
  if (!steps.length) throw new Invalid("a process needs at least one step");
  if (steps.length > PROCESS_LIMITS.steps) throw new Invalid(`at most ${PROCESS_LIMITS.steps} steps`);
  const seen = new Set<string>();
  return steps.map((s, i) => {
    const title = s.title.trim().slice(0, PROCESS_LIMITS.title);
    if (!title) throw new Invalid(`step ${i + 1} needs a title`);
    if (!WHO.includes(s.who)) throw new Invalid(`step ${i + 1}: unknown "who"`);
    // At most KEY_MAX characters with the suffix that keeps it unique (the editor sends keys back on every save).
    const base =
      (s.key || title)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, KEY_MAX) || `step-${i + 1}`;
    let key = base;
    for (let n = 2; seen.has(key); n++) key = `${base.slice(0, KEY_MAX - String(n).length - 1)}-${n}`;
    seen.add(key);
    return {
      key,
      title,
      who: s.who,
      ...(s.personId && (s.who === "person" || s.who === "together" || s.who === "approval") ? { personId: s.personId } : {}),
      ...(s.note?.trim() ? { note: s.note.trim().slice(0, PROCESS_LIMITS.note) } : {}),
    };
  });
}

// ── Which tasks are this work ───────────────────────────────────────────────────────────────────────────────────

/** A task is the process's work when it was said to be (process_id), or when it fits the process's rules. */
export function belongs(t: Pick<TaskRow, "title" | "labels" | "project_id"> & { process_id: string | null }, p: Pick<ProcessRow, "id" | "match">): boolean {
  if (t.process_id) return t.process_id === p.id;
  const m = matchOf(p.match);
  if (m.projectIds.length && !(t.project_id && m.projectIds.includes(t.project_id))) return false;
  if (!m.labels.length && !m.words.length) return m.projectIds.length > 0;
  const labels = t.labels.map((l) => l.toLowerCase());
  if (m.labels.some((l) => labels.includes(l))) return true;
  const title = ` ${t.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  return m.words.some((w) => title.includes(` ${w.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `) || (w.length >= 5 && title.includes(w)));
}

// ── What it changed ─────────────────────────────────────────────────────────────────────────────────────────────

/** What is known about one finished task, read from the work itself. */
export interface TaskFact {
  id: string;
  assigneeId: string | null;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date;
  dueAt: Date | null;
  /** On time: done by the end of its due day in the workspace's zone (null: no due date). */
  onTime: boolean | null;
  reopened: boolean;
  /** An agent run or the company AI worked on it before it was done. */
  ai: boolean;
  tokens: number;
  /** Times a reviewer or a check sent an agent's work back. */
  sentBack: number;
}

export interface Measure {
  done: number;
  /** Median days from created to done. */
  cycleDays: number | null;
  /** Median days from started (In progress) to done, for the tasks that were started. */
  workDays: number | null;
  dated: number;
  onTimeRate: number | null;
  reopenRate: number | null;
  aiShare: number | null;
  tokensPerTask: number | null;
  sentBackPerTask: number | null;
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) * 10) / 10;
};
const DAY = 86_400_000;

export function measure(facts: TaskFact[]): Measure {
  const n = facts.length;
  const dated = facts.filter((f) => f.onTime !== null);
  const aiDone = facts.filter((f) => f.ai);
  return {
    done: n,
    cycleDays: median(facts.map((f) => (f.completedAt.getTime() - f.createdAt.getTime()) / DAY)),
    workDays: median(facts.filter((f) => f.startedAt).map((f) => (f.completedAt.getTime() - f.startedAt!.getTime()) / DAY)),
    dated: dated.length,
    onTimeRate: dated.length ? dated.filter((f) => f.onTime).length / dated.length : null,
    reopenRate: n ? facts.filter((f) => f.reopened).length / n : null,
    aiShare: n ? aiDone.length / n : null,
    tokensPerTask: aiDone.length ? Math.round(aiDone.reduce((s, f) => s + f.tokens, 0) / aiDone.length) : null,
    sentBackPerTask: aiDone.length ? Math.round((aiDone.reduce((s, f) => s + f.sentBack, 0) / aiDone.length) * 100) / 100 : null,
  };
}

/**
 * The two windows compared, always of the same length so that counts compare: the time since the new way started
 * (its latest quarter once it is older) and as long just before it started. Until it starts: the last quarter.
 */
export function windows(liveAt: Date | null, now = new Date()): { before: [Date, Date]; after: [Date, Date] | null; days: number } {
  if (!liveAt) return { before: [new Date(now.getTime() - WINDOW_DAYS.max * DAY), now], after: null, days: WINDOW_DAYS.max };
  const span = Math.max(0, Math.min(WINDOW_DAYS.max * DAY, now.getTime() - liveAt.getTime()));
  return { before: [new Date(liveAt.getTime() - span), liveAt], after: [new Date(now.getTime() - span), now], days: Math.max(1, Math.round(span / DAY)) };
}

export type Verdict = "better" | "worse" | "same" | "early" | "not_live";

/**
 * Did the new way help? Faster (median time to done at least 15% shorter) or more on time (5 points) without more
 * reopened work counts as better; slower or less on time as worse. Too few tasks on either side is "early".
 */
export function verdict(before: Measure, after: Measure | null): Verdict {
  if (!after) return "not_live";
  if (before.done < ENOUGH || after.done < ENOUGH) return "early";
  let score = 0;
  if (before.cycleDays !== null && after.cycleDays !== null) {
    if (after.cycleDays <= before.cycleDays * 0.85) score++;
    if (after.cycleDays >= before.cycleDays * 1.15) score--;
  }
  if (before.onTimeRate !== null && after.onTimeRate !== null) {
    if (after.onTimeRate >= before.onTimeRate + 0.05) score++;
    if (after.onTimeRate <= before.onTimeRate - 0.05) score--;
  }
  if (before.reopenRate !== null && after.reopenRate !== null && after.reopenRate >= before.reopenRate + 0.1) score--;
  return score > 0 ? "better" : score < 0 ? "worse" : "same";
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A finished task as the figures need it: who may read it, which process it is, and its times. */
type Candidate = Pick<TaskRow, "id" | "code" | "title" | "labels" | "project_id" | "owner_id" | "assignee_id" | "team_id" | "created_at" | "due_at"> & {
  completed_at: Date;
  process_id: string | null;
  started_at: Date | null;
  on_time: boolean | null;
};
/** Finished tasks read for the figures, newest first: far above a quarter of a company's work. */
const CANDIDATES_MAX = 50_000;

/** Tasks finished since `since` that the reader may open, with what is needed to tell which process they belong to. */
async function finishedSince(c: PoolClient, p: Principal, since: Date): Promise<Candidate[]> {
  const r = await c.query<Candidate>(
    `SELECT id, code, title, labels, project_id, owner_id, assignee_id, team_id, created_at, due_at, completed_at, process_id, started_at,
            CASE WHEN due_at IS NULL THEN NULL
                 ELSE completed_at < date_trunc('day', due_at AT TIME ZONE ${TZ_SQL}) AT TIME ZONE ${TZ_SQL} + interval '1 day' END AS on_time
       FROM tasks WHERE status = 'done' AND completed_at >= $1 ORDER BY completed_at DESC LIMIT ${CANDIDATES_MAX}`,
    [since],
  );
  return r.rows.filter((t) => canReadTask(p, t));
}

/** What is known about these tasks beyond their own row: reopened, AI worked on them, tokens, sent back. */
async function factsOf(c: PoolClient, tasks: Candidate[]): Promise<Map<string, TaskFact>> {
  const ids = tasks.map((t) => t.id);
  const out = new Map<string, TaskFact>();
  if (!ids.length) return out;
  const [reopened, runs, assists] = await Promise.all([
    c.query<{ id: string }>(
      // Back from done: the status edited, or the card moved on the board ("moved" {from, to}; a move between two
      // columns of one status carries `column` and is not one).
      `SELECT DISTINCT entity_id AS id FROM activity WHERE entity_type = 'task' AND entity_id = ANY($1) AND (
         (action = 'updated' AND changes->'status'->>'from' = 'done' AND changes->'status'->>'to' <> 'done')
         OR (action = 'moved' AND NOT changes ? 'column' AND changes->>'from' = 'done' AND changes->>'to' <> 'done'))`,
      [ids],
    ),
    c.query<{ task_id: string; first_at: Date; tokens: string; sent_back: string }>(
      `WITH r AS (
         SELECT task_id, created_at,
                COALESCE((usage->>'inputTokens')::bigint, 0) + COALESCE((usage->>'outputTokens')::bigint, 0) AS tokens,
                (SELECT COALESCE(sum(COALESCE((s->>'sentBack')::int, 0)), 0) FROM jsonb_array_elements(steps) s)
                + (SELECT count(*) FROM jsonb_array_elements(steps) s
                     CROSS JOIN LATERAL jsonb_array_elements(COALESCE(s->'history', '[]'::jsonb)) h WHERE h->>'kind' = 'rework') AS sent_back
           FROM task_agent_runs WHERE task_id = ANY($1))
       SELECT task_id, min(created_at) AS first_at, sum(tokens) AS tokens, sum(sent_back) AS sent_back FROM r GROUP BY task_id`,
      [ids],
    ),
    c.query<{ task_id: string; first_at: Date; tokens: string }>("SELECT task_id, first_at, tokens FROM task_ai_assists WHERE task_id = ANY($1)", [ids]),
  ]);
  const re = new Set(reopened.rows.map((x) => x.id));
  const run = new Map(runs.rows.map((x) => [x.task_id, x]));
  const as = new Map(assists.rows.map((x) => [x.task_id, x]));
  for (const t of tasks) {
    const done = t.completed_at!;
    const r = run.get(t.id);
    const a = as.get(t.id);
    const rAi = !!r && r.first_at <= done;
    const aAi = !!a && a.first_at <= done;
    out.set(t.id, {
      id: t.id,
      assigneeId: t.assignee_id,
      createdAt: t.created_at,
      startedAt: t.started_at,
      completedAt: done,
      dueAt: t.due_at,
      onTime: t.on_time,
      reopened: re.has(t.id),
      ai: rAi || aAi,
      tokens: (rAi ? Number(r!.tokens) : 0) + (aAi ? Number(a!.tokens) : 0),
      sentBack: rAi ? Number(r!.sent_back) : 0,
    });
  }
  return out;
}

const inWindow = (f: TaskFact, w: [Date, Date]) => f.completedAt >= w[0] && f.completedAt < w[1];

export function processDto(x: ProcessRow) {
  return {
    id: x.id,
    name: x.name,
    description: x.description,
    departmentId: x.department_id,
    ownerId: x.owner_id,
    steps: x.steps,
    beforeSteps: x.before_steps,
    workflowId: x.workflow_id,
    match: matchOf(x.match),
    liveAt: x.live_at,
    template: x.template,
    createdAt: x.created_at,
    updatedAt: x.updated_at,
  };
}

/** Results of one process from the reader's tasks: both windows, the verdict, and (detail only) people and tasks. */
function results(x: ProcessRow, facts: TaskFact[], detail: boolean, tasks?: Map<string, Candidate>) {
  const w = windows(x.live_at);
  const mine = facts.filter((f) => belongs({ ...tasks!.get(f.id)! }, x));
  const before = measure(mine.filter((f) => inWindow(f, w.before)));
  const afterFacts = w.after ? mine.filter((f) => inWindow(f, w.after!)) : null;
  const after = afterFacts ? measure(afterFacts) : null;
  const base = { days: w.days, before, after, verdict: verdict(before, after) };
  if (!detail) return base;
  // Per person: the window that is now (since the new way, or the last quarter before it went live).
  const now = afterFacts ?? mine.filter((f) => inWindow(f, w.before));
  const byPerson = new Map<string, TaskFact[]>();
  for (const f of now) if (f.assigneeId) byPerson.set(f.assigneeId, [...(byPerson.get(f.assigneeId) ?? []), f]);
  const people = [...byPerson]
    .map(([userId, fs]) => ({ userId, ...measure(fs) }))
    .sort((a, b) => b.done - a.done)
    .slice(0, 30);
  const recent = mine.slice(0, 25).map((f) => {
    const t = tasks!.get(f.id)!;
    return {
      id: t.id,
      code: t.code,
      title: t.title,
      assigneeId: t.assignee_id,
      completedAt: f.completedAt,
      cycleDays: Math.round(((f.completedAt.getTime() - f.createdAt.getTime()) / DAY) * 10) / 10,
      onTime: f.onTime,
      reopened: f.reopened,
      ai: f.ai,
      tokens: f.tokens,
      sentBack: f.sentBack,
      after: !!x.live_at && f.completedAt >= x.live_at,
    };
  });
  return { ...base, people, recent };
}

async function getProcess(c: PoolClient, id: string): Promise<ProcessRow> {
  const r = await c.query<ProcessRow>("SELECT * FROM processes WHERE id = $1 AND NOT archived", [id]);
  if (!r.rows[0]) throw new NotFound("process not found");
  return r.rows[0];
}

/** The creator edits their process; people who manage the company's AI edit any. */
export const canEditProcess = (p: Principal, x: Pick<ProcessRow, "owner_id">) => x.owner_id === p.id || allowedAny(p, "ai.agent.manage", [{}]);

export async function listProcesses(c: PoolClient, p: Principal) {
  const rows = (await c.query<ProcessRow>("SELECT * FROM processes WHERE NOT archived ORDER BY department_id NULLS LAST, name")).rows;
  if (!rows.length) return { processes: [], canCreate: allowedAny(p, "project.create", [{}]) };
  const earliest = rows.reduce((m, x) => {
    const w = windows(x.live_at);
    return w.before[0] < m ? w.before[0] : m;
  }, new Date());
  const tasks = await finishedSince(c, p, earliest);
  const facts = [...(await factsOf(c, tasks)).values()];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return {
    processes: rows.map((x) => ({ ...processDto(x), canEdit: canEditProcess(p, x), results: results(x, facts, false, byId) })),
    canCreate: allowedAny(p, "project.create", [{}]),
  };
}

export async function oneProcess(c: PoolClient, p: Principal, id: string) {
  const x = await getProcess(c, id);
  const tasks = await finishedSince(c, p, windows(x.live_at).before[0]);
  const facts = [...(await factsOf(c, tasks)).values()];
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return { ...processDto(x), canEdit: canEditProcess(p, x), results: results(x, facts, true, byId) };
}

export interface ProcessInput {
  name: string;
  description?: string | undefined;
  departmentId?: string | null | undefined;
  steps: ProcessStep[];
  beforeSteps?: ProcessStep[] | null | undefined;
  workflowId?: string | null | undefined;
  match?: Partial<Match> | undefined;
  template?: string | null | undefined;
}

async function checkWorkflow(c: PoolClient, id: string | null | undefined) {
  if (!id) return null;
  const r = await c.query<{ archived: boolean }>("SELECT archived FROM agent_workflows WHERE id = $1", [id]);
  if (!r.rows[0] || r.rows[0].archived) throw new Invalid("that workflow does not exist");
  return id;
}

export async function createProcess(c: PoolClient, p: Principal, b: ProcessInput) {
  requireAny(p, "project.create", [{}]);
  const id = newId();
  const steps = validSteps(b.steps);
  const before = b.beforeSteps?.length ? validSteps(b.beforeSteps) : null;
  await c.query(
    `INSERT INTO processes (id, name, description, department_id, owner_id, steps, before_steps, workflow_id, match, template)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      id,
      b.name.trim(),
      b.description?.trim() ?? "",
      b.departmentId ?? null,
      p.id,
      JSON.stringify(steps),
      before ? JSON.stringify(before) : null,
      await checkWorkflow(c, b.workflowId),
      JSON.stringify(matchOf(b.match)),
      b.template ?? null,
    ],
  );
  await activity(c, "process", id, "created", { name: b.name.trim() });
  return oneProcess(c, p, id);
}

export async function updateProcess(c: PoolClient, p: Principal, id: string, b: { [K in keyof ProcessInput]?: ProcessInput[K] | undefined }) {
  const x = await getProcess(c, id);
  if (!canEditProcess(p, x)) throw new Forbidden("only the process's owner or an AI manager can change it");
  await c.query(
    `UPDATE processes SET name = $2, description = $3, department_id = $4, steps = $5, before_steps = $6, workflow_id = $7, match = $8, updated_at = now() WHERE id = $1`,
    [
      id,
      b.name?.trim() ?? x.name,
      b.description !== undefined ? b.description.trim() : x.description,
      b.departmentId !== undefined ? b.departmentId : x.department_id,
      JSON.stringify(b.steps ? validSteps(b.steps) : x.steps),
      b.beforeSteps !== undefined ? (b.beforeSteps?.length ? JSON.stringify(validSteps(b.beforeSteps)) : null) : x.before_steps ? JSON.stringify(x.before_steps) : null,
      b.workflowId !== undefined ? await checkWorkflow(c, b.workflowId) : x.workflow_id,
      JSON.stringify(b.match ? matchOf(b.match) : matchOf(x.match)),
    ],
  );
  await activity(c, "process", id, "updated", {});
  return oneProcess(c, p, id);
}

/** The new way starts today (or stops: back to measuring the current way only). Going live again starts a new "after"
 * period from that day: what changed while it was stopped would muddy the old one. The web asks before stopping. */
export async function setLive(c: PoolClient, p: Principal, id: string, live: boolean) {
  const x = await getProcess(c, id);
  if (!canEditProcess(p, x)) throw new Forbidden("only the process's owner or an AI manager can change it");
  await c.query("UPDATE processes SET live_at = $2, updated_at = now() WHERE id = $1", [id, live ? new Date() : null]);
  await activity(c, "process", id, live ? "live" : "paused", {});
  return oneProcess(c, p, id);
}

export async function archiveProcess(c: PoolClient, p: Principal, id: string) {
  const x = await getProcess(c, id);
  if (!canEditProcess(p, x)) throw new Forbidden("only the process's owner or an AI manager can change it");
  await c.query("UPDATE processes SET archived = true, updated_at = now() WHERE id = $1", [id]);
  await c.query("UPDATE tasks SET process_id = NULL WHERE process_id = $1", [id]);
  await activity(c, "process", id, "archived", {});
}

// ── On a task: which process it is, and handing it over ─────────────────────────────────────────────────────────

/**
 * The process a task is (said, or matched by its rules; a live one first), with the steps and who does each, so the
 * task's Agent card can say "this is Answer a customer ticket: AI drafts, Sam approves" and hand it to the workflow.
 */
export async function processForTask(c: PoolClient, p: Principal, taskId: string) {
  const t = (await c.query<TaskRow & { process_id: string | null }>(`SELECT ${TASK_COLS}, process_id FROM tasks WHERE id = $1`, [(await getTask(c, p, taskId)).id])).rows[0]!;
  const rows = (await c.query<ProcessRow>("SELECT * FROM processes WHERE NOT archived ORDER BY live_at DESC NULLS LAST, updated_at DESC")).rows;
  const hit = rows.find((x) => belongs(t, x));
  if (!hit) return { process: null };
  // A workflow archived since the process was saved is not offered.
  const flow = hit.workflow_id ? (await c.query<{ archived: boolean }>("SELECT archived FROM agent_workflows WHERE id = $1", [hit.workflow_id])).rows[0] : undefined;
  return {
    process: { id: hit.id, name: hit.name, steps: hit.steps, workflowId: flow && !flow.archived ? hit.workflow_id : null, liveAt: hit.live_at, said: t.process_id === hit.id },
  };
}

/** This task is the process's work: remember it, and give the task the process's workflow when it has none. */
export async function applyProcess(c: PoolClient, p: Principal, processId: string, taskId: string) {
  const x = await getProcess(c, processId);
  const t = await getTask(c, p, taskId);
  requireAny(p, "task.edit", [{ ownerId: t.owner_id, teamId: t.team_id }, ...(t.assignee_id ? [{ ownerId: t.assignee_id, teamId: t.team_id }] : [])]);
  await c.query("UPDATE tasks SET process_id = $2 WHERE id = $1", [t.id, x.id]);
  await activity(c, "task", t.id, "process_set", { processId: x.id });
  // A workflow archived since the process was saved is skipped: the task is still marked as the process's work.
  const flow = x.workflow_id ? (await c.query<{ archived: boolean }>("SELECT archived FROM agent_workflows WHERE id = $1", [x.workflow_id])).rows[0] : undefined;
  const wf = flow && !flow.archived && !t.workflow_id ? await setTaskWorkflow(c, p, t.id, x.workflow_id!) : null;
  return { processId: x.id, workflowId: wf?.workflowId ?? t.workflow_id, runId: wf?.run?.id ?? null };
}
