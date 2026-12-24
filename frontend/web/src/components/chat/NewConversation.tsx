"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import { useT } from "@/lib/i18n/client";
import { Avatar, useDirectory } from "@/lib/people";
import { pickerPeople, usePeopleSearch } from "@/lib/people-search";
import { btn, btnPrimary, cx, input } from "@/lib/ui";
import { Modal } from "@/components/ui/Modal";
import { Field } from "@/components/ui/bits";
import { CheckIcon, HashIcon, LockIcon } from "@/components/app/icons";

/**
 * People picker used by new channel, DM, approvals and sharing. In a workspace larger than the directory's first page
 * it asks the server as the person types (lib/people-search); the people already chosen head the list while the box is
 * empty, wherever they were found. Arrows move through the list from the search box and Enter ticks the person.
 */
export function PeoplePicker({ selected, onChange, single, exclude = [] }: { selected: string[]; onChange: (ids: string[]) => void; single?: boolean; exclude?: string[] }) {
  const dir = useDirectory();
  const t = useT();
  const listId = useId();
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(-1);
  const box = useRef<HTMLUListElement>(null);
  const { people, pending } = usePeopleSearch(q);
  const list = useMemo(
    () =>
      pickerPeople({
        query: q,
        selected: selected.map((id) => dir.byId.get(id) ?? { userId: id, displayName: dir.name(id) }),
        onHand: [],
        found: people,
      }).filter((p) => !exclude.includes(p.userId) && p.status !== "disabled"),
    [dir, people, q, exclude, selected],
  );
  const toggle = (id: string) => onChange(single ? [id] : selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const active = hi >= 0 ? list[Math.min(hi, list.length - 1)] : undefined;
  useEffect(() => {
    if (active) box.current?.querySelector(`[data-person="${CSS.escape(active.userId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!list.length) return;
      e.preventDefault();
      setHi((i) => (e.key === "ArrowDown" ? Math.min(i + 1, list.length - 1) : Math.max(i - 1, 0)));
    } else if (e.key === "Enter" && active) {
      // Enter ticks the highlighted person; it must not also submit the dialog's form.
      e.preventDefault();
      toggle(active.userId);
    }
  };
  return (
    <div className="grid grid-cols-1 gap-2">
      <input
        className={input}
        placeholder={t("chat.newChat.searchPeople")}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setHi(e.target.value.trim() ? 0 : -1);
        }}
        onKeyDown={keys}
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active ? `${listId}-${active.userId}` : undefined}
        aria-label={t("chat.newChat.findPerson")}
      />
      <ul
        ref={box}
        id={listId}
        className="border-hairline m-0 max-h-60 list-none overflow-auto rounded-md border p-1"
        role="listbox"
        aria-multiselectable={!single}
        aria-busy={pending}
      >
        {list.map((p) => {
          const on = selected.includes(p.userId);
          return (
            <li key={p.userId} id={`${listId}-${p.userId}`} role="option" aria-selected={on} data-person={p.userId}>
              <button
                type="button"
                // The search box drives the list by keyboard (arrows, Enter); the rows stay one click each.
                tabIndex={-1}
                onClick={() => toggle(p.userId)}
                className={cx(
                  "hover:bg-hover flex w-full items-center gap-2.5 rounded-sm px-2 py-1.5 text-left",
                  on && "bg-brand-wash",
                  active?.userId === p.userId && !on && "bg-hover",
                )}
              >
                <Avatar id={p.userId} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{p.displayName}</span>
                  {p.email ? <span className="text-ink-2 block truncate text-xs">{p.email}</span> : null}
                </span>
                {on ? <CheckIcon className="text-brand-text size-4" /> : null}
              </button>
            </li>
          );
        })}
        {list.length === 0 ? <li className="text-ink-2 px-2 py-3 text-center text-sm">{t(pending ? "ui.searching" : "chat.newChat.noOne")}</li> : null}
      </ul>
    </div>
  );
}

export function NewChannelModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const dir = useDirectory();
  const t = useT();
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [kind, setKind] = useState<"public" | "private">("public");
  const KindIcon = kind === "private" ? LockIcon : HashIcon;
  const [members, setMembers] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const slug = name
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const submit = async () => {
    if (!slug) {
      setError(t("chat.newChat.nameRequired"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: string }>("chat/channels", { method: "POST", body: { kind, name: slug, displayName: name.trim(), topic, memberIds: members } });
      onClose();
      router.push(`/app/chat/${r.id}`);
      router.refresh();
    } catch (e) {
      const status = (e as { status?: number }).status;
      setError(t(status === 409 ? "chat.newChat.nameTaken" : status === 403 ? "chat.newChat.noPermission" : "chat.newChat.createFailed"));
      setBusy(false);
    }
  };
  return (
    <Modal
      title={t("chat.newChat.createChannel")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btn} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className={btnPrimary} disabled={busy} onClick={() => void submit()}>
            {t(busy ? "chat.newChat.creating" : "chat.newChat.createChannel")}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4">
        <Field label={t("chat.newChat.channelName")} hint={slug ? t("chat.newChat.willShowAs", { slug }) : t("chat.newChat.nameHint")} error={error}>
          {/* The channel's mark as it will show in the sidebar: # for public, a lock once "private" is picked. */}
          <span className="relative block">
            <KindIcon aria-hidden="true" className="text-ink-2 pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2" />
            <input className={cx(input, "pl-9")} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("chat.newChat.namePlaceholder")} autoFocus />
          </span>
        </Field>
        <Field label={t("chat.newChat.topicOptional")}>
          <input className={input} value={topic} onChange={(e) => setTopic(e.target.value)} placeholder={t("chat.newChat.topicPlaceholder")} />
        </Field>
        <fieldset className="grid grid-cols-1 gap-2">
          <legend className="mb-1.5 text-sm font-medium">{t("chat.newChat.visibility")}</legend>
          {(
            [
              ["public", t("chat.newChat.public"), t("chat.newChat.publicHint")],
              ["private", t("chat.newChat.private"), t("chat.newChat.privateHint")],
            ] as const
          ).map(([v, l, d]) => (
            <label key={v} className={cx("flex cursor-pointer gap-2.5 rounded-md border px-3 py-2.5", kind === v ? "border-brand-text bg-brand-wash" : "border-hairline")}>
              <input type="radio" name="kind" checked={kind === v} onChange={() => setKind(v)} className="mt-0.5" />
              <span>
                <span className="block font-medium">{l}</span>
                <span className="text-ink-2 text-sm">{d}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <Field label={t("chat.newChat.addMembers")}>
          <PeoplePicker selected={members} onChange={setMembers} exclude={[dir.me]} />
        </Field>
      </div>
    </Modal>
  );
}

/** "Sofia, Clara, Pablo", cut to the 80 characters a conversation name may have. */
const groupName = (names: string[]) => {
  const all = names.filter(Boolean).join(", ");
  return all.length > 80 ? `${all.slice(0, 79)}…` : all;
};

export function NewDmModal({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const dir = useDirectory();
  const t = useT();
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const open = async (ids: string[]) => {
    setError(null);
    try {
      // One person: a direct message. Several: a private group conversation.
      const r =
        ids.length === 1
          ? await api<{ id: string }>("chat/dms", { method: "POST", body: { userId: ids[0] } })
          : await api<{ id: string }>("chat/channels", {
              method: "POST",
              // A group chat, listed with the DMs and named after everyone in it (first names, as people say them).
              body: { kind: "group", displayName: groupName([dir.me, ...ids].map((i) => dir.short(i).split(" ")[0] ?? "")), memberIds: ids },
            });
      onClose();
      router.push(`/app/chat/${r.id}`);
      router.refresh();
    } catch {
      setError(t("chat.newChat.openFailed"));
    }
  };
  return (
    <Modal
      title={t("chat.newChat.newMessage")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={btn} onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="button" className={btnPrimary} disabled={picked.length === 0} onClick={() => void open(picked)}>
            {t(picked.length > 1 ? "chat.newChat.createGroup" : "chat.newChat.message")}
          </button>
        </>
      }
    >
      <p className="text-ink-2 mb-3 text-sm">{t("chat.newChat.intro")}</p>
      {error ? (
        <p className="text-block mb-2 text-sm" role="alert">
          {error}
        </p>
      ) : null}
      <PeoplePicker selected={picked} onChange={setPicked} exclude={[dir.me]} />
    </Modal>
  );
}
