import type { PoolClient } from "pg";

/**
 * A former member was erased (identity, docs/compliance.md "Erasing a former member"): Home is a read model of one
 * person's work, so all of theirs goes — inbox, Today, reminders, briefs, preferences (with the email kept for the
 * digest) and push subscriptions. Other people's notifications are theirs and stay; a
 * title in them may still carry the name as it was written at the time.
 */
export async function eraseMember(c: PoolClient, userId: string): Promise<void> {
  for (const table of ["notifications", "home_items", "activity", "brief_cache", "reminders", "push_subscriptions", "push_outbox", "push_recent", "user_prefs"])
    await c.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
}
