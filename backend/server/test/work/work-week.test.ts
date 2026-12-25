import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import type { EventEnvelope } from "@workaio/contracts";
import { migrate, signInternalToken, PRINCIPAL_HEADER, S3Storage } from "@workaio/service-kit";
import { newId, withTransaction, type Grant, type Principal } from "@workaio/shared";
import { createWorkApp } from "../../src/modules/work/app.js";
import { applySettingsEvent, workspaceWorkWeek } from "../../src/modules/work/settings.js";
import { resetTestDatabase } from "../test-db.js";

/**
 * The company's work week in the work module: the copy it keeps from the employee module's event, and what repeats on
 * "weekdays" (a recurring task's next due date, a meeting series) following it.
 */
const SECRET = "dev-internal-secret-change-me-32bytes!";
const VN = "Asia/Ho_Chi_Minh";
const T = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const minh: Principal = {
  type: "user",
  id: "minh",
  teamIds: [],
  departmentId: null,
  grants: T("task.read", "task.create", "task.edit", "task.assign", "calendar.read", "calendar.edit"),
};

let app: INestApplication;
let base: string;
let pool: pg.Pool;

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: minh, requestId: newId() }, SECRET) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}

const weekChanged = (workWeek: number[], occurredAt: string): EventEnvelope => ({
  eventId: newId(),
  eventType: "employee.settings.work_week_changed.v1",
  version: 1,
  aggregateType: "employee.settings",
  aggregateId: "employee",
  actorId: "user:hr",
  requestId: newId(),
  occurredAt,
  payload: { workWeek },
});
const setWeek = (workWeek: number[], occurredAt = new Date().toISOString()) => withTransaction(pool, (c) => applySettingsEvent(weekChanged(workWeek, occurredAt), c));

const weekdayIn = (at: Date | string) => new Intl.DateTimeFormat("en-US", { timeZone: VN, weekday: "short" }).format(new Date(at));
/** The next day (after tomorrow, so it is in the future everywhere) that is this weekday in Vietnam, at 10:00 there. */
function coming(weekday: string): Date {
  const d = new Date(Date.now() + 86400_000);
  d.setUTCHours(3, 0, 0, 0);
  while (weekdayIn(d) !== weekday) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

/** Finishes a "weekdays" task due on that weekday and answers the weekday its successor is due on. */
async function nextAfter(weekday: string): Promise<string> {
  const t = (await call("POST", "/tasks", { title: `Hằng ngày ${weekday}`, dueAt: coming(weekday).toISOString(), recurrence: "weekdays" })).body;
  expect((await call("PATCH", `/tasks/${t.id}`, { expectedVersion: t.version, status: "done" })).status).toBe(200);
  const detail = (await call("GET", `/tasks/${t.id}`)).body;
  const recurred = detail.activity.find((a: { action: string }) => a.action === "recurred");
  return weekdayIn((await call("GET", `/tasks/${recurred.changes.nextTaskId}`)).body.task.dueAt);
}

async function seriesDays(): Promise<string[]> {
  const start = coming("Thu");
  const until = new Date(start.getTime() + 7 * 86400_000);
  const r = (
    await call("POST", "/calendar/events", {
      title: "Giao ban",
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 1800_000).toISOString(),
      attendeeIds: [],
      recurrence: { rule: "weekdays", until: until.toISOString(), timeZone: VN },
    })
  ).body;
  const range = `from=${encodeURIComponent(start.toISOString())}&to=${encodeURIComponent(new Date(until.getTime() + 86400_000).toISOString())}`;
  const events = (await call("GET", `/calendar/events?${range}`)).body.events as { seriesId: string; startsAt: string }[];
  return events
    .filter((e) => e.seriesId === r.seriesId)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    .map((e) => weekdayIn(e.startsAt));
}

beforeAll(async () => {
  await migrate(
    `postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`,
    fileURLToPath(new URL("../../migrations/work", import.meta.url)),
    "work",
  );
  await resetTestDatabase();
  const storage = new S3Storage({
    endpoint: "http://localhost:8333",
    region: "auto",
    bucket: "workspace-files",
    accessKeyId: "workspace_dev_key",
    secretAccessKey: "workspace_dev_secret",
  });
  pool = new pg.Pool({ connectionString: `postgres://workspace_work:app_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`, max: 5 });
  app = await createWorkApp({ pool, storage, internalSecret: SECRET });
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});
afterAll(async () => {
  await app?.close();
  await pool?.end();
});

describe("the work week in the work module", () => {
  it("is Monday to Friday until the employee module says otherwise", async () => {
    expect(await workspaceWorkWeek(pool)).toEqual([1, 2, 3, 4, 5]);
    expect(await nextAfter("Fri")).toBe("Mon");
    expect(await seriesDays()).toEqual(["Thu", "Fri", "Mon", "Tue", "Wed", "Thu"]);
  });

  it("follows a Sunday–Thursday week: a daily task skips Friday and Saturday, a series meets on Sunday", async () => {
    await setWeek([7, 1, 2, 3, 4]);
    expect(await workspaceWorkWeek(pool)).toEqual([1, 2, 3, 4, 7]);
    expect(await nextAfter("Thu")).toBe("Sun");
    expect(await nextAfter("Sun")).toBe("Mon");
    expect(await seriesDays()).toEqual(["Thu", "Sun", "Mon", "Tue", "Wed", "Thu"]);
  });

  it("follows a six-day week: Saturday is worked, Sunday is not", async () => {
    await setWeek([1, 2, 3, 4, 5, 6]);
    expect(await nextAfter("Fri")).toBe("Sat");
    expect(await nextAfter("Sat")).toBe("Mon");
    expect(await seriesDays()).toEqual(["Thu", "Fri", "Sat", "Mon", "Tue", "Wed", "Thu"]);
  });

  it("an older change arriving late does not replace a newer one", async () => {
    await setWeek([1, 2, 3, 4, 5], "2020-01-01T00:00:00.000Z");
    expect(await workspaceWorkWeek(pool)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
