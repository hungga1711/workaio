"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import { useFormat, useT } from "@/lib/i18n/client";
import { Avatar, useDirectory } from "@/lib/people";
import { btn, btnGhost, btnSm, cx, input } from "@/lib/ui";
import {
  BotIcon,
  ChevronRightIcon,
  CollapseIcon,
  ExpandIcon,
  FolderIcon,
  HelpIcon,
  LinkIcon,
  MinusIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  WorkIcon,
} from "@/components/app/icons";
import { RunStatusChip, StepNode } from "@/components/workflows/bits";
import { duration } from "@/components/workflows/Graph";
import { curve, isLive, layout, merge, type AgentMap, type MapNode, type Placed } from "./model";

const NodeDetail = dynamic(() => import("./NodeDetail"), { ssr: false });

const WINDOWS = [7, 30, 90] as const;
const ZOOM = { min: 0.25, max: 1.6 } as const;
/** The smallest zoom the map opens at: cards stay legible; Fit goes below it. */
const READABLE = 0.7;

/**
 * AI › Map: every agent's work as a tree to look at, the way a deployment tool draws an application. The workspace
 * (or a project, or a task) on the left; to its right the tasks, the agent runs on them, each run's steps and the
 * questions they asked. A card shows who and what: the assignee, the workflow, its state, how long it worked and
 * waited. Click a card for its log, its questions and answers, its times. Drag to move, scroll or the buttons to zoom.
 * Tasks on a workspace or project map open in place (their subtasks, linked work and every step) with +.
 */
export function AgentMapView({ initial, task, project, days }: { initial: AgentMap; task?: string; project?: string; days: number }) {
  const t = useT();
  const router = useRouter();
  const [map, setMap] = useState(initial);
  const [opened, setOpened] = useState<string[]>([]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // A task just opened in place is brought into view once the new layout is drawn.
  const [focusNext, setFocusNext] = useState<string | null>(null);
  const [view, setView] = useState({ x: 40, y: 40, k: 1 });
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMap(initial);
    setOpened([]);
    setCollapsed(new Set());
    setSelected(null);
  }, [initial]);

  const L = useMemo(() => layout(map, collapsed), [map, collapsed]);
  const live = useMemo(() => map.nodes.some(isLive), [map]);

  // Fit the whole tree in the window, never larger than life.
  const fit = useCallback(() => {
    const el = box.current;
    if (!el || !L.width) return;
    const pad = 48;
    const k = Math.max(ZOOM.min, Math.min(1, (el.clientWidth - pad * 2) / L.width, (el.clientHeight - pad * 2) / L.height));
    setView({ k, x: Math.max(pad, (el.clientWidth - L.width * k) / 2), y: Math.max(pad, (el.clientHeight - L.height * k) / 2) });
  }, [L.width, L.height]);
  // On arrival: the whole tree when it fits at a readable size; otherwise readable, the root at the left edge and
  // the view centred on it (Fit still shows everything).
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current) return;
    fitted.current = true;
    const el = box.current;
    const root = L.placed.get(map.root);
    if (!el || !root || !L.width) return;
    const pad = 48;
    const whole = Math.min(1, (el.clientWidth - pad * 2) / L.width, (el.clientHeight - pad * 2) / L.height);
    if (whole >= READABLE) return fit();
    setView({ k: READABLE, x: pad, y: el.clientHeight / 2 - (root.y + root.h / 2) * READABLE });
  }, [fit, L, map.root]);
  useEffect(() => {
    fitted.current = false;
  }, [initial]);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const el = box.current;
    setView((v) => {
      const k = Math.min(ZOOM.max, Math.max(ZOOM.min, v.k * factor));
      const px = cx ?? (el ? el.clientWidth / 2 : 0);
      const py = cy ?? (el ? el.clientHeight / 2 : 0);
      return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
    });
  }, []);

  // Scroll pans, ctrl/⌘ + scroll (and a trackpad pinch) zooms at the pointer. Not passive: the page must not scroll.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top);
      } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button,a,input")) return;
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
    setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }));
  };
  const onPointerUp = () => {
    drag.current = null;
  };

  /** Bring a card to the middle of the window. */
  const focus = useCallback(
    (id: string) => {
      const p = L.placed.get(id);
      const el = box.current;
      if (!p || !el) return;
      setView((v) => ({ ...v, x: el.clientWidth / 2 - (p.x + p.w / 2) * v.k, y: el.clientHeight / 2 - (p.y + p.h / 2) * v.k }));
    },
    [L],
  );

  /** A task's own map, merged in place: its subtasks, linked work, and every run with its steps and questions. */
  const open = useCallback(
    async (id: string) => {
      setLoading(id);
      try {
        const m = await api<AgentMap>(`work/agent-map?task=${encodeURIComponent(id)}`);
        setMap((cur) => merge(cur, m));
        setOpened((o) => (o.includes(id) ? o : [...o, id]));
        setFocusNext(id);
        setCollapsed((c) => {
          const n = new Set(c);
          n.delete(id);
          return n;
        });
      } catch {
        /* the card stays as it was; its own page still opens */
      } finally {
        setLoading(null);
      }
    },
    [setMap],
  );

  // While an agent works or waits, the map reads itself again every 10 seconds (the tasks opened in place too).
  const refresh = useCallback(async () => {
    const qs = task ? `task=${encodeURIComponent(task)}` : `${project ? `project=${encodeURIComponent(project)}&` : ""}days=${days}`;
    try {
      let next = await api<AgentMap>(`work/agent-map?${qs}`);
      for (const id of opened) next = merge(next, await api<AgentMap>(`work/agent-map?task=${encodeURIComponent(id)}`));
      setMap(next);
    } catch {
      /* keep what is on screen */
    }
  }, [task, project, days, opened]);
  useEffect(() => {
    if (!live) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 10_000);
    return () => window.clearInterval(id);
  }, [live, refresh]);

  const toggle = (id: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  /** Collapse every run (steps hidden) or open everything. */
  const runIds = map.nodes.filter((n) => n.kind === "run").map((n) => n.id);
  const allRunsCollapsed = runIds.length > 0 && runIds.every((id) => collapsed.has(id));

  const matches = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (q.length < 2) return [];
    return [...L.placed.values()].filter((p) => searchText(p.node).includes(q)).map((p) => p.node.id);
  }, [query, L]);
  useEffect(() => {
    if (!focusNext || !L.placed.has(focusNext)) return;
    focus(focusNext);
    setFocusNext(null);
  }, [focusNext, L, focus]);

  // Bring the first match into view when the search changes, not on every live refresh.
  const focused = useRef("");
  useEffect(() => {
    const q = query.trim();
    if (!matches[0] || focused.current === q) return;
    focused.current = q;
    focus(matches[0]);
  }, [matches, focus, query]);

  const selectedNode = selected ? (map.nodes.find((n) => n.id === selected) ?? null) : null;
  const scopeHref = (q: string) => `/app/ai/map${q ? `?${q}` : ""}`;

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label={t("agentMap.scope")} className="text-ink-2 flex min-w-0 flex-wrap items-center gap-1 text-sm">
          <Link href={scopeHref(`days=${days}`)} className={cx("hover:text-ink rounded-md px-1.5 py-0.5", map.scope === "workspace" && "text-ink font-medium")}>
            {t("agentMap.workspace")}
          </Link>
          {map.scope !== "workspace" ? <ChevronRightIcon className="size-3.5" aria-hidden="true" /> : null}
          {map.scope === "project" ? <span className="text-ink font-medium">{rootLabel(map)}</span> : null}
          {map.scope === "task" ? <span className="text-ink font-medium">{rootLabel(map)}</span> : null}
        </nav>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="relative">
            <span className="sr-only">{t("agentMap.find")}</span>
            <SearchIcon className="text-ink-2 pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2" aria-hidden="true" />
            <input
              className={cx(input, "w-56 pl-8")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("agentMap.findPlaceholder")}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches[0]) setSelected(matches[0]);
              }}
            />
          </label>
          {map.scope !== "task" ? (
            <div role="group" aria-label={t("agentMap.window")} className="bg-hover flex rounded-full p-0.5">
              {WINDOWS.map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={d === days}
                  onClick={() => router.push(scopeHref(`${project ? `project=${encodeURIComponent(project)}&` : ""}days=${d}`))}
                  className={cx("h-7 rounded-full px-2.5 text-xs", d === days ? "bg-surface text-ink shadow-card font-medium" : "text-ink-2 hover:text-ink")}
                >
                  {t("agentMap.days", { count: d })}
                </button>
              ))}
            </div>
          ) : null}
          {runIds.length ? (
            <button
              type="button"
              className={cx(btn, btnSm)}
              onClick={() => setCollapsed((c) => (allRunsCollapsed ? new Set([...c].filter((id) => !runIds.includes(id))) : new Set([...c, ...runIds])))}
            >
              {allRunsCollapsed ? <ExpandIcon aria-hidden="true" /> : <CollapseIcon aria-hidden="true" />}
              {allRunsCollapsed ? t("agentMap.showSteps") : t("agentMap.hideSteps")}
            </button>
          ) : null}
          <button type="button" className={cx(btn, btnSm)} onClick={() => void refresh()}>
            <RefreshIcon aria-hidden="true" />
            {t("agentMap.refresh")}
          </button>
        </div>
      </div>

      <div
        ref={box}
        className="bg-ground shadow-card relative h-[calc(100dvh-15rem)] min-h-[480px] touch-none select-none overflow-hidden rounded-xl bg-[radial-gradient(var(--edge)_1px,transparent_1px)] bg-[size:22px_22px]"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {map.nodes.length <= 1 ? (
          <div className="text-ink-2 absolute inset-0 grid place-items-center p-8 text-center text-sm">
            <div className="max-w-sm">
              <BotIcon className="text-ink-2 mx-auto mb-3 size-8" aria-hidden="true" />
              <p className="text-ink font-medium">{t("agentMap.emptyTitle")}</p>
              <p className="mt-1">{t("agentMap.emptyBody")}</p>
              <Link href="/app/ai/workflows" className={cx(btn, btnSm, "mt-4")}>
                {t("agentMap.emptyCta")}
              </Link>
            </div>
          </div>
        ) : null}
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
          <svg width={L.width + 400} height={L.height + 40} className="pointer-events-none absolute left-0 top-0 overflow-visible" aria-hidden="true">
            {L.edges.map((e) => {
              const hot = e.kind !== "blocks" && isLive(e.to.node);
              const near = selected && (e.from.node.id === selected || e.to.node.id === selected);
              return (
                <path
                  key={`${e.from.node.id}>${e.to.node.id}>${e.kind}`}
                  d={curve(e.from, e.to)}
                  fill="none"
                  strokeWidth={near ? 2.25 : 1.5}
                  strokeDasharray={e.kind === "blocks" ? "3 5" : hot ? "6 10" : e.kind === "link" ? "2 4" : undefined}
                  className={cx(
                    e.kind === "blocks" ? "stroke-block/70" : hot ? "stroke-accent animate-flow" : near ? "stroke-ink-2" : "stroke-edge",
                    "transition-[stroke] duration-200",
                  )}
                />
              );
            })}
          </svg>
          {[...L.placed.values()].map((p) => (
            <Card
              key={p.node.id}
              p={p}
              selected={selected === p.node.id}
              match={matches.includes(p.node.id)}
              collapsed={collapsed.has(p.node.id)}
              loading={loading === p.node.id}
              opened={opened.includes(p.node.id) || map.root === p.node.id}
              onSelect={() => {
                if (drag.current?.moved) return;
                setSelected(p.node.id);
              }}
              onToggle={() => toggle(p.node.id)}
              onOpen={() => void open(p.node.id)}
            />
          ))}
        </div>

        <div className="bg-surface shadow-card absolute bottom-3 left-3 flex items-center gap-1 rounded-full p-1">
          <button type="button" className={cx(btnGhost, "size-8 rounded-full p-0")} onClick={() => zoomAt(1 / 1.2)} aria-label={t("agentMap.zoomOut")}>
            <MinusIcon aria-hidden="true" />
          </button>
          <span className="text-ink-2 w-11 text-center text-xs tabular-nums">{Math.round(view.k * 100)}%</span>
          <button type="button" className={cx(btnGhost, "size-8 rounded-full p-0")} onClick={() => zoomAt(1.2)} aria-label={t("agentMap.zoomIn")}>
            <PlusIcon aria-hidden="true" />
          </button>
          <button type="button" className={cx(btnGhost, btnSm, "rounded-full")} onClick={fit}>
            {t("agentMap.fit")}
          </button>
        </div>
        <Legend />
        {map.more ? <p className="text-ink-2 bg-surface shadow-card absolute right-3 top-3 rounded-full px-3 py-1 text-xs">{t("agentMap.more", { count: map.more })}</p> : null}
      </div>

      {selectedNode ? <NodeDetail key={selectedNode.id} node={selectedNode} map={map} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}

function rootLabel(map: AgentMap): string {
  const n = map.nodes.find((x) => x.id === map.root);
  if (!n) return "";
  if (n.kind === "project") return `${n.code} · ${n.name}`;
  if (n.kind === "task") return `${n.code} · ${n.title}`;
  return "";
}

function searchText(n: MapNode): string {
  switch (n.kind) {
    case "task":
      return `${n.code} ${n.title}`.toLocaleLowerCase();
    case "project":
      return `${n.code} ${n.name}`.toLocaleLowerCase();
    case "run":
      return n.workflowName.toLocaleLowerCase();
    case "step":
      return n.title.toLocaleLowerCase();
    case "link":
      return `${n.title} ${n.url}`.toLocaleLowerCase();
    default:
      return "";
  }
}

const STATE_EDGE: Record<string, string> = {
  running: "ring-accent/60 shadow-[0_0_0_4px_var(--accent-wash)]",
  waiting: "ring-warn/50",
  failed: "ring-block/50",
};

function Card({
  p,
  selected,
  match,
  collapsed,
  loading,
  opened,
  onSelect,
  onToggle,
  onOpen,
}: {
  p: Placed;
  selected: boolean;
  match: boolean;
  collapsed: boolean;
  loading: boolean;
  opened: boolean;
  onSelect: () => void;
  onToggle: () => void;
  onOpen: () => void;
}) {
  const t = useT();
  const n = p.node;
  const state = n.kind === "step" ? n.state : n.kind === "run" ? runState(n.status) : n.kind === "task" && n.lastRun ? runState(n.lastRun.status) : null;
  const canOpen = n.kind === "task" && n.more && !opened;
  return (
    <div className="absolute" style={{ left: p.x, top: p.y, width: p.w, height: p.h }}>
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className={cx(
          "bg-surface shadow-card hover:shadow-lift ring-hairline flex size-full min-w-0 flex-col items-stretch justify-center gap-1 overflow-hidden rounded-[14px] px-3 py-2 text-left ring-1 transition-[box-shadow,transform] duration-200 motion-safe:hover:-translate-y-px",
          state ? STATE_EDGE[state] : null,
          selected && "ring-accent ring-2",
          match && !selected && "ring-warn ring-2",
        )}
      >
        <CardBody n={n} />
      </button>
      {p.children.length ? (
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? t("agentMap.expand") : t("agentMap.collapse")}
          aria-expanded={!collapsed}
          className="bg-surface shadow-card text-ink-2 hover:text-ink ring-hairline absolute -right-3 top-1/2 grid h-6 min-w-6 -translate-y-1/2 place-items-center rounded-full px-1 text-[11px] font-medium tabular-nums ring-1"
        >
          {collapsed ? p.children.length : <MinusIcon className="size-3" aria-hidden="true" />}
        </button>
      ) : null}
      {/* Open in place: the task's own map (subtasks, linked work, every step), whether or not runs already hang off it. */}
      {canOpen ? (
        <button
          type="button"
          onClick={onOpen}
          aria-label={t("agentMap.openHere")}
          title={t("agentMap.openHere")}
          className="bg-surface shadow-card text-ink-2 hover:text-accent-text ring-hairline absolute -top-2.5 right-3 inline-flex h-5 items-center gap-1 rounded-full px-1.5 text-[11px] font-medium ring-1"
        >
          {loading ? <span className="bg-accent size-2 animate-pulse rounded-full" /> : <PlusIcon className="size-3" aria-hidden="true" />}
          {t("agentMap.open")}
        </button>
      ) : null}
    </div>
  );
}

const runState = (s: string) =>
  s === "running" || s === "queued" ? "running" : s === "waiting_approval" || s === "waiting_input" || s === "paused" ? "waiting" : s === "failed" ? "failed" : null;

const kindTile = "grid size-7 shrink-0 place-items-center rounded-lg [&_svg]:size-3.5";

function CardBody({ n }: { n: MapNode }) {
  const t = useT();
  const f = useFormat();
  const dir = useDirectory();
  switch (n.kind) {
    case "workspace":
      return (
        <>
          <Head
            tile={
              <span className={cx(kindTile, "bg-selected text-ink")}>
                <WorkIcon />
              </span>
            }
            title={t("agentMap.workspace")}
          />
          <Meta>{t("agentMap.counts", { tasks: n.tasks, runs: n.runs })}</Meta>
        </>
      );
    case "group":
      return (
        <>
          <Head
            tile={
              <span className={cx(kindTile, "bg-selected text-ink-2")}>
                <FolderIcon />
              </span>
            }
            title={t("agentMap.noProject")}
          />
          <Meta>{t("agentMap.counts", { tasks: n.tasks, runs: n.runs })}</Meta>
        </>
      );
    case "project":
      return (
        <>
          <Head
            tile={
              <span className={cx(kindTile, "bg-accent-wash text-accent-text")}>
                <FolderIcon />
              </span>
            }
            eyebrow={n.code}
            title={n.name}
          />
          <Meta>
            {t("agentMap.counts", { tasks: n.tasks, runs: n.runs })}
            {n.active ? <span className="text-accent-text"> · {t("agentMap.activeCount", { count: n.active })}</span> : null}
          </Meta>
        </>
      );
    case "task":
      return (
        <>
          <span className="flex w-full min-w-0 items-center gap-2">
            <span className="text-ink-2 font-mono text-[11px]">{n.code}</span>
            <span
              className={cx(
                "rounded-full px-1.5 text-[11px] leading-[18px]",
                n.status === "done"
                  ? "bg-ok-wash text-ok"
                  : n.status === "in_progress"
                    ? "bg-accent-wash text-accent-text"
                    : n.status === "review"
                      ? "bg-violet-wash text-violet-text"
                      : "bg-hover text-ink-soft",
              )}
            >
              {f.status(n.status)}
            </span>
            {n.lastRun ? (
              <span className="ml-auto">
                <MiniRun status={n.lastRun.status} count={n.runs} />
              </span>
            ) : null}
          </span>
          <span className="text-ink line-clamp-2 text-[13px] font-medium leading-snug">{n.title}</span>
          <span className="text-ink-2 flex w-full min-w-0 items-center gap-1.5 text-xs">
            {n.assigneeId ? (
              <>
                <Avatar id={n.assigneeId} size="xs" />
                <span className="truncate">{dir.short(n.assigneeId)}</span>
              </>
            ) : (
              <span>{t("agentMap.unassigned")}</span>
            )}
            {n.dueAt ? <span className="ml-auto shrink-0">{f.dueLabel(n.dueAt)?.text}</span> : null}
          </span>
        </>
      );
    case "run":
      return (
        <>
          <span className="flex w-full min-w-0 items-center gap-2">
            <span className={cx(kindTile, "bg-violet-wash text-violet-text")}>
              <BotIcon />
            </span>
            <span className="text-ink min-w-0 flex-1 truncate text-[13px] font-medium">{n.workflowName}</span>
          </span>
          <span className="flex w-full min-w-0 items-center gap-2">
            <RunStatusChip status={n.status} />
            <span className="text-ink-2 text-xs tabular-nums">
              {n.stepsDone}/{n.steps}
            </span>
            <span className="bg-progress-track h-1 min-w-6 flex-1 overflow-hidden rounded-full">
              <span
                className={cx("block h-full rounded-full", n.status === "failed" ? "bg-block" : n.status === "done" ? "bg-ok-fill" : "bg-accent")}
                style={{ width: `${n.steps ? (n.stepsDone / n.steps) * 100 : 0}%` }}
              />
            </span>
          </span>
          <span className="text-ink-2 flex w-full min-w-0 items-center gap-1.5 text-xs">
            <Avatar id={n.startedBy} size="xs" />
            <span className="truncate">
              {n.host === "company" || n.runner === "server" ? t("agentMap.companyAi") : t("agentMap.computerOf", { name: dir.short(n.claimedBy ?? n.startedBy) })}
            </span>
            <span className="ml-auto shrink-0 tabular-nums">{n.workMs ? duration(n.workMs / 1000) : f.ago(n.createdAt)}</span>
          </span>
        </>
      );
    case "step":
      return (
        <>
          <span className="flex w-full min-w-0 items-center gap-2">
            <StepNode kind={n.stepKind} size="sm" />
            <span className="text-ink-2 text-[11px] tabular-nums">{n.index + 1}</span>
            <span className="text-ink min-w-0 flex-1 truncate text-[13px] font-medium">{n.title}</span>
          </span>
          <span className="text-ink-2 flex w-full min-w-0 items-center gap-1.5 text-xs">
            <span
              className={cx(
                "font-medium",
                n.state === "done" ? "text-ok" : n.state === "failed" ? "text-block" : n.state === "running" ? "text-accent-text" : n.state === "waiting" ? "text-warn" : "",
              )}
            >
              {t(`agentMap.state.${n.state}`)}
            </span>
            {n.workMs ? <span className="tabular-nums">· {duration(n.workMs / 1000)}</span> : null}
            {n.waitedMs >= 1000 ? <span className="tabular-nums">· {t("agentMap.waited", { time: duration(n.waitedMs / 1000) })}</span> : null}
            {n.sentBack ? <span className="text-warn">· ↺{n.sentBack}</span> : null}
            <span className="ml-auto flex shrink-0 -space-x-1">
              {(n.approverId ? [n.approverId] : n.people).slice(0, 3).map((id) => (
                <Avatar key={id} id={id} size="xs" />
              ))}
            </span>
          </span>
        </>
      );
    case "ask":
      return (
        <>
          <span className="flex w-full min-w-0 items-center gap-2">
            <span className={cx(kindTile, "bg-warn-wash text-warn")}>
              <HelpIcon />
            </span>
            <span className="text-ink min-w-0 flex-1 truncate text-[13px] font-medium">{t("agentMap.questions", { count: n.questions })}</span>
          </span>
          <span className="text-ink-2 flex w-full min-w-0 items-center gap-1.5 text-xs">
            <span className={n.outcome === null ? "text-warn font-medium" : ""}>{t(`agentMap.outcome.${n.outcome ?? "open"}`)}</span>
            {n.answeredBy ? (
              <span className="ml-auto flex items-center gap-1">
                <Avatar id={n.answeredBy} size="xs" />
              </span>
            ) : null}
          </span>
        </>
      );
    case "link":
      return (
        <>
          <span className="flex w-full min-w-0 items-center gap-2">
            <span className={cx(kindTile, "bg-selected text-ink-2")}>
              <LinkIcon />
            </span>
            <span className="text-ink min-w-0 flex-1 truncate text-[13px] font-medium">{n.title}</span>
          </span>
          <span className="text-ink-2 truncate text-xs">
            {n.provider} · {n.linkKind}
            {n.state ? ` · ${n.state}` : ""}
          </span>
        </>
      );
  }
}

function Head({ tile, title, eyebrow }: { tile: React.ReactNode; title: string; eyebrow?: string }) {
  return (
    <span className="flex w-full min-w-0 items-center gap-2">
      {tile}
      <span className="min-w-0">
        {eyebrow ? <span className="text-ink-2 block font-mono text-[11px]">{eyebrow}</span> : null}
        <span className="text-ink block truncate text-[13px] font-medium">{title}</span>
      </span>
    </span>
  );
}

function Meta({ children }: { children: React.ReactNode }) {
  return <span className="text-ink-2 truncate text-xs">{children}</span>;
}

function MiniRun({ status, count }: { status: string; count: number }) {
  const t = useT();
  const s = runState(status);
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 text-[11px]",
        s === "running" ? "text-accent-text" : s === "waiting" ? "text-warn" : s === "failed" ? "text-block" : "text-ink-2",
      )}
      title={t(`workflows.status.${status as "done"}`)}
    >
      <BotIcon className="size-3" aria-hidden="true" />
      {count}
    </span>
  );
}

function Legend() {
  const t = useT();
  const item = "flex items-center gap-1.5";
  return (
    <div className="text-ink-2 bg-surface shadow-card absolute bottom-3 right-3 hidden items-center gap-3 rounded-full px-3 py-1.5 text-[11px] md:flex">
      <span className={item}>
        <span className="bg-accent size-2 rounded-full" />
        {t("agentMap.legend.working")}
      </span>
      <span className={item}>
        <span className="bg-warn size-2 rounded-full" />
        {t("agentMap.legend.waiting")}
      </span>
      <span className={item}>
        <span className="bg-ok size-2 rounded-full" />
        {t("agentMap.legend.done")}
      </span>
      <span className={item}>
        <span className="bg-block size-2 rounded-full" />
        {t("agentMap.legend.failed")}
      </span>
      <span className={item}>
        <svg width="18" height="6" aria-hidden="true">
          <path d="M0 3h18" className="stroke-block/70" strokeDasharray="3 3" strokeWidth="1.5" />
        </svg>
        {t("agentMap.legend.blocks")}
      </span>
    </div>
  );
}
