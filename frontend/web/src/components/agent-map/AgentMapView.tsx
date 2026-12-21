"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import { useT } from "@/lib/i18n/client";
import { btn, btnGhost, btnSm, cx, input } from "@/lib/ui";
import { BotIcon, ChevronRightIcon, CollapseIcon, ExpandIcon, MinusIcon, PlusIcon, RefreshIcon, SearchIcon } from "@/components/app/icons";
import { Card, EDGE, Legend, Minimap, nodeState, Summary } from "./Card";
import { curve, layout, merge, isLive, type AgentMap, type MapNode } from "./model";

const NodeDetail = dynamic(() => import("./NodeDetail"), { ssr: false });

const ZOOM = { min: 0.25, max: 1.6 } as const;
/** The smallest zoom the map opens at: cards stay legible; Fit goes below it. */
const READABLE = 0.7;

/**
 * A task's agent map (Tasks › a task › Agent map): the task on the left; to its right its subtasks, the tasks it waits
 * on, its linked work, the agent runs on it, each run's steps and the questions they asked, the way a deployment tool
 * draws an application. A card shows who and what: the assignee, the workflow, its state, how long it worked and
 * waited. Click a card for its log, its questions and answers, its times. Drag to move, scroll or the buttons to zoom.
 * A subtask opens in place (its own runs and steps) with + Open.
 */
export function AgentMapView({ initial, task }: { initial: AgentMap; task: string }) {
  const t = useT();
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
  const [boxSize, setBoxSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBoxSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
    // The legend sits across the top: the tree starts below it.
    const pad = 48;
    const top = 72;
    const k = Math.max(ZOOM.min, Math.min(1, (el.clientWidth - pad * 2) / L.width, (el.clientHeight - top - pad) / L.height));
    setView({ k, x: Math.max(pad, (el.clientWidth - L.width * k) / 2), y: Math.max(top, top + (el.clientHeight - top - pad - L.height * k) / 2) });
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
        const m = await api<AgentMap>(`work/tasks/${encodeURIComponent(id)}/agent-map`);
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
    try {
      let next = await api<AgentMap>(`work/tasks/${encodeURIComponent(task)}/agent-map`);
      for (const id of opened) next = merge(next, await api<AgentMap>(`work/tasks/${encodeURIComponent(id)}/agent-map`));
      setMap(next);
    } catch {
      /* keep what is on screen */
    }
  }, [task, opened]);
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

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <RootCrumb map={map} />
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

      <Summary nodes={map.nodes} />

      <div
        ref={box}
        className="bg-lane ring-hairline relative h-[calc(100dvh-15rem)] min-h-[480px] touch-none select-none overflow-hidden rounded-2xl bg-[radial-gradient(color-mix(in_oklab,var(--ink-2)_28%,transparent)_1.2px,transparent_1.4px)] bg-[size:20px_20px] shadow-[inset_0_1px_3px_rgb(0_0_0/0.06)] ring-1"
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
              const near = !!selected && (e.from.node.id === selected || e.to.node.id === selected);
              const look = e.kind === "blocks" ? { stroke: "stroke-block/70", dash: "4 5", flow: false } : EDGE[nodeState(e.to.node)];
              const end = { x: e.to.x, y: e.to.y + e.to.h / 2 };
              return (
                <g key={`${e.from.node.id}>${e.to.node.id}>${e.kind}`}>
                  <path
                    d={curve(e.from, e.to)}
                    fill="none"
                    strokeWidth={near ? 3 : 2}
                    strokeLinecap="round"
                    strokeDasharray={look.dash}
                    className={cx(look.stroke, look.flow && "animate-flow", "transition-[stroke-width] duration-200")}
                  />
                  {e.kind !== "blocks" ? <circle cx={end.x} cy={end.y} r={3.5} className={cx("fill-surface", look.stroke)} strokeWidth={2} /> : null}
                </g>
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
        <Minimap
          placed={[...L.placed.values()]}
          width={L.width}
          height={L.height}
          view={view}
          box={boxSize}
          onGo={(x, y) => setView((v) => ({ ...v, x: boxSize.w / 2 - x * v.k, y: boxSize.h / 2 - y * v.k }))}
        />
        {map.more ? <p className="text-ink-2 bg-surface shadow-card absolute right-3 top-3 rounded-full px-3 py-1 text-xs">{t("agentMap.more", { count: map.more })}</p> : null}
      </div>

      {selectedNode ? <NodeDetail key={selectedNode.id} node={selectedNode} map={map} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}

/** Where the map is: the task (back to its page) and "Agent map". */
function RootCrumb({ map }: { map: AgentMap }) {
  const t = useT();
  const n = map.nodes.find((x) => x.id === map.root);
  return (
    <nav aria-label={t("agentMap.title")} className="text-ink-2 flex min-w-0 flex-wrap items-center gap-1 text-sm">
      {n?.kind === "task" ? (
        <Link href={`/app/work/tasks/${n.code}`} className="hover:text-ink min-w-0 truncate rounded-md px-1.5 py-0.5">
          <span className="font-mono text-xs">{n.code}</span> · {n.title}
        </Link>
      ) : null}
      <ChevronRightIcon className="size-3.5" aria-hidden="true" />
      <span className="text-ink font-medium">{t("agentMap.title")}</span>
    </nav>
  );
}

function searchText(n: MapNode): string {
  switch (n.kind) {
    case "task":
      return `${n.code} ${n.title}`.toLocaleLowerCase();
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
