"use client";

import type { T } from "@/lib/i18n/core";
import { useT } from "@/lib/i18n/client";
import { control } from "@/lib/ui";
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { authCta, btn, cx } from "@/lib/ui";
import { login, passkeyOptions, passkeySignIn, verifyCode, type LoginState } from "./actions";

const field = `${control} min-h-10 w-full font-normal aria-[invalid=true]:border-block`;
const MESSAGE = (tx: T): Record<string, [string, string]> => ({
  invalid: [tx("signIn.loginForm.email_hoac_mat_khau"), tx("signIn.loginForm.kiem_tra_lai_hoac")],
  locked: [tx("signIn.loginForm.tai_khoan_dang_tam"), tx("signIn.loginForm.do_nhap_sai_nhieu")],
  not_ready: [tx("signIn.loginForm.tai_khoan_chua_kich"), tx("signIn.loginForm.mo_email_moi_va")],
  rate_limited: [tx("signIn.loginForm.ban_da_thu_qua"), tx("signIn.loginForm.vui_long_doi_15")],
  unavailable: [tx("signIn.loginForm.khong_ket_noi_duoc"), tx("signIn.loginForm.thu_lai_sau_it")],
  disabled: [tx("signIn.loginForm.tai_khoan_bi_tat"), tx("signIn.loginForm.dung_tai_khoan_khac")],
  invalid_code: [tx("signIn.loginForm.ma_chua_dung"), tx("signIn.loginForm.kiem_tra_gio")],
  code_used: [tx("signIn.loginForm.codeUsed"), tx("signIn.loginForm.codeUsedHint")],
  expired: [tx("signIn.loginForm.het_thoi_gian"), tx("signIn.loginForm.dang_nhap_lai_tu_dau")],
  invalid_passkey: [tx("auth.passkeys.signInFailedTitle"), tx("auth.passkeys.signInFailedHint")],
  passkey_cancelled: [tx("auth.passkeys.signInCancelledTitle"), tx("auth.passkeys.signInCancelledHint")],
  passkey_unsupported: [tx("auth.passkeys.signInUnsupportedTitle"), tx("auth.passkeys.signInUnsupportedHint")],
  passkey_locked: [tx("auth.passkeys.signInLockedTitle"), tx("auth.passkeys.signInLockedHint")],
});

export function LoginForm({ next, email, notice, alert }: { next: string; email: string; notice: string | null; alert?: [string, string] | null }) {
  const tx = useT();
  const [state, action, pending] = useActionState<LoginState, FormData>(login, { error: null, email });
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  // The latest thing that went wrong speaks: a passkey failure, else the password form's own.
  const m = passkeyError ? MESSAGE(tx)[passkeyError] : state.error ? MESSAGE(tx)[state.error] : (alert ?? null);
  if (state.mfa) return <CodeStep next={next} email={state.email} />;
  return (
    <form action={action} className="grid grid-cols-1 gap-4" noValidate={false} onSubmit={() => setPasskeyError(null)}>
      {notice ? (
        <p className="bg-ok-wash text-ok rounded-lg px-3.5 py-2.5 text-sm" role="status">
          {notice}
        </p>
      ) : null}
      {m ? (
        <p className="bg-block-wash rounded-lg px-3.5 py-2.5 text-sm" role="alert">
          <b className="text-block font-semibold">{m[0]}</b> {m[1]}
        </p>
      ) : null}
      <input type="hidden" name="next" value={next} />
      <label className="grid gap-1.5 text-sm font-medium">
        {tx("signIn.loginForm.email_cong_viec")}
        <input
          className={field}
          name="email"
          type="email"
          required
          autoComplete="username"
          defaultValue={state.email}
          autoFocus={!state.email}
          aria-invalid={state.error === "invalid" || undefined}
        />
      </label>
      <div className="grid gap-2">
        <label className="grid gap-1.5 text-sm font-medium">
          {tx("signIn.loginForm.mat_khau")}
          <input
            className={field}
            name="password"
            type="password"
            required
            autoComplete="current-password"
            autoFocus={Boolean(state.email)}
            aria-invalid={state.error === "invalid" || undefined}
          />
        </label>
        <Link href="/forgot-password" className="text-brand-text justify-self-end text-sm font-medium no-underline hover:underline">
          {tx("signIn.loginForm.quen_mat_khau")}
        </Link>
      </div>
      <button type="submit" className={`${authCta} w-full`} disabled={pending}>
        {pending ? tx("signIn.loginForm.dang_dang_nhap") : tx("signIn.loginForm.dang_nhap")}
      </button>
      <PasskeyButton next={next} onError={setPasskeyError} />
    </form>
  );
}

/**
 * "Sign in with a passkey": the browser offers the passkeys it holds for this address (no email typed), the device
 * checks its owner, and the signed answer signs them in, two-step included. Shown only where the browser can do it
 * (https or localhost); the WebAuthn helper loads on the click.
 */
function PasskeyButton({ next, onError }: { next: string; onError: (e: string | null) => void }) {
  const tx = useT();
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setSupported(typeof window.PublicKeyCredential === "function"), []);
  if (!supported) return null;
  const go = async () => {
    setBusy(true);
    onError(null);
    try {
      const o = await passkeyOptions();
      if ("error" in o) return onError(o.error);
      const { startAuthentication } = await import("@simplewebauthn/browser");
      let answer: unknown;
      try {
        answer = await startAuthentication({ optionsJSON: o.options as Parameters<typeof startAuthentication>[0]["optionsJSON"] });
      } catch (e) {
        // Dismissed, timed out, or no passkey for this address on the device.
        return onError((e as { name?: string }).name === "NotSupportedError" ? "passkey_unsupported" : "passkey_cancelled");
      }
      const r = await passkeySignIn(answer, next);
      if (r?.error) onError(r.error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <p className="text-ink-2 before:bg-divider after:bg-divider m-0 flex items-center gap-3 text-xs before:h-px before:flex-1 after:h-px after:flex-1">
        {tx("auth.passkeys.or")}
      </p>
      <button type="button" className={cx(btn, "min-h-10 w-full justify-center")} disabled={busy} onClick={() => void go()}>
        <KeyGlyph />
        {busy ? tx("auth.passkeys.signingIn") : tx("auth.passkeys.signIn")}
      </button>
    </>
  );
}

function KeyGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="15" r="4" />
      <path d="m11 12 9-9m-4 4 3 3m-6 0 2 2" />
    </svg>
  );
}

/** Two-step sign-in: the password was right; now the authenticator code (or a recovery code). */
function CodeStep({ next, email }: { next: string; email: string }) {
  const tx = useT();
  const [state, action, pending] = useActionState<LoginState, FormData>(verifyCode, { error: null, email, mfa: true });
  const m = state.error ? MESSAGE(tx)[state.error] : null;
  if (!state.mfa) return <LoginForm next={next} email={state.email} notice={null} alert={m} />;
  return (
    <form action={action} className="grid grid-cols-1 gap-4">
      <div className="grid gap-1">
        <h2 className="m-0 text-base font-semibold">{tx("signIn.loginForm.xac_minh_hai_buoc")}</h2>
        <p className="text-ink-2 m-0 text-sm">{tx("signIn.loginForm.nhap_ma_6_so")}</p>
      </div>
      {m ? (
        <p className="bg-block-wash rounded-lg px-3.5 py-2.5 text-sm" role="alert">
          <b className="text-block font-semibold">{m[0]}</b> {m[1]}
        </p>
      ) : null}
      <input type="hidden" name="next" value={next} />
      <label className="grid gap-1.5 text-sm font-medium">
        {tx("signIn.loginForm.ma_xac_minh")}
        <input
          className={`${field} font-mono tracking-[0.2em]`}
          name="code"
          required
          autoFocus
          autoComplete="one-time-code"
          inputMode="text"
          maxLength={9}
          pattern="[0-9]{6}|[A-Za-z0-9]{4}-?[A-Za-z0-9]{4}"
          aria-invalid={state.error === "invalid_code" || state.error === "code_used" || undefined}
        />
      </label>
      <button type="submit" className={`${authCta} w-full`} disabled={pending}>
        {pending ? tx("signIn.loginForm.dang_xac_nhan") : tx("signIn.loginForm.xac_nhan")}
      </button>
    </form>
  );
}
