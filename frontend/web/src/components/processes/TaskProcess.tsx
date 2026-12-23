"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { useT } from "@/lib/i18n/client";
import { btnPrimary, btnSm, cx } from "@/lib/ui";
import { useToast } from "@/components/ui/Toast";
import { WhoStrip } from "./bits";
import type { ProcessStep } from "./model";

interface Found {
  id: string;
  name: string;
  steps: ProcessStep[];
  workflowId: string | null;
  liveAt: string | null;
  said: boolean;
}

/**
 * On a task's Agent card: the process this task is (AI › Processes), and the way the company decided it is done.
 * A task that only looks like it gets "This looks like …" with who does each step and one button that says it is,
 * which also hands it to the process's workflow when it has none. A task said to be it shows the process's name.
 */
export function TaskProcess({
  taskId,
  hasWorkflow,
  canEdit,
  onApplied,
}: {
  taskId: string;
  hasWorkflow: boolean;
  canEdit: boolean;
  onApplied: (workflowId: string | null) => void;
}) {
  const t = useT();
  const [found, setFound] = useState<Found | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => {
    let stop = false;
    api<{ process: Found | null }>(`work/tasks/${taskId}/process`)
      .then((r) => !stop && setFound(r.process))
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [taskId]);
  if (!found) return null;
  const ai = found.steps.filter((s) => s.who === "ai").length;
  const people = found.steps.length - ai;
  if (found.said)
    return (
      <div className="text-ink-2 flex flex-wrap items-center gap-2 text-xs">
        {t("processes.task.partOf")}
        <Link href={`/app/ai/processes/${found.id}`} className="text-ink font-medium hover:underline">
          {found.name}
        </Link>
        <WhoStrip steps={found.steps} label={found.name} />
      </div>
    );
  const apply = async () => {
    setBusy(true);
    try {
      const r = await api<{ workflowId: string | null }>(`work/processes/${found.id}/tasks/${taskId}`, { method: "POST" });
      setFound({ ...found, said: true });
      onApplied(r.workflowId);
    } catch {
      toast({ message: t("processes.saveFailed") });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="bg-accent-wash/50 ring-accent/20 grid gap-2 rounded-lg px-3 py-2.5 ring-1">
      <p className="text-ink m-0 text-sm">
        {t("processes.task.looksLike")}{" "}
        <Link href={`/app/ai/processes/${found.id}`} className="font-medium hover:underline">
          {found.name}
        </Link>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <WhoStrip steps={found.steps} label={found.name} />
        <span className="text-ink-2 text-xs">{t("processes.task.split", { ai, people })}</span>
      </div>
      {canEdit ? (
        <button type="button" className={cx(btnPrimary, btnSm, "w-fit")} disabled={busy} onClick={() => void apply()}>
          {found.workflowId && !hasWorkflow ? t("processes.task.handOver") : t("processes.task.markAs")}
        </button>
      ) : null}
    </div>
  );
}
