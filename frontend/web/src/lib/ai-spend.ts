import { numberFormat } from "@/lib/intl";
import { INTL_TAG, type Locale } from "@/lib/i18n/config";
import type { T } from "@/lib/i18n/core";
import { sensitiveLabel } from "@/lib/ai-labels";

/**
 * What company AI costs (prices entered in Admin › Kết nối AI) and the monthly budgets that limit it
 * (ai module budgets.ts). Prices and costs are USD, the currency AI vendors bill in.
 */

/** USD with enough decimals for small amounts ($0.0042), two for the rest. */
export function usd(n: number, locale: Locale): string {
  return numberFormat(INTL_TAG[locale], {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: n > 0 && n < 1 ? 4 : 2,
  }).format(n);
}

/**
 * The message for an AI call refused because a monthly budget ran out (HTTP 429 `ai_budget_exceeded`), saying
 * whose budget it was; null for any other error, so callers keep their own message for those.
 */
export function budgetMessage(t: T, e: unknown): string | null {
  const x = e as { status?: number; body?: { error?: string; scope?: string } | null };
  if (x?.status !== 429 || x.body?.error !== "ai_budget_exceeded") return null;
  const scope = x.body.scope === "person" || x.body.scope === "department" ? x.body.scope : "workspace";
  return t(`aiw.budget.${scope}`);
}

/**
 * The message for an AI call that failed for a reason the person should know about: a budget that ran out, or the
 * AI not answering (HTTP 503 `ai_unavailable`: every connected model failed). Null for any other error.
 */
export function aiProblem(t: T, e: unknown): string | null {
  const x = e as { status?: number; body?: { error?: string } | null };
  return aiRefused(t, e) ?? (x?.status === 503 && x.body?.error === "ai_unavailable" ? t("aiw.unavailable") : null);
}

/**
 * What the data safety net did to something sent to the company's AI and to its answer (the `safety` field of an AI
 * answer). `kinds`: found in what was sent (may be empty when the news is the answer or an image).
 */
export interface SafetyNotice {
  action: "warn" | "redact";
  kinds: string[];
  /** Found in the AI's answer: masked when `action` is "redact", left as written when it is "warn". */
  answer?: string[];
  /** Images not sent: their file name or the details stored in them carry sensitive data. */
  imagesWithheld?: number;
  /** Images sent without being read: the safety net reads text, not pictures. */
  imagesUnread?: number;
}

const kindsText = (t: T, kinds: readonly string[] | undefined) => (kinds?.length ? kinds : ["secret"]).map((k) => sensitiveLabel(t, k)).join(", ");

/** The message for an AI call the company's safety net refused (HTTP 422 `sensitive_blocked`), naming what it found. */
export function sensitiveBlocked(t: T, e: unknown): string | null {
  const x = e as { status?: number; body?: { error?: string; kinds?: string[] } | null };
  return x?.status === 422 && x.body?.error === "sensitive_blocked" ? t("aiw.safety.blocked", { kinds: kindsText(t, x.body.kinds) }) : null;
}

/** An AI call that was refused on purpose (out of budget, or sensitive data the company blocks): trying again as it is cannot help. */
export const aiRefused = (t: T, e: unknown): string | null => budgetMessage(t, e) ?? sensitiveBlocked(t, e);

/**
 * The line shown with an AI answer when the safety net did something: masked parts of what was sent or let it go
 * with a warning, masked or flagged the answer, withheld an image or sent one it could not read.
 */
export function safetyNote(t: T, s: SafetyNotice | null | undefined): string | null {
  if (!s) return null;
  const redact = s.action === "redact";
  const lines = [
    // Answers from before the notice had other parts always named what was sent.
    s.kinds.length || (!s.answer?.length && !s.imagesWithheld && !s.imagesUnread) ? t(redact ? "aiw.safety.redacted" : "aiw.safety.warned", { kinds: kindsText(t, s.kinds) }) : "",
    s.answer?.length ? t(redact ? "aiw.safety.answerRedacted" : "aiw.safety.answerWarned", { kinds: kindsText(t, s.answer) }) : "",
    s.imagesWithheld ? t("aiw.safety.imageWithheld") : "",
    s.imagesUnread ? t("aiw.safety.imageUnread") : "",
  ].filter(Boolean);
  return lines.join(" ") || null;
}
