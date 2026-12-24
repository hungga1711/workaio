import { BadRequestException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { decodeKeyCursor, encodeKeyCursor } from "@workaio/service-kit";
import { z } from "zod";
import { Forbidden, Invalid, NotFound } from "../domain.js";

export const POOL = Symbol("POOL");
export const REALTIME = Symbol("REALTIME");
export const SEARCH = Symbol("SEARCH");
export const STORAGE = Symbol("STORAGE");
export const CFG = Symbol("CFG");
export interface ChatCfg {
  workUrl: string;
  internalSecret: string;
}

/** Maps domain errors to HTTP without leaking whether a hidden channel exists. */
export async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof NotFound) throw new NotFoundException(e.message);
    if (e instanceof Forbidden) throw new ForbiddenException(e.message);
    if (e instanceof Invalid) throw new BadRequestException(e.message);
    throw e;
  }
}

/** Rows per page of the cross-channel lists (saved, mentions, threads): 50 unless asked, 100 at most. */
export const pageSize = (limit: string | undefined) => Math.min(Math.max(Number(limit ?? 50) || 50, 1), 100);

/** A `(time, id)` keyset cursor as sent by a client: `[null, null]` for the first page, 400 when it is not one of ours. */
export function timeCursor(cursor: string | undefined): [string | null, string | null] {
  if (!cursor) return [null, null];
  const [at, id] = decodeKeyCursor(cursor, 2);
  if (typeof at !== "string" || typeof id !== "string" || Number.isNaN(Date.parse(at))) throw new BadRequestException("bad cursor");
  return [at, id];
}

/**
 * The cursor that continues after message `id` in a list ordered by one of its timestamps. Read as text: the
 * column holds microseconds, a JavaScript date only milliseconds, and a rounded key would skip or repeat rows.
 */
export async function keyAfter(c: import("pg").PoolClient, column: "created_at" | "last_reply_at", id: string): Promise<string | null> {
  const at = (await c.query<{ at: string | null }>(`SELECT ${column}::text AS at FROM messages WHERE id = $1`, [id])).rows[0]?.at;
  return at ? encodeKeyCursor(at, id) : null;
}

export const attachment = z.object({
  fileId: z.string().length(26),
  name: z.string().min(1).max(255),
  size: z.number().int().nonnegative(),
  contentType: z.string().min(1).max(127),
});

/** Display info for channels in cross-channel lists (threads, mentions): DMs are named after the other person on the client. */
export async function channelNames(
  c: import("pg").PoolClient,
  ids: string[],
  viewerId: string,
): Promise<Record<string, { id: string; kind: string; name: string | null; dmUserId: string | null }>> {
  if (!ids.length) return {};
  const r = await c.query<{ id: string; kind: string; name: string | null; dmUserId: string | null }>(
    `SELECT ch.id, ch.kind, ch.name, CASE WHEN ch.kind = 'dm' THEN (SELECT user_id FROM channel_members o WHERE o.channel_id = ch.id AND o.user_id <> $2 LIMIT 1) END AS "dmUserId"
       FROM channels ch WHERE ch.id = ANY($1)`,
    [ids, viewerId],
  );
  return Object.fromEntries(r.rows.map((x) => [x.id, x]));
}
