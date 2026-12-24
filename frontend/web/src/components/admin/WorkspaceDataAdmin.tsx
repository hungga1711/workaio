"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { useFormat, useT } from "@/lib/i18n/client";
import { btn, btnDanger, btnSm, cx, input, nums } from "@/lib/ui";
import { Field } from "@/components/ui/bits";
import { Modal } from "@/components/ui/Modal";
import { DangerRow, DangerZone } from "./DangerZone";

/** One whole-workspace export, as `GET platform/workspace/export` returns it. */
export interface WorkspaceExport {
  id: string;
  status: "queued" | "running" | "ready" | "failed" | "expired";
  requestedAt: string;
  finishedAt: string | null;
  expiresAt: string | null;
  phase: string;
  done: number;
  total: number;
  parts: { n: number; name: string; size: number }[];
}

const size = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/**
 * Admin › Settings › Export all data (owner only): asks the server to prepare the archive, shows how far it is, and
 * hands out the download while it lasts. The archive is built in the background, so the screen can be left and
 * reopened; it asks again every two seconds only while one is being prepared.
 */
export function WorkspaceExportPanel({ initial }: { initial: WorkspaceExport | null }) {
  const t = useT();
  const f = useFormat();
  const [job, setJob] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const building = job?.status === "queued" || job?.status === "running";
  useEffect(() => {
    if (!building) return;
    const timer = setInterval(() => {
      void api<{ export: WorkspaceExport | null }>("platform/workspace/export")
        .then((r) => setJob(r.export))
        .catch(() => undefined);
    }, 2000);
    return () => clearInterval(timer);
  }, [building]);

  const start = async () => {
    setBusy(true);
    setError("");
    try {
      setJob((await api<{ export: WorkspaceExport }>("platform/workspace/export", { method: "POST" })).export);
    } catch (e) {
      setError((e as { status?: number }).status === 409 ? t("admin.workspaceData.exportRunning") : t("admin.workspaceData.exportStartFailed"));
    } finally {
      setBusy(false);
    }
  };
  const download = async (n: number) => {
    setError("");
    try {
      const { url } = await api<{ url: string }>(`platform/workspace/export/${job!.id}/parts/${n}/link`, { method: "POST" });
      // The link answers with "attachment": the browser saves the file and this page stays.
      window.location.assign(url);
    } catch {
      setError(t("admin.workspaceData.exportLinkFailed"));
    }
  };

  const pct = job && job.total > 0 ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0;
  const phase = !job
    ? ""
    : job.status === "queued"
      ? t("admin.workspaceData.exportQueued")
      : job.phase === "files"
        ? t("admin.workspaceData.exportPhaseFiles", { done: f.number(job.done), total: f.number(job.total) })
        : job.phase === "upload"
          ? t("admin.workspaceData.exportPhaseUpload")
          : t("admin.workspaceData.exportPhaseData", { done: f.number(job.done), total: f.number(job.total) });
  return (
    <div className="grid gap-4 text-sm">
      <p className="text-ink-2 m-0">{t("admin.workspaceData.exportWhat")}</p>
      {building ? (
        <div className="grid gap-2" role="status">
          <div
            className="bg-progress-track h-1.5 w-full overflow-hidden rounded-full"
            role="progressbar"
            aria-label={t("admin.workspaceData.exportProgress")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <div className="bg-progress h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
          <span className={cx("text-ink-2 text-xs", nums)}>{phase}</span>
        </div>
      ) : null}
      {job?.status === "ready" && job.expiresAt ? (
        <div className="border-hairline grid gap-3 rounded-lg border p-3">
          <div className="grid gap-0.5">
            <span className="font-medium">{t("admin.workspaceData.exportReady", { when: f.dateTime(job.finishedAt ?? job.requestedAt) })}</span>
            <span className="text-ink-2 text-xs">{t("admin.workspaceData.exportExpires", { when: f.dateTime(job.expiresAt) })}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {job.parts.map((p) => (
              <button key={p.n} type="button" className={cx(btn, btnSm)} onClick={() => void download(p.n)}>
                {job.parts.length > 1
                  ? t("admin.workspaceData.exportDownloadPart", { n: p.n, size: size(p.size) })
                  : t("admin.workspaceData.exportDownload", { size: size(p.size) })}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {job?.status === "failed" ? <p className="text-block m-0">{t("admin.workspaceData.exportFailed")}</p> : null}
      {job?.status === "expired" ? <p className="text-ink-2 m-0">{t("admin.workspaceData.exportExpired")}</p> : null}
      {error ? (
        <p className="text-block m-0" role="alert">
          {error}
        </p>
      ) : null}
      {building ? null : (
        <div>
          <button type="button" className={btn} disabled={busy} onClick={() => void start()}>
            {job?.status === "ready" ? t("admin.workspaceData.exportAgain") : t("admin.workspaceData.exportStart")}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Admin › Settings › Danger zone (owner only): delete the workspace. The owner types the workspace's name and their
 * password; afterwards nothing is left to sign in to, so the page leaves for first-run setup.
 */
export function WorkspaceDeleteZone({ name }: { name: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <DangerZone title={t("admin.danger.title")} className="mt-7">
        <DangerRow
          title={t("admin.workspaceData.deleteTitle")}
          hint={t("admin.workspaceData.deleteHint")}
          action={
            <button type="button" className={cx(btnDanger, btnSm)} onClick={() => setOpen(true)}>
              {t("admin.workspaceData.deleteCta")}
            </button>
          }
        />
      </DangerZone>
      {open ? <DeleteDialog name={name} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function DeleteDialog({ name, onClose }: { name: string; onClose: () => void }) {
  const t = useT();
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const gone = useRef(false);
  const ready = typed.trim() === name.trim() && password.length > 0;
  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      await api("platform/workspace/delete", { method: "POST", body: { name: typed.trim(), password } });
      gone.current = true;
    } catch (e) {
      const err = e as { status?: number; body?: { error?: string } };
      // A large workspace can take longer than the request: the server finishes on its own, and says so on /setup.
      if (err.status === 401 || err.body?.error === "not_set_up") gone.current = true;
      else if (err.body?.error === "wrong_password") setError(t("admin.workspaceData.deleteWrongPassword"));
      else if (err.body?.error === "too_many_attempts") setError(t("admin.workspaceData.deleteTooMany"));
      else {
        // No answer (a proxy gave up first): ask whether the workspace is still there before calling it a failure.
        const still = await api("platform/workspace").then(
          () => true,
          (x: { status?: number }) => x.status !== 401 && x.status !== 404,
        );
        if (still) setError(t("admin.workspaceData.deleteFailed"));
        else gone.current = true;
      }
    }
    if (gone.current) return void window.location.assign("/setup");
    setBusy(false);
  };
  return (
    <Modal
      title={t("admin.workspaceData.deleteDialogTitle", { name })}
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <button type="button" className={btn} disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className={btnDanger} disabled={!ready || busy} onClick={() => void submit()}>
            {busy ? t("admin.workspaceData.deleting") : t("admin.workspaceData.deleteConfirm")}
          </button>
        </>
      }
    >
      <form
        className="grid gap-4 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="text-ink-soft m-0">{t("admin.workspaceData.deleteBody", { name })}</p>
        <p className="text-ink-2 m-0">{t("admin.workspaceData.deleteBackup")}</p>
        <Field label={t("common.typeToConfirm", { text: name })}>
          <input className={input} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label={t("admin.workspaceData.deletePassword")}>
          <input className={input} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
        </Field>
        {error ? (
          <p className="text-block m-0" role="alert">
            {error}
          </p>
        ) : null}
        {/* Enter in either field submits (the footer's buttons sit outside the form). */}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
