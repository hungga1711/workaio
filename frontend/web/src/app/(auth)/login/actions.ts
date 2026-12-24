"use server";

import { redirect } from "next/navigation";
import { mfaLogin, passkeyChallenge, passkeyLogin, passwordLogin, safeNext, type LoginError } from "@/lib/auth";

export interface LoginState {
  error: LoginError | null;
  email: string;
  /** The password was right and the account uses two-step sign-in: ask for the code next. */
  mfa?: boolean;
}

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").trim();
  const password = String(form.get("password") ?? "");
  const r = await passwordLogin(email, password);
  if (!r.ok) return "mfa" in r ? { error: null, email, mfa: true } : { error: r.error, email };
  redirect(afterLogin(r.mustChangePassword, String(form.get("next") ?? "")));
}

export async function verifyCode(prev: LoginState, form: FormData): Promise<LoginState> {
  const r = await mfaLogin(String(form.get("code") ?? "").trim());
  if (!r.ok) return r.error === "expired" ? { error: "expired", email: prev.email } : { error: r.error, email: prev.email, mfa: true };
  redirect(afterLogin(r.mustChangePassword, String(form.get("next") ?? "")));
}

/** Passkey sign-in, step 1: the options for the browser's WebAuthn call. */
export async function passkeyOptions(): Promise<{ options: unknown } | { error: LoginError }> {
  const r = await passkeyChallenge();
  return r.ok ? { options: r.options } : { error: r.error };
}

/** Step 2: the passkey's answer. Success leaves for the app; a failure comes back as its reason. */
export async function passkeySignIn(response: unknown, next: string): Promise<{ error: LoginError }> {
  const r = await passkeyLogin(response);
  if (!r.ok) return { error: r.error };
  redirect(afterLogin(r.mustChangePassword, next));
}

/** A temporary password (set by an admin or the inviter) is replaced before anything else; the gateway enforces it too. */
function afterLogin(mustChangePassword: boolean, next: string): string {
  const to = safeNext(next);
  return mustChangePassword ? `/change-password?next=${encodeURIComponent(to)}` : to;
}
