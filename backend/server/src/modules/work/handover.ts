import type { PoolClient } from "pg";
import type { Principal } from "@workaio/shared";
import { activity, allowedAny, emit } from "./common.js";
import { announce, DOC_SELECT, type DocRow } from "./documents.js";
import { Forbidden, Invalid } from "./errors.js";
import { eventPayload, TASK_COLS, updateTask, type TaskRow } from "./tasks.js";
import { reannounceBoards } from "./whiteboards.js";

/**
 * Offboarding handover: what a leaver still holds in this module, and moving it to colleagues. Admin only
 * (member.manage). One recipient for everything, or one per category. Every step moves only what the leaver still
 * holds, so running it again (after a failure, or for the categories left out the first time) moves the rest and
 * nothing twice.
 *
 * Assigned tasks go through updateTask, so versions, activity and events behave exactly as for a manual
 * reassignment; pending approvals and proposed decisions are re-announced so the new person sees them in Needs You;
 * pages, boards and meetings are re-announced so search and calendars follow the new owner.
 */
export const HANDOVER_CATEGORIES = ["tasks", "ownedTasks", "projects", "approvals", "decisions", "docs", "boards", "drive", "goals", "processes", "meetings"] as const;
export type HandoverCategory = (typeof HANDOVER_CATEGORIES)[number];
export type HandoverCounts = Record<HandoverCategory, number>;

/** Who receives what: `toUserId` for every category that `to` does not name. A category with nobody is left alone. */
export interface HandoverInput {
  toUserId?: string | undefined;
  to?: Partial<Record<HandoverCategory, string>> | undefined;
}

const requireAdmin = (p: Principal) => {
  if (!allowedAny(p, "member.manage", [{}])) throw new Forbidden("member.manage required");
};

const OPEN = "status NOT IN ('done', 'cancelled')";
// A task synced from another tool is assigned there (task-sync): the next sync would put the leaver back.
const LOCAL = "coalesce(source->>'type', '') <> 'sync'";

export async function handoverSummary(c: PoolClient, p: Principal, userId: string): Promise<HandoverCounts> {
  requireAdmin(p);
  const r = await c.query<HandoverCounts>(
    `SELECT (SELECT count(*)::int FROM tasks WHERE assignee_id = $1 AND ${OPEN} AND ${LOCAL}) AS tasks,
            (SELECT count(*)::int FROM tasks WHERE owner_id = $1 AND assignee_id IS NULL AND ${OPEN} AND ${LOCAL}) AS "ownedTasks",
            (SELECT count(*)::int FROM projects WHERE owner_id = $1 AND status = 'active') AS projects,
            (SELECT count(*)::int FROM approvals WHERE approver_id = $1 AND status = 'pending') AS approvals,
            (SELECT count(*)::int FROM decisions WHERE decider_id = $1 AND status = 'proposed') AS decisions,
            (SELECT count(*)::int FROM documents WHERE owner_id = $1) AS docs,
            (SELECT count(*)::int FROM whiteboards WHERE owner_id = $1 AND archived_at IS NULL)
              + (SELECT count(*)::int FROM whiteboard_folders WHERE owner_id = $1) AS boards,
            (SELECT count(*)::int FROM drive_items WHERE owner_id = $1) AS drive,
            (SELECT count(*)::int FROM goals WHERE owner_id = $1 AND NOT archived) AS goals,
            (SELECT count(*)::int FROM processes WHERE owner_id = $1 AND NOT archived) AS processes,
            (SELECT count(*)::int FROM calendar_events WHERE organizer_id = $1 AND ends_at >= now()) AS meetings`,
    [userId],
  );
  return r.rows[0]!;
}

/** Everyone the request names as a recipient, each once. Refuses nobody at all, and the leaver themself. */
export function handoverRecipients(fromUserId: string, input: HandoverInput): string[] {
  const chosen = [...new Set(HANDOVER_CATEGORIES.map((k) => input.to?.[k] ?? input.toUserId ?? null).filter((x): x is string => !!x))];
  if (!chosen.length) throw new Invalid("choose who to hand over to");
  if (chosen.includes(fromUserId)) throw new Invalid("choose a different person to hand over to");
  return chosen;
}

/**
 * A recipient who is deactivated or erased: work handed to them would belong to somebody who can never open it
 * (and an erased member's id is no longer a person at all). `userIds` names them so the screen can say who.
 */
export class RecipientInactive extends Error {
  override name = "RecipientInactive";
  constructor(readonly userIds: string[]) {
    super(`cannot hand over to a deactivated or deleted member: ${userIds.join(", ")}`);
  }
}

/**
 * Refuses recipients who are not active members. This module keeps no list of members: `activeAmong` asks the one
 * that does (the employee directory, as the admin making the request) which of the ids are active.
 */
export async function assertActiveRecipients(userIds: string[], activeAmong: (ids: string[]) => Promise<Set<string>>): Promise<void> {
  const active = await activeAmong(userIds);
  const gone = userIds.filter((id) => !active.has(id));
  if (gone.length) throw new RecipientInactive(gone);
}

export async function handover(c: PoolClient, p: Principal, fromUserId: string, input: HandoverInput): Promise<HandoverCounts> {
  requireAdmin(p);
  const recipient = (k: HandoverCategory) => input.to?.[k] ?? input.toUserId ?? null;
  handoverRecipients(fromUserId, input);
  const moved = Object.fromEntries(HANDOVER_CATEGORIES.map((k) => [k, 0])) as HandoverCounts;
  /** Runs one category's step when it has a recipient. */
  const step = async (k: HandoverCategory, fn: (to: string) => Promise<number>) => {
    const to = recipient(k);
    if (to) moved[k] = await fn(to);
  };

  await step("tasks", async (to) => {
    const tasks = (
      await c.query<{ id: string; version: number }>(`SELECT id, version FROM tasks WHERE assignee_id = $1 AND ${OPEN} AND ${LOCAL} ORDER BY created_at FOR UPDATE`, [fromUserId])
    ).rows;
    for (const t of tasks) await updateTask(c, p, t.id, { expectedVersion: t.version, assigneeId: to });
    return tasks.length;
  });

  // Open tasks the leaver created and nobody is on: without a new owner nobody would follow them up.
  await step("ownedTasks", async (to) => {
    const tasks = (
      await c.query<TaskRow>(
        `UPDATE tasks SET owner_id = $2, version = version + 1, updated_at = now()
          WHERE owner_id = $1 AND assignee_id IS NULL AND ${OPEN} AND ${LOCAL} RETURNING ${TASK_COLS}`,
        [fromUserId, to],
      )
    ).rows;
    for (const t of tasks) {
      await activity(c, "task", t.id, "updated", { owner_id: { from: fromUserId, to } });
      await emit(c, "work.task.updated.v1", "work.task", t.id, eventPayload(t));
    }
    return tasks.length;
  });

  await step("approvals", async (to) => {
    const approvals = (
      await c.query<{ id: string; title: string; requester_id: string }>(
        "UPDATE approvals SET approver_id = $2 WHERE approver_id = $1 AND status = 'pending' RETURNING id, title, requester_id",
        [fromUserId, to],
      )
    ).rows;
    for (const a of approvals) {
      await activity(c, "approval", a.id, "handed_over", { from: fromUserId, to });
      await emit(c, "work.approval.requested.v1", "work.approval", a.id, { approvalId: a.id, title: a.title, requesterId: a.requester_id, approverId: to });
    }
    return approvals.length;
  });

  await step("decisions", async (to) => {
    const decisions = (
      await c.query<{ id: string; title: string; details: string; project_id: string | null; proposed_by: string; source: unknown }>(
        "UPDATE decisions SET decider_id = $2 WHERE decider_id = $1 AND status = 'proposed' RETURNING id, title, details, project_id, proposed_by, source",
        [fromUserId, to],
      )
    ).rows;
    for (const d of decisions) {
      await activity(c, "decision", d.id, "handed_over", { from: fromUserId, to });
      await emit(c, "work.decision.proposed.v1", "work.decision", d.id, {
        decisionId: d.id,
        title: d.title,
        details: d.details,
        projectId: d.project_id,
        deciderId: to,
        proposedBy: d.proposed_by,
        source: d.source,
      });
    }
    return decisions.length;
  });

  // Active projects get a new owner (archived ones keep their history as it was).
  await step("projects", async (to) => {
    const projects = (
      await c.query<{ id: string; code: string; name: string; description: string; owner_id: string; due_at: Date | null; status: string }>(
        "UPDATE projects SET owner_id = $2, version = version + 1, updated_at = now() WHERE owner_id = $1 AND status = 'active' RETURNING id, code, name, description, owner_id, due_at, status",
        [fromUserId, to],
      )
    ).rows;
    for (const pr of projects) {
      const changes = { owner_id: { from: fromUserId, to } };
      await activity(c, "project", pr.id, "updated", changes);
      await emit(c, "work.project.updated.v1", "work.project", pr.id, {
        projectId: pr.id,
        code: pr.code,
        name: pr.name,
        description: pr.description,
        ownerId: pr.owner_id,
        dueAt: pr.due_at,
        status: pr.status,
        changes,
      });
    }
    return projects.length;
  });

  // Every page the leaver owns, drafts included: a private page would otherwise be readable by nobody. Its readers
  // stay as they were (the new owner is no longer listed among them), and so does "last edited".
  await step("docs", async (to) => {
    const ids = (
      await c.query<{ id: string }>("UPDATE documents SET owner_id = $2, shared_with = array_remove(shared_with, $2) WHERE owner_id = $1 RETURNING id", [fromUserId, to])
    ).rows.map((r) => r.id);
    if (!ids.length) return 0;
    const docs = (await c.query<DocRow>(`${DOC_SELECT} WHERE d.id = ANY($1::text[])`, [ids])).rows;
    for (const d of docs) {
      await activity(c, "document", d.id, "handed_over", { from: fromUserId, to });
      // Search keeps who may read a page: tell it about the new owner.
      await announce(c, d);
    }
    return ids.length;
  });

  // Whiteboards and their folders: a creator always manages what they made, so the new owner does from now on.
  await step("boards", async (to) => {
    const boards = (await c.query<{ id: string }>("UPDATE whiteboards SET owner_id = $2 WHERE owner_id = $1 AND archived_at IS NULL RETURNING id", [fromUserId, to])).rows;
    const folders = (await c.query<{ id: string }>("UPDATE whiteboard_folders SET owner_id = $2, updated_at = now() WHERE owner_id = $1 RETURNING id", [fromUserId, to])).rows;
    // The new owner needs no grant of their own any more.
    await c.query(
      `DELETE FROM whiteboard_grants WHERE subject_type = 'user' AND subject_id = $1
          AND ((target_type = 'board' AND target_id = ANY($2::text[])) OR (target_type = 'folder' AND target_id = ANY($3::text[])))`,
      [to, boards.map((b) => b.id), folders.map((f) => f.id)],
    );
    for (const b of boards) await activity(c, "whiteboard", b.id, "handed_over", { from: fromUserId, to });
    if (boards.length || folders.length) await reannounceBoards(c, { ids: boards.map((b) => b.id), folderIds: folders.map((f) => f.id) });
    return boards.length + folders.length;
  });

  // Drive: files and folders, the trash included (it is the leaver's own, and would be nobody's). The stored file
  // follows its Drive entry. Top-level items land at the top of the new owner's Drive.
  await step("drive", async (to) => {
    const items = (
      await c.query<{ id: string; file_id: string | null }>(
        `UPDATE drive_items SET owner_id = $2, shared_with = array_remove(shared_with, $2), editors = array_remove(editors, $2)
          WHERE owner_id = $1 RETURNING id, file_id`,
        [fromUserId, to],
      )
    ).rows;
    const files = items.map((i) => i.file_id).filter((x): x is string => !!x);
    if (files.length) await c.query("UPDATE files SET owner_id = $2 WHERE id = ANY($1::text[]) AND owner_id = $3", [files, to, fromUserId]);
    return items.length;
  });

  await step("goals", async (to) => {
    const goals = (await c.query<{ id: string }>("UPDATE goals SET owner_id = $2, updated_at = now() WHERE owner_id = $1 AND NOT archived RETURNING id", [fromUserId, to])).rows;
    for (const g of goals) await activity(c, "goal", g.id, "handed_over", { from: fromUserId, to });
    return goals.length;
  });

  // Processes (AI › Processes) they are responsible for.
  await step("processes", async (to) => {
    const rows = (await c.query<{ id: string }>("UPDATE processes SET owner_id = $2, updated_at = now() WHERE owner_id = $1 AND NOT archived RETURNING id", [fromUserId, to])).rows;
    for (const r of rows) await activity(c, "process", r.id, "handed_over", { from: fromUserId, to });
    return rows.length;
  });

  // Meetings and calendar entries still to come (a series is its remaining occurrences): the new person organises
  // them and attends; the leaver comes off the invitation. What already happened keeps its organiser.
  await step("meetings", async (to) => {
    const events = (
      await c.query<{
        id: string;
        code: string | null;
        title: string;
        kind: string;
        starts_at: Date;
        ends_at: Date;
        location: string;
        series_id: string | null;
        recurrence: string | null;
      }>(
        `UPDATE calendar_events SET organizer_id = $2, version = version + 1, updated_at = now()
          WHERE organizer_id = $1 AND ends_at >= now() RETURNING id, code, title, kind, starts_at, ends_at, location, series_id, recurrence`,
        [fromUserId, to],
      )
    ).rows;
    if (!events.length) return 0;
    const ids = events.map((e) => e.id);
    await c.query("DELETE FROM event_attendees WHERE event_id = ANY($1::text[]) AND user_id = $2", [ids, fromUserId]);
    await c.query(
      `INSERT INTO event_attendees (event_id, user_id, response) SELECT x, $2, 'accepted' FROM unnest($1::text[]) x
       ON CONFLICT (event_id, user_id) DO UPDATE SET response = 'accepted'`,
      [ids, to],
    );
    const attendees = new Map<string, string[]>();
    for (const a of (await c.query<{ event_id: string; user_id: string }>("SELECT event_id, user_id FROM event_attendees WHERE event_id = ANY($1::text[])", [ids])).rows)
      attendees.set(a.event_id, [...(attendees.get(a.event_id) ?? []), a.user_id]);
    for (const e of events) {
      await activity(c, "event", e.id, "handed_over", { from: fromUserId, to });
      // Calendars and Today follow the new organiser; `handedOver` keeps it from reading as a new invitation.
      await emit(c, e.kind === "meeting" ? "work.meeting.scheduled.v1" : "work.event.scheduled.v1", "work.calendar", e.id, {
        eventId: e.id,
        ...(e.code ? { code: e.code } : {}),
        title: e.title,
        kind: e.kind,
        startsAt: e.starts_at.toISOString(),
        endsAt: e.ends_at.toISOString(),
        organizerId: to,
        attendeeIds: attendees.get(e.id) ?? [],
        location: e.location,
        ...(e.series_id ? { seriesId: e.series_id, ...(e.recurrence ? { recurrence: e.recurrence } : {}) } : {}),
        handedOver: true,
      });
    }
    return events.length;
  });

  return moved;
}
