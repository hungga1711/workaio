"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { useT } from "@/lib/i18n/client";
import { useDirectory } from "@/lib/people";
import { btn, btnSm, chip, cx } from "@/lib/ui";
import { useConfirm } from "@/components/ui/Confirm";
import { drawerTool } from "@/components/ui/Drawer";
import { useToast } from "@/components/ui/Toast";
import { ChatIcon, CloseIcon, PlusIcon } from "@/components/app/icons";
import { CommentComposer } from "@/components/comments/CommentComposer";
import { CommentThread } from "@/components/comments/CommentThread";
import type { BoardComment } from "./types";
import type { Pin } from "./view";

/**
 * A board's comments as a list beside the canvas: threads oldest first, each with its replies, Reply, Resolve and
 * "Show on board". The comment and the box it is written in are the shared ones (comments/), as on a page or a
 * task; what is a board's own is the pin, which the canvas draws. A new thread starts with a place on the board
 * (`onStart`, then `draftPin`), and is written here.
 */
export function CommentsPanel({
  boardId,
  comments,
  canResolve,
  canModerate,
  active,
  draftPin,
  placing,
  showResolved,
  onShowResolved,
  onStart,
  onCancelDraft,
  onSelect,
  onChanged,
  onCreated,
  onClose,
}: {
  boardId: string;
  comments: BoardComment[];
  /** Editors of the board resolve any thread; everyone their own. */
  canResolve: boolean;
  /** Managers of the board delete any comment; everyone their own. */
  canModerate: boolean;
  active: string | null;
  /** The place picked for a new thread. */
  draftPin: Pin | null;
  /** The canvas is waiting for a click that places a new thread. */
  placing: boolean;
  showResolved: boolean;
  onShowResolved: (show: boolean) => void;
  onStart: () => void;
  onCancelDraft: () => void;
  /** A thread was picked here: the canvas shows its pin. */
  onSelect: (id: string) => void;
  /** Something changed on the server: read the comments again. */
  onChanged: () => Promise<void> | void;
  onCreated: (c: BoardComment) => void;
  onClose: () => void;
}) {
  const t = useT();
  const dir = useDirectory();
  const toast = useToast();
  const { confirm, dialog } = useConfirm();
  const [reply, setReply] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const roots = comments.filter((c) => !c.parentId);
  const shown = roots.filter((c) => showResolved || !c.resolvedAt || c.id === active);
  const resolvedCount = roots.filter((c) => c.resolvedAt).length;

  // A thread picked on the canvas (its pin) or from a notification scrolls into view here.
  useEffect(() => {
    if (active) list.current?.querySelector(`[data-thread="${CSS.escape(active)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const failed = () => toast({ message: t("common.actionFailed") });
  const post = async (body: string, parentId: string | null) => {
    const text = body.trim();
    if (!text) return;
    try {
      const c = await api<BoardComment>(`work/whiteboards/${boardId}/comments`, { method: "POST", body: parentId ? { body: text, parentId } : { body: text, pin: draftPin } });
      if (parentId) setReply(null);
      else onCreated(c);
    } catch {
      failed();
    }
    await onChanged();
  };
  const resolve = async (c: BoardComment) => {
    try {
      await api(`work/whiteboards/${boardId}/comments/${c.id}/resolve`, { method: "POST", body: { resolved: !c.resolvedAt } });
    } catch {
      failed();
    }
    await onChanged();
  };
  // The author's own text: the others see it change (and "edited") as the board's room is told to read again.
  const edit = async (id: string, body: string) => {
    const text = body.trim();
    if (!text) return;
    try {
      await api(`work/whiteboards/${boardId}/comments/${id}`, { method: "PATCH", body: { body: text } });
    } catch {
      toast({ message: t("work.taskdetailview.comment_editFailed") });
    }
    await onChanged();
  };
  const remove = async (id: string) => {
    if (!(await confirm({ title: t("work.taskdetailview.comment_deleteConfirm"), confirmLabel: t("common.delete"), danger: true }))) return;
    try {
      await api(`work/whiteboards/${boardId}/comments/${id}`, { method: "DELETE" });
    } catch {
      toast({ message: t("work.taskdetailview.comment_deleteFailed") });
    }
    await onChanged();
  };
  const action = "text-ink-2 hover:text-ink text-[13px] font-medium";

  return (
    <aside
      aria-labelledby="wb-comments-h"
      data-whiteboard-comments=""
      className={cx(
        "bg-surface border-hairline shadow-popover absolute bottom-3 right-3 top-3 z-20 flex w-[360px] flex-col overflow-hidden rounded-xl border max-md:inset-x-2 max-md:bottom-2 max-md:top-auto max-md:max-h-[70%] max-md:w-auto",
        // On a phone the list covers the board: out of the way while the place of a new comment is picked.
        placing && "max-md:hidden",
      )}
    >
      <header className="border-divider flex items-center gap-2 border-b px-4 py-3">
        <ChatIcon className="text-ink-2 size-4" />
        <h2 id="wb-comments-h" className="m-0 flex-1 text-[14px]/6 font-semibold">
          {t("whiteboard.comments.title")}
        </h2>
        <button type="button" className={cx(btn, btnSm)} aria-pressed={placing} onClick={onStart}>
          <PlusIcon />
          {t("whiteboard.comments.new")}
        </button>
        <button type="button" className={drawerTool} aria-label={t("common.close")} onClick={onClose}>
          <CloseIcon />
        </button>
      </header>
      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-auto p-3">
        {draftPin ? (
          <section aria-label={t("whiteboard.comments.draft")} className="border-accent bg-accent-wash/50 grid grid-cols-[minmax(0,1fr)] gap-2 rounded-lg border-l-2 p-2.5">
            <div className="flex items-center gap-2">
              <span className="text-ink-soft min-w-0 flex-1 text-[13px]">{t("whiteboard.comments.draft")}</span>
              <button type="button" className={action} onClick={onCancelDraft}>
                {t("common.cancel")}
              </button>
            </div>
            <CommentComposer
              id="wb-comment-new"
              draftKey={`wb-comment:${boardId}`}
              label={t("whiteboard.comments.new")}
              placeholder={t("docs.comments.placeholder")}
              sendLabel={t("docs.comments.send")}
              maxLength={10000}
              autoFocus
              onSubmit={(text) => void post(text, null)}
            />
          </section>
        ) : null}
        {shown.length ? (
          <ul ref={list} className="m-0 grid list-none grid-cols-[minmax(0,1fr)] gap-2 p-0">
            {shown.map((c) => (
              <li
                key={c.id}
                data-thread={c.id}
                aria-current={c.id === active ? "true" : undefined}
                className={cx(
                  "border-hairline rounded-lg border px-3 pb-2.5 pt-1",
                  c.id === active && "border-accent bg-accent-wash/30",
                  c.resolvedAt && c.id !== active && "opacity-70",
                )}
              >
                <CommentThread comments={[c, ...comments.filter((r) => r.parentId === c.id)]} onEdit={edit} onDelete={remove} />
                {/* A manager tidies up a thread that is not theirs (their own comments carry Delete in their "⋯"). */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-9">
                  {c.resolvedAt ? <span className={chip}>{t("whiteboard.comments.resolved")}</span> : null}
                  <button type="button" className={action} onClick={() => onSelect(c.id)}>
                    {t("whiteboard.comments.show")}
                  </button>
                  <button type="button" className={action} aria-expanded={reply === c.id} onClick={() => setReply(reply === c.id ? null : c.id)}>
                    {t(reply === c.id ? "common.cancel" : "docs.comments.reply")}
                  </button>
                  {canResolve || c.authorId === dir.me ? (
                    <button type="button" className={action} onClick={() => void resolve(c)}>
                      {t(c.resolvedAt ? "docs.comments.reopen" : "docs.comments.resolve")}
                    </button>
                  ) : null}
                  {canModerate && c.authorId !== dir.me ? (
                    <button type="button" className={action} onClick={() => void remove(c.id)}>
                      {t("common.delete")}
                    </button>
                  ) : null}
                </div>
                {reply === c.id ? (
                  <div className="mt-2 pl-9">
                    <CommentComposer
                      id={`wb-reply-${c.id}`}
                      draftKey={`wb-reply:${c.id}`}
                      label={t("docs.comments.reply")}
                      placeholder={t("whiteboard.comments.replyPlaceholder")}
                      sendLabel={t("docs.comments.send")}
                      maxLength={10000}
                      autoFocus
                      onSubmit={(text) => void post(text, c.id)}
                    />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : draftPin ? null : (
          <p className="text-ink-2 m-0 px-1 text-sm">{t("whiteboard.comments.empty")}</p>
        )}
        {resolvedCount ? (
          <button type="button" className="text-ink-2 hover:text-ink justify-self-start px-1 text-[13px] underline" onClick={() => onShowResolved(!showResolved)}>
            {t(showResolved ? "docs.comments.hideResolved" : "docs.comments.showResolved", { count: resolvedCount })}
          </button>
        ) : null}
      </div>
      {dialog}
    </aside>
  );
}
