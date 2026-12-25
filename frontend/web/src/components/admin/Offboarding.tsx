"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { useT } from "@/lib/i18n/client";
import type { T } from "@/lib/i18n/core";
import { Avatar, useDirectory } from "@/lib/people";
import { usePeopleOptions } from "@/lib/people-search";
import { btn, btnDanger, btnPrimary, cx, input } from "@/lib/ui";
import { Checkbox } from "@/components/ui/Checkbox";
import { Field } from "@/components/ui/bits";
import { Modal } from "@/components/ui/Modal";
import { Picker } from "@/components/ui/Picker";
import { PickerField } from "./PickerField";

/** The member fields these dialogs need (MembersAdmin's row). */
export interface OffboardMember {
  userId: string;
  email: string;
  displayName: string;
  status: string;
}

type Cb = { onClose: () => void; onDone: (t: string) => void; onFail: (e: unknown, f: string) => void };

/**
 * What a leaver can still hold, by module (each module counts and moves its own part: work/handover.ts, the chat and
 * employee hand-over controllers). The order is the order on screen.
 */
const WORK = ["tasks", "ownedTasks", "projects", "approvals", "decisions", "docs", "boards", "drive", "goals", "processes", "meetings"] as const;
const CHAT = ["channels"] as const;
const EMPLOYEE = ["leaveApprovals", "reports"] as const;
const MODULES = { work: WORK, chat: CHAT, employee: EMPLOYEE } as const;
type Module = keyof typeof MODULES;
type Key = (typeof WORK)[number] | (typeof CHAT)[number] | (typeof EMPLOYEE)[number];
type Counts = Partial<Record<Key, number>>;
const KEYS: { key: Key; mod: Module }[] = (Object.keys(MODULES) as Module[]).flatMap((mod) => MODULES[mod].map((key) => ({ key, mod })));

const rowLabel = (tx: T, key: Key) => tx(`admin.offboarding.rows.${key}`);
const sum = (c: Counts) => KEYS.reduce((n, k) => n + (c[k.key] ?? 0), 0);

/** Each module's own summary of what the person holds; a module that does not answer counts as holding nothing. */
async function loadHeld(userId: string): Promise<Counts> {
  const one = (mod: Module) => api<Counts>(`${mod}/handover/${userId}`);
  // Work must answer (it is most of the list); chat and employee may be unreachable for this admin or deployment.
  const [work, chat, employee] = await Promise.all([one("work"), one("chat").catch(() => ({})), one("employee").catch(() => ({}))]);
  return { ...work, ...chat, ...employee };
}

const errorCode = (e: unknown) => (e as { body?: { error?: string } }).body?.error;
/** The recipients a module refused because they are deactivated or deleted (`recipient_inactive`), else none. */
function inactiveRecipients(e: unknown): string[] {
  const b = (e as { body?: { error?: string; userIds?: unknown } }).body;
  return b?.error === "recipient_inactive" && Array.isArray(b.userIds) ? b.userIds.filter((x): x is string => typeof x === "string") : [];
}

/**
 * Offboarding: shows what the person still holds, by kind with counts, and hands it to a colleague (or a different
 * colleague for some kinds) before, or after, deactivating them; then shows what moved. Each module moves only what
 * the person still holds, so trying again after a failure moves the rest and nothing twice.
 */
export function OffboardModal({ m, members, handoverOnly, onClose, onDone, onFail }: { m: OffboardMember; members: OffboardMember[]; handoverOnly: boolean } & Cb) {
  const tx = useT();
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState<Counts | null | "failed">(null);
  const [to, setTo] = useState("");
  const [split, setSplit] = useState(false);
  /** Per kind: a person's id, "" for "same as above", "-" for "leave for later". */
  const [per, setPer] = useState<Partial<Record<Key, string>>>({});
  const [result, setResult] = useState<{ moved: Counts; who: Partial<Record<Key, string>>; failed: boolean; refused: string[]; toast: string } | null>(null);
  /** Why the hand-over was refused before anything moved (a recipient who is deactivated or deleted). */
  const [refusal, setRefusal] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    loadHeld(m.userId)
      .then((h) => live && setHeld(h))
      .catch(() => live && setHeld("failed"));
    return () => {
      live = false;
    };
  }, [m.userId]);

  const counts = held && held !== "failed" ? held : {};
  const rows = KEYS.filter((k) => (counts[k.key] ?? 0) > 0);
  const total = sum(counts);
  // Recipients come from the whole directory (searched on the server in a large workspace), not the page of
  // members the admin screen has loaded.
  const dir = useDirectory();
  const personName = (id: string) => members.find((x) => x.userId === id)?.displayName ?? dir.name(id);
  const found = usePeopleOptions({
    selected: [to, ...Object.values(per)].filter((id) => id && id !== "-"),
    include: (x) => x.userId !== m.userId,
    option: (x) => ({ value: x.userId, label: x.displayName, ...(x.email ? { keywords: x.email } : {}), icon: <Avatar id={x.userId} size="xs" /> }),
  }).picker;
  const people = found.options;
  const search = { ...(found.onQuery ? { onQuery: found.onQuery } : {}), ...(found.loading !== undefined ? { loading: found.loading } : {}) };
  /** Who receives a kind: its own choice when the list is split, otherwise the one person above. */
  const recipientOf = (key: Key): string => {
    const own = split ? per[key] : undefined;
    if (own === "-") return "";
    return own || to;
  };
  const chosen = rows.filter((r) => recipientOf(r.key));

  const submit = async () => {
    setBusy(true);
    const moved: Counts = {};
    const who: Partial<Record<Key, string>> = {};
    let failed = false;
    const refused: string[] = [];
    setRefusal(null);
    try {
      // One request per module, each naming who receives which kind; a module with nothing chosen is not called.
      for (const mod of Object.keys(MODULES) as Module[]) {
        const mine = chosen.filter((r) => r.mod === mod);
        if (!mine.length) continue;
        const toBy = Object.fromEntries(mine.map((r) => [r.key, recipientOf(r.key)]));
        // Chat has one kind, so it takes one person.
        const body = mod === "chat" ? { toUserId: recipientOf("channels") } : { to: toBy };
        try {
          Object.assign(moved, await api<Counts>(`${mod}/handover/${m.userId}`, { method: "POST", body }));
          Object.assign(who, toBy);
        } catch (e) {
          // Work first: if it fails nothing has moved and the dialog stays as it is. A later module failing leaves
          // its part for a retry, which the result says.
          if (mod === "work") throw e;
          failed = true;
          refused.push(...inactiveRecipients(e));
        }
      }
      if (!handoverOnly) await api(`identity/members/${m.userId}/disable`, { method: "POST" });
      const names = [...new Set(Object.values(who))].map(personName).join(", ");
      const movedText = sum(moved) ? tx("admin.membersadmin.da_ban_giao_cho", { p0: names }) : "";
      const toast = handoverOnly
        ? tx("admin.membersadmin.da_ban_giao_cong", { p0: m.displayName, p1: movedText })
        : tx("admin.membersadmin.da_vo_hieu_hoa", { p0: m.displayName, p1: movedText });
      // Nothing was handed over (a plain deactivation): there is no result to read, so close with the notice.
      if (!chosen.length) return onDone(toast);
      setResult({ moved, who, failed, refused: [...new Set(refused)], toast });
      setBusy(false);
    } catch (e) {
      setBusy(false);
      // The server refused the recipient: nothing moved and the member is not deactivated. Said here, by name, with
      // the dialog still open so another person can be chosen.
      const gone = inactiveRecipients(e);
      if (gone.length) return setRefusal(tx("admin.offboarding.recipientInactive", { p0: gone.map(personName).join(", ") }));
      if (errorCode(e) === "recipient_check_failed") return setRefusal(tx("admin.offboarding.recipientCheckFailed"));
      onFail(e, handoverOnly ? tx("admin.membersadmin.chua_ban_giao_duoc") : tx("admin.membersadmin.chua_vo_hieu_hoa"));
    }
  };

  if (result) {
    const movedRows = KEYS.filter((k) => (result.moved[k.key] ?? 0) > 0);
    return (
      <Modal
        title={tx("admin.offboarding.resultTitle", { p0: m.displayName })}
        onClose={() => onDone(result.toast)}
        footer={
          <button type="button" className={btnPrimary} onClick={() => onDone(result.toast)}>
            {tx("admin.offboarding.done")}
          </button>
        }
      >
        <div className="grid gap-3 text-sm">
          {handoverOnly ? null : <p className="m-0">{tx("admin.offboarding.disabledToo", { p0: m.displayName })}</p>}
          {movedRows.length ? (
            <div className="border-hairline rounded-md border">
              <p className="border-hairline text-ink-2 m-0 border-b px-3 py-2 text-xs font-medium">{tx("admin.offboarding.resultMoved")}</p>
              <ul className="divide-hairline m-0 list-none divide-y p-0" data-testid="handover-result">
                {movedRows.map((r) => (
                  <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2">
                    <span className="min-w-0">{rowLabel(tx, r.key)}</span>
                    <span className="text-right font-medium tabular-nums">{result.moved[r.key]}</span>
                    <span className="text-ink-2 col-span-2 text-xs">→ {personName(result.who[r.key] ?? "")}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="text-ink-2 m-0">{tx("admin.offboarding.resultNone")}</p>
          )}
          {result.failed ? (
            <p role="alert" className="bg-warn-wash text-warn m-0 rounded-md px-3 py-2">
              {result.refused.length ? `${tx("admin.offboarding.recipientInactive", { p0: result.refused.map(personName).join(", ") })} ` : null}
              {tx("admin.offboarding.resultFailed")}
            </p>
          ) : null}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={handoverOnly ? tx("admin.membersadmin.ban_giao_cong_viec", { p0: m.displayName }) : tx("admin.membersadmin.vo_hieu_hoa", { p0: m.displayName })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btn} onClick={onClose}>
            {tx("admin.membersadmin.huy")}
          </button>
          <button type="button" className={handoverOnly ? btnPrimary : btnDanger} disabled={busy || (handoverOnly && !chosen.length)} onClick={() => void submit()}>
            {handoverOnly ? tx("admin.membersadmin.ban_giao") : tx("admin.membersadmin.vo_hieu_hoa_2")}
          </button>
        </>
      }
    >
      <div className="grid gap-4 text-sm">
        {handoverOnly ? null : (
          <ul className="m-0 grid list-disc gap-1.5 pl-5">
            <li>{tx("admin.membersadmin.khong_vao_duoc_workspace", { p0: m.displayName })}</li>
            <li>{tx("admin.membersadmin.tin_nhan_viec_tai")}</li>
            <li>{tx("admin.membersadmin.ban_co_the_kich")}</li>
          </ul>
        )}
        <section aria-label={tx("admin.offboarding.held")} className="border-hairline rounded-md border">
          <p className="border-hairline m-0 border-b px-3 py-2 font-medium">{tx("admin.offboarding.held")}</p>
          {held === null ? (
            <p className="text-ink-2 m-0 px-3 py-2">{tx("admin.offboarding.checking")}</p>
          ) : held === "failed" ? (
            <p role="alert" className="text-block m-0 px-3 py-2">
              {tx("admin.offboarding.loadFailed")}
            </p>
          ) : !total ? (
            <p className="text-ink-2 m-0 px-3 py-2">{tx("admin.offboarding.nothing")}</p>
          ) : (
            <ul className="divide-hairline m-0 list-none divide-y p-0" data-testid="handover-held">
              {rows.map((r) => (
                <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2">
                  <span className="min-w-0">{rowLabel(tx, r.key)}</span>
                  <span className="text-right font-medium tabular-nums">{counts[r.key]}</span>
                  {split ? (
                    <Picker
                      variant="field"
                      className="col-span-2"
                      label={tx("admin.offboarding.recipientFor", { p0: rowLabel(tx, r.key) })}
                      value={per[r.key] ?? ""}
                      onChange={(v) => setPer((p) => ({ ...p, [r.key]: v }))}
                      {...search}
                      options={[
                        { value: "", label: to ? `${tx("admin.offboarding.sameAsAbove")}: ${personName(to)}` : tx("admin.offboarding.sameAsAbove") },
                        { value: "-", label: tx("admin.offboarding.later") },
                        ...people,
                      ]}
                    />
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
        {total ? (
          <>
            <PickerField
              label={tx("admin.offboarding.to")}
              hint={tx("admin.offboarding.toHint")}
              value={to}
              onChange={setTo}
              {...search}
              options={[{ value: "", label: handoverOnly ? tx("admin.offboarding.choose") : tx("admin.offboarding.notNow") }, ...people]}
            />
            {rows.length > 1 ? <Checkbox checked={split} onChange={(e) => setSplit(e.target.checked)} label={tx("admin.offboarding.split")} /> : null}
          </>
        ) : null}
        {refusal ? (
          <p role="alert" className="bg-block-wash text-block m-0 rounded-md px-3 py-2" data-testid="handover-refused">
            {refusal}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

interface ErasurePreview {
  erased: boolean;
  email: string | null;
  held: { total: number };
  blocked: string | null;
}

/**
 * Member erasure (a privacy request, docs/compliance.md): for a deactivated member whose work was handed over. Says
 * what goes and what stays, and asks the admin to type the member's email before the button works.
 */
export function EraseModal({ m, onClose, onDone, onFail, onHandover }: { m: OffboardMember; onHandover: () => void } & Cb) {
  const tx = useT();
  const [preview, setPreview] = useState<ErasurePreview | null | "failed">(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api<ErasurePreview>(`identity/members/${m.userId}/erasure`)
      .then((p) => live && setPreview(p))
      .catch(() => live && setPreview("failed"));
    return () => {
      live = false;
    };
  }, [m.userId]);
  const p = preview && preview !== "failed" ? preview : null;
  const needsHandover = p?.blocked === "handover_required";
  const email = p?.email ?? m.email;
  const matches = typed.trim().toLowerCase() === email.toLowerCase();
  const submit = async () => {
    setBusy(true);
    try {
      await api(`identity/members/${m.userId}/erase`, { method: "POST", body: { confirm: typed } });
      onDone(tx("admin.offboarding.erase.done", { p0: m.displayName }));
    } catch (e) {
      setBusy(false);
      onFail(e, tx("admin.offboarding.erase.failed"));
    }
  };
  return (
    <Modal
      title={tx("admin.offboarding.erase.title", { p0: m.displayName })}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btn} onClick={onClose}>
            {tx("admin.membersadmin.huy")}
          </button>
          {needsHandover ? (
            <button type="button" className={btnPrimary} onClick={onHandover}>
              {tx("admin.offboarding.erase.handoverFirst")}
            </button>
          ) : (
            <button type="button" className={btnDanger} disabled={busy || !p || !!p.blocked || !matches} onClick={() => void submit()}>
              {tx("admin.offboarding.erase.submit")}
            </button>
          )}
        </>
      }
    >
      <div className="grid gap-4 text-sm">
        <p className="m-0">{tx("admin.offboarding.erase.intro")}</p>
        <dl className="border-hairline divide-hairline m-0 grid divide-y rounded-md border">
          {(["erased", "kept"] as const).map((k) => (
            <div key={k} className="grid gap-1 px-3 py-2.5">
              <dt className={cx("text-xs font-semibold", k === "erased" ? "text-block" : "text-ink-2")}>{tx(`admin.offboarding.erase.${k}`)}</dt>
              <dd className="text-ink-soft m-0 text-xs/[1.55]">{tx(`admin.offboarding.erase.${k}List`)}</dd>
            </div>
          ))}
        </dl>
        {preview === null ? (
          <p className="text-ink-2 m-0">{tx("admin.offboarding.checking")}</p>
        ) : preview === "failed" ? (
          <p role="alert" className="text-block m-0">
            {tx("admin.offboarding.loadFailed")}
          </p>
        ) : needsHandover ? (
          <p role="alert" className="bg-warn-wash text-warn m-0 rounded-md px-3 py-2">
            {tx("admin.offboarding.erase.blocked", { p0: preview.held.total })}
          </p>
        ) : (
          <Field label={tx("admin.offboarding.erase.confirmLabel", { p0: email })}>
            <input className={input} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
          </Field>
        )}
      </div>
    </Modal>
  );
}
