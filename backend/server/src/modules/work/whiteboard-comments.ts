import type { PoolClient } from "pg";
import { newId, type Principal } from "@workaio/shared";
import { emit } from "./common.js";
import { Forbidden, Invalid, NotFound } from "./errors.js";
import type { SceneElement } from "./whiteboard-scene.js";
import { getBoard } from "./whiteboards.js";

/**
 * Comments on a whiteboard, built like page comments (spaces.ts): threads of one level, resolve to tidy up, the same
 * `<@userId>` mentions as chat and tasks, and an event the home module turns into notifications. What is a board's
 * own is the pin: a thread sits at a point on the canvas, or on an element it then follows.
 *
 * Anyone who can open the board reads and writes comments (a viewer too: commenting is how a viewer answers).
 * Resolving is for the thread's author and the board's editors; deleting for a comment's author and the board's
 * managers; editing a comment's text for its author alone (nobody rewrites what someone else said).
 */
export interface Pin {
  /** The element the pin sits on; null for a point on the empty canvas. */
  elementId: string | null;
  /** Where the pin is, in scene coordinates (kept current while its element lives; the last place once it is gone). */
  x: number;
  y: number;
  /** The pin's offset from its element's top-left corner. */
  dx: number;
  dy: number;
}

export interface BoardCommentDto {
  id: string;
  parentId: string | null;
  authorId: string;
  body: string;
  pin: Pin | null;
  resolvedAt: Date | null;
  resolvedBy: string | null;
  createdAt: Date;
  /** When its author last changed the text; null for a comment never edited. */
  editedAt: Date | null;
}

interface Row {
  id: string;
  parent_id: string | null;
  author_id: string;
  body: string;
  element_id: string | null;
  x: number | null;
  y: number | null;
  dx: number;
  dy: number;
  resolved_at: Date | null;
  resolved_by: string | null;
  created_at: Date;
  edited_at: Date | null;
}

const COLS = "id, parent_id, author_id, body, element_id, x, y, dx, dy, resolved_at, resolved_by, created_at, edited_at";
/** A board holds this many comments, replies included; older threads are resolved or deleted to make room. */
export const MAX_BOARD_COMMENTS = 2000;

const dto = (r: Row): BoardCommentDto => ({
  id: r.id,
  parentId: r.parent_id,
  authorId: r.author_id,
  body: r.body,
  pin: r.parent_id === null && r.x !== null && r.y !== null ? { elementId: r.element_id, x: r.x, y: r.y, dx: r.dx, dy: r.dy } : null,
  resolvedAt: r.resolved_at,
  resolvedBy: r.resolved_by,
  createdAt: r.created_at,
  editedAt: r.edited_at,
});

/** People @mentioned in a comment (the `<@userId>` tokens the comment box writes), never its author. */
export function mentionsIn(body: string, authorId: string): string[] {
  return [...new Set([...body.matchAll(/<@([A-Za-z0-9_-]{1,64})>/g)].map((m) => m[1]!))].filter((u) => u !== authorId).slice(0, 50);
}

export async function listBoardComments(c: PoolClient, p: Principal, ref: string): Promise<BoardCommentDto[]> {
  const { b } = await getBoard(c, p, ref);
  return (await c.query<Row>(`SELECT ${COLS} FROM whiteboard_comments WHERE whiteboard_id = $1 ORDER BY created_at, id`, [b.id])).rows.map(dto);
}

export interface AddBoardCommentInput {
  body: string;
  /** A reply to this thread; absent for a new thread, which needs `pin`. */
  parentId?: string | null | undefined;
  pin?: { elementId?: string | null | undefined; x: number; y: number; dx?: number | undefined; dy?: number | undefined } | undefined;
}

export async function addBoardComment(c: PoolClient, p: Principal, ref: string, input: AddBoardCommentInput): Promise<BoardCommentDto> {
  const { b } = await getBoard(c, p, ref);
  const parentId = input.parentId ?? null;
  let thread: Row | undefined;
  if (parentId) {
    thread = (await c.query<Row>(`SELECT ${COLS} FROM whiteboard_comments WHERE id = $1 AND whiteboard_id = $2 AND parent_id IS NULL`, [parentId, b.id])).rows[0];
    if (!thread) throw new NotFound("comment not found");
  } else if (!input.pin) throw new Invalid("a new comment needs a pin (where on the board it is)");
  const count = (await c.query<{ n: number }>("SELECT count(*)::int AS n FROM whiteboard_comments WHERE whiteboard_id = $1", [b.id])).rows[0]!.n;
  if (count >= MAX_BOARD_COMMENTS) throw new Invalid(`a whiteboard holds at most ${MAX_BOARD_COMMENTS} comments`);
  const id = newId();
  const pin = parentId ? null : input.pin!;
  const row = (
    await c.query<Row>(
      `INSERT INTO whiteboard_comments (id, whiteboard_id, parent_id, author_id, body, element_id, x, y, dx, dy)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING ${COLS}`,
      [id, b.id, parentId, p.id, input.body, pin?.elementId ?? null, pin?.x ?? null, pin?.y ?? null, pin?.elementId ? (pin.dx ?? 0) : 0, pin?.elementId ? (pin.dy ?? 0) : 0],
    )
  ).rows[0]!;
  // A reply reopens nothing and resolves nothing; it tells the board's owner and everyone already in the thread.
  const people = thread ? (await c.query<{ author_id: string }>("SELECT DISTINCT author_id FROM whiteboard_comments WHERE id = $1 OR parent_id = $1", [thread.id])).rows : [];
  const mentions = mentionsIn(input.body, p.id);
  const notify = [...new Set([b.owner_id, ...people.map((r) => r.author_id)])].filter((u) => u && u !== p.id);
  await emit(c, "work.whiteboard.commented.v1", "work.whiteboard", b.id, {
    whiteboardId: b.id,
    commentId: id,
    threadId: thread?.id ?? id,
    code: b.code,
    title: b.title,
    authorId: p.id,
    notify,
    mentions,
  });
  return dto(row);
}

async function commentOn(c: PoolClient, boardId: string, commentId: string): Promise<Row> {
  const r = (await c.query<Row>(`SELECT ${COLS} FROM whiteboard_comments WHERE id = $1 AND whiteboard_id = $2`, [commentId, boardId])).rows[0];
  if (!r) throw new NotFound("comment not found");
  return r;
}

/** Resolves or reopens a thread: its author, or anyone who may edit the board. */
export async function resolveBoardComment(c: PoolClient, p: Principal, ref: string, commentId: string, resolved: boolean) {
  const { b, access } = await getBoard(c, p, ref);
  const cm = await commentOn(c, b.id, commentId);
  if (cm.parent_id) throw new Invalid("only a thread can be resolved, not a reply");
  if (cm.author_id !== p.id && !access.edit) throw new Forbidden("cannot resolve this comment");
  if (!!cm.resolved_at === resolved) return { resolved };
  await c.query("UPDATE whiteboard_comments SET resolved_at = CASE WHEN $2 THEN now() END, resolved_by = CASE WHEN $2 THEN $3 END WHERE id = $1", [commentId, resolved, p.id]);
  await emit(c, "work.whiteboard.comment_changed.v1", "work.whiteboard", b.id, { whiteboardId: b.id, commentId, change: resolved ? "resolved" : "reopened" });
  return { resolved };
}

/**
 * Changes a comment's text: its author only, and only while they can still open the board. The pin, the thread and
 * its resolved state stay as they are. People the new text mentions for the first time are told, like a mention in a
 * new comment; nobody else is notified again. Saving the same text changes nothing (no "edited", no event).
 */
export async function editBoardComment(c: PoolClient, p: Principal, ref: string, commentId: string, body: string): Promise<BoardCommentDto> {
  const { b } = await getBoard(c, p, ref);
  const cm = await commentOn(c, b.id, commentId);
  if (cm.author_id !== p.id) throw new Forbidden("only the author can edit a comment");
  if (cm.body === body) return dto(cm);
  const row = (await c.query<Row>(`UPDATE whiteboard_comments SET body = $2, edited_at = now() WHERE id = $1 RETURNING ${COLS}`, [commentId, body])).rows[0]!;
  const before = new Set(mentionsIn(cm.body, p.id));
  await emit(c, "work.whiteboard.comment_changed.v1", "work.whiteboard", b.id, {
    whiteboardId: b.id,
    commentId,
    change: "edited",
    threadId: cm.parent_id ?? cm.id,
    code: b.code,
    authorId: p.id,
    mentions: mentionsIn(body, p.id).filter((u) => !before.has(u)),
  });
  return dto(row);
}

/** Deletes a comment outright; a thread's first comment takes its replies with it. Its author, or a manager of the board. */
export async function deleteBoardComment(c: PoolClient, p: Principal, ref: string, commentId: string) {
  const { b, access } = await getBoard(c, p, ref);
  const cm = await commentOn(c, b.id, commentId);
  if (cm.author_id !== p.id && !access.manage) throw new Forbidden("only the author can delete a comment");
  const gone = (await c.query<{ id: string }>("DELETE FROM whiteboard_comments WHERE id = $1 OR parent_id = $1 RETURNING id", [commentId])).rows;
  // One event per comment removed: each may have raised a "you were mentioned" of its own.
  for (const g of gone) await emit(c, "work.whiteboard.comment_changed.v1", "work.whiteboard", b.id, { whiteboardId: b.id, commentId: g.id, change: "deleted" });
  return { deleted: true };
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/**
 * After a save: pins on elements take their element's place (corner + offset), read from the merged scene. A deleted
 * element stays in the scene as a tombstone with its last position, so its pin ends up where the element last was
 * and stays there once the tombstone is pruned.
 */
export async function followPins(c: PoolClient, boardId: string, elements: readonly SceneElement[]): Promise<number> {
  const pins = (
    await c.query<{ id: string; element_id: string; x: number; y: number; dx: number; dy: number }>(
      "SELECT id, element_id, x, y, dx, dy FROM whiteboard_comments WHERE whiteboard_id = $1 AND parent_id IS NULL AND element_id IS NOT NULL",
      [boardId],
    )
  ).rows;
  if (!pins.length) return 0;
  const byId = new Map(elements.map((e) => [e.id, e]));
  const moved: { id: string; x: number; y: number }[] = [];
  for (const pin of pins) {
    const el = byId.get(pin.element_id);
    if (!el || !finite(el.x) || !finite(el.y)) continue;
    const x = el.x + pin.dx;
    const y = el.y + pin.dy;
    if (Math.abs(x - pin.x) > 0.01 || Math.abs(y - pin.y) > 0.01) moved.push({ id: pin.id, x, y });
  }
  if (!moved.length) return 0;
  await c.query(
    `UPDATE whiteboard_comments w SET x = m.x, y = m.y
       FROM unnest($1::text[], $2::double precision[], $3::double precision[]) AS m(id, x, y) WHERE w.id = m.id`,
    [moved.map((m) => m.id), moved.map((m) => m.x), moved.map((m) => m.y)],
  );
  return moved.length;
}
