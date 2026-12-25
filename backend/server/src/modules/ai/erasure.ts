import type { PoolClient } from "pg";
import { asKnown, type EventEnvelope } from "@workaio/contracts";
import { eraseInsights } from "./me-insights.js";

export const MEMBER_TOPICS = ["workspace.identity.member"];

/**
 * A former member was erased (identity, docs/compliance.md "Erasing a former member"): everything they wrote to an
 * AI and everything AI Insights kept about them goes (the same removal as an AI erasure request, me-insights.ts),
 * with their extension and device links, local usage, personal AI choice, connected tools and open erasure
 * requests. Metering (ai_usage: tokens and cost per call, no text) stays under their id for the company's costs.
 */
export async function applyMemberEvent(event: EventEnvelope, c: PoolClient): Promise<void> {
  const e = asKnown(event);
  if (e?.eventType !== "identity.member.erased.v1") return;
  const id = e.payload.userId;
  await eraseInsights(c, id);
  for (const table of [
    "ai_monitor_tokens",
    "ai_local_usage",
    "ai_local_devices",
    "ai_local_sessions",
    "ai_personal_choice",
    "ai_erasure_requests",
    "mcp_pending",
    "mcp_oauth_states",
  ])
    await c.query(`DELETE FROM ${table} WHERE user_id = $1`, [id]);
  // Their own sign-ins to external tools; the company's connections (user_id '') are not theirs.
  await c.query("DELETE FROM mcp_tokens WHERE user_id = $1", [id]);
}
