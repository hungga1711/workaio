import type { PoolClient } from "pg";

/**
 * A former member was erased (identity, docs/compliance.md "Erasing a former member"): their status, saved
 * messages, drafts waiting to be sent, read positions and channel memberships go. Messages they posted stay where
 * the conversation needs them, under an author id that now reads "Deleted member"; so do their reactions and votes,
 * which are part of other people's messages. Channels they ran were handed over before the erasure was allowed.
 */
export async function eraseMember(c: PoolClient, userId: string): Promise<void> {
  await c.query("DELETE FROM user_status WHERE user_id = $1", [userId]);
  await c.query("DELETE FROM saved_messages WHERE user_id = $1", [userId]);
  await c.query("DELETE FROM scheduled_messages WHERE author_id = $1", [userId]);
  // The channels' rows first, in one order (lockChannel's lock): a membership change and a post in the same channel
  // both update the channel's counters, and taking the rows in different orders would deadlock.
  await c.query("SELECT 1 FROM channels WHERE id IN (SELECT channel_id FROM channel_members WHERE user_id = $1) ORDER BY id FOR NO KEY UPDATE", [userId]);
  await c.query("DELETE FROM channel_members WHERE user_id = $1", [userId]);
  await c.query("DELETE FROM known_members WHERE user_id = $1", [userId]);
}
