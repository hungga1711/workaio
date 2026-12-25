import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from "@nestjs/common";
import { assertAllowed, decodeKeyCursor, pageByKey, pageSize, parse, requirePrincipal } from "@workaio/service-kit";
import { authorize, withTransaction } from "@workaio/shared";
import type { Request } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import {
  assertCanRead,
  assertKnownMembers,
  assertMember,
  createChannel,
  emit,
  Forbidden,
  getChannel,
  Invalid,
  lockChannel,
  memberIds,
  membership,
  NotFound,
  openDm,
  updateChannel,
  waitForKnownMembers,
} from "../domain.js";

import { ChatControllerBase } from "./base.controller.js";
import { guard } from "./common.js";

/** Rows of the first page of "channels to join" and "archived" that `GET channels` carries. */
const BROWSE_PAGE = 100;

interface BrowseRow {
  id: string;
  name: string;
  displayName: string | null;
  topic: string;
  memberCount: number;
  lastMessageAt: Date | null;
}

/**
 * One page of the channels a person can still open without being in them: public ones to join, or archived ones
 * (public, or private ones they were in). By lower-cased name (channels_name_uq gives that order), then id.
 */
async function browsePage(c: PoolClient, userId: string, archived: boolean, q: string | null, after: [string, string] | null, size: number) {
  const scope = archived
    ? `ch.archived AND ch.kind IN ('public', 'private') AND (ch.kind = 'public' OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = ch.id AND cm.user_id = $1))`
    : `ch.kind = 'public' AND NOT ch.archived AND NOT EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = ch.id AND cm.user_id = $1)`;
  const match = `($2::text IS NULL OR ch.name ILIKE $2 OR ch.display_name ILIKE $2 OR ch.topic ILIKE $2)`;
  const like = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const rows = (
    await c.query<BrowseRow & { k: string }>(
      `SELECT ch.id, ch.name, ch.display_name AS "displayName", ch.topic, ch.member_count AS "memberCount", ch.last_message_at AS "lastMessageAt", lower(ch.name) AS k
         FROM channels ch WHERE ${scope} AND ${match}
          AND ($3::text IS NULL OR (lower(ch.name), ch.id) > ($3, $4))
        ORDER BY lower(ch.name), ch.id LIMIT $5`,
      [userId, like, after?.[0] ?? null, after?.[1] ?? null, size + 1],
    )
  ).rows;
  const total = (await c.query<{ n: number }>(`SELECT count(*)::int AS n FROM channels ch WHERE ${scope} AND ${match}`, [userId, like])).rows[0]!.n;
  // The key is Postgres's own lower(name): JavaScript lower-cases a few letters differently.
  const page = pageByKey(rows, size, (r) => r.id);
  return { ...page, total };
}

/** Channels and DMs: list, create, join, members, settings and per-person notification preferences. */
@Controller()
export class ChannelsController extends ChatControllerBase {
  @Get("channels")
  async channels(@Req() req: Request) {
    const p = requirePrincipal(req);
    assertAllowed(p, "channel.read");
    return withTransaction(this.pool, async (c) => {
      // Nothing here is counted per channel: unread is the distance between two sequence numbers, and mentions, the
      // member count and the last message's time are kept on the rows this already joins (migration
      // 003_channel_counters.sql keeps them by trigger). A DM's other person is the other half of its `dm_key`.
      const mine = await c.query(
        `SELECT ch.id, ch.kind, ch.name, ch.display_name AS "displayName", ch.topic, ch.last_seq::bigint AS "lastSeq", cm.last_read_seq::bigint AS "lastReadSeq",
                (ch.last_seq - cm.last_read_seq)::int AS unread, cm.unread_mentions AS mentions,
                CASE WHEN ch.kind <> 'dm' THEN NULL
                     WHEN starts_with(ch.dm_key, $1::text || ':') THEN substr(ch.dm_key, length($1::text) + 2)
                     WHEN right(ch.dm_key, length($1::text) + 1) = ':' || $1::text THEN left(ch.dm_key, -(length($1::text) + 1)) END AS "dmUserId",
                cm.starred, (cm.muted OR coalesce(cm.muted_until > now(), false) OR coalesce(cm.notify, '') = 'none') AS muted, cm.notify, cm.muted_until AS "mutedUntil",
                ch.member_count AS "memberCount", ch.last_message_at AS "lastMessageAt"
           FROM channel_members cm JOIN channels ch ON ch.id = cm.channel_id
          WHERE cm.user_id = $1 AND NOT ch.archived ORDER BY ch.kind, ch.name NULLS LAST`,
        [p.id],
      );
      // Channels to join and archived ones come a page at a time: the first page here, the rest (and a search over
      // all of them) from `GET channels/browse`.
      const [browse, archived] = [await browsePage(c, p.id, false, null, null, BROWSE_PAGE), await browsePage(c, p.id, true, null, null, BROWSE_PAGE)];
      return {
        channels: mine.rows.map((r) => ({ ...r, lastSeq: Number(r.lastSeq), lastReadSeq: Number(r.lastReadSeq) })),
        browsable: browse.items,
        browsableNextCursor: browse.nextCursor,
        browsableTotal: browse.total,
        archived: archived.items,
        archivedNextCursor: archived.nextCursor,
        archivedTotal: archived.total,
      };
    });
  }

  /**
   * Public channels the caller is not in (`archived=1`: archived channels they were in, or public ones), by name.
   * Paged: `limit` (default 100, at most 200) and `cursor` (the previous answer's `nextCursor`, null on the last
   * page); `q` narrows by name or topic over every channel, not only the page on screen. `total` counts them all.
   */
  @Get("channels/browse")
  async browse(@Req() req: Request, @Query("archived") archived?: string, @Query("q") q?: string, @Query("limit") limit?: string, @Query("cursor") cursor?: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "channel.read");
    const after = cursor ? decodeKeyCursor(cursor, 2) : null;
    if (after && (typeof after[0] !== "string" || typeof after[1] !== "string")) throw new Invalid("bad cursor");
    return guard(() =>
      withTransaction(this.pool, async (c) => {
        const page = await browsePage(c, p.id, archived === "1", q?.trim().slice(0, 80) || null, after as [string, string] | null, pageSize(limit, BROWSE_PAGE, 200));
        return { channels: page.items, nextCursor: page.nextCursor, total: page.total };
      }),
    );
  }

  @Post("channels")
  async createChannel(@Req() req: Request, @Body() body: unknown) {
    const p = requirePrincipal(req);
    assertAllowed(p, "channel.create");
    const memberIds = z.array(z.string().min(1)).max(500).default([]);
    const b = parse(
      z.discriminatedUnion("kind", [
        z.object({
          kind: z.enum(["public", "private"]),
          name: z
            .string()
            .trim()
            .min(1)
            .max(80)
            .regex(/^[\p{L}\p{N}_-]+$/u, "letters, numbers, - and _ only"),
          // How people read it ("Kỹ thuật"); the handle above is what # links use.
          displayName: z.string().trim().min(1).max(80).optional(),
          topic: z.string().max(250).default(""),
          memberIds,
        }),
        // A group chat is a DM with several people: no # handle (nothing links to it), named after its members.
        z.object({
          kind: z.literal("group"),
          displayName: z.string().trim().min(1).max(80),
          memberIds: z.array(z.string().min(1)).min(2).max(50),
        }),
      ]),
      body,
    );
    await waitForKnownMembers(
      this.pool,
      b.memberIds.filter((u) => u !== p.id),
    );
    const input = b.kind === "group" ? { kind: b.kind, name: null, displayName: b.displayName, topic: "", memberIds: b.memberIds } : b;
    const r = await guard(() => withTransaction(this.pool, (c) => createChannel(c, p, input)));
    this.rt.joinChannel(r.members, r.id);
    return { id: r.id };
  }

  @Post("dms")
  async openDm(@Req() req: Request, @Body() body: unknown) {
    const p = requirePrincipal(req);
    assertAllowed(p, "message.post");
    const b = parse(z.object({ userId: z.string().min(1) }), body);
    if (b.userId !== p.id) await waitForKnownMembers(this.pool, [b.userId]);
    const r = await guard(() => withTransaction(this.pool, (c) => openDm(c, p, b.userId)));
    if (r.created) this.rt.joinChannel([p.id, b.userId], r.id);
    return { id: r.id };
  }

  @Post("channels/:id/join")
  @HttpCode(204)
  async join(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "channel.read");
    await guard(() =>
      withTransaction(this.pool, async (c) => {
        const ch = await getChannel(c, id);
        if (ch.kind !== "public") throw new NotFound("channel not found");
        // Locked before its last_seq is read: a message posted in between would otherwise count as unread at once.
        await lockChannel(c, id);
        const at = (await getChannel(c, id)).last_seq;
        await c.query("INSERT INTO channel_members (channel_id, user_id, last_read_seq) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [id, p.id, at]);
        await emit(c, "chat.channel.member_added.v1", "chat.channel", id, { channelId: id, userIds: [p.id] });
      }),
    );
    this.rt.joinChannel([p.id], id);
  }

  @Post("channels/:id/members")
  @HttpCode(204)
  async addMembers(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const b = parse(z.object({ userIds: z.array(z.string().min(1)).min(1).max(200) }), body);
    await waitForKnownMembers(this.pool, b.userIds);
    await guard(() =>
      withTransaction(this.pool, async (c) => {
        const ch = await assertMember(c, p, id);
        if (ch.kind === "dm") throw new Invalid("cannot add members to a DM");
        const m = await membership(c, id, p.id);
        if (m?.role !== "admin" && !authorize(p, "channel.manage").allowed) throw new Forbidden("channel admin required");
        await assertKnownMembers(c, b.userIds);
        await lockChannel(c, id);
        for (const u of b.userIds) {
          await c.query("INSERT INTO channel_members (channel_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, u]);
        }
        await emit(c, "chat.channel.member_added.v1", "chat.channel", id, { channelId: id, userIds: b.userIds });
      }),
    );
    this.rt.joinChannel(b.userIds, id);
  }

  /** One channel's settings and what the caller may do with it (also for archived channels). */
  @Get("channels/:id")
  async channel(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    return guard(() =>
      withTransaction(this.pool, async (c) => {
        const ch = await assertCanRead(c, p, id);
        const m = await membership(c, id, p.id);
        const flags = (await c.query<{ is_default: boolean; auto_join: boolean }>("SELECT is_default, auto_join FROM channels WHERE id = $1", [id])).rows[0];
        const isDefault = flags?.is_default ?? false;
        const workspaceAdmin = authorize(p, "channel.manage").allowed;
        const manage = (ch.kind === "public" || ch.kind === "private") && (m?.role === "admin" || workspaceAdmin);
        return {
          id: ch.id,
          kind: ch.kind,
          name: ch.name,
          displayName: ch.display_name ?? null,
          topic: ch.topic,
          archived: ch.archived,
          isDefault,
          autoJoin: isDefault || (flags?.auto_join ?? false),
          // Only workspace admins choose which channels every newcomer joins.
          canSetAutoJoin: ch.kind === "public" && !isDefault && workspaceAdmin,
          member: !!m,
          canManage: manage,
          // "Đã xem" in direct and group messages: how far each other member has read (not shown for channels).
          readers:
            ch.kind === "dm" || ch.kind === "group"
              ? (
                  await c.query<{ userId: string; seq: string }>(`SELECT user_id AS "userId", last_read_seq AS seq FROM channel_members WHERE channel_id = $1 AND user_id <> $2`, [
                    id,
                    p.id,
                  ])
                ).rows.map((x) => ({ userId: x.userId, seq: Number(x.seq) }))
              : [],
        };
      }),
    );
  }

  @Patch("channels/:id")
  async updateChannel(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const b = parse(
      z.object({
        name: z
          .string()
          .trim()
          .min(1)
          .max(80)
          .regex(/^[\p{L}\p{N}_-]+$/u, "letters, numbers, - and _ only")
          .optional(),
        // An empty string clears it (the handle shows again).
        displayName: z.string().trim().max(80).optional(),
        topic: z.string().max(250).optional(),
        archived: z.boolean().optional(),
        autoJoin: z.boolean().optional(),
      }),
      body,
    );
    const r = await guard(() => withTransaction(this.pool, (c) => updateChannel(c, p, id, b)));
    this.rt.toChannel(id, "channel.updated", r);
    return r;
  }

  @Delete("channels/:id/members/:userId")
  @HttpCode(204)
  async removeMember(@Req() req: Request, @Param("id") id: string, @Param("userId") userId: string) {
    const p = requirePrincipal(req);
    await guard(() =>
      withTransaction(this.pool, async (c) => {
        const ch = await assertMember(c, p, id);
        if (ch.kind === "dm") throw new Invalid("cannot leave a DM");
        const m = await membership(c, id, p.id);
        if (userId !== p.id && m?.role !== "admin" && !authorize(p, "channel.manage").allowed) throw new Forbidden("channel admin required");
        await lockChannel(c, id);
        await c.query("DELETE FROM channel_members WHERE channel_id = $1 AND user_id = $2", [id, userId]);
        await emit(c, "chat.channel.member_removed.v1", "chat.channel", id, { channelId: id, userId });
      }),
    );
    this.rt.leaveChannel(userId, id);
  }

  /**
   * Star a conversation, choose how it notifies (every message, mentions only, nothing) and mute it for a
   * while ("1h", "8h", "24h", "1w"), until turned back on ("forever"), or unmute ("off"). Caller only.
   */
  @Put("channels/:id/prefs")
  async prefs(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const b = parse(
      z.object({
        starred: z.boolean().optional(),
        muted: z.boolean().optional(),
        notify: z.enum(["all", "mentions", "none"]).optional(),
        muteFor: z.enum(["1h", "8h", "24h", "1w", "forever", "off"]).optional(),
      }),
      body,
    );
    const interval = { "1h": "1 hour", "8h": "8 hours", "24h": "1 day", "1w": "7 days" } as const;
    // muted: forever; muted_until: for a while. Setting one clears the other.
    const mute = b.muteFor === undefined ? (b.muted === undefined ? null : b.muted) : b.muteFor === "forever";
    const until = b.muteFor === undefined ? (b.muted === undefined ? undefined : null) : b.muteFor in interval ? interval[b.muteFor as keyof typeof interval] : null;
    return guard(() =>
      withTransaction(this.pool, async (c) => {
        await assertMember(c, p, id);
        const r = await c.query<{ starred: boolean; muted: boolean; notify: string | null; mutedUntil: Date | null }>(
          `UPDATE channel_members SET starred = coalesce($3, starred), muted = coalesce($4, muted), notify = coalesce($5, notify),
                  muted_until = CASE WHEN $6::boolean THEN (CASE WHEN $7::text IS NULL THEN NULL ELSE now() + $7::interval END) ELSE muted_until END
            WHERE channel_id = $1 AND user_id = $2
            RETURNING starred, (muted OR coalesce(muted_until > now(), false) OR coalesce(notify, '') = 'none') AS muted, notify, muted_until AS "mutedUntil"`,
          [id, p.id, b.starred ?? null, mute, b.notify ?? null, until !== undefined, until ?? null],
        );
        return r.rows[0]!;
      }),
    );
  }

  @Get("channels/:id/members")
  async members(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    return guard(() =>
      withTransaction(this.pool, async (c) => {
        await assertCanRead(c, p, id);
        return { userIds: await memberIds(c, id) };
      }),
    );
  }
}
