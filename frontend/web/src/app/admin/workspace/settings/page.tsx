import { gw } from "@/lib/gateway";
import type { WorkspaceExport } from "@/components/admin/WorkspaceDataAdmin";
import { adminLoad, sectionGate } from "@/components/admin/guard";
import { SettingsAdmin, type WsConfig } from "@/components/admin/SettingsAdmin";

export default async function SettingsPage() {
  const gate = await sectionGate("/admin/workspace/settings");
  if (gate) return gate;
  // The export answers only its owner: for anyone else (403) the owner's part of the page is not there at all.
  const [r, mine] = await Promise.all([
    adminLoad(() => gw<{ workspace: { name: string }; configVersion: number; config: WsConfig }>("/api/platform/workspace")),
    gw<{ export: WorkspaceExport | null }>("/api/platform/workspace/export").catch(() => null),
  ]);
  if ("denied" in r) return r.denied;
  return <SettingsAdmin version={r.data.configVersion} config={r.data.config} ownerData={mine ? { name: r.data.workspace.name, export: mine.export } : undefined} />;
}
