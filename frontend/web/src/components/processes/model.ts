/** GET work/processes, work/processes/:id (backend work/processes.ts). */
export type Who = "person" | "ai" | "together" | "approval";
export const WHO: Who[] = ["ai", "together", "person", "approval"];

export interface ProcessStep {
  key: string;
  title: string;
  who: Who;
  personId?: string;
  note?: string;
}
export interface Match {
  labels: string[];
  words: string[];
  projectIds: string[];
}
export interface Measure {
  done: number;
  cycleDays: number | null;
  workDays: number | null;
  dated: number;
  onTimeRate: number | null;
  reopenRate: number | null;
  aiShare: number | null;
  tokensPerTask: number | null;
  sentBackPerTask: number | null;
}
export type Verdict = "better" | "worse" | "same" | "early" | "not_live";
export interface Results {
  days: number;
  before: Measure;
  after: Measure | null;
  verdict: Verdict;
  people?: ({ userId: string } & Measure)[];
  recent?: {
    id: string;
    code: string;
    title: string;
    assigneeId: string | null;
    completedAt: string;
    cycleDays: number;
    onTime: boolean | null;
    reopened: boolean;
    ai: boolean;
    tokens: number;
    sentBack: number;
    after: boolean;
  }[];
}
export interface Process {
  id: string;
  name: string;
  description: string;
  departmentId: string | null;
  ownerId: string;
  steps: ProcessStep[];
  beforeSteps: ProcessStep[] | null;
  workflowId: string | null;
  match: Match;
  liveAt: string | null;
  template: string | null;
  canEdit: boolean;
  results: Results;
}
export interface ProcessTemplate {
  key: string;
  department: string;
  name: string;
  description: string;
  workflow: string;
  words: string[];
  before: ProcessStep[];
  after: ProcessStep[];
}

/** Change from before to after as a ratio (−0.4 = 40% less), or null when either side is unknown or zero. */
export function change(before: number | null | undefined, after: number | null | undefined): number | null {
  if (before == null || after == null || before === 0) return null;
  return (after - before) / before;
}

/** For a figure where less is better (days, reopened, sent back, tokens), whether the change is good. */
export const lowerIsBetter = new Set<keyof Measure>(["cycleDays", "workDays", "reopenRate", "tokensPerTask", "sentBackPerTask"]);

/** How much of the work the AI does: its own steps count one, steps done together a half. */
export function aiPart(steps: Pick<ProcessStep, "who">[]): number {
  if (!steps.length) return 0;
  return steps.reduce((n, s) => n + (s.who === "ai" ? 1 : s.who === "together" ? 0.5 : 0), 0) / steps.length;
}

/** Words a department's name usually has, to put a template's process in the company's own department. */
export const DEPT_HINTS: Record<string, string[]> = {
  support: ["support", "customer", "success", "service", "cskh", "chăm sóc"],
  marketing: ["marketing", "growth", "brand", "product & marketing"],
  engineering: ["engineering", "development", "tech", "kỹ thuật", "it"],
  finance: ["finance", "accounting", "kế toán", "tài chính"],
  hr: ["hr", "people", "human", "nhân sự"],
  sales: ["sales", "business", "kinh doanh"],
  legal: ["legal", "pháp chế", "pháp lý"],
};
export function departmentFor<D extends { name: string }>(key: string, departments: D[]): D | undefined {
  const hints = DEPT_HINTS[key] ?? [];
  return departments.find((d) => {
    const n = d.name.toLowerCase();
    return hints.some((h) => (h.length <= 3 ? n.split(/[^\p{L}]+/u).includes(h) : n.includes(h)));
  });
}
