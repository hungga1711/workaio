"use client";

import { useEffect, useRef } from "react";
import { useT } from "@/lib/i18n/client";
import { btn, btnSm, cx } from "@/lib/ui";
import type { MoreState } from "./usePaged";

/**
 * What sits under a list that has more rows on the server: the next page is fetched as this comes near the
 * viewport, and the button does the same for a keyboard, a screen reader or a browser that never scrolls it into
 * view. Focus stays on the button while rows are added above it, so Enter again brings the page after.
 * Renders nothing once the list is complete.
 */
export function MoreRows({
  hasMore,
  state,
  onMore,
  label,
  className,
  auto = true,
}: {
  hasMore: boolean;
  state: MoreState;
  onMore: () => void;
  /** The button's words when the default ("Show more") is not enough, e.g. "Show earlier replies". */
  label?: string;
  className?: string;
  /** False where the list must not grow by itself (rows above the reader: earlier replies). */
  auto?: boolean;
}) {
  const t = useT();
  const end = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  more.current = onMore;
  useEffect(() => {
    const el = end.current;
    // After a failure the next try is the reader's: a list that retries by itself hammers a server that is down.
    if (!auto || !el || !hasMore || state !== "idle" || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && more.current(), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [auto, hasMore, state]);
  if (!hasMore) return null;
  return (
    <div ref={end} data-more-rows className={cx("flex flex-wrap items-center justify-center gap-x-3 gap-y-1 py-3", className)}>
      <button type="button" className={cx(btn, btnSm)} disabled={state === "loading"} onClick={onMore}>
        {state === "loading" ? t("common.loading") : (label ?? t("common.showMore"))}
      </button>
      <span role="status" className={state === "failed" ? "text-block text-sm" : "sr-only"}>
        {state === "failed" ? t("common.moreFailed") : state === "loading" ? t("common.loading") : ""}
      </span>
    </div>
  );
}
