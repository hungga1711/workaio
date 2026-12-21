"use client";

import { useFormat, useT } from "@/lib/i18n/client";
import { Avatar, useDirectory } from "@/lib/people";
import { cx } from "@/lib/ui";
import { BotIcon, CheckIcon, ClockIcon, HelpIcon, LinkIcon, MinusIcon, PlusIcon, WorkIcon } from "@/components/app/icons";
import { DOT, type Tone } from "@/components/ui/Bento";
import { STEP_ICON, STEP_TONE } from "@/components/workflows/bits";
import { duration } from "@/components/workflows/Graph";
import type { MapNode, Placed } from "./model";

/*
 * How the agent map looks: each kind of card has its colour (a task blue, an agent run violet, a step its kind's
 * colour as on the workflow pages, a question round orange, linked work rose), shown as a rail down its left edge and a
 * solid icon tile; its state rings the card (working blue with a halo, waiting for people orange, failed red, done
 * green) and colours the connector that leads to it.
 */

export type State = "running" | "waiting" | "failed" | "done" | "pending";

export function nodeTone(n: MapNode): Tone {
  switch (n.kind) {
    case "task":
      return "sky";
    case "run":
      return "violet";
    case "step":
      return STEP_TONE[n.stepKind];
    case "ask":
      return "tangerine";
    case "link":
      return "rose";
  }
}

export const runState = (s: string): State =>
  s === "running" || s === "queued"
    ? "running"
    : s === "waiting_approval" || s === "waiting_input" || s === "paused"
      ? "waiting"
      : s === "failed"
        ? "failed"
        : s === "done"
          ? "done"
          : "pending";

export function nodeState(n: MapNode): State {
  switch (n.kind) {
    case "step":
      return n.state === "skipped" ? "pending" : n.state;
    case "run":
      return runState(n.status);
    case "task":
      if (n.lastRun && runState(n.lastRun.status) !== "done" && runState(n.lastRun.status) !== "pending") return runState(n.lastRun.status);
      return n.status === "done" ? "done" : n.status === "in_progress" || n.status === "review" ? "running" : "pending";
    case "ask":
      return n.outcome === null ? "waiting" : "done";
    case "link":
      return "pending";
  }
}

const RING: Record<State, string> = {
  running: "ring-2 ring-accent shadow-[0_0_0_5px_var(--accent-wash),var(--shadow-lift)]",
  waiting: "ring-2 ring-warn-fill/70 shadow-[0_0_0_5px_var(--warn-wash),var(--shadow-lift)]",
  failed: "ring-2 ring-block/70 shadow-[0_0_0_5px_var(--block-wash),var(--shadow-lift)]",
  done: "ring-1 ring-ok-fill/35 shadow-lift",
  pending: "ring-1 ring-hairline shadow-card",
};
/** The connector into a card, by the card's state. */
export const EDGE: Record<State, { stroke: string; dash?: string; flow?: boolean }> = {
  running: { stroke: "stroke-accent", dash: "6 8", flow: true },
  waiting: { stroke: "stroke-warn-fill", dash: "6 8", flow: true },
  failed: { stroke: "stroke-block" },
  done: { stroke: "stroke-ok-fill/60" },
  pending: { stroke: "stroke-ink-2/30", dash: "3 5" },
};
/** The same state as a fill (the minimap, the legend, the status dot). */
export const FILL: Record<State, string> = {
  running: "fill-accent",
  waiting: "fill-warn-fill",
  failed: "fill-block",
  done: "fill-ok-fill",
  pending: "fill-ink-2/30",
};
const DOT_STATE: Record<State, string> = {
  running: "bg-accent",
  waiting: "bg-warn-fill",
  failed: "bg-block",
  done: "bg-ok-fill",
  pending: "bg-ink-2/40",
};
const TEXT_STATE: Record<State, string> = {
  running: "text-accent-text",
  waiting: "text-warn",
  failed: "text-block",
  done: "text-ok",
  pending: "text-ink-2",
};

export function Card({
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
  const state = nodeState(n);
  const tone = nodeTone(n);
  const canOpen = n.kind === "task" && n.more && !opened;
  return (
    <div className="group absolute" style={{ left: p.x, top: p.y, width: p.w, height: p.h }}>
      {/* The ports the connectors run into and out of. */}
      {p.parent ? <span aria-hidden="true" className="bg-surface ring-edge absolute -left-[5px] top-1/2 z-[1] size-2.5 -translate-y-1/2 rounded-full ring-2" /> : null}
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className={cx(
          "bg-surface relative flex size-full min-w-0 flex-col items-stretch justify-center gap-1.5 overflow-hidden rounded-[14px] py-2.5 pl-4 pr-3 text-left transition-[box-shadow,transform] duration-200 motion-safe:hover:-translate-y-0.5",
          RING[state],
          selected && "!ring-accent !ring-[3px]",
          match && !selected && "!ring-warn-fill !ring-[3px]",
        )}
      >
        <span aria-hidden="true" className={cx("absolute inset-y-0 left-0 w-1.5", DOT[tone])} />
        <CardBody n={n} state={state} />
      </button>
      {p.children.length ? (
        <button
          type="button"
          onClick={onToggle}
          aria-label={collapsed ? t("agentMap.expand") : t("agentMap.collapse")}
          aria-expanded={!collapsed}
          className={cx(
            "absolute -right-3 top-1/2 z-[2] grid h-6 min-w-6 -translate-y-1/2 place-items-center rounded-full px-1 text-[11px] font-semibold tabular-nums shadow-[var(--shadow-card)] ring-2 ring-[var(--surface)]",
            collapsed ? cx(DOT[tone], "text-on-brand") : "bg-surface text-ink-2 hover:text-ink",
          )}
        >
          {collapsed ? p.children.length : <MinusIcon className="size-3" aria-hidden="true" />}
        </button>
      ) : null}
      {canOpen ? (
        <button
          type="button"
          onClick={onOpen}
          aria-label={t("agentMap.openHere")}
          title={t("agentMap.openHere")}
          className="bg-accent text-on-brand shadow-card hover:bg-accent-text absolute -top-2.5 right-3 z-[2] inline-flex h-5 items-center gap-1 rounded-full px-2 text-[11px] font-semibold"
        >
          {loading ? <span className="size-2 animate-pulse rounded-full bg-current" /> : <PlusIcon className="size-3" aria-hidden="true" />}
          {t("agentMap.open")}
        </button>
      ) : null}
    </div>
  );
}

/** The kind's solid icon tile. */
function Tile({ tone, children, size = "md" }: { tone: Tone; children: React.ReactNode; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "text-on-brand grid shrink-0 place-items-center rounded-lg shadow-[inset_0_-1px_0_rgb(0_0_0/0.15)]",
        DOT[tone],
        size === "sm" ? "size-6 [&_svg]:size-3.5" : "size-8 [&_svg]:size-4",
      )}
    >
      {children}
    </span>
  );
}

function StatePill({ state, label }: { state: State; label: string }) {
  return (
    <span className={cx("inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold", TEXT_STATE[state])}>
      <span className={cx("size-1.5 rounded-full", DOT_STATE[state], state === "running" && "animate-pulse")} />
      {label}
    </span>
  );
}

function CardBody({ n, state }: { n: MapNode; state: State }) {
  const t = useT();
  const f = useFormat();
  const dir = useDirectory();
  const tone = nodeTone(n);
  switch (n.kind) {
    case "task":
      return (
        <>
          <span className="flex w-full min-w-0 items-center gap-2.5">
            <Tile tone={tone}>
              <WorkIcon />
            </Tile>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="text-ink-2 font-mono text-[11px]">{n.code}</span>
                <StatePill state={state} label={f.status(n.status)} />
              </span>
              <span className="text-ink line-clamp-2 text-[13px] font-semibold leading-snug">{n.title}</span>
            </span>
          </span>
          <span className="text-ink-2 flex w-full min-w-0 items-center gap-1.5 pl-[42px] text-xs">
            {n.assigneeId ? (
              <>
                <Avatar id={n.assigneeId} size="xs" />
                <span className="truncate">{dir.short(n.assigneeId)}</span>
              </>
            ) : (
              <span>{t("agentMap.unassigned")}</span>
            )}
            {n.runs ? (
              <span className="text-violet-text inline-flex shrink-0 items-center gap-0.5 font-medium">
                · <BotIcon className="size-3" aria-hidden="true" /> {n.runs}
              </span>
            ) : null}
            {n.dueAt ? <span className="ml-auto shrink-0">{f.dueLabel(n.dueAt)?.text}</span> : null}
          </span>
        </>
      );
    case "run":
      return (
        <>
          <span className="flex w-full min-w-0 items-center gap-2.5">
            <Tile tone={tone}>
              <BotIcon />
            </Tile>
            <span className="min-w-0 flex-1">
              <StatePill state={state} label={t(`workflows.status.${n.status}`)} />
              <span className="text-ink block truncate text-[13px] font-semibold">{n.workflowName}</span>
            </span>
          </span>
          <span className="flex w-full min-w-0 items-center gap-2 pl-[42px]">
            <span className="bg-progress-track h-1.5 min-w-6 flex-1 overflow-hidden rounded-full">
              <span
                className={cx("block h-full rounded-full", state === "failed" ? "bg-block" : state === "done" ? "bg-ok-fill" : state === "waiting" ? "bg-warn-fill" : "bg-violet")}
                style={{ width: `${n.steps ? (n.stepsDone / n.steps) * 100 : 0}%` }}
              />
            </span>
            <span className="text-ink-2 text-[11px] font-medium tabular-nums">
              {n.stepsDone}/{n.steps}
            </span>
          </span>
          <span className="text-ink-2 flex w-full min-w-0 items-center gap-1.5 pl-[42px] text-xs">
            <Avatar id={n.startedBy} size="xs" />
            <span className="truncate">
              {n.host === "company" || n.runner === "server" ? t("agentMap.companyAi") : t("agentMap.computerOf", { name: dir.short(n.claimedBy ?? n.startedBy) })}
            </span>
            <span className="ml-auto inline-flex shrink-0 items-center gap-1 tabular-nums">
              <ClockIcon className="size-3" aria-hidden="true" />
              {n.workMs ? duration(n.workMs / 1000) : f.ago(n.createdAt)}
            </span>
          </span>
        </>
      );
    case "step":
      return (
        <>
          <span className="flex w-full min-w-0 items-center gap-2.5">
            <Tile tone={tone} size="sm">
              {state === "done" ? <CheckIcon /> : STEP_ICON[n.stepKind]}
            </Tile>
            <span className="text-ink-2 text-[11px] font-semibold tabular-nums">{n.index + 1}</span>
            <span className="text-ink min-w-0 flex-1 truncate text-[13px] font-semibold">{n.title}</span>
          </span>
          <span className="text-ink-2 flex w-full min-w-0 items-center gap-1.5 pl-[34px] text-xs">
            <StatePill state={state} label={t(`agentMap.state.${n.state}`)} />
            {n.workMs ? <span className="tabular-nums">· {duration(n.workMs / 1000)}</span> : null}
            {n.waitedMs >= 1000 ? <span className="text-warn tabular-nums">· {t("agentMap.waited", { time: duration(n.waitedMs / 1000) })}</span> : null}
            {n.sentBack ? <span className="text-rose-text font-medium">· ↺{n.sentBack}</span> : null}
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
          <span className="flex w-full min-w-0 items-center gap-2.5">
            <Tile tone={tone} size="sm">
              <HelpIcon />
            </Tile>
            <span className="text-ink min-w-0 flex-1 truncate text-[13px] font-semibold">{t("agentMap.questions", { count: n.questions })}</span>
          </span>
          <span className="text-ink-2 flex w-full min-w-0 items-center gap-1.5 pl-[34px] text-xs">
            <StatePill state={state} label={t(`agentMap.outcome.${n.outcome ?? "open"}`)} />
            {n.answeredBy ? (
              <span className="ml-auto">
                <Avatar id={n.answeredBy} size="xs" />
              </span>
            ) : null}
          </span>
        </>
      );
    case "link":
      return (
        <>
          <span className="flex w-full min-w-0 items-center gap-2.5">
            <Tile tone={tone} size="sm">
              <LinkIcon />
            </Tile>
            <span className="text-ink min-w-0 flex-1 truncate text-[13px] font-semibold">{n.title}</span>
          </span>
          <span className="text-ink-2 truncate pl-[34px] text-xs">
            {n.provider} · {n.linkKind}
            {n.state ? ` · ${n.state}` : ""}
          </span>
        </>
      );
  }
}

/** What happened on the task, in figures over the map: runs by state, steps, time worked and waited, questions, tokens. */
export function Summary({ nodes }: { nodes: MapNode[] }) {
  const t = useT();
  const f = useFormat();
  const runs = nodes.filter((n): n is Extract<MapNode, { kind: "run" }> => n.kind === "run");
  const steps = nodes.filter((n): n is Extract<MapNode, { kind: "step" }> => n.kind === "step");
  const asks = nodes.filter((n): n is Extract<MapNode, { kind: "ask" }> => n.kind === "ask");
  const active = runs.filter((r) => ["running", "waiting"].includes(runState(r.status))).length;
  const failed = runs.filter((r) => r.status === "failed").length;
  const items: { tone: Tone; icon: React.ReactNode; label: string; value: string; sub?: string }[] = [
    {
      tone: "violet",
      icon: <BotIcon />,
      label: t("agentMap.sum.runs"),
      value: f.number(runs.length, 0),
      sub: [active ? t("agentMap.sum.active", { count: active }) : "", failed ? t("agentMap.sum.failed", { count: failed }) : ""].filter(Boolean).join(" · ") || undefined,
    },
    {
      tone: "green",
      icon: <CheckIcon />,
      label: t("agentMap.sum.steps"),
      value: `${steps.filter((s) => s.state === "done").length}/${steps.length}`,
    },
    { tone: "sky", icon: <ClockIcon />, label: t("agentMap.sum.worked"), value: duration(runs.reduce((ms, r) => ms + r.workMs, 0) / 1000) },
    { tone: "tangerine", icon: <ClockIcon />, label: t("agentMap.sum.waited"), value: duration(steps.reduce((ms, s) => ms + s.waitedMs, 0) / 1000) },
    {
      tone: "rose",
      icon: <HelpIcon />,
      label: t("agentMap.sum.questions"),
      value: f.number(
        asks.reduce((q, a) => q + a.questions, 0),
        0,
      ),
      sub: asks.some((a) => a.outcome === null) ? t("agentMap.sum.open") : undefined,
    },
    {
      tone: "violet",
      icon: <BotIcon />,
      label: t("agentMap.sum.tokens"),
      value: f.number(
        runs.reduce((n, r) => n + r.tokens, 0),
        0,
      ),
    },
  ];
  if (!runs.length) return null;
  return (
    <ul className="m-0 grid list-none grid-cols-2 gap-2 p-0 sm:grid-cols-3 xl:grid-cols-6">
      {items.map((x) => (
        <li key={x.label} className="bg-surface shadow-card flex min-w-0 items-center gap-3 rounded-xl px-3 py-2.5">
          <Tile tone={x.tone}>{x.icon}</Tile>
          <span className="min-w-0">
            <span className="text-ink-2 block truncate text-xs">{x.label}</span>
            <span className="flex items-baseline gap-1.5">
              <span className="text-ink text-base font-semibold tabular-nums">{x.value}</span>
              {x.sub ? <span className="text-ink-2 truncate text-[11px]">{x.sub}</span> : null}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The whole tree small, each card in its state's colour, with the part on screen framed; click to go there. */
export function Minimap({
  placed,
  width,
  height,
  view,
  box,
  onGo,
}: {
  placed: Placed[];
  width: number;
  height: number;
  view: { x: number; y: number; k: number };
  box: { w: number; h: number };
  onGo: (x: number, y: number) => void;
}) {
  const t = useT();
  if (!width || !height) return null;
  const W = 184;
  const H = Math.max(60, Math.min(132, (height / width) * W));
  const pad = 8;
  const s = Math.min((W - pad * 2) / width, (H - pad * 2) / height);
  const vx = -view.x / view.k;
  const vy = -view.y / view.k;
  return (
    <svg
      role="img"
      aria-label={t("agentMap.minimap")}
      width={W}
      height={H}
      className="bg-surface/90 shadow-lift ring-hairline absolute bottom-3 right-3 cursor-pointer rounded-xl ring-1 backdrop-blur"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onGo((e.clientX - r.left - pad) / s, (e.clientY - r.top - pad) / s);
      }}
    >
      <g transform={`translate(${pad} ${pad})`}>
        {placed.map((p) => (
          <rect key={p.node.id} x={p.x * s} y={p.y * s} width={Math.max(2, p.w * s)} height={Math.max(2, p.h * s)} rx={2} className={FILL[nodeState(p.node)]} />
        ))}
        <rect x={vx * s} y={vy * s} width={(box.w / view.k) * s} height={(box.h / view.k) * s} rx={3} className="fill-accent/5 stroke-accent" strokeWidth={1.5} />
      </g>
    </svg>
  );
}

export function Legend() {
  const t = useT();
  const states: State[] = ["running", "waiting", "done", "failed"];
  const kinds: { tone: Tone; label: string }[] = [
    { tone: "sky", label: t("agentMap.legend.task") },
    { tone: "violet", label: t("agentMap.legend.run") },
    { tone: "tangerine", label: t("agentMap.legend.ask") },
    { tone: "rose", label: t("agentMap.legend.link") },
  ];
  return (
    <div className="bg-surface/90 shadow-card ring-hairline text-ink-2 absolute left-3 top-3 hidden flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-[11px] ring-1 backdrop-blur md:flex">
      {kinds.map((k) => (
        <span key={k.label} className="inline-flex items-center gap-1.5">
          <span className={cx("size-2.5 rounded-[3px]", DOT[k.tone])} />
          {k.label}
        </span>
      ))}
      <span className="bg-hairline h-3 w-px" />
      {states.map((s) => (
        <span key={s} className="inline-flex items-center gap-1.5">
          <span className={cx("size-2 rounded-full", DOT_STATE[s])} />
          {t(`agentMap.legend.${s === "running" ? "working" : (s as Exclude<State, "running" | "pending">)}`)}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <svg width="18" height="6" aria-hidden="true">
          <path d="M0 3h18" className="stroke-block/70" strokeDasharray="3 3" strokeWidth="2" />
        </svg>
        {t("agentMap.legend.blocks")}
      </span>
    </div>
  );
}
