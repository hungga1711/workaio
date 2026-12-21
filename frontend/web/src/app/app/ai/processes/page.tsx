import type { Metadata } from "next";
import { gw } from "@/lib/gateway";
import { getT } from "@/lib/i18n/server";
import { LoadFailed } from "@/components/ui/LoadFailed";
import { ProcessesView, type Department } from "@/components/processes/ProcessesView";
import type { Process, ProcessTemplate } from "@/components/processes/model";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("processes.title") };
}

/** AI › Processes: recurring work redesigned with AI, who does each step, and what it changed. */
export default async function ProcessesPage() {
  const [list, templates, departments] = await Promise.all([
    gw<{ processes: Process[]; canCreate: boolean }>("/api/work/processes").catch(() => null),
    gw<{ templates: ProcessTemplate[] }>("/api/work/processes/templates").catch(() => ({ templates: [] as ProcessTemplate[] })),
    gw<{ departments: Department[] }>("/api/employee/departments").catch(() => ({ departments: [] as Department[] })),
  ]);
  if (!list) return <LoadFailed className="bg-surface shadow-card rounded-xl px-5 py-4" />;
  return <ProcessesView processes={list.processes} templates={templates.templates} departments={departments.departments} canCreate={list.canCreate} />;
}
