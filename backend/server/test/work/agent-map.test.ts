import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import pg from "pg";
import { migrate, signInternalToken, PRINCIPAL_HEADER, S3Storage, type ServiceClient } from "@workspace/service-kit";
import { newId, type Grant, type Principal } from "@workspace/shared";
import { createWorkApp } from "../../src/modules/work/app.js";
import { resetTestDatabase } from "../test-db.js";

/**
 * The agent map (work/agent-map.ts, AI › Map): a task's runs with their steps and questions, its subtasks and the tasks
 * it waits on; a workspace map of the tasks agents worked on; and nothing of a task the reader may not open.
 */
const SECRET = "dev-internal-secret-change-me-32bytes!";
const T = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "WORKSPACE" }));
const S = (...ps: string[]): Grant[] => ps.map((permission) => ({ permission, scope: "SELF" }));
const EMPLOYEE = [...T("project.read", "project.create", "task.read", "task.create", "ai.use"), ...S("task.edit", "task.assign")];
const ADMIN = [...EMPLOYEE, ...T("task.edit", "task.assign")];
const mk = (id: string, grants: Grant[]): Principal => ({ type: "user", id, teamIds: [], departmentId: null, grants });
const minh = mk("minh", ADMIN);
const lan = mk("lan", EMPLOYEE);
const huy = mk("huy", EMPLOYEE);

// The company AI: asks once (so the run waits for an answer), then answers.
let script: string[] = [];
const ai = { request: async () => ({ text: script.shift() ?? "done" }) } as unknown as ServiceClient;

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

async function settled(p: Principal, taskId: string) {
  for (let i = 0; i < 100; i++) {
    const run = (await call(p, "GET", `/tasks/${taskId}/runs`)).body.runs[0];
    if (!["queued", "running"].includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("run did not settle");
}

beforeAll(async () => {
  await migrate("postgres://workspace_owner:owner_pw@localhost:5432/workspace_test", fileURLToPath(new URL("../../migrations/work", import.meta.url)), "work");
  await resetTestDatabase();
  pool = new pg.Pool({ connectionString: "postgres://workspace_work:app_pw@localhost:5432/workspace_test", max: 5 });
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

type Node = { kind: string; id: string; [k: string]: unknown };
type Map = { root: string; scope: string; nodes: Node[]; edges: { from: string; to: string; kind: string }[] };

describe("agent map", () => {
  let task: { id: string; code: string };
  let blocker: { id: string; code: string };
  let runId: string;
  let projectId: string;
  let wfId: string;

  it("draws a task with its run, every step, the question round, its subtask and the task it waits on", async () => {
    const wf = (
      await call(minh, "POST", "/workflows", {
        name: `Map ${newId()}`,
        runner: "server",
        steps: [
          { title: "Brief", kind: "ai", prompt: "Write a brief.\n\n{{task}}", ask: true },
          { title: "Sign off", kind: "approval" },
        ],
      })
    ).body;
    wfId = wf.id;
    projectId = (await call(lan, "POST", "/projects", { name: `Launch ${newId()}` })).body.id;
    task = (await call(lan, "POST", "/tasks", { title: "Launch post", projectId, assigneeId: lan.id })).body;
    blocker = (await call(lan, "POST", "/tasks", { title: "Fact sheet", projectId, assigneeId: lan.id })).body;
    const sub = (await call(lan, "POST", "/tasks", { title: "French version", projectId, parentId: task.id, assigneeId: lan.id })).body;
    expect(sub.id).toBeTruthy();
    expect((await call(lan, "POST", `/tasks/${task.id}/dependencies`, { predecessorId: blocker.id })).status).toBeLessThan(300);
    expect((await call(lan, "PUT", `/tasks/${task.id}/workflow`, { workflowId: wf.id })).status).toBe(200);
    script = ['```workspace-ask\n{"questions":[{"text":"Which market first?"}]}\n```'];
    const started = await call(lan, "POST", `/tasks/${task.id}/runs`, {});
    expect(started.status).toBe(201);
    runId = started.body.id;
    const run = await settled(lan, task.id);
    expect(run.status).toBe("waiting_input");

    const m = (await call(lan, "GET", `/agent-map?task=${task.code}`)).body as Map;
    expect(m.scope).toBe("task");
    expect(m.root).toBe(task.id);
    const kinds = (k: string) => m.nodes.filter((n) => n.kind === k);
    expect(kinds("run").map((n) => n.id)).toEqual([runId]);
    expect(kinds("step").map((n) => n.title)).toEqual(["Brief", "Sign off"]);
    expect(kinds("step")[0]).toMatchObject({ state: "waiting", stepKind: "ai" });
    expect(kinds("ask")).toHaveLength(1);
    expect(
      kinds("task")
        .map((n) => n.code)
        .sort(),
    ).toEqual([task.code, blocker.code, sub.code].sort());
    expect(m.edges).toContainEqual({ from: task.id, to: runId, kind: "run" });
    expect(m.edges).toContainEqual({ from: runId, to: `${runId}:0`, kind: "step" });
    expect(m.edges).toContainEqual({ from: `${runId}:0`, to: kinds("ask")[0]!.id, kind: "ask" });
    expect(m.edges).toContainEqual({ from: task.id, to: sub.id, kind: "subtask" });
    expect(m.edges).toContainEqual({ from: blocker.id, to: task.id, kind: "blocks" });
    // Shape and states only: what a step was given or gave back is read when its card is opened.
    expect(JSON.stringify(m)).not.toContain("Write a brief.");
  });

  it("puts the task on the workspace map under its project, with the run but not its steps", async () => {
    const m = (await call(lan, "GET", "/agent-map?days=7")).body as Map;
    expect(m.scope).toBe("workspace");
    expect(m.nodes.find((n) => n.id === task.id)).toMatchObject({ kind: "task", runs: 1, more: true });
    expect(m.edges).toContainEqual({ from: "workspace", to: projectId, kind: "contains" });
    expect(m.edges).toContainEqual({ from: projectId, to: task.id, kind: "contains" });
    expect(m.nodes.some((n) => n.kind === "run" && n.id === runId)).toBe(true);
    expect(m.nodes.some((n) => n.kind === "step")).toBe(false);
  });

  it("shows nothing of a personal task to someone who may not open it", async () => {
    // A personal task (no project): only its owner, assignee and workspace-wide editors may read it.
    const mine = (await call(lan, "POST", "/tasks", { title: "Salary letter", assigneeId: lan.id })).body;
    expect((await call(lan, "PUT", `/tasks/${mine.id}/workflow`, { workflowId: wfId })).status).toBe(200);
    script = ["done"];
    const run = (await call(lan, "POST", `/tasks/${mine.id}/runs`, {})).body;
    await settled(lan, mine.id);
    expect((await call(huy, "GET", `/agent-map?task=${mine.code}`)).status).toBe(404);
    const m = (await call(huy, "GET", "/agent-map?days=7")).body as Map;
    expect(m.nodes.some((n) => n.id === mine.id || n.id === run.id)).toBe(false);
    // The project's task is everyone's to read.
    expect(m.nodes.some((n) => n.id === task.id)).toBe(true);
    const own = (await call(lan, "GET", "/agent-map?days=7")).body as Map;
    expect(own.edges).toContainEqual({ from: "no-project", to: mine.id, kind: "contains" });
  });

  it("rejects a window it does not offer", async () => {
    expect((await call(lan, "GET", "/agent-map?days=5")).status).toBe(400);
  });
});
