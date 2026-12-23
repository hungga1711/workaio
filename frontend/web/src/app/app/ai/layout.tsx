import { requireFeature } from "@/lib/features";
import { AiFrame, type AiSection } from "@/components/ai-hub/AiFrame";

/**
 * AI, its own destination: Processes (recurring work redesigned with AI, measured before and after), Ask (ask anything
 * in the workspace), AI adoption (how people use AI now) and Workflows (tasks handed to agents). Who is behind is on
 * Home and one question away in Ask, so it has no section here.
 */
export default async function AiLayout({ children }: { children: React.ReactNode }) {
  // Left out at deploy time (DISABLED_FEATURES=ai): the destination and every page under it do not exist.
  await requireFeature("ai");
  // Connect: the AI on a person's own computer, for workflows, answers, token counts and the safety net.
  const sections: AiSection[] = ["processes", "ask", "adoption", "workflows", "connect"];
  return <AiFrame sections={sections}>{children}</AiFrame>;
}
