import type { PoolClient } from "pg";
import { asKnown, type EventEnvelope } from "@workaio/contracts";

export const MEMBER_TOPICS = ["workspace.identity.member"];

/**
 * A former member was erased (identity, docs/compliance.md "Erasing a former member"): what they personally kept
 * here goes — stars, watches, reading history, their calendar feed link, delegations, devices — and they come off
 * every reader list and future invitation. What they wrote (tasks, comments, pages, history) stays under their id,
 * which now reads "Deleted member"; what they owned was handed over before the erasure was allowed.
 * Every statement is a no-op the second time.
 */
export async function applyMemberEvent(event: EventEnvelope, c: PoolClient): Promise<void> {
  const e = asKnown(event);
  if (e?.eventType !== "identity.member.erased.v1") return;
  const id = e.payload.userId;
  for (const table of ["calendar_feeds", "doc_stars", "doc_views", "doc_watchers", "doc_presence", "drive_stars", "task_watchers", "agent_quick_actions", "agent_runners"])
    await c.query(`DELETE FROM ${table} WHERE user_id = $1`, [id]);
  await c.query("DELETE FROM approval_delegations WHERE user_id = $1 OR delegate_id = $1", [id]);
  await c.query("DELETE FROM meeting_participants WHERE user_id = $1", [id]);
  // Reader lists name people: theirs is no longer a person who can read.
  await c.query("UPDATE documents SET shared_with = array_remove(shared_with, $1) WHERE $1 = ANY(shared_with)", [id]);
  await c.query("UPDATE drive_items SET shared_with = array_remove(shared_with, $1), editors = array_remove(editors, $1) WHERE $1 = ANY(shared_with) OR $1 = ANY(editors)", [id]);
  await c.query("UPDATE spaces SET members = array_remove(members, $1) WHERE $1 = ANY(members)", [id]);
  await c.query("DELETE FROM whiteboard_grants WHERE subject_type = 'user' AND subject_id = $1", [id]);
  // Invitations to what has not happened yet; past meetings keep who attended.
  await c.query("DELETE FROM event_attendees a USING calendar_events e WHERE e.id = a.event_id AND a.user_id = $1 AND e.ends_at >= now()", [id]);
}
