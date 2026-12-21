import type { RunStatus, RunStep, StepKind } from "@/components/workflows/types";

/** GET work/agent-map (backend work/agent-map.ts): the workspace's, a project's or a task's agent work as a tree. */
export type MapNode =
  | { kind: "workspace"; id: string; tasks: number; runs: number }
  | { kind: "project"; id: string; code: string; name: string; tasks: number; runs: number; active: number }
  | { kind: "group"; id: string; label: "no_project"; tasks: number; runs: number }
  | {
      kind: "task";
      id: string;
      code: string;
      title: string;
      status: "todo" | "in_progress" | "review" | "done" | "cancelled";
      priority: string;
      assigneeId: string | null;
      ownerId: string;
      dueAt: string | null;
      progress: number | null;
      projectId: string | null;
      parentId: string | null;
      workflowId: string | null;
      runs: number;
      lastRun: { status: RunStatus; at: string } | null;
      more: boolean;
    }
  | {
      kind: "run";
      id: string;
      taskId: string;
      workflowId: string | null;
      workflowName: string;
      status: RunStatus;
      runner: "server" | "local";
      host: "person" | "company";
      startedBy: string;
      claimedBy: string | null;
      createdAt: string;
      finishedAt: string | null;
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
      stepKind: StepKind;
      state: RunStep["state"];
      startedAt: string | null;
      finishedAt: string | null;
      workMs: number;
      waitedMs: number;
      waitingSince: string | null;
      approver: string | null;
      approverId: string | null;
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
      askedAt: string;
      answeredBy: string | null;
      answeredAt: string | null;
    }
  | { kind: "link"; id: string; taskId: string; provider: string; linkKind: string; url: string; title: string; state: string | null };

export type NodeKind = MapNode["kind"];
export type EdgeKind = "contains" | "subtask" | "run" | "step" | "ask" | "link" | "blocks";
export interface MapEdge {
  from: string;
  to: string;
  kind: EdgeKind;
}
export interface AgentMap {
  root: string;
  scope: "workspace" | "project" | "task";
  days: number | null;
  nodes: MapNode[];
  edges: MapEdge[];
  more: number;
}

export const ACTIVE_RUN: RunStatus[] = ["queued", "running", "waiting_approval", "waiting_input", "paused"];

/** Card sizes on the canvas, by kind (px at zoom 1). */
export const SIZE: Record<NodeKind, { w: number; h: number }> = {
  workspace: { w: 232, h: 72 },
  project: { w: 248, h: 80 },
  group: { w: 232, h: 72 },
  task: { w: 280, h: 104 },
  run: { w: 280, h: 104 },
  step: { w: 260, h: 76 },
  ask: { w: 220, h: 64 },
  link: { w: 248, h: 64 },
};
/** Gap between columns (where the connectors run) and between cards in a column. */
export const GAP = { x: 88, y: 16 } as const;

export interface Placed {
  node: MapNode;
  x: number;
  y: number;
  w: number;
  h: number;
  depth: number;
  /** Cards drawn under it (before collapsing). */
  children: string[];
  parent: string | null;
}
export interface Layout {
  placed: Map<string, Placed>;
  /** Tree connectors (parent → child) and the extra ones (a dependency), each between two drawn cards. */
  edges: { from: Placed; to: Placed; kind: EdgeKind }[];
  width: number;
  height: number;
}

const TREE: EdgeKind[] = ["contains", "subtask", "run", "step", "ask", "link"];

/** The order children are drawn in, top to bottom: work around the task first, then the agents, then what they asked. */
const ORDER: Record<NodeKind, number> = { workspace: 0, project: 1, group: 2, task: 3, link: 4, run: 5, step: 6, ask: 7 };

/**
 * A tidy left-to-right tree, the way a deployment tool draws an application: one column per level, each leaf on its
 * own row, a parent centred on its children. Each card is placed once, under the first parent that reaches it;
 * edges that are not part of the tree (a dependency) are drawn between the placed cards. Children of a collapsed
 * card are left out, and so is anything only they lead to.
 */
export function layout(map: Pick<AgentMap, "root" | "nodes" | "edges">, collapsed: ReadonlySet<string> = new Set()): Layout {
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const kids = new Map<string, string[]>();
  for (const e of map.edges) if (TREE.includes(e.kind) && byId.has(e.from) && byId.has(e.to)) kids.set(e.from, [...(kids.get(e.from) ?? []), e.to]);
  for (const [k, list] of kids)
    kids.set(
      k,
      [...new Set(list)].sort((a, b) => ORDER[byId.get(a)!.kind] - ORDER[byId.get(b)!.kind] || sortKey(byId.get(a)!) - sortKey(byId.get(b)!)),
    );

  // Breadth first, so a card sits at its shortest distance from the root.
  const parent = new Map<string, string | null>([[map.root, null]]);
  const depth = new Map<string, number>([[map.root, 0]]);
  const children = new Map<string, string[]>();
  const queue = byId.has(map.root) ? [map.root] : [];
  while (queue.length) {
    const id = queue.shift()!;
    const mine: string[] = [];
    for (const k of kids.get(id) ?? []) {
      if (parent.has(k)) continue;
      parent.set(k, id);
      depth.set(k, depth.get(id)! + 1);
      mine.push(k);
      queue.push(k);
    }
    children.set(id, mine);
  }

  const colW: number[] = [];
  for (const [id, d] of depth) colW[d] = Math.max(colW[d] ?? 0, SIZE[byId.get(id)!.kind].w);
  const colX: number[] = [];
  colW.forEach((w, d) => (colX[d] = d === 0 ? 0 : colX[d - 1]! + colW[d - 1]! + GAP.x));

  const placed = new Map<string, Placed>();
  const shownKids = (id: string) => (collapsed.has(id) ? [] : (children.get(id) ?? []));
  const shift = (id: string, dy: number) => {
    const p = placed.get(id);
    if (p) p.y += dy;
    for (const c of shownKids(id)) shift(c, dy);
  };
  let cursor = 0;
  const place = (id: string) => {
    const node = byId.get(id)!;
    const { w, h } = SIZE[node.kind];
    const d = depth.get(id)!;
    const shown = shownKids(id);
    const start = cursor;
    let y = cursor;
    if (shown.length) {
      shown.forEach(place);
      const first = placed.get(shown[0]!)!;
      const last = placed.get(shown[shown.length - 1]!)!;
      y = (first.y + first.h / 2 + last.y + last.h / 2) / 2 - h / 2;
      // Taller than its children's block: the block moves down so the card does not reach into the row above.
      if (y < start) {
        const lift = start - y;
        for (const c of shown) shift(c, lift);
        cursor += lift;
        y = start;
      }
    }
    cursor = Math.max(cursor, y + h + GAP.y);
    placed.set(id, { node, x: colX[d]! + (colW[d]! - w) / 2, y, w, h, depth: d, children: children.get(id) ?? [], parent: parent.get(id) ?? null });
  };
  if (byId.has(map.root)) place(map.root);

  const edges: Layout["edges"] = [];
  for (const p of placed.values()) if (p.parent && placed.has(p.parent)) edges.push({ from: placed.get(p.parent)!, to: p, kind: edgeKind(map.edges, p.parent, p.node.id) });
  for (const e of map.edges) if (e.kind === "blocks" && placed.has(e.from) && placed.has(e.to)) edges.push({ from: placed.get(e.from)!, to: placed.get(e.to)!, kind: "blocks" });

  let width = 0;
  let height = 0;
  for (const p of placed.values()) {
    width = Math.max(width, p.x + p.w);
    height = Math.max(height, p.y + p.h);
  }
  return { placed, edges, width, height };
}

const edgeKind = (edges: MapEdge[], from: string, to: string): EdgeKind => edges.find((e) => e.from === from && e.to === to && e.kind !== "blocks")?.kind ?? "contains";

/** Within a kind: steps and questions in order, runs newest first, the rest as the server sent them. */
function sortKey(n: MapNode): number {
  if (n.kind === "step") return n.index;
  if (n.kind === "ask") return n.step * 100 + n.round;
  if (n.kind === "run") return -Date.parse(n.createdAt);
  return 0;
}

/**
 * A task's own map merged into the one on screen (a task opened in place on a workspace or project map): its nodes
 * replace the lighter copies, its edges are added once.
 */
export function merge(base: AgentMap, add: AgentMap): AgentMap {
  const nodes = new Map(base.nodes.map((n) => [n.id, n]));
  for (const n of add.nodes) nodes.set(n.id, n);
  const key = (e: MapEdge) => `${e.from}>${e.to}>${e.kind}`;
  const seen = new Set(base.edges.map(key));
  const edges = [...base.edges];
  for (const e of add.edges)
    if (!seen.has(key(e))) {
      seen.add(key(e));
      edges.push(e);
    }
  return { ...base, nodes: [...nodes.values()], edges };
}

/** The connector between two cards: from the right edge's middle to the left edge's middle, an S-curve. */
export function curve(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): string {
  const x1 = a.x + a.w;
  const y1 = a.y + a.h / 2;
  const x2 = b.x;
  const y2 = b.y + b.h / 2;
  if (x2 <= x1) {
    // Same column or backwards (a dependency): loop out to the right and back in.
    const r = Math.min(90, Math.max(30, Math.abs(y2 - y1) / 5));
    return `M ${x1} ${y1} C ${x1 + r} ${y1}, ${x2 + b.w + r} ${y2}, ${x2 + b.w} ${y2}`;
  }
  const mid = (x2 - x1) / 2;
  return `M ${x1} ${y1} C ${x1 + mid} ${y1}, ${x2 - mid} ${y2}, ${x2} ${y2}`;
}

/** Whether anything under this node (or the node) is at work or waiting for people, for the live connectors. */
export function isLive(n: MapNode): boolean {
  if (n.kind === "run") return ACTIVE_RUN.includes(n.status);
  if (n.kind === "step") return n.state === "running" || n.state === "waiting";
  if (n.kind === "task") return !!n.lastRun && ACTIVE_RUN.includes(n.lastRun.status);
  if (n.kind === "ask") return n.outcome === null;
  if (n.kind === "project") return n.active > 0;
  return false;
}
