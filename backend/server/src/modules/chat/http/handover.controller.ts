import { BadRequestException, Body, Controller, Get, Param, Post, Req } from "@nestjs/common";
import { assertAllowed, parse, requirePrincipal } from "@workaio/service-kit";
import { recordAudit, withTransaction } from "@workaio/shared";
import type { Request } from "express";
import { z } from "zod";
import { emit, Invalid } from "../domain.js";

import { ChatControllerBase } from "./base.controller.js";
import { guard } from "./common.js";

// Channels someone runs: a live public or private channel where they are an admin (a creator is). DMs and groups
// have no admin, and an archived channel needs none.
const RUN_BY = `FROM channel_members m JOIN channels ch ON ch.id = m.channel_id
  WHERE m.user_id = $1 AND m.role = 'admin' AND ch.kind IN ('public', 'private') AND NOT ch.archived`;

/** Offboarding handover (members admin): the channels a leaving person runs, and giving them to someone else. */
@Controller()
export class HandoverController extends ChatControllerBase {
  /** How many channels the person is an admin of. */
  @Get("handover/:userId")
  async handoverSummary(@Req() req: Request, @Param("userId") userId: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "member.manage");
    return withTransaction(this.pool, async (c) => {
      const r = await c.query<{ channels: number }>(`SELECT count(*)::int AS channels ${RUN_BY}`, [userId]);
      return { channels: r.rows[0]!.channels };
    });
  }

  /**
   * Makes another person an admin of every channel the leaver runs (joining them where they are not a member yet)
   * and takes the leaver's admin role away; the leaver stays a member, so the history reads as it did. Running it
   * again finds nothing left to move.
   */
  @Post("handover/:userId")
  async handover(@Req() req: Request, @Param("userId") userId: string, @Body() body: unknown) {
    const p = requirePrincipal(req);
    assertAllowed(p, "member.manage");
    const b = parse(z.object({ toUserId: z.string().min(1).max(100) }), body);
    const joined: string[] = [];
    const out = await guard(() =>
      withTransaction(this.pool, async (c) => {
        if (b.toUserId === userId) throw new Invalid("choose a different person to hand over to");
        // known_members holds who can be in a conversation: a deactivated or erased member is not in it. A channel
        // handed to one of them would have an admin who can never open it.
        if (!(await c.query("SELECT 1 FROM known_members WHERE user_id = $1", [b.toUserId])).rowCount)
          throw new BadRequestException({ error: "recipient_inactive", message: `cannot hand over to a deactivated or deleted member: ${b.toUserId}`, userIds: [b.toUserId] });
        const channels = (await c.query<{ id: string; last_seq: string }>(`SELECT ch.id, ch.last_seq ${RUN_BY} ORDER BY ch.id FOR UPDATE OF m`, [userId])).rows;
        for (const ch of channels) {
          // A newcomer starts caught up, like anyone added to a channel; an existing member only gains the role.
          const ins = await c.query(
            `INSERT INTO channel_members (channel_id, user_id, role, last_read_seq) VALUES ($1,$2,'admin',$3)
             ON CONFLICT (channel_id, user_id) DO UPDATE SET role = 'admin' RETURNING (xmax = 0) AS inserted`,
            [ch.id, b.toUserId, ch.last_seq],
          );
          if ((ins.rows[0] as { inserted: boolean }).inserted) {
            joined.push(ch.id);
            await emit(c, "chat.channel.member_added.v1", "chat.channel", ch.id, { channelId: ch.id, userIds: [b.toUserId] });
          }
          await c.query("UPDATE channel_members SET role = 'member' WHERE channel_id = $1 AND user_id = $2", [ch.id, userId]);
        }
        // Counts only: a private channel is never named in the trail.
        await recordAudit(c, { action: "chat.handover.done", targetType: "member", targetId: userId, meta: { toUserId: b.toUserId, channels: channels.length } });
        return { channels: channels.length };
      }),
    );
    for (const id of joined) this.rt.joinChannel([b.toUserId], id);
    return out;
  }
}
