"use client";

import { useLocale, useT } from "@/lib/i18n/client";
import { INTL_TAG } from "@/lib/i18n/config";
import { cx } from "@/lib/ui";

/**
 * The plain line under a list that is a window by design (the latest hundred notices, the first events of a wide
 * date range): it says the list was cut, and how to see the rest. Renders nothing when the list is whole, so a
 * caller passes the server's `truncated` straight in (an answer without the field reads as whole).
 *
 * `latest`: newest first, older ones exist. `first`: a search or filter narrows it. `dates`: a narrower date range
 * does. `top`: a ranking that shows its first few. `figures`: numbers beside it were counted over the latest items only.
 */
export function CutNote({
  cut,
  kind = "latest",
  count,
  className,
}: {
  cut: boolean | undefined | null;
  kind?: "latest" | "first" | "top" | "dates" | "figures";
  count?: number;
  className?: string;
}) {
  const t = useT();
  const tag = INTL_TAG[useLocale()];
  if (!cut) return null;
  const key =
    kind === "figures" ? "common.cutFigures" : kind === "first" ? "common.cutFirst" : kind === "top" ? "common.cutTop" : kind === "dates" ? "common.cutDates" : "common.cutLatest";
  return (
    <p data-cut-note className={cx("text-ink-2 m-0 text-xs", className)}>
      {t(key, { count: (count ?? 0).toLocaleString(tag) })}
    </p>
  );
}
