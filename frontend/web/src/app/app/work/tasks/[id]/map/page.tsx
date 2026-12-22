import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { gw, GatewayError } from "@/lib/gateway";
import { getT } from "@/lib/i18n/server";
import { LoadFailed } from "@/components/ui/LoadFailed";
import { AgentMapView } from "@/components/agent-map/AgentMapView";
import type { AgentMap } from "@/components/agent-map/model";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("agentMap.title") };
}

/** A task's agent map: its subtasks, dependencies, linked work, agent runs, steps and questions as a tree. */
export default async function TaskAgentMapPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const map = await gw<AgentMap>(`/api/work/tasks/${encodeURIComponent(id)}/agent-map`).catch((e: unknown) => (e instanceof GatewayError && e.status === 404 ? "missing" : null));
  if (map === "missing") notFound();
  if (!map) return <LoadFailed className="bg-surface shadow-card rounded-xl px-5 py-4" />;
  return <AgentMapView initial={map} task={id} />;
}
