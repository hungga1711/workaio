import { appendToOutbox, authorize, getRequestContext, newId, type Principal } from "@workaio/shared";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { EventPayloadInput, EventType } from "@workaio/contracts";

export const POOL = Symbol("POOL");

export async function emit<T extends EventType>(c: PoolClient, eventType: T, aggregateType: string, aggregateId: string, payload: EventPayloadInput<T>) {
  const { actorId } = getRequestContext();
  await appendToOutbox(c, { eventId: newId(), eventType, version: 1, aggregateType, aggregateId, actorId, occurredAt: new Date().toISOString(), payload });
}

export const allowed = (p: Principal, perm: string, r: Parameters<typeof authorize>[2] = {}) => authorize(p, perm, r).allowed;
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * `limit` as asked, within 1…max; the default when it is missing or not a number. Every list here is paged this way
 * and answers `nextCursor` (null on the last page): no list stops at a row count without saying so.
 */
export function pageSize(limit: string | undefined, def: number, max: number): number {
  const n = Math.floor(Number(limit));
  return limit !== undefined && limit !== "" && Number.isFinite(n) && n >= 1 ? Math.min(n, max) : def;
}

export interface EmployeeRow {
  user_id: string;
  code: string;
  display_name: string;
  title: string;
  department_id: string | null;
  manager_id: string | null;
  job_level: string | null;
  hire_date: string | null;
  location: string;
  phone: string;
  active: boolean;
  version: number;
}
