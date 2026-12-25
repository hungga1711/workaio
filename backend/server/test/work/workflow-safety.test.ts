import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import { migrate, signInternalToken, PRINCIPAL_HEADER, S3Storage, ServiceCallError, type ServiceClient } from "@workaio/service-kit";
import { newId, type Grant, type Principal } from "@workaio/shared";
import { createWorkApp } from "../../src/modules/work/app.js";
import { resetTestDatabase } from "../test-db.js";

/**
 * A workflow's AI step that the company's data safety net refuses (policy "block", ai/safety-net.ts): nobody is
 * watching a pipeline, so the run stops at that step with the reason and is not tried again on its own, reads as
 * blocked by the rule rather than as an error, and its event names who to tell (home notifies them); a person takes
 * the data out and runs it again from there. The company AI is a fake that refuses, then answers.
 */
const SECRET = "dev-internal-secret-change-me-32bytes!";
const DB = process.env.TEST_DATABASE ?? "workaio_test";
const T = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const lan: Principal = {
  type: "user",
  id: "lan",
  teamIds: [],
  departmentId: null,
  grants: T("project.read", "project.create", "task.read", "task.create", "task.edit", "task.assign", "ai.use"),
};

let refuse = true;
let asked = 0;
const ai = {
  request: async () => {
    asked++;
    if (refuse) throw new ServiceCallError(422, { error: "sensitive_blocked", message: "blocked", kinds: ["card", "keyword"] }, "POST /workflows/step → 422");
    return { text: "The brief." };
  },
} as unknown as ServiceClient;

let app: INestApplication;
let base: string;
let pool: pg.Pool;

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: lan, requestId: newId() }, SECRET) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}

async function settled(taskId: string) {
  for (let i = 0; i < 100; i++) {
    const run = (await call("GET", `/tasks/${taskId}/runs`)).body.runs[0];
    if (!["queued", "running"].includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("run did not settle");
}

beforeAll(async () => {
  await migrate(`postgres://workspace_owner:owner_pw@localhost:5432/${DB}`, fileURLToPath(new URL("../../migrations/work", import.meta.url)), "work");
  await resetTestDatabase();
  pool = new pg.Pool({ connectionString: `postgres://workspace_work:app_pw@localhost:5432/${DB}`, max: 5 });
  const storage = new S3Storage({
    endpoint: "http://localhost:8333",
    region: "auto",
    bucket: "workspace-files",
    accessKeyId: "workspace_dev_key",
    secretAccessKey: "workspace_dev_secret",
  });
  app = await createWorkApp({ pool, storage, internalSecret: SECRET, ai, resolvePrincipal: async () => lan });
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

describe("a workflow step the safety net refuses", () => {
  it("stops the run at that step with the reason, without retrying, and goes on when a person runs it again", async () => {
    // The step may retry twice on an ordinary failure: a refusal must not use them.
    const wf = (
      await call("POST", "/workflows", { name: `WF ${newId()}`, runner: "server", steps: [{ title: "Brief", kind: "ai", prompt: "Write a brief.\n\n{{task}}", retries: 2 }] })
    ).body;
    const task = (await call("POST", "/tasks", { title: "Refund card 4111 1111 1111 1111", assigneeId: lan.id })).body;
    expect((await call("PUT", `/tasks/${task.id}/workflow`, { workflowId: wf.id })).status).toBe(200);
    expect((await call("POST", `/tasks/${task.id}/runs`)).status).toBe(201);
    const run = await settled(task.id);
    expect(run.status).toBe("failed");
    expect(run.steps[0].state).toBe("failed");
    expect(run.error).toMatch(/safety net blocked this step/);
    expect(run.error).toMatch(/card, keyword/);
    expect(asked).toBe(1);
    expect(run.canRetry).toBe(true);
    // Not a generic failure: the run says a rule stopped it, which one, at which step and what it found.
    expect(run.blocked).toEqual({ by: "safety", kinds: ["card", "keyword"], step: "Brief" });
    expect(run.steps[0].blocked).toEqual({ by: "safety", kinds: ["card", "keyword"] });
    // The event home reads: who started the run and the assignee are to be told (here the same person).
    const ev = (
      await pool.query<{ payload: { payload: Record<string, unknown> } }>("SELECT payload FROM outbox WHERE type = 'work.run.finished.v1' AND aggregateid = $1", [run.id])
    ).rows;
    expect(ev).toHaveLength(1);
    expect(ev[0]!.payload.payload).toMatchObject({ status: "failed", blocked: { by: "safety", step: "Brief", kinds: ["card", "keyword"] }, recipientIds: ["lan"] });

    // The person took the data out: the same run goes on from the step that stopped.
    refuse = false;
    expect((await call("POST", `/runs/${run.id}/retry`)).status).toBeLessThan(300);
    const again = await settled(task.id);
    expect(again.status).toBe("done");
    expect(again.blocked).toBeNull();
    expect(again.steps[0].blocked).toBeUndefined();
    expect(asked).toBe(2);
  });

  it("a step that fails for any other reason is an ordinary failure: the same people are named, with the step and no rule", async () => {
    refuse = false;
    const broken = { request: async () => Promise.reject(new ServiceCallError(500, { error: "boom" }, "POST /workflows/step → 500")) } as unknown as ServiceClient;
    const original = ai.request;
    ai.request = broken.request;
    try {
      const wf = (await call("POST", "/workflows", { name: `WF ${newId()}`, runner: "server", steps: [{ title: "Brief", kind: "ai", prompt: "Write a brief." }] })).body;
      const task = (await call("POST", "/tasks", { title: "Plain task", assigneeId: lan.id })).body;
      await call("PUT", `/tasks/${task.id}/workflow`, { workflowId: wf.id });
      await call("POST", `/tasks/${task.id}/runs`);
      const run = await settled(task.id);
      expect(run.status).toBe("failed");
      expect(run.blocked).toBeNull();
      const ev = (
        await pool.query<{ payload: { payload: Record<string, unknown> } }>("SELECT payload FROM outbox WHERE type = 'work.run.finished.v1' AND aggregateid = $1", [run.id])
      ).rows;
      expect(ev[0]!.payload.payload.blocked).toBeUndefined();
      expect(ev[0]!.payload.payload).toMatchObject({ step: "Brief" });
      expect(ev[0]!.payload.payload.recipientIds).toContain(lan.id);
    } finally {
      ai.request = original;
    }
  });
});
