import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import { migrate, signInternalToken, PRINCIPAL_HEADER, S3Storage, type ServiceClient } from "@workaio/service-kit";
import { newId, type Grant, type Principal } from "@workaio/shared";
import { createWorkApp } from "../../src/modules/work/app.js";
import { resetTestDatabase } from "../test-db.js";

/**
 * Processes (work/processes.ts, AI › Processes): design a recurring job with who does each step, start the new way,
 * and read what it changed from the tasks themselves; a task of the process is handed to its workflow.
 */
const SECRET = "dev-internal-secret-change-me-32bytes!";
const T = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const S = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "SELF" }));
const EMPLOYEE = [...T("project.read", "project.create", "task.read", "task.create", "ai.use"), ...S("task.edit", "task.assign")];
const mk = (id: string, grants: Grant[]): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants });
const minh = mk("minh", [...EMPLOYEE, ...T("task.edit", "task.assign", "ai.agent.manage")]);
const lan = mk("lan", EMPLOYEE);
const huy = mk("huy", EMPLOYEE);
const ai = { request: async () => ({ text: "done" }) } as unknown as ServiceClient;

let app: INestApplication;
let base: string;
let pool: pg.Pool;

async function call(p: Principal, method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: p, requestId: newId() }, SECRET) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}

beforeAll(async () => {
  await migrate(
    `postgres://workspace_owner:owner_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`,
    fileURLToPath(new URL("../../migrations/work", import.meta.url)),
    "work",
  );
  await resetTestDatabase();
  pool = new pg.Pool({ connectionString: `postgres://workspace_work:app_pw@localhost:5432/${process.env.TEST_DATABASE ?? "workaio_test"}`, max: 5 });
  const storage = new S3Storage({
    endpoint: "http://localhost:8333",
    region: "auto",
    bucket: "workspace-files",
    accessKeyId: "workspace_dev_key",
    secretAccessKey: "workspace_dev_secret",
  });
  const people = new Map([minh, lan, huy].map((x) => [x.id, x]));
  app = await createWorkApp({ pool, storage, internalSecret: SECRET, ai, resolvePrincipal: async (id: string) => people.get(id)! });
  await app.listen(0);
  base = (await app.getUrl()).replace("[::1]", "127.0.0.1");
});

afterAll(async () => {
  await app?.close();
  await pool?.end();
});

const DAY = 86_400_000;
/** A finished task of a project, created `age` days ago and done `took` days later (written straight to the table). */
async function finished(projectId: string, title: string, age: number, took: number, extra = "") {
  const t = (await call(lan, "POST", "/tasks", { title, projectId, assigneeId: lan.id })).body;
  const created = new Date(Date.now() - age * DAY);
  const done = new Date(created.getTime() + took * DAY);
  await pool.query(`UPDATE work.tasks SET status = 'done', created_at = $2, completed_at = $3 ${extra} WHERE id = $1`, [t.id, created, done]);
  return t as { id: string; code: string };
}

describe("processes", () => {
  let id: string;
  let projectId: string;
  let wfId: string;

  it("lists the department templates, with the work before and after", async () => {
    const r = await call(lan, "GET", "/processes/templates");
    const support = r.body.templates.find((t: { key: string }) => t.key === "support-reply");
    expect(support.after.some((s: { who: string }) => s.who === "ai")).toBe(true);
  });

  it("creates a process from what the team does now and its redesign", async () => {
    projectId = (await call(lan, "POST", "/projects", { name: `Support ${newId()}` })).body.id;
    wfId = (await call(minh, "POST", "/workflows", { name: `Reply ${newId()}`, runner: "server", steps: [{ title: "Draft", kind: "ai", prompt: "Draft.\n\n{{task}}" }] })).body.id;
    const r = await call(lan, "POST", "/processes", {
      name: "Answer a customer ticket",
      steps: [
        { title: "AI drafts the reply", who: "ai" },
        { title: "Lead approves refunds", who: "approval", personId: minh.id },
      ],
      beforeSteps: [{ title: "Write the reply", who: "person" }],
      workflowId: wfId,
      match: { words: ["ticket"], projectIds: [projectId] },
    });
    expect(r.status).toBe(201);
    id = r.body.id;
    expect(r.body.steps.map((s: { key: string }) => s.key)).toEqual(["ai-drafts-the-reply", "lead-approves-refunds"]);
    expect(r.body.results.verdict).toBe("not_live");
  });

  it("only lets its owner or an AI manager change it", async () => {
    expect((await call(huy, "PUT", `/processes/${id}`, { name: "Mine now" })).status).toBe(403);
    expect((await call(minh, "PUT", `/processes/${id}`, { description: "Tickets from the help desk" })).status).toBe(200);
  });

  it("compares the tasks since the new way started with as long before it", async () => {
    // Before: six tickets that took 6 days, one reopened. After: six that took 2 days.
    for (let i = 0; i < 6; i++) await finished(projectId, `Ticket ${i}: login fails`, 40 + i, 6);
    const reopened = await finished(projectId, "Ticket 9: refund", 45, 6);
    await pool.query(
      `INSERT INTO work.activity (id, entity_type, entity_id, actor, action, changes, at) VALUES ($1, 'task', $2, 'lan', 'updated', $3, now() - interval '38 days')`,
      [newId(), reopened.id, JSON.stringify({ status: { from: "done", to: "in_progress" } })],
    );
    await finished(projectId, "Plan the offsite", 40, 1);
    expect((await call(lan, "POST", `/processes/${id}/live`, { live: true })).status).toBe(201);
    await pool.query(`UPDATE work.processes SET live_at = now() - interval '30 days' WHERE id = $1`, [id]);
    const after: { id: string }[] = [];
    for (let i = 0; i < 6; i++) after.push(await finished(projectId, `Ticket ${10 + i}: export slow`, 20 - i, 2));
    // Reopened by dragging the card back on the board ("moved"), not by editing the status.
    await pool.query(`INSERT INTO work.activity (id, entity_type, entity_id, actor, action, changes, at) VALUES ($1, 'task', $2, 'lan', 'moved', $3, now() - interval '17 days')`, [
      newId(),
      after[0]!.id,
      JSON.stringify({ from: "done", to: "in_progress" }),
    ]);
    // A move between two columns of one status is not a reopen.
    await pool.query(`INSERT INTO work.activity (id, entity_type, entity_id, actor, action, changes, at) VALUES ($1, 'task', $2, 'lan', 'moved', $3, now() - interval '16 days')`, [
      newId(),
      after[1]!.id,
      JSON.stringify({ from: "Done", to: "Shipped", column: "Shipped" }),
    ]);

    const r = (await call(lan, "GET", `/processes/${id}`)).body;
    expect(r.results.days).toBe(30);
    expect(r.results.before).toMatchObject({ done: 7, cycleDays: 6 });
    expect(r.results.before.reopenRate).toBeCloseTo(1 / 7);
    expect(r.results.after).toMatchObject({ done: 6, cycleDays: 2 });
    expect(r.results.after.reopenRate).toBeCloseTo(1 / 6);
    expect(r.results.verdict).toBe("better");
    expect(r.results.people).toEqual([expect.objectContaining({ userId: lan.id, done: 6 })]);
    expect(r.results.recent.every((t: { title: string }) => t.title.startsWith("Ticket"))).toBe(true);
    const list = (await call(huy, "GET", "/processes")).body.processes;
    expect(list.find((x: { id: string }) => x.id === id).results.verdict).toBe("better");
  });

  it("finds the process of a new task and hands the task to its workflow", async () => {
    const t = (await call(lan, "POST", "/tasks", { title: "Ticket 77: cannot pay", projectId, assigneeId: lan.id })).body;
    const found = (await call(lan, "GET", `/tasks/${t.code}/process`)).body.process;
    expect(found).toMatchObject({ id, workflowId: wfId, said: false });
    const applied = (await call(lan, "POST", `/processes/${id}/tasks/${t.code}`)).body;
    expect(applied).toMatchObject({ processId: id, workflowId: wfId });
    expect((await call(lan, "GET", `/tasks/${t.code}/process`)).body.process.said).toBe(true);
    // A task said to be the process counts even when its title does not say so.
    const other = (await call(lan, "POST", "/tasks", { title: "Call Mrs. Ng back", projectId, assigneeId: lan.id })).body;
    expect((await call(lan, "GET", `/tasks/${other.code}/process`)).body.process).toBeNull();
    await call(lan, "POST", `/processes/${id}/tasks/${other.code}`);
    expect((await call(lan, "GET", `/tasks/${other.code}/process`)).body.process.id).toBe(id);
  });

  it("still marks a task when the process's workflow was archived since, without handing it over", async () => {
    expect((await call(minh, "DELETE", `/workflows/${wfId}`)).status).toBeLessThan(300);
    const t = (await call(lan, "POST", "/tasks", { title: "Ticket 88: wrong VAT", projectId, assigneeId: lan.id })).body;
    expect((await call(lan, "GET", `/tasks/${t.code}/process`)).body.process).toMatchObject({ id, workflowId: null });
    const r = await call(lan, "POST", `/processes/${id}/tasks/${t.code}`);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ processId: id, workflowId: null });
  });

  it("archives it and lets go of its tasks", async () => {
    expect((await call(huy, "DELETE", `/processes/${id}`)).status).toBe(403);
    expect((await call(lan, "DELETE", `/processes/${id}`)).status).toBe(204);
    expect((await call(lan, "GET", `/processes/${id}`)).status).toBe(404);
    const left = await pool.query("SELECT count(*)::int AS n FROM work.tasks WHERE process_id = $1", [id]);
    expect(left.rows[0].n).toBe(0);
  });
});
