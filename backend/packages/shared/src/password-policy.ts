import { createHash } from "node:crypto";
import { isCommonPassword } from "./common-passwords.js";

export type PasswordReason = "too_short" | "too_long" | "letters_and_digits" | "common" | "breached";
export interface PasswordProblem {
  reason: PasswordReason;
  message: string;
}

/**
 * The password rule (identity enforces it on sign-up and changes; platform on `/setup`, which creates the first
 * account). Why a password is rejected: a stable code the UI translates, plus an English message for API clients.
 * The last check is the offline half of the breached-password check: the most common passwords, shipped with the
 * server (common-passwords.ts), so it works with no network.
 */
export function passwordProblem(pw: string): PasswordProblem | null {
  if (pw.length < 8) return { reason: "too_short", message: "Password needs at least 8 characters." };
  // bcrypt reads 72 bytes (a Vietnamese letter with diacritics takes 2–3 of them).
  if (pw.length > 128 || Buffer.byteLength(pw, "utf8") > 72) return { reason: "too_long", message: "Password can be at most 72 bytes." };
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return { reason: "letters_and_digits", message: "Password needs both letters and numbers." };
  if (isCommonPassword(pw)) return { reason: "common", message: "This password is one of the most common ones. Choose one that is harder to guess." };
  return null;
}

/** `PASSWORD_BREACH_CHECK=hibp` turns the online half on; anything else (the default) keeps the server offline. */
export const onlineBreachCheckEnabled = (v = process.env.PASSWORD_BREACH_CHECK): boolean => (v ?? "").trim().toLowerCase() === "hibp";

const HIBP_RANGE = "https://api.pwnedpasswords.com/range/";
const HIBP_TIMEOUT_MS = 2500;

/**
 * How many times a password appears in known breaches, asked of Have I Been Pwned by k-anonymity: only the first 5
 * hex characters of its SHA-1 leave the server, and the answer (every suffix sharing them, padded so its size says
 * nothing) is matched here. null when the service cannot be reached in time: the caller lets the password through.
 */
export async function breachCount(pw: string, opts: { fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<number | null> {
  const sha1 = createHash("sha1").update(pw, "utf8").digest("hex").toUpperCase();
  try {
    const res = await (opts.fetch ?? fetch)(HIBP_RANGE + sha1.slice(0, 5), {
      headers: { "add-padding": "true", "user-agent": "workaio-server" },
      signal: AbortSignal.timeout(opts.timeoutMs ?? HIBP_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const suffix = sha1.slice(5);
    for (const line of (await res.text()).split("\n")) {
      const [hash, count] = line.trim().split(":");
      if (hash === suffix) return Number(count) || 0;
    }
    return 0;
  } catch {
    return null;
  }
}

/**
 * Everything a new password must pass, wherever one is set: the rule and the built-in list (passwordProblem), then,
 * only when the operator turned it on, the online breach check. A network failure never blocks: it reads as "not
 * found".
 */
export async function passwordRejection(pw: string, opts: { online?: boolean; fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<PasswordProblem | null> {
  const problem = passwordProblem(pw);
  if (problem) return problem;
  if (!(opts.online ?? onlineBreachCheckEnabled())) return null;
  const n = await breachCount(pw, opts);
  return n ? { reason: "breached", message: "This password appeared in a known data breach. Choose a different one, and change it wherever else you use it." } : null;
}
