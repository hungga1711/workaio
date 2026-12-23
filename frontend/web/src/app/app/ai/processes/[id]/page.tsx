import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { gw, GatewayError } from "@/lib/gateway";
import { getT } from "@/lib/i18n/server";
import { LoadFailed } from "@/components/ui/LoadFailed";
import { ProcessDetail } from "@/components/processes/ProcessDetail";
import type { Department } from "@/components/processes/ProcessesView";
import type { Process } from "@/components/processes/model";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("processes.title") };
}

/** One process (?edit=1 opens it for editing, as a new blank process does). */
export default async function ProcessPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [p, departments, workflows, projects] = await Promise.all([
    gw<Process>(`/api/work/processes/${encodeURIComponent(id)}`).catch((e: unknown) => (e instanceof GatewayError && e.status === 404 ? "missing" : null)),
    gw<{ departments: Department[] }>("/api/employee/departments").catch(() => ({ departments: [] as Department[] })),
    gw<{ workflows: { id: string; name: string }[] }>("/api/work/workflows").catch(() => ({ workflows: [] })),
    gw<{ projects: { id: string; name: string }[] }>("/api/work/projects").catch(() => ({ projects: [] })),
  ]);
  if (p === "missing") notFound();
  if (!p) return <LoadFailed className="bg-surface shadow-card rounded-xl px-5 py-4" />;
  return (
    <ProcessDetail
      initial={p}
      departments={departments.departments}
      workflows={workflows.workflows.map((w) => ({ id: w.id, name: w.name }))}
      projects={projects.projects.map((x) => ({ id: x.id, name: x.name }))}
      startEditing={sp.edit === "1"}
    />
  );
}
