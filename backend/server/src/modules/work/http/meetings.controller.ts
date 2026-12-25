import { BadRequestException, Body, Controller, Get, Param, Patch, Query, Req } from "@nestjs/common";
import { decodeKeyCursor, encodeKeyCursor, parse, requirePrincipal } from "@workaio/service-kit";
import { withTransaction } from "@workaio/shared";
import type { Request } from "express";
import { z } from "zod";
import { getMeeting, listMeetings, meetingFollowups, updateMeeting } from "../meetings.js";

import { WorkControllerBase } from "./base.controller.js";
import { guard, iso } from "./common.js";
import { resolveRef } from "../ref.js";

/** A timestamptz as Postgres prints it (the cursor keeps its microseconds, which a JS date would drop). */
const PG_TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2}){0,2}$/;

/** Meeting notes: agenda, minutes, action items. */
@Controller()
export class MeetingsController extends WorkControllerBase {
  // ---- meetings: agenda, minutes, action items ----
  /** `when=past` lists latest first; `limit` (default 100) and `cursor` (the previous page's `nextCursor`) page either list. */
  @Get("meetings")
  async meetings(@Req() req: Request, @Query() query: Record<string, string>) {
    const p = requirePrincipal(req);
    const q = parse(z.object({ when: z.string().optional(), limit: z.coerce.number().int().min(1).max(200).default(100), cursor: z.string().min(1).max(400).optional() }), query);
    let after: { startsAt: string; id: string } | null = null;
    if (q.cursor) {
      const [startsAt, id] = decodeKeyCursor(q.cursor, 2);
      if (typeof startsAt !== "string" || typeof id !== "string" || !PG_TIMESTAMP.test(startsAt)) throw new BadRequestException("bad cursor");
      after = { startsAt, id };
    }
    return guard(() =>
      withTransaction(this.pool, async (c) => {
        const r = await listMeetings(c, p, q.when === "past" ? "past" : "upcoming", { limit: q.limit, after });
        return { meetings: r.meetings, nextCursor: r.next ? encodeKeyCursor(r.next.startsAt, r.next.id) : null };
      }),
    );
  }

  @Get("meetings/followups")
  async meetingFollowups(@Req() req: Request) {
    const p = requirePrincipal(req);
    return guard(() => withTransaction(this.pool, (c) => meetingFollowups(c, p)));
  }

  /** A meeting by its id or its code (`H-012`, `H-012-3` in a series; any case). */
  @Get("meetings/:ref")
  async meeting(@Req() req: Request, @Param("ref") ref: string) {
    const p = requirePrincipal(req);
    return guard(() => withTransaction(this.pool, async (c) => getMeeting(c, p, await resolveRef(c, "meeting", ref))));
  }

  @Patch("meetings/:id")
  async updateMeeting(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const b = parse(
      z.object({
        expectedVersion: z.number().int().positive(),
        title: z.string().trim().min(1).max(200).optional(),
        startsAt: iso.optional(),
        endsAt: iso.optional(),
        location: z.string().max(200).optional(),
        attendeeIds: z.array(z.string()).max(200).optional(),
        agenda: z.string().max(20000).optional(),
        notes: z.string().max(100000).optional(),
      }),
      body,
    );
    return guard(() => withTransaction(this.pool, (c) => updateMeeting(c, p, id, b)));
  }
}
