"use client";

import { useCallback, useEffect, useState } from "react";
import { Field } from "@/components/ui/bits";
import { LoadFailed } from "@/components/ui/LoadFailed";
import { Modal } from "@/components/ui/Modal";
import { useConfirm } from "@/components/ui/Confirm";
import { useToast } from "@/components/ui/Toast";
import { useFormat, useT } from "@/lib/i18n/client";
import { api } from "@/lib/client";
import { btn, btnPrimary, btnSm, chip, cx, input } from "@/lib/ui";

interface Passkey {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
  synced: boolean;
}
interface Data {
  passkeys: Passkey[];
  max: number;
  /** Where passkeys of this installation work (the host of its public address). */
  rpId: string;
  origin: string;
}
type Problem = "unsupported" | "wrongAddress" | "failed" | "cancelled" | "exists" | "limit";
type ApiError = { status?: number; body?: { error?: string } };

/**
 * Me › Security: the person's passkeys. Adding one first asks who they are (the password, or a passkey they
 * have: the server remembers the answer five minutes for this session), then asks the device (fingerprint, face,
 * screen lock or a security key); the server keeps only the public key. Each can be renamed or removed; the
 * password keeps working.
 */
export function Passkeys() {
  const tx = useT();
  const { ago, dayLabel } = useFormat();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [d, setD] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const load = useCallback(
    () =>
      void api<Data>("identity/me/passkeys")
        .then((r) => {
          setLoadError(false);
          setD(r);
        })
        .catch(() => setLoadError(true)),
    [],
  );
  useEffect(load, [load]);

  const add = async () => {
    if (!d) return;
    setProblem(null);
    if (typeof window.PublicKeyCredential !== "function") return setProblem("unsupported");
    // A passkey belongs to one address: made anywhere else, the browser refuses it.
    if (window.location.origin !== d.origin) return setProblem("wrongAddress");
    setBusy(true);
    try {
      let options: unknown;
      try {
        ({ options } = await api<{ options: unknown }>("identity/me/passkeys/options", { method: "POST" }));
      } catch (e) {
        // Not confirmed on this session in the last five minutes: ask, then come back here.
        if ((e as ApiError).body?.error === "confirm_required") return setConfirming(true);
        throw e;
      }
      // The WebAuthn helper loads only here, when someone adds a passkey.
      const { startRegistration } = await import("@simplewebauthn/browser");
      let made: unknown;
      try {
        made = await startRegistration({ optionsJSON: options as Parameters<typeof startRegistration>[0]["optionsJSON"] });
      } catch (e) {
        // InvalidStateError: this authenticator already holds a passkey for the account.
        return setProblem((e as { name?: string }).name === "InvalidStateError" ? "exists" : "cancelled");
      }
      await api("identity/me/passkeys", { method: "POST", body: { response: made } });
      toast({ message: tx("auth.passkeys.added") });
      load();
    } catch (e) {
      const code = (e as ApiError).body?.error;
      setProblem(code === "passkey_limit" ? "limit" : code === "passkey_exists" ? "exists" : "failed");
    } finally {
      setBusy(false);
    }
  };
  const rename = async () => {
    if (!editing?.name.trim()) return;
    await api(`identity/me/passkeys/${editing.id}`, { method: "PUT", body: { name: editing.name.trim() } }).catch(() => setProblem("failed"));
    setEditing(null);
    load();
  };
  const remove = async (p: Passkey) => {
    if (!(await confirm({ title: tx("auth.passkeys.removeTitle"), body: tx("auth.passkeys.removeBody", { p0: p.name }), confirmLabel: tx("auth.passkeys.remove"), danger: true })))
      return;
    await api(`identity/me/passkeys/${p.id}`, { method: "DELETE" });
    toast({ message: tx("auth.passkeys.removed") });
    load();
  };

  if (loadError) return <LoadFailed onRetry={load} />;
  if (!d) return null;
  return (
    <div className="grid gap-2 text-sm" role="region" aria-label={tx("auth.passkeys.title")}>
      <p className="m-0 text-sm font-medium">{tx("auth.passkeys.title")}</p>
      <p className="text-ink-2 m-0">{tx("auth.passkeys.lead")}</p>
      {d.passkeys.length ? (
        <ul className="m-0 grid list-none gap-1.5 p-0">
          {d.passkeys.map((p) => (
            <li key={p.id} className="border-hairline flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border px-3 py-2">
              {editing?.id === p.id ? (
                <form
                  className="flex min-w-0 flex-1 flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void rename();
                  }}
                >
                  <input
                    className={cx(input, "max-w-[280px] flex-1")}
                    value={editing.name}
                    onChange={(e) => setEditing({ id: p.id, name: e.target.value })}
                    maxLength={60}
                    aria-label={tx("auth.passkeys.name")}
                    autoFocus
                  />
                  <button type="submit" className={cx(btnPrimary, btnSm)} disabled={!editing.name.trim()}>
                    {tx("auth.passkeys.save")}
                  </button>
                  <button type="button" className={cx(btn, btnSm)} onClick={() => setEditing(null)}>
                    {tx("auth.passkeys.cancel")}
                  </button>
                </form>
              ) : (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="truncate font-medium" title={p.name}>
                        {p.name}
                      </span>
                      {p.synced ? (
                        <span className={chip} title={tx("auth.passkeys.syncedHint")}>
                          {tx("auth.passkeys.synced")}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-ink-2 block text-xs">
                      {tx("auth.passkeys.addedOn", { p0: dayLabel(p.createdAt) })} ·{" "}
                      {p.lastUsedAt ? tx("auth.passkeys.lastUsed", { p0: ago(p.lastUsedAt) }) : tx("auth.passkeys.neverUsed")}
                    </span>
                  </span>
                  <button type="button" className={cx(btn, btnSm)} onClick={() => setEditing({ id: p.id, name: p.name })} aria-label={tx("auth.passkeys.renameOf", { p0: p.name })}>
                    {tx("auth.passkeys.rename")}
                  </button>
                  <button type="button" className={cx(btn, btnSm)} onClick={() => void remove(p)} aria-label={tx("auth.passkeys.removeOf", { p0: p.name })}>
                    {tx("auth.passkeys.remove")}
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-2 m-0">{tx("auth.passkeys.none")}</p>
      )}
      {problem ? (
        <p className={cx("m-0 rounded-lg px-3 py-2", problem === "cancelled" ? "bg-hover text-ink-soft" : "bg-block-wash text-block")} role="alert">
          {problem === "wrongAddress"
            ? tx("auth.passkeys.wrongAddress", { p0: d.origin })
            : problem === "limit"
              ? tx("auth.passkeys.limit", { p0: d.max })
              : tx(`auth.passkeys.${problem}`)}
        </p>
      ) : null}
      <button type="button" className={cx(btn, "justify-self-start")} disabled={busy || d.passkeys.length >= d.max} onClick={() => void add()}>
        {busy ? tx("auth.passkeys.adding") : tx("auth.passkeys.add")}
      </button>
      {dialog}
      {confirming ? (
        <ConfirmModal
          hasPasskey={d.passkeys.length > 0}
          onClose={() => setConfirming(false)}
          onDone={() => {
            setConfirming(false);
            void add();
          }}
        />
      ) : null}
    </div>
  );
}

/**
 * "Confirm it's you" before a passkey is added: a session left open on a shared computer must not be enough to add
 * a way in. The current password, or (for someone who already has one) a passkey.
 */
function ConfirmModal({ hasPasskey, onClose, onDone }: { hasPasskey: boolean; onClose: () => void; onDone: () => void }) {
  const tx = useT();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refused = (e: unknown) => {
    const { status, body } = e as ApiError;
    setError(
      body?.error === "wrong_password"
        ? tx("auth.passkeys.confirmWrongPassword")
        : body?.error === "invalid_passkey"
          ? tx("auth.passkeys.confirmPasskeyFailed")
          : status === 429
            ? tx("auth.passkeys.confirmTooMany")
            : tx("auth.passkeys.confirmFailed"),
    );
  };
  const run = async (answer: () => Promise<Record<string, unknown> | null>) => {
    setBusy(true);
    setError(null);
    try {
      const body = await answer();
      if (!body) return setError(tx("auth.passkeys.confirmPasskeyFailed"));
      await api("identity/me/passkeys/confirm", { method: "POST", body });
      onDone();
    } catch (e) {
      refused(e);
    } finally {
      setBusy(false);
    }
  };
  const withPasskey = () =>
    run(async () => {
      const { options } = await api<{ options: unknown }>("identity/me/passkeys/confirm/options", { method: "POST" });
      const { startAuthentication } = await import("@simplewebauthn/browser");
      try {
        return { response: await startAuthentication({ optionsJSON: options as Parameters<typeof startAuthentication>[0]["optionsJSON"] }) };
      } catch {
        return null; // dismissed, timed out, or that passkey is not on this device
      }
    });
  return (
    <Modal
      title={tx("auth.passkeys.confirmTitle")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btn} onClick={onClose}>
            {tx("auth.passkeys.cancel")}
          </button>
          {hasPasskey ? (
            <button type="button" className={btn} disabled={busy} onClick={() => void withPasskey()}>
              {tx("auth.passkeys.confirmWithPasskey")}
            </button>
          ) : null}
          <button type="submit" form="passkey-confirm" className={btnPrimary} disabled={busy || !password}>
            {busy ? tx("auth.passkeys.confirming") : tx("auth.passkeys.confirmContinue")}
          </button>
        </>
      }
    >
      <form
        id="passkey-confirm"
        className="grid gap-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (password && !busy) void run(async () => ({ password }));
        }}
      >
        <p className="text-ink-2 m-0">{tx("auth.passkeys.confirmLead")}</p>
        {error ? (
          <p className="bg-block-wash text-block m-0 rounded-lg px-3 py-2" role="alert">
            {error}
          </p>
        ) : null}
        <Field label={tx("auth.passkeys.confirmPassword")}>
          <input className={input} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </Field>
      </form>
    </Modal>
  );
}
