import type { PoolClient } from "pg";
import { checkEvent, eventEnvelopeSchema, type EventEnvelope, type EventPayloadInput, type EventType } from "@workaio/contracts";
import { cleanOrigin, currentRequestId, maybeRequestContext } from "./context.js";

/**
 * Producers pass the business fields; correlation fields default to the current request. The type
 * must be registered in @workaio/contracts, and the payload is typed by it.
 */
export type OutboxEvent<T extends EventType = EventType> = Omit<EventEnvelope, "requestId" | "eventType" | "payload"> &
  Partial<Pick<EventEnvelope, "requestId">> & { eventType: T; payload: EventPayloadInput<T> };

export class MissingRequestIdError extends Error {
  constructor() {
    super("appendToOutbox: no request id in context; run inside runWithContext/runWithRequestId");
    this.name = "MissingRequestIdError";
  }
}

/**
 * Writes an event in the caller's transaction: it exists exactly when the change commits, and a
 * rollback emits nothing. The module's outbox relay (service-kit startEvents) delivers committed rows
 * to the consumer groups reading `workspace.<aggregateType>`; the row stays EVENT_RETENTION_DAYS as the
 * copy events are replayed from.
 */
export async function appendToOutbox<T extends EventType>(client: PoolClient, event: OutboxEvent<T>): Promise<void> {
  const e = sealed(event);
  await client.query(
    `INSERT INTO outbox (id, aggregatetype, aggregateid, type, payload)
     VALUES ($1, $2, $3, $4, $5)`,
    [e.eventId, e.aggregateType, e.aggregateId, e.eventType, JSON.stringify(e)],
  );
}

/**
 * The same as appendToOutbox for many events of one transaction (an import of a thousand tasks), written in a few
 * statements instead of one each. Every event is checked like a single one; the rows keep the order given.
 */
export async function appendManyToOutbox<T extends EventType>(client: PoolClient, events: readonly OutboxEvent<T>[]): Promise<void> {
  const sealedEvents = events.map(sealed);
  for (let i = 0; i < sealedEvents.length; i += OUTBOX_BATCH) {
    const part = sealedEvents.slice(i, i + OUTBOX_BATCH);
    await client.query(
      `INSERT INTO outbox (id, aggregatetype, aggregateid, type, payload)
       SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::jsonb[])`,
      [part.map((e) => e.eventId), part.map((e) => e.aggregateType), part.map((e) => e.aggregateId), part.map((e) => e.eventType), part.map((e) => JSON.stringify(e))],
    );
  }
}

/** Rows per statement: large enough that a thousand events are a handful of round trips, small enough to keep one statement's text modest. */
const OUTBOX_BATCH = 250;

function sealed<T extends EventType>(event: OutboxEvent<T>): EventEnvelope {
  // Every event carries the id of the request that caused it, so consumers log under the same id.
  const requestId = event.requestId ?? currentRequestId();
  if (!requestId) throw new MissingRequestIdError();
  // A bad event fails the request that produced it, never a consumer downstream.
  const payload = checkEvent(event);
  // The caller's address, browser and credential kind travel with the event for the audit trail (ADR 0025).
  const origin = cleanOrigin(event.origin ?? maybeRequestContext()?.origin);
  return eventEnvelopeSchema.parse({ ...event, payload, requestId, ...(origin ? { origin } : {}) });
}
