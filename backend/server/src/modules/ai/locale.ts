import { detectLang } from "./local-model.js";
import type { Deps } from "./runtime.js";

/**
 * The languages AI answers in, as locale codes. Every caller decides the answer's language here: the question's own
 * when it shows one, else the person's interface language (x-locale, forwarded by the gateway), else English.
 * Prompts name the language with LANGUAGE_NAME; text the product writes itself (lists, refusals) uses `say`.
 */
export const LOCALES = ["en", "vi"] as const;
export type Loc = (typeof LOCALES)[number];

export const LANGUAGE_NAME: Record<Loc, string> = { en: "English", vi: "Vietnamese" };

export const isLoc = (v: unknown): v is Loc => typeof v === "string" && (LOCALES as readonly string[]).includes(v);

/** The person's interface language from the request (x-locale: "en", "vi-VN"…), English when unknown. */
export function requestLocale(req: { headers: Record<string, unknown> }): Loc {
  const raw = String(req.headers["x-locale"] ?? "")
    .toLowerCase()
    .split(/[-_]/)[0];
  return isLoc(raw) ? raw : "en";
}

/** The answer's language: the question's own, else the person's interface language. */
export const replyLocale = (text: string, req: { headers: Record<string, unknown> }): Loc => detectLang(text) ?? requestLocale(req);

/** The instruction that ends every system prompt that writes for a person. */
export const replyIn = (l: Loc) => `Reply in ${LANGUAGE_NAME[l]}.`;

/** Product-written text in the answer's language. */
export const say = (l: Loc, t: Record<Loc, string>) => t[l];

/** The workspace's default language (Admin › Settings), English when it cannot be read. */
export async function workspaceLocale(d: Pick<Deps, "platform">): Promise<Loc> {
  const t = await d.platform?.request<{ locale?: string }>("GET", "/internal/workspace").catch(() => null);
  return isLoc(t?.locale) ? t.locale : "en";
}
