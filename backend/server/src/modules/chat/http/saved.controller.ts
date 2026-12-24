import { Controller, Delete, Get, HttpCode, Param, Post, Query, Req } from "@nestjs/common";
import { encodeKeyCursor, requirePrincipal } from "@workaio/service-kit";
import { withTransaction } from "@workaio/shared";
import type { Request } from "express";
import { assertCanRead, assertMember, loadMessage, selectMessages } from "../domain.js";

import { ChatControllerBase } from "./base.controller.js";
import { guard, pageSize, timeCursor } from "./common.js";

/** Saved messages (per person) and pinned messages (per channel). */
@Controller()
export class SavedController extends ChatControllerBase {
  @Post("messages/:id/save")
  @HttpCode(204)
  async save(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    await guard(() =>
      withTransaction(this.pool, async (c) => {
        const m = await loadMessage(c, id, p.id);
        await assertCanRead(c, p, m.channelId);
        await c.query("INSERT INTO saved_messages (user_id, message_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [p.id, id]);
      }),
    );
  }

  @Delete("messages/:id/save")
  @HttpCode(204)
  async unsave(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    await withTransaction(this.pool, (c) => c.query("DELETE FROM saved_messages WHERE user_id = $1 AND message_id = $2", [p.id, id]));
  }

  /**
   * What the caller saved, most recently saved first, a page at a time (`cursor` from the previous page's
   * `nextCursor`). Only messages of conversations they still belong to.
   */
  @Get("saved")
  async saved(@Req() req: Request, @Query("cursor") cursor?: string, @Query("limit") limit?: string) {
    const p = requirePrincipal(req);
    const n = pageSize(limit);
    const [at, last] = timeCursor(cursor);
    return withTransaction(this.pool, async (c) => {
      const keys = (
        await c.query<{ id: string; at: string }>(
          `SELECT s.message_id AS id, s.saved_at::text AS at FROM saved_messages s
            WHERE s.user_id = $1 AND ($2::timestamptz IS NULL OR (s.saved_at, s.message_id) < ($2::timestamptz, $3::text))
              AND EXISTS (SELECT 1 FROM messages m JOIN channel_members cm ON cm.channel_id = m.channel_id AND cm.user_id = $1 WHERE m.id = s.message_id)
            ORDER BY s.saved_at DESC, s.message_id DESC LIMIT $4`,
          [p.id, at, last, n + 1],
        )
      ).rows;
      const page = keys.slice(0, n);
      const rows = page.length ? await selectMessages(c, "m.id = ANY($1)", [page.map((k) => k.id)], p.id, "m.id", page.length) : [];
      const byId = new Map(rows.map((m) => [m.id, m]));
      return {
        messages: page.flatMap((k) => byId.get(k.id) ?? []),
        nextCursor: keys.length > n ? encodeKeyCursor(page.at(-1)!.at, page.at(-1)!.id) : null,
      };
    });
  }

  @Post("messages/:id/pin")
  @HttpCode(204)
  async pin(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    const m = await guard(() =>
      withTransaction(this.pool, async (c) => {
        const m = await loadMessage(c, id, p.id);
        await assertMember(c, p, m.channelId);
        await c.query("INSERT INTO pins (channel_id, message_id, pinned_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING", [m.channelId, id, p.id]);
        return m;
      }),
    );
    this.rt.toChannel(m.channelId, "pins.updated", { channelId: m.channelId, messageId: id, pinned: true });
  }

  @Delete("messages/:id/pin")
  @HttpCode(204)
  async unpin(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    const m = await guard(() =>
      withTransaction(this.pool, async (c) => {
        const m = await loadMessage(c, id, p.id);
        await assertMember(c, p, m.channelId);
        await c.query("DELETE FROM pins WHERE message_id = $1", [id]);
        return m;
      }),
    );
    this.rt.toChannel(m.channelId, "pins.updated", { channelId: m.channelId, messageId: id, pinned: false });
  }

  @Get("channels/:id/pins")
  async pins(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    return guard(() =>
      withTransaction(this.pool, async (c) => {
        await assertCanRead(c, p, id);
        return { messages: await selectMessages(c, "m.id IN (SELECT message_id FROM pins WHERE channel_id = $1)", [id], p.id, "m.seq DESC", 50) };
      }),
    );
  }
}
