import "reflect-metadata";
import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NestMiddleware,
  UnauthorizedException,
} from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { runWithRequestId, runWithContext, MissingRequestContextError, type Principal, authorize, type Resource } from "@workaio/shared";
import { PRINCIPAL_HEADER, verifyInternalToken } from "./internal-token.js";
import { logger } from "./logger.js";
import { REQUEST_ID_HEADER, requestIdFrom } from "./request-id.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      principal?: Principal;
      requestId?: string;
      /** The user's sign-in session, when the gateway forwarded one. */
      sessionId?: string;
    }
  }
}

/**
 * Verifies the gateway-signed principal and binds the request context (actor, request id) for the whole request; requests without a valid
 * principal never reach a handler. Every request gets a request id (the signed one, else a well-formed
 * x-request-id header, else a new one), echoed in the response header.
 */
export function principalMiddleware(secret: string, publicPaths: string[] = ["/health"]) {
  @Injectable()
  class PrincipalMiddleware implements NestMiddleware {
    async use(req: Request, res: Response, next: NextFunction) {
      const path = (req.originalUrl ?? req.url).split("?")[0] ?? "";
      const fallbackId = requestIdFrom(req.header(REQUEST_ID_HEADER));
      const token = publicPaths.includes(path) ? undefined : req.header(PRINCIPAL_HEADER);
      if (!token) {
        req.requestId = fallbackId;
        res.setHeader(REQUEST_ID_HEADER, fallbackId);
        if (publicPaths.includes(path)) return runWithRequestId(fallbackId, () => next());
        return res.status(401).json({ error: "unauthenticated", requestId: fallbackId });
      }
      let verified: Awaited<ReturnType<typeof verifyInternalToken>>;
      try {
        verified = await verifyInternalToken(token, secret);
      } catch {
        res.setHeader(REQUEST_ID_HEADER, fallbackId);
        return res.status(401).json({ error: "invalid principal token", requestId: fallbackId });
      }
      const { principal, requestId, sessionId, origin } = verified;
      const actorId = `${principal.type}:${principal.id}`;
      req.principal = principal;
      req.requestId = requestId;
      if (sessionId) req.sessionId = sessionId;
      res.setHeader(REQUEST_ID_HEADER, requestId);
      runWithContext({ actorId, requestId, origin }, () => next());
    }
  }
  return PrincipalMiddleware;
}

export function requirePrincipal(req: Request): Principal {
  if (!req.principal) throw new UnauthorizedException();
  return req.principal;
}

/** What `parse` needs of a schema (zod's `safeParse`), so this package does not depend on zod. */
interface BodySchema<T> {
  safeParse(input: unknown): { success: true; data: T } | { success: false; error: { issues: { path: (string | number)[]; message: string }[] } };
}

/** Validates a request body or query at the controller edge: 400 naming each failing field (`path: message`). */
export function parse<T>(schema: BodySchema<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return r.data;
}

/** Keyset cursor for directory lists sorted by name: the last row's (name, user id), opaque to clients. */
export const encodeNameCursor = (name: string, userId: string) => Buffer.from(JSON.stringify([name, userId])).toString("base64url");

export function decodeNameCursor(s: string): { name: string; userId: string } {
  try {
    const [name, userId] = JSON.parse(Buffer.from(s, "base64url").toString()) as [string, string];
    if (typeof name !== "string" || typeof userId !== "string") throw new Error();
    return { name, userId };
  } catch {
    throw new BadRequestException("bad cursor");
  }
}

/**
 * Keyset cursor for any paged list: the sort key of the last row sent (`[created_at, id]`, `[seq]`, …), opaque to
 * clients. `decodeKeyCursor` answers 400 unless it holds exactly `arity` strings, numbers or nulls.
 */
export type CursorPart = string | number | null;
export const encodeKeyCursor = (...parts: (CursorPart | Date)[]) => Buffer.from(JSON.stringify(parts.map((p) => (p instanceof Date ? p.toISOString() : p)))).toString("base64url");

export function decodeKeyCursor(s: string, arity: number): CursorPart[] {
  try {
    const parts = JSON.parse(Buffer.from(s, "base64url").toString()) as unknown;
    if (!Array.isArray(parts) || parts.length !== arity) throw new Error();
    if (!parts.every((p) => p === null || typeof p === "string" || (typeof p === "number" && Number.isFinite(p)))) throw new Error();
    return parts as CursorPart[];
  } catch {
    throw new BadRequestException("bad cursor");
  }
}

/**
 * `limit` as asked, within 1…max; the default when it is missing or not a number. A list is either paged this way
 * and answers `nextCursor` (null on the last page), or says `truncated: true`: none stops at a row count silently.
 */
export function pageSize(limit: string | number | undefined, def: number, max: number): number {
  const n = Math.floor(Number(limit));
  return limit !== undefined && limit !== "" && Number.isFinite(n) && n >= 1 ? Math.min(n, max) : def;
}

/**
 * One page of rows read with `LIMIT size + 1`: the first `size`, and the cursor that continues after the last of
 * them (`key` gives its sort key) when one more row came back.
 */
export function pageOf<T>(rows: T[], size: number, key: (last: T) => (CursorPart | Date)[]): { items: T[]; nextCursor: string | null } {
  const items = rows.slice(0, size);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > size && last ? encodeKeyCursor(...key(last)) : null };
}

/**
 * As `pageOf`, for rows that carry their sort key as Postgres text in a column `k` (a timestamp, see
 * `decodeTimeCursor`, or a lower-cased name):
 * the cursor is `(k, id)` and `k` is left out of the rows sent.
 */
export function pageByKey<T extends { k: string }>(rows: T[], size: number, idOf: (row: T) => string): { items: Omit<T, "k">[]; nextCursor: string | null } {
  const page = pageOf(rows, size, (r) => [r.k, idOf(r)]);
  return {
    items: page.items.map((row) => {
      const { k, ...rest } = row;
      void k;
      return rest;
    }),
    nextCursor: page.nextCursor,
  };
}

/** For a list that is a window by design (the latest N): rows read with `LIMIT n + 1`, cut to `n`, saying whether more exist. */
export function cutAt<T>(rows: T[], n: number): { items: T[]; truncated: boolean } {
  return { items: rows.length > n ? rows.slice(0, n) : rows, truncated: rows.length > n };
}

/**
 * A `(timestamp, id)` keyset cursor as a client sends it: `[null, null]` for the first page, 400 when it is not one
 * of ours. The timestamp travels as Postgres text (`col::text`): the column holds microseconds, a JavaScript date
 * only milliseconds, and a rounded key would skip or repeat rows.
 */
export function decodeTimeCursor(cursor: string | undefined): [string | null, string | null] {
  if (!cursor) return [null, null];
  const [at, id] = decodeKeyCursor(cursor, 2);
  if (typeof at !== "string" || typeof id !== "string" || Number.isNaN(Date.parse(at))) throw new BadRequestException("bad cursor");
  return [at, id];
}

/** Throws 403 unless the principal may perform permission on resource. */
export function assertAllowed(principal: Principal, permission: string, resource: Resource = {}): void {
  const d = authorize(principal, permission, resource);
  if (!d.allowed) throw new ForbiddenException(d.reason);
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(err: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const res = http.getResponse<Response>();
    // Every error body names the request id, so a user report leads straight to the logs.
    const requestId = http.getRequest<Request>().requestId;
    const send = (status: number, body: object) => res.status(status).json({ ...body, ...(requestId ? { requestId } : {}) });
    if (err instanceof HttpException) {
      const body = err.getResponse();
      return send(err.getStatus(), typeof body === "string" ? { error: body } : body);
    }
    if (err instanceof MissingRequestContextError) {
      return send(HttpStatus.UNAUTHORIZED, { error: "no request context" });
    }
    // body-parser errors (too large, malformed JSON) carry their HTTP status and are the client's fault.
    const parser = err as { type?: string; status?: number; expose?: boolean };
    if (parser.expose && parser.status && parser.status >= 400 && parser.status < 500) {
      return send(parser.status, {
        error: parser.type === "entity.too.large" ? "request body too large" : parser.type === "entity.parse.failed" ? "malformed JSON" : "bad request",
      });
    }
    const pgCode = (err as { code?: string }).code;
    // insufficient_privilege: a module role reached past its own schema (ADR-0023).
    if (pgCode === "42501") return send(HttpStatus.FORBIDDEN, { error: "permission denied" });
    if (pgCode === "23505") return send(HttpStatus.CONFLICT, { error: "conflict" });
    logger.error({ err }, "unhandled error");
    return send(HttpStatus.INTERNAL_SERVER_ERROR, { error: "internal error" });
  }
}
