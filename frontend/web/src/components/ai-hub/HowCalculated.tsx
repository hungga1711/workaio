"use client";

import { useState } from "react";
import { useT } from "@/lib/i18n/client";
import { MIN_COMPARE_SAMPLE } from "@/lib/metrics";
import { Modal } from "@/components/ui/Modal";

/** "How this is calculated": the sources, the attribution rules and the limits behind every AI adoption figure. */
export function HowCalculated({ className }: { className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const sections: { title: string; items: string[] }[] = [
    { title: t("aiHub.how.sourcesTitle"), items: [t("aiHub.how.company"), t("aiHub.how.extension"), t("aiHub.how.local")] },
    { title: t("aiHub.how.tasksTitle"), items: [t("aiHub.how.inApp"), t("aiHub.how.linked"), t("aiHub.how.code"), t("aiHub.how.onlyBefore"), t("aiHub.how.notRecorded")] },
    { title: t("aiHub.how.compareTitle"), items: [t("aiHub.how.days"), t("aiHub.how.onTime"), t("aiHub.how.sample", { min: MIN_COMPARE_SAMPLE })] },
    { title: t("aiHub.how.signalTitle"), items: [t("aiHub.how.choice"), t("aiHub.how.time")] },
    { title: t("aiHub.how.privacyTitle"), items: [t("aiHub.how.privacy")] },
  ];
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {t("aiHub.adoption.projects.how")}
      </button>
      {open ? (
        <Modal title={t("aiHub.how.title")} onClose={() => setOpen(false)} wide>
          <div className="flex max-h-[70dvh] flex-col gap-6 overflow-auto p-5" data-testid="ai-how">
            <p className="text-ink-2 m-0 text-sm">{t("aiHub.how.lead")}</p>
            {sections.map((s) => (
              <section key={s.title} className="flex flex-col gap-2">
                <h3 className="text-ink m-0 text-sm font-semibold">{s.title}</h3>
                <ul className="text-ink m-0 flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed">
                  {s.items.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </Modal>
      ) : null}
    </>
  );
}
