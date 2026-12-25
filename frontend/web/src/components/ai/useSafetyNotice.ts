"use client";

import { useCallback } from "react";
import { useToast } from "@/components/ui/Toast";
import { safetyNote, type SafetyNotice } from "@/lib/ai-spend";
import { useT } from "@/lib/i18n/client";

/**
 * Tells the person what the company's data safety net did to something they sent to the AI (parts masked, or sent
 * with a warning): call it with the `safety` field of any AI answer. Nothing happens when the field is absent.
 */
export function useSafetyNotice() {
  const t = useT();
  const toast = useToast();
  return useCallback(
    (r: object | null | undefined) => {
      const message = safetyNote(t, (r as { safety?: SafetyNotice | null } | null | undefined)?.safety);
      if (message) toast({ message });
    },
    [t, toast],
  );
}
