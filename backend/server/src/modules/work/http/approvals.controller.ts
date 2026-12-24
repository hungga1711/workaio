import {
  ForbiddenException,
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  ServiceUnavailableException,
} from "@nestjs/common";
import { assertAllowed, decodeKeyCursor, decodeTimeCursor, encodeKeyCursor, pageByKey, pageSize, parse, requirePrincipal } from "@workaio/service-kit";
import { authorize, dayKey, newId, recordAudit, withTransaction } from "@workaio/shared";
import type { Request } from "express";
import { z } from "zod";
import { approvalDecisionBody, approvalRequestBody } from "@workaio/contracts";
import { approvalContext, commentApproval, decideApproval, forwardApproval, getDelegation, recordDecision, requestApproval, setDelegation, settleDecision } from "../approvals.js";
import { emit } from "../common.js";
import { Conflict, Forbidden, Invalid, NotFound } from "../errors.js";
import { assertActiveRecipients, handover, HANDOVER_CATEGORIES, handoverRecipients, handoverSummary, RecipientInactive, type HandoverInput } from "../handover.js";

import { WorkControllerBase } from "./base.controller.js";
import { guard, requestTemplate } from "./common.js";
import { resolveRef } from "../ref.js";
import { workspaceTimeZone } from "../settings.js";

const approvalListQuery = z.object({
  role: z.enum(["approver", "requester"]).optional().catch(undefined),
  status: z.enum(["pending", "decided"]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  cursor: z.string().min(1).max(400).optional(),
});

/** A timestamptz as Postgres prints it. */
const PG_TIMESTAMP = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2}){0,2}$/;

/** The (time, id) a page ended on; 400 for anything else. */
function timeCursor(cursor: string): { at: string; id: string } {
  const [at, id] = decodeKeyCursor(cursor, 2);
  if (typeof at !== "string" || typeof id !== "string" || !PG_TIMESTAMP.test(at)) throw new BadRequestException("bad cursor");
  return { at, id };
}

/** What happened to one id of a batch decision. */
type BatchOutcome = { id: string; ok: true; already?: true } | { id: string; ok: false; error: "not_found" | "forbidden" | "already_decided"; status?: string };

/** Vận hành: approvals, request templates, handover, delegation, decisions. */
@Controller()
export class ApprovalsController extends WorkControllerBase {
  // ---- approvals and decisions ----
  @Post("approvals")
  async requestApproval(@Req() req: Request, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const b = parse(approvalRequestBody, body);
    // Money requests are decided on their amount: one without it reaches the approver unanswerable (R-016).
    if (["purchase", "payment", "advance"].includes(b.kind) && !(b.amount && b.amount > 0))
      throw new BadRequestException({ error: "amount_required", message: "this kind of request needs an amount" });
    return guard(() => withTransaction(this.pool, (c) => requestApproval(c, p, b)));
  }

  // ---- Vận hành › Mẫu yêu cầu: the company's own request types ----
  @Get("request-templates")
  async requestTemplates(@Req() req: Request) {
    const p = requirePrincipal(req);
    return withTransaction(this.pool, async (c) => ({
      templates: (
        await c.query(`SELECT id, name, icon, description, fields, money, approver_id AS "approverId" FROM request_templates WHERE NOT archived ORDER BY created_at LIMIT 100`)
      ).rows,
      canManage: authorize(p, "workspace.configure").allowed,
    }));
  }

  @Post("request-templates")
  async createRequestTemplate(@Req() req: Request, @Body() body: unknown) {
    const p = requirePrincipal(req);
    assertAllowed(p, "workspace.configure");
    const b = parse(requestTemplate, body);
    return withTransaction(this.pool, async (c) => {
      const id = newId();
      await c.query("INSERT INTO request_templates (id, name, icon, description, fields, money, approver_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [
        id,
        b.name,
        b.icon,
        b.description,
        JSON.stringify(b.fields),
        b.money,
        b.approverId,
        p.id,
      ]);
      await recordAudit(c, {
        action: "work.request_template.created",
        targetType: "request_template",
        targetId: id,
        targetLabel: b.name,
        meta: { money: b.money, approverId: b.approverId },
      });
      return { id };
    });
  }

  @Delete("request-templates/:id")
  @HttpCode(204)
  async archiveRequestTemplate(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    assertAllowed(p, "workspace.configure");
    await withTransaction(this.pool, async (c) => {
      const r = await c.query<{ name: string }>("UPDATE request_templates SET archived = true WHERE id = $1 RETURNING name", [id]);
      if (r.rows[0]) await recordAudit(c, { action: "work.request_template.deleted", targetType: "request_template", targetId: id, targetLabel: r.rows[0].name });
    });
  }

  /**
   * Requests where the caller is the approver (or, with `role=requester`, the ones they sent), a page at a time.
   * `status=pending` lists the longest-waiting first, `status=decided` the latest decision first; without it,
   * the newest first whatever their state. The first page also carries `total` for the filter and, for pending
   * requests, the money asked per currency, so a screen shows the whole queue's numbers from one page of it.
   */
  @Get("approvals")
  async approvals(@Req() req: Request, @Query() query: Record<string, string>) {
    const p = requirePrincipal(req);
    const q = parse(approvalListQuery, query);
    const who = q.role === "requester" ? "requester_id" : "approver_id";
    const state = q.status === "pending" ? "AND status = 'pending'" : q.status === "decided" ? "AND status <> 'pending'" : "";
    // The sort key, printed by Postgres so the cursor keeps its microseconds.
    const key = q.status === "decided" ? "coalesce(decided_at, created_at)" : "created_at";
    const dir = q.status === "pending" ? { order: "ASC", cmp: ">" } : { order: "DESC", cmp: "<" };
    const after = q.cursor ? timeCursor(q.cursor) : null;
    return withTransaction(this.pool, async (c) => {
      const r = await c.query<{ id: string; cursorAt: string }>(
        `SELECT id, code, title, details, requester_id AS "requesterId", approver_id AS "approverId", status, created_at AS "createdAt", decided_at AS "decidedAt",
                kind, amount::float AS amount, currency, fields, template_id AS "templateId", ${key}::text AS "cursorAt"
           FROM approvals WHERE ${who} = $1 ${state} AND ($2::timestamptz IS NULL OR (${key}, id) ${dir.cmp} ($2::timestamptz, $3))
          ORDER BY ${key} ${dir.order}, id ${dir.order} LIMIT $4`,
        [p.id, after?.at ?? null, after?.id ?? null, q.limit + 1],
      );
      const rows = r.rows.slice(0, q.limit);
      const last = rows.at(-1);
      const page = {
        approvals: rows.map(({ cursorAt: _k, ...a }) => a),
        nextCursor: r.rows.length > q.limit && last ? encodeKeyCursor(last.cursorAt, last.id) : null,
      };
      if (after) return page;
      const sums = await c.query<{ currency: string; n: number; total: number }>(
        `SELECT coalesce(currency, 'VND') AS currency, count(*)::int AS n, coalesce(sum(amount) FILTER (WHERE amount > 0), 0)::float AS total
           FROM approvals WHERE ${who} = $1 ${state} GROUP BY 1`,
        [p.id],
      );
      return {
        ...page,
        total: sums.rows.reduce((n, x) => n + x.n, 0),
        ...(q.status === "pending" ? { amounts: sums.rows.filter((x) => x.total > 0).map((x) => ({ currency: x.currency, total: x.total })) } : {}),
      };
    });
  }

  /**
   * "Approve selected": one request for the whole selection. Each id is decided in its own transaction, exactly
   * as `POST approvals/:id/decision` would (same rules, same event), so one that fails leaves the others decided;
   * the answer says what happened to each. Sending the same selection again changes nothing: a request already
   * decided this way answers `ok` with `already`.
   */
  @Post("approvals/decisions")
  @HttpCode(200)
  async decideMany(@Req() req: Request, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const b = parse(approvalDecisionBody.extend({ ids: z.array(z.string().min(1).max(64)).min(1).max(200) }), body);
    const results: BatchOutcome[] = [];
    for (const id of [...new Set(b.ids)]) {
      try {
        await withTransaction(this.pool, (c) => decideApproval(c, p, id, b.decision, b.comment));
        results.push({ id, ok: true });
      } catch (e) {
        if (e instanceof NotFound) results.push({ id, ok: false, error: "not_found" });
        else if (e instanceof Forbidden) results.push({ id, ok: false, error: "forbidden" });
        else if (e instanceof Conflict) {
          const status = typeof e.details?.status === "string" ? e.details.status : undefined;
          results.push(status === b.decision ? { id, ok: true, already: true } : { id, ok: false, error: "already_decided", ...(status ? { status } : {}) });
        } else throw e;
      }
    }
    return { results };
  }

  /** One approval, by its id or its code (`YC-007`, any case): its requester, its approver and WORKSPACE-level delegates may open it. */
  @Get("approvals/:ref")
  async approval(@Req() req: Request, @Param("ref") ref: string) {
    const p = requirePrincipal(req);
    return withTransaction(this.pool, async (c) => {
      const id = await resolveRef(c, "approval", ref).catch(() => null);
      if (!id) throw new NotFoundException("approval not found");
      const a = (
        await c.query(
          `SELECT id, code, title, details, requester_id AS "requesterId", approver_id AS "approverId", status, comment,
          created_at AS "createdAt", decided_at AS "decidedAt", on_behalf_of AS "onBehalfOf", kind, amount::float AS amount, currency, fields FROM approvals WHERE id = $1`,
          [id],
        )
      ).rows[0] as { requesterId: string; approverId: string; onBehalfOf: string | null } | undefined;
      const delegate = p.grants.some((g) => g.permission === "approval.decide" && g.scope === "WORKSPACE");
      if (!a) throw new NotFoundException("approval not found");
      // A request that exists but is not the caller's to see says so ("You don't have access"), as people pages do.
      if (a.requesterId !== p.id && a.approverId !== p.id && a.onBehalfOf !== p.id && !delegate) throw new ForbiddenException("not your request");
      const decider = a.approverId === p.id || delegate;
      return { ...a, canDecide: decider, canCancel: a.requesterId === p.id, ...(await approvalContext(c, p, id, a.requesterId, decider)) };
    });
  }

  /** A question or answer on a request (Vận hành › Hỏi thêm). */
  @Post("approvals/:id/comments")
  async commentApproval(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const b = parse(z.object({ body: z.string().trim().min(1).max(2000) }), body);
    return guard(() => withTransaction(this.pool, (c) => commentApproval(c, p, id, b.body)));
  }

  /** The approver forwards a pending request to someone else to decide. */
  @Post("approvals/:id/forward")
  async forwardApproval(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const b = parse(z.object({ toUserId: z.string().min(1).max(100), note: z.string().trim().max(500).default("") }), body);
    return guard(() => withTransaction(this.pool, (c) => forwardApproval(c, p, id, b.toUserId, b.note)));
  }

  /** Offboarding: what a person still holds, by category (handover.ts). */
  @Get("handover/:userId")
  async handoverSummary(@Req() req: Request, @Param("userId") userId: string) {
    const p = requirePrincipal(req);
    return guard(() => withTransaction(this.pool, (c) => handoverSummary(c, p, userId)));
  }

  /** Offboarding: moves it to a colleague (or one colleague per category) in one transaction. Safe to repeat. */
  @Post("handover/:userId")
  async handover(@Req() req: Request, @Param("userId") userId: string, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const person = z.string().min(1).max(100);
    // One person for everything (`toUserId`), or one per category (`to`); a category with nobody stays where it is.
    const b = parse(
      z.object({
        toUserId: person.optional(),
        to: z
          .object(Object.fromEntries(HANDOVER_CATEGORIES.map((k) => [k, person.optional()])))
          .strict()
          .optional(),
      }),
      body,
    );
    // Checked before anything moves, outside the transaction (it asks another module): the recipients must be
    // members who can still sign in. Admin only, like the rest; a directory that does not answer refuses the handover
    // rather than letting work go to somebody unknown.
    assertAllowed(p, "member.manage");
    try {
      await assertActiveRecipients(handoverRecipients(userId, b as HandoverInput), async (ids) => {
        const r = await this.employee.request<{ employees: { userId: string }[] }>("GET", `/employees?ids=${ids.map(encodeURIComponent).join(",")}`, undefined, p);
        return new Set(r.employees.map((e) => e.userId));
      });
    } catch (e) {
      if (e instanceof RecipientInactive) throw new BadRequestException({ error: "recipient_inactive", message: e.message, userIds: e.userIds });
      if (e instanceof Invalid) throw new BadRequestException(e.message);
      throw new ServiceUnavailableException({ error: "recipient_check_failed", message: "could not check who the work is handed to; try again" });
    }
    return guard(() =>
      withTransaction(this.pool, async (c) => {
        const out = await handover(c, p, userId, b as HandoverInput);
        // Who received what, and how much: ids and counts, never a title.
        await recordAudit(c, { action: "work.handover.done", targetType: "member", targetId: userId, meta: { toUserId: b.toUserId ?? null, to: b.to ?? {}, moved: out } });
        return out;
      }),
    );
  }

  /** Out-of-office: my approval delegate, and who has delegated to me. */
  @Get("me/delegation")
  async myDelegation(@Req() req: Request) {
    const p = requirePrincipal(req);
    return withTransaction(this.pool, (c) => getDelegation(c, p));
  }

  @Put("me/delegation")
  async putDelegation(@Req() req: Request, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const input = z.object({
      delegateId: z.string().min(1).max(100),
      until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      movePending: z.boolean().default(false),
    });
    const b = parse(input, body);
    return guard(() =>
      withTransaction(this.pool, async (c) => {
        // "Today" is the workspace's day, not the server's.
        if (b.until < dayKey(new Date(), await workspaceTimeZone(c))) throw new BadRequestException("until: must be today or later");
        return setDelegation(c, p, b);
      }),
    );
  }

  @Delete("me/delegation")
  @HttpCode(204)
  async clearDelegation(@Req() req: Request) {
    const p = requirePrincipal(req);
    await withTransaction(this.pool, (c) => setDelegation(c, p, null));
  }

  @Post("approvals/:id/cancel")
  @HttpCode(204)
  async cancelApproval(@Req() req: Request, @Param("id") id: string) {
    const p = requirePrincipal(req);
    await withTransaction(this.pool, async (c) => {
      const r = await c.query<{ title: string; approver_id: string }>(
        "UPDATE approvals SET status = 'cancelled', decided_at = now() WHERE id = $1 AND requester_id = $2 AND status = 'pending' RETURNING title, approver_id",
        [id, p.id],
      );
      if (!r.rowCount) throw new NotFoundException("no pending request of yours");
      await emit(c, "work.approval.decided.v1", "work.approval", id, {
        approvalId: id,
        title: r.rows[0]!.title,
        requesterId: p.id,
        approverId: r.rows[0]!.approver_id,
        decision: "cancelled",
        decidedBy: p.id,
      });
    });
  }

  @Post("approvals/:id/decision")
  @HttpCode(204)
  async decide(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const b = parse(approvalDecisionBody, body);
    await guard(() => withTransaction(this.pool, (c) => decideApproval(c, p, id, b.decision, b.comment)));
  }

  @Post("decisions")
  async decision(@Req() req: Request, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const b = parse(
      z.object({
        title: z.string().trim().min(1).max(300),
        details: z.string().max(5000).default(""),
        projectId: z.string().nullable().default(null),
        source: z
          .object({ type: z.literal("chat.message"), messageId: z.string(), channelId: z.string() })
          .nullable()
          .default(null),
        deciderId: z.string().nullable().default(null),
      }),
      body,
    );
    return guard(() => withTransaction(this.pool, (c) => recordDecision(c, p, b)));
  }

  @Post("decisions/:id/settle")
  async settle(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    const p = requirePrincipal(req);
    const b = parse(z.object({ action: z.enum(["decide", "withdraw"]), title: z.string().trim().min(1).max(300).optional(), details: z.string().max(5000).optional() }), body);
    return guard(() => withTransaction(this.pool, (c) => settleDecision(c, p, id, b)));
  }

  /**
   * Decision log, newest first. `waiting=me` lists proposals waiting for the caller; `since` limits to recent ones.
   * Paged: `limit` (default 100, at most 200) and `cursor` (the previous answer's `nextCursor`, null on the last page).
   */
  @Get("decisions")
  async decisions(
    @Req() req: Request,
    @Query("channelId") channelId?: string,
    @Query("projectId") projectId?: string,
    @Query("waiting") waiting?: string,
    @Query("since") since?: string,
    @Query("limit") limit?: string,
    @Query("cursor") cursor?: string,
  ) {
    const p = requirePrincipal(req);
    const size = pageSize(limit, 100, 200);
    const [at, id] = decodeTimeCursor(cursor);
    return withTransaction(this.pool, async (c) => {
      const rows = (
        await c.query<{ id: string; k: string }>(
          `SELECT id, title, details, status, decided_by AS "decidedBy", decider_id AS "deciderId", proposed_by AS "proposedBy",
            project_id AS "projectId", source, created_at AS "createdAt", decided_at AS "decidedAt", coalesce(decided_at, created_at)::text AS k FROM decisions
          WHERE ($1::text IS NULL OR source->>'channelId' = $1) AND ($2::text IS NULL OR project_id = $2)
            AND ($3::boolean IS NOT TRUE OR (status = 'proposed' AND decider_id = $4))
            AND ($5::timestamptz IS NULL OR coalesce(decided_at, created_at) >= $5)
            AND (status <> 'withdrawn' OR proposed_by = $4)
            AND ($6::timestamptz IS NULL OR (coalesce(decided_at, created_at), id) < ($6::timestamptz, $7))
          ORDER BY coalesce(decided_at, created_at) DESC, id DESC LIMIT $8`,
          [channelId ?? null, projectId ?? null, waiting === "me", p.id, since && !Number.isNaN(Date.parse(since)) ? since : null, at, id, size + 1],
        )
      ).rows;
      const page = pageByKey(rows, size, (r) => r.id);
      return { decisions: page.items, nextCursor: page.nextCursor };
    });
  }
}
