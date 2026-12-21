import type { Metadata } from "next";
import { gw } from "@/lib/gateway";
import { getT } from "@/lib/i18n/server";
import { LoadFailed } from "@/components/ui/LoadFailed";
import { AgentMapView } from "@/components/agent-map/AgentMapView";
import type { AgentMap } from "@/components/agent-map/model";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("agentMap.title") };
}

const WINDOWS = [7, 30, 90];

/** AI › Map: the workspace's agent work as a tree (?project=P-001 or ?task=T-042 for one project or task; ?days=7|30|90). */
export default async function AgentMapPage({ searchParams }: { searchParams: Promise<{ task?: string; project?: string; days?: string }> }) {
  const sp = await searchParams;
  const days = WINDOWS.includes(Number(sp.days)) ? Number(sp.days) : 30;
  const task = sp.task?.trim() || undefined;
  const project = task ? undefined : sp.project?.trim() || undefined;
  const qs = task ? `task=${encodeURIComponent(task)}` : `${project ? `project=${encodeURIComponent(project)}&` : ""}days=${days}`;
  const map = await gw<AgentMap>(`/api/work/agent-map?${qs}`).catch(() => null);
  if (!map) return <LoadFailed className="bg-surface shadow-card rounded-xl px-5 py-4" />;
  return <AgentMapView initial={map} task={task} project={project} days={days} />;
}
