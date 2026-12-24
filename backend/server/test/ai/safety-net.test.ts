import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { PRINCIPAL_HEADER, ServiceCallError, signInternalToken } from "@workaio/service-kit";
import { newId, type Principal } from "@workaio/shared";
import { createAiApp, depsFromEnv } from "../../src/modules/ai/app.js";
import type { ModelProvider, ModelRequest, ModelResponse, ModelStream } from "../../src/modules/ai/providers.js";
import { imageText } from "../../src/modules/ai/image-text.js";
import { safetyNet } from "../../src/modules/ai/safety-net.js";

const SECRET = "dev-internal-secret-change-me-32bytes!";

/**
 * The data safety net on every way to the company's AI (ai/safety-net.ts, called by meteredGenerate): for each
 * feature and each policy mode, what the model is sent, what the person is answered and what is recorded. The work,
 * employee and chat modules are fakes; the model records every request it is given.
 *
 *   the ask (what the person typed)        warn: sent as written, counted · redact: masked · block: refused, no model call
 *   the context (task, thread, tool result) warn: sent, not counted       · redact: masked · block: masked (never refused)
 */

class RecordingModel implements ModelProvider {
  readonly name = "scripted";
  requests: ModelRequest[] = [];
  script: (req: ModelRequest, n: number) => Partial<ModelResponse> = () => ({ text: "ok" });
  async generate(req: ModelRequest): Promise<ModelResponse> {
    // The one-line conversation summary runs in the background after an Ask turn: not part of any case here.
    if (req.system.startsWith("Summarise what an employee")) return { text: "{}", toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, model: "scripted" };
    this.requests.push(req);
    const r = this.script(req, this.requests.length - 1);
    // A caller that wants the answer live gets it a few characters at a time, as a real backend writes it.
    if (req.stream && r.text) for (let i = 0; i < r.text.length; i += 5) req.stream.text(r.text.slice(i, i + 5));
    return { text: r.text ?? "", toolCalls: r.toolCalls ?? [], usage: { inputTokens: 10, outputTokens: 5 }, model: "scripted" };
  }
  sent() {
    return JSON.stringify(this.requests);
  }
}
const model = new RecordingModel();

/** What a person types: a card number (Luhn-valid). */
const CARD = "4111 1111 1111 1111";
/** What the workspace already holds: a citizen ID in the task, a secret in the thread, a keyword on the board. */
const CCCD = "012345678901";
const TOKEN = "sk-live-AbCdEf0123456789AbCdEf0123456789";

const TASK = "01SAFETYNET000000000000000";
const DOC = "01SAFETYDOC000000000000000";
const THREAD = "01SAFETYTHREAD000000000000";
const CHANNEL = "01SAFETYCHANNEL00000000000";
const detail = {
  task: {
    id: TASK,
    code: "OPS-7",
    title: "Refund the customer",
    description: `The customer's CCCD ${CCCD} is on the contract.`,
    status: "in_progress",
    priority: "high",
    dueAt: null,
    assigneeId: "lan",
    ownerId: "lan",
    version: 1,
    projectId: null,
  },
  comments: [],
  subtasks: [],
  activity: [],
  files: [],
  dependencies: { waitingOn: [], blocking: [] },
};
const related = { keywords: [], project: null, goals: [], parent: null, docs: [], similar: [], messages: [], partial: false };

const posted: string[] = [];
const fake = (handler: (method: string, path: string, body: unknown) => unknown) => ({
  async request<R>(method: string, path: string, body?: unknown): Promise<R> {
    const r = handler(method, path, body);
    if (r === undefined) throw new ServiceCallError(404, { error: "not found" }, `${method} ${path} → 404`);
    return r as R;
  },
});
const work = fake((method, path, body) => {
  if (method === "POST" && path.endsWith("/agent-comments")) {
    posted.push((body as { body: string }).body);
    return { id: "c1" };
  }
  if (/^\/tasks\/(OPS-7|01SAFETYNET000000000000000)$/.test(path)) return detail;
  if (path === `/tasks/${TASK}/related`) return related;
  if (path.startsWith(`/docs/${DOC}`)) return { document: { title: "Contract notes", version: 1 }, content: `Signed by the holder of CCCD ${CCCD}.` };
  if (path.startsWith("/internal/whiteboards/")) return { id: "wb1", code: "WB-1", title: "Launch", stickies: [{ elementId: "n1", text: `CCCD ${CCCD}`, x: 0, y: 0 }], labels: [] };
  if (path === "/workflows") return { workflows: [] };
  if (path.startsWith("/projects")) return { projects: [] };
  return undefined;
});
const employee = fake((_m, path) =>
  path.startsWith("/employees?all") ? { employees: [{ userId: "lan", displayName: "Lan" }] } : path === "/me/reports" ? { reports: [] } : { departmentId: null },
);
const chat = fake((_m, path) => {
  if (path === `/messages/${THREAD}/thread`) return { root: { id: THREAD, authorId: "minh", body: `The key is ${TOKEN}`, channelId: CHANNEL }, replies: [] };
  if (path.startsWith(`/channels/${CHANNEL}/messages`)) return { messages: [{ id: "m1", authorId: "minh", body: `Deploy key: ${TOKEN}`, deletedAt: null }] };
  if (path === "/channels") return { channels: [{ id: CHANNEL, name: "ops", kind: "public", unread: 2, mentions: 0, lastReadSeq: 0 }] };
  return { hits: [] };
});

let ai: INestApplication;
let aiUrl = "";
let pool: import("pg").Pool;
const lan: Principal = {
  type: "user",
  id: "lan",
  teamIds: [],
  departmentId: "dep-ops",
  grants: ["ai.use", "task.read", "task.create", "document.read", "message.read"].map((permission) => ({ permission, scope: "WORKSPACE" as const })),
};

async function call(method: string, path: string, b?: unknown) {
  const res = await fetch(`${aiUrl}${path}`, {
    method,
    headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: lan, requestId: newId() }, SECRET) },
    ...(b === undefined ? {} : { body: JSON.stringify(b) }),
  });
  const t = await res.text();
  let body: Record<string, unknown> | null = null;
  try {
    body = t ? JSON.parse(t) : null;
  } catch {
    // A streamed answer is not JSON; no case here reads one.
  }
  return { status: res.status, body: body as { error?: string; kinds?: string[]; safety?: { action: string; kinds: string[] } } | null };
}

const setMode = async (mode: "warn" | "redact" | "block") => {
  await pool.query("DELETE FROM ai_policy");
  await pool.query("INSERT INTO ai_policy (sensitive_mode) VALUES ($1)", [mode]);
};
const events = async () =>
  (
    await pool.query<{ origin: string; action: string; kinds: string[]; source: string }>(
      "SELECT origin, action, kinds, source FROM ai_safety_events WHERE user_id = 'lan' ORDER BY at",
    )
  ).rows;

beforeAll(async () => {
  const { deps } = depsFromEnv(model);
  pool = deps.pool;
  // No platform module: AI Insights counts as switched on (the fixture default).
  delete deps.platform;
  deps.services = { work, employee, chat } as unknown as typeof deps.services;
  ai = await createAiApp(deps, SECRET);
  await ai.listen(0);
  aiUrl = (await ai.getUrl()).replace("[::1]", "127.0.0.1");
});

afterAll(async () => {
  await pool.query("DELETE FROM ai_policy");
  await ai?.close();
});

beforeEach(async () => {
  model.requests = [];
  model.script = () => ({ text: "ok" });
  posted.length = 0;
  await pool.query("DELETE FROM ai_safety_events");
  await pool.query("DELETE FROM ai_keywords");
});

/** Features where the person types something for the AI: the card number is in what they typed. */
const ASKS: { name: string; origin: string; json: string; send: () => Promise<Awaited<ReturnType<typeof call>>> }[] = [
  { name: "AI › Ask", origin: "ask", json: "ok", send: () => call("POST", "/assistant/messages", { content: `Refund card ${CARD} today` }) },
  { name: "@AI in a channel", origin: "mention", json: "ok", send: () => call("POST", "/mention", { surface: "channel", channelId: CHANNEL, content: `@AI refund card ${CARD}` }) },
  {
    name: "@AI in a task's comments",
    origin: "mention",
    json: "ok",
    send: () => call("POST", "/mention", { surface: "task", taskId: "OPS-7", content: `@AI refund card ${CARD}` }),
  },
  { name: "the question box (/ask)", origin: "ask", json: "ok", send: () => call("POST", "/ask", { question: `Refund card ${CARD} today` }) },
  { name: "AI chat on a task", origin: "task_chat", json: "ok", send: () => call("POST", "/tasks/OPS-7/chat", { content: `Is card ${CARD} the right one?` }) },
  {
    name: "AI writing a task (custom instruction)",
    origin: "task_write",
    json: `{"title":"Refund","description":"Refund the customer."}`,
    send: () => call("POST", "/tasks/write", { mode: "custom", title: "Refund", description: "Refund the customer.", instruction: `Mention card ${CARD}` }),
  },
  {
    name: "AI drafting a task from a sentence",
    origin: "task_write",
    json: `{"title":"Refund","description":"x","workflowId":null,"projectId":null,"assignee":null,"dueAt":null}`,
    send: () => call("POST", "/tasks/propose", { text: `Refund card ${CARD} by Friday` }),
  },
  {
    name: "AI changing a task",
    origin: "task_assist",
    json: `{"patch":{},"explanation":"nothing"}`,
    send: () => call("POST", "/tasks/OPS-7/assist", { action: "update", instruction: `Note card ${CARD}` }),
  },
  {
    name: "a question about a document",
    origin: "doc",
    json: `{"answer":"no","quotes":[]}`,
    send: () => call("POST", `/docs/${DOC}/assist`, { action: "ask", question: `Is card ${CARD} in it?` }),
  },
  {
    name: "ideas on a whiteboard",
    origin: "whiteboard",
    json: `{"ideas":["a"]}`,
    send: () => call("POST", "/whiteboard/ideas", { whiteboardId: "wb1", prompt: `Ideas for card ${CARD}` }),
  },
  {
    name: "a workflow step (nobody waiting)",
    origin: "workflow",
    json: "The refund is prepared.",
    send: () => call("POST", "/workflows/step", { prompt: `Prepare the refund to card ${CARD}.`, taskId: TASK, tools: false }),
  },
];

/** Features that only read what the workspace holds: nothing typed, the data is in the task, thread or page. */
const READS: { name: string; origin: string; json: string; secret: string; send: () => Promise<Awaited<ReturnType<typeof call>>> }[] = [
  { name: "translate a message", origin: "translate", json: "bản dịch", secret: TOKEN, send: () => call("POST", "/translate", { text: `The key is ${TOKEN}`, to: "vi" }) },
  {
    name: "summarise a thread",
    origin: "summary",
    json: `{"summary":"s","actions":[],"decisions":[]}`,
    secret: TOKEN,
    send: () => call("POST", `/threads/${THREAD}/summarize`),
  },
  {
    name: "meeting minutes",
    origin: "meeting",
    json: `{"summary":"s","actions":[],"decisions":[]}`,
    secret: CCCD,
    send: () => call("POST", "/extract", { kind: "meeting", title: "Weekly", text: `We checked CCCD ${CCCD} of the customer.` }),
  },
  { name: "summarise a task", origin: "task_assist", json: `{"summary":"s"}`, secret: CCCD, send: () => call("POST", "/tasks/OPS-7/assist", { action: "summarize" }) },
  { name: "summarise a document", origin: "doc", json: `{"summary":"s","keyPoints":[]}`, secret: CCCD, send: () => call("POST", `/docs/${DOC}/assist`, { action: "summarize" }) },
  { name: "summarise a whiteboard", origin: "whiteboard", json: `{"summary":"s"}`, secret: CCCD, send: () => call("POST", "/whiteboard/summarize", { whiteboardId: "wb1" }) },
  { name: "a prompt for a task", origin: "adoption", json: `{"prompt":"p"}`, secret: CCCD, send: () => call("POST", "/adoption/prompt", { taskId: "OPS-7" }) },
];

const ok = (status: number) => status === 200 || status === 201;

describe.each(ASKS)("the safety net on $name", ({ origin, json, send }) => {
  beforeEach(() => {
    model.script = () => ({ text: json });
  });

  it("warn: sends it as written, tells the person and counts one warning", async () => {
    await setMode("warn");
    const r = await send();
    expect(ok(r.status), JSON.stringify(r.body)).toBe(true);
    expect(model.sent()).toContain(CARD);
    expect(await events()).toEqual([{ origin, action: "warn", kinds: ["card"], source: "company" }]);
    // A workflow step answers the work module, not a person: no notice to show.
    if (origin !== "workflow") expect(r.body?.safety).toEqual({ action: "warn", kinds: ["card"] });
  });

  it("redact: the model never sees the number, the person is told what was hidden", async () => {
    await setMode("redact");
    const r = await send();
    expect(ok(r.status), JSON.stringify(r.body)).toBe(true);
    expect(model.requests.length).toBeGreaterThan(0);
    expect(model.sent()).not.toContain(CARD);
    expect(model.sent()).toContain("[CARD]");
    const ev = await events();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ origin, action: "redact", source: "company" });
    expect(ev[0]!.kinds).toContain("card");
    if (origin !== "workflow") expect(r.body?.safety?.action).toBe("redact");
  });

  it("block: refuses with the reason, calls no model and counts one refusal", async () => {
    await setMode("block");
    const r = await send();
    expect(r.status, JSON.stringify(r.body)).toBe(422);
    expect(r.body?.error).toBe("sensitive_blocked");
    expect(r.body?.kinds).toEqual(["card"]);
    expect(model.requests).toHaveLength(0);
    expect(await events()).toEqual([{ origin, action: "block", kinds: ["card"], source: "company" }]);
    expect(posted).toHaveLength(0);
  });
});

describe.each(READS)("the safety net on $name", ({ origin, json, secret, send }) => {
  beforeEach(() => {
    model.script = () => ({ text: json });
  });

  it("warn: the workspace's own content goes as it is and nothing is counted against the person", async () => {
    await setMode("warn");
    const r = await send();
    expect(ok(r.status), JSON.stringify(r.body)).toBe(true);
    expect(model.sent()).toContain(secret);
    expect(await events()).toEqual([]);
    expect(r.body?.safety).toBeUndefined();
  });

  it.each(["redact", "block"] as const)("%s: the content is masked before the model reads it, never refused", async (mode) => {
    await setMode(mode);
    const r = await send();
    expect(ok(r.status), JSON.stringify(r.body)).toBe(true);
    expect(model.requests.length).toBeGreaterThan(0);
    expect(model.sent()).not.toContain(secret);
    const ev = await events();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ origin, action: "redact", source: "company" });
    expect(r.body?.safety?.action).toBe("redact");
  });
});

describe("the safety net, whatever the feature", () => {
  it("masks what a tool read before the next model turn, and counts one event for the whole answer", async () => {
    await setMode("block");
    // The question is clean; the task the model opens holds a citizen ID.
    model.script = (_req, n) => (n === 0 ? { toolCalls: [{ id: "t1", name: "get_task", input: { task: "OPS-7" } }] } : { text: "It is about a refund." });
    const r = await call("POST", "/tasks/OPS-7/chat", { content: "What is this task about?" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(model.requests.length).toBeGreaterThanOrEqual(2);
    expect(model.sent()).not.toContain(CCCD);
    expect(model.sent()).toContain("[CCCD]");
    const ev = await events();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ origin: "task_chat", action: "redact" });
    expect(r.body?.safety?.action).toBe("redact");
  });

  it("treats the company's own keywords like any other sensitive data", async () => {
    await pool.query("INSERT INTO ai_keywords (id, term, label, created_by) VALUES ($1, 'Project Atlas', '', 'lan')", [newId()]);
    await setMode("block");
    const blocked = await call("POST", "/tasks/OPS-7/chat", { content: "Who else works on Project Atlas?" });
    expect(blocked.status).toBe(422);
    expect(blocked.body?.kinds).toEqual(["keyword"]);
    await setMode("redact");
    const r = await call("POST", "/tasks/OPS-7/chat", { content: "Who else works on Project Atlas?" });
    expect(r.status).toBe(200);
    expect(model.sent()).not.toContain("Project Atlas");
    expect(model.sent()).toContain("[KEYWORD]");
  });

  it("keeps the masked question, not the original, in the task chat's history", async () => {
    await setMode("redact");
    const r = await call("POST", "/tasks/OPS-7/chat", { content: `Is card ${CARD} the right one?` });
    expect(r.status).toBe(200);
    const stored = (await pool.query<{ content: string }>("SELECT content FROM ai_task_chat_messages WHERE role = 'user' ORDER BY at DESC LIMIT 1")).rows[0]!.content;
    expect(stored).toBe("Is card [CARD] the right one?");
  });

  it("never refuses the Home brief (nobody asked for it): what it reads is masked", async () => {
    await setMode("block");
    model.script = (req) => ({ text: req.system.includes("recommendation") ? `{"recommendation":"Start with the refund."}` : `{"summary":"s","actions":[],"decisions":[]}` });
    const r = await call("POST", "/internal/brief", { needsYou: [{ title: `Refund card ${CARD}` }], today: [], locale: "en" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(model.requests.length).toBeGreaterThanOrEqual(2);
    expect(model.sent()).not.toContain(CARD);
    expect(model.sent()).not.toContain(TOKEN);
    expect((await events()).every((e) => e.origin === "brief" && e.action === "redact")).toBe(true);
  });

  it("does not post an @AI answer on the task when the question was refused", async () => {
    await setMode("block");
    const r = await call("POST", "/mention", { surface: "task", taskId: "OPS-7", content: `@AI note card ${CARD}` });
    expect(r.status).toBe(422);
    expect(posted).toEqual([]);
  });

  it("lets clean text through untouched in every mode", async () => {
    for (const mode of ["warn", "redact", "block"] as const) {
      await setMode(mode);
      model.requests = [];
      const r = await call("POST", "/translate", { text: "See you at 9 tomorrow.", to: "vi" });
      expect(r.status).toBe(201);
      expect(model.requests[0]!.messages[0]!.content).toContain("See you at 9 tomorrow.");
      expect(r.body?.safety).toBeUndefined();
    }
    expect(await events()).toEqual([]);
  });

  it("shows each event's origin in the person's own AI data and to their admin", async () => {
    await setMode("redact");
    await call("POST", "/tasks/OPS-7/chat", { content: `Is card ${CARD} the right one?` });
    await call("POST", "/translate", { text: `The key is ${TOKEN}`, to: "vi" });
    const mine = await fetch(`${aiUrl}/oversight/me`, {
      headers: { [PRINCIPAL_HEADER]: await signInternalToken({ principal: lan, requestId: newId() }, SECRET) },
    }).then((x) => x.json() as Promise<{ insights: { sensitive: { where: { origin: string; count: number }[] } } }>);
    expect(mine.insights.sensitive.where.map((w) => w.origin).sort()).toEqual(["task_chat", "translate"]);
    const admin: Principal = { ...lan, id: "boss", grants: [...lan.grants, { permission: "ai.policy.manage", scope: "WORKSPACE" }] };
    const team = await fetch(`${aiUrl}/oversight/safety?days=30`, {
      headers: { [PRINCIPAL_HEADER]: await signInternalToken({ principal: admin, requestId: newId() }, SECRET) },
    }).then((x) => x.json() as Promise<{ origins: { origin: string; redact: number }[]; total: { redact: number } }>);
    expect(team.origins.map((o) => o.origin).sort()).toEqual(["task_chat", "translate"]);
    expect(team.total.redact).toBeGreaterThanOrEqual(2);
  });
});

/** A PNG with nothing in it but its header and, when given, a text chunk (a caption, as a scanner or an editor writes one). */
function png(caption?: string): string {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]);
  };
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.from("00000001000000010802000000", "hex")),
    ...(caption ? [chunk("tEXt", Buffer.from(`Description\u0000${caption}`, "latin1"))] : []),
    chunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
}
const ask = (name: string, data: string, content = "What does this picture show?") =>
  call("POST", "/assistant/messages", { content, attachments: [{ name, contentType: "image/png", data }] });
const imagesSent = () => model.requests.flatMap((r) => r.messages.flatMap((m) => m.images ?? []));

describe("the safety net on images attached to a question", () => {
  it("reads the text an image file carries: PNG captions, a JPEG's comment and XMP", () => {
    expect(imageText(Buffer.from(png(`Card ${CARD}`), "base64"), "image/png")).toContain(CARD);
    const seg = (marker: number, body: Buffer) => {
      const head = Buffer.alloc(4);
      head.writeUInt16BE(0xff00 | marker);
      head.writeUInt16BE(body.length + 2, 2);
      return Buffer.concat([head, body]);
    };
    const jpeg = Buffer.concat([
      Buffer.from("ffd8", "hex"),
      seg(0xfe, Buffer.from(`scan of CCCD ${CCCD}`)),
      seg(0xe1, Buffer.from(`http://ns.adobe.com/xap/1.0/\u0000<x:xmpmeta><dc:title>Contract</dc:title><rdf:li dc:creator="lan@example.com"/></x:xmpmeta>`)),
      Buffer.from("ffda0002", "hex"),
      // Picture data after the scan marker is never read as text.
      Buffer.from(`not metadata ${TOKEN}`),
    ]);
    const text = imageText(jpeg, "image/jpeg");
    expect(text).toContain(CCCD);
    expect(text).toContain("Contract");
    expect(text).toContain("lan@example.com");
    expect(text).not.toContain(TOKEN);
    // A file cut short, or not an image at all, reads as nothing rather than failing the question.
    expect(imageText(Buffer.from("89504e470d0a1a0a0000ffff", "hex"), "image/png")).toBe("");
    expect(imageText(Buffer.from("hello"), "image/webp")).toBe("");
  });

  it("warn: a find in the image's name or details is counted and told, the image goes", async () => {
    await pool.query("INSERT INTO ai_keywords (id, term, label, created_by) VALUES ($1, 'Project Atlas', '', 'lan')", [newId()]);
    await setMode("warn");
    const r = await ask("Project Atlas contract.png", png());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(imagesSent().length).toBeGreaterThan(0);
    expect(await events()).toEqual([{ origin: "ask", action: "warn", kinds: ["keyword"], source: "company" }]);
    expect(r.body?.safety).toEqual({ action: "warn", kinds: ["keyword"] });
    // A clean image under "warn" is nothing to tell: everything goes as it is under that mode.
    await pool.query("DELETE FROM ai_safety_events");
    const clean = await ask("photo.png", png());
    expect(clean.body?.safety).toBeUndefined();
    expect(await events()).toEqual([]);
  });

  it("redact: an image whose details carry sensitive data is withheld, and the model is told one was", async () => {
    await setMode("redact");
    const r = await ask("scan.png", png(`Customer card ${CARD}`));
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(imagesSent()).toEqual([]);
    expect(model.sent()).toContain("withheld by the company's data safety rules");
    expect(await events()).toEqual([{ origin: "ask", action: "redact", kinds: ["card"], source: "company" }]);
    expect(r.body?.safety).toEqual({ action: "redact", kinds: ["card"], imagesWithheld: 1 });
  });

  it("redact and block: a clean image goes unread, which the person is told and the record shows", async () => {
    for (const mode of ["redact", "block"] as const) {
      await setMode(mode);
      model.requests = [];
      await pool.query("DELETE FROM ai_safety_events");
      const r = await ask("photo.png", png("A sunny day"));
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(imagesSent().length).toBeGreaterThan(0);
      // The file's name is for the check only: no backend is handed it.
      expect(await events()).toEqual([{ origin: "ask", action: "warn", kinds: ["image"], source: "company" }]);
      expect(r.body?.safety).toEqual({ action: "redact", kinds: [], imagesUnread: 1 });
    }
  });

  it("block: an image whose name or details carry sensitive data is refused like the question itself", async () => {
    await setMode("block");
    const r = await ask("scan.png", png(`CCCD ${CCCD}`));
    expect(r.status).toBe(422);
    expect(r.body).toMatchObject({ error: "sensitive_blocked", kinds: ["personal_id"] });
    expect(model.requests).toEqual([]);
    expect(await events()).toEqual([{ origin: "ask", action: "block", kinds: ["personal_id"], source: "company" }]);
  });

  it("with nobody waiting, an image that cannot be read does not go under redact or block", async () => {
    for (const mode of ["redact", "block"] as const) {
      await setMode(mode);
      await pool.query("DELETE FROM ai_safety_events");
      const net = safetyNet("workflow", "unattended");
      const out = await net.screenRequest({ pool }, lan, {
        system: "You run a step.",
        messages: [{ role: "user" as const, content: "Describe the attached chart.", images: [{ mediaType: "image/png", data: png(), name: "chart.png" }] }],
      });
      expect(out.messages[0]!.images).toBeUndefined();
      expect(out.messages[0]!.content).toContain("withheld");
      expect(await events()).toEqual([{ origin: "workflow", action: "redact", kinds: ["image"], source: "company" }]);
    }
    // Under "warn" nothing is held back anywhere.
    await setMode("warn");
    const out = await safetyNet("workflow", "unattended").screenRequest({ pool }, lan, {
      system: "",
      messages: [{ role: "user" as const, content: "Describe it.", images: [{ mediaType: "image/png", data: png() }] }],
    });
    expect(out.messages[0]!.images).toHaveLength(1);
  });
});

describe("the safety net on what the model answers", () => {
  const stored = async () => (await pool.query<{ content: string }>("SELECT content FROM ai_messages WHERE role = 'assistant' ORDER BY at DESC LIMIT 1")).rows[0]?.content ?? "";

  it("redact and block: the answer is masked before it is stored or shown, and counted as a redaction", async () => {
    for (const mode of ["redact", "block"] as const) {
      await setMode(mode);
      await pool.query("DELETE FROM ai_safety_events");
      model.script = () => ({ text: `The card on file is ${CARD}.` });
      const r = await call("POST", "/assistant/messages", { content: "Which card is on file?" });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      const answer = (r.body as unknown as { answer: string }).answer;
      expect(answer).toBe("The card on file is [CARD].");
      expect(await stored()).toBe("The card on file is [CARD].");
      expect(await events()).toEqual([{ origin: "ask", action: "redact", kinds: ["card"], source: "company" }]);
      expect(r.body?.safety).toEqual({ action: "redact", kinds: [], answer: ["card"] });
    }
  });

  it("warn: the answer stays as written, the person is told, nothing is recorded", async () => {
    await setMode("warn");
    model.script = () => ({ text: `The card on file is ${CARD}.` });
    const r = await call("POST", "/assistant/messages", { content: "Which card is on file?" });
    expect(r.status).toBe(201);
    expect((r.body as unknown as { answer: string }).answer).toContain(CARD);
    expect(r.body?.safety).toEqual({ action: "warn", kinds: [], answer: ["card"] });
    expect(await events()).toEqual([]);
  });

  it("masks the arguments of a tool call before the tool runs", async () => {
    await setMode("redact");
    const net = safetyNet("task_chat");
    const res = await net.screenResponse({ pool }, lan, {
      text: "",
      toolCalls: [{ id: "t1", name: "create_task", input: { title: "Refund", notes: [`card ${CARD}`], due: "2026-12-31", count: 2 } }],
    });
    expect(res.toolCalls[0]!.input).toEqual({ title: "Refund", notes: ["card [CARD]"], due: "2026-12-31", count: 2 });
    expect(net.notice()).toEqual({ action: "redact", kinds: [], answer: ["card"] });
    // Under "warn" a tool call goes as the model wrote it.
    await setMode("warn");
    const call = { id: "t1", name: "create_task", input: { title: `card ${CARD}` } };
    expect((await safetyNet("task_chat").screenResponse({ pool }, lan, { text: "", toolCalls: [call] })).toolCalls[0]).toBe(call);
  });

  it("a workflow step's result is masked too (nobody reads it before the next step does)", async () => {
    await setMode("block");
    model.script = () => ({ text: `Refund to ${CARD} prepared.` });
    const r = await call("POST", "/workflows/step", { prompt: "Prepare the refund.", taskId: TASK, tools: false });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((r.body as unknown as { text: string }).text).toBe("Refund to [CARD] prepared.");
  });

  /** A streamed answer as the browser reads it: what was on screen at every moment, and the final answer. */
  const streamed = async (content: string) => {
    const res = await fetch(`${aiUrl}/assistant/messages/stream`, {
      method: "POST",
      headers: { "content-type": "application/json", [PRINCIPAL_HEADER]: await signInternalToken({ principal: lan, requestId: newId() }, SECRET) },
      body: JSON.stringify({ content }),
    });
    const screens: string[] = [];
    let screen = "";
    let done: { answer?: string; safety?: unknown } = {};
    for (const block of (await res.text()).split("\n\n")) {
      const event = /^event: (\w+)/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event === "delta") screens.push((screen += (JSON.parse(data!) as { t: string }).t));
      if (event === "reset") screens.push((screen = ""));
      if (event === "done") done = JSON.parse(data!) as typeof done;
    }
    return { screens, screen, done };
  };

  it("a streamed answer never shows the number, whole or in part, and ends as the masked answer", async () => {
    await setMode("redact");
    const text = `Here is what I found. The card on file is ${CARD} and it expires next year. Tell me if you need anything else about this customer.`;
    model.script = () => ({ text });
    const { screens, screen, done } = await streamed("Which card is on file?");
    expect(screens.length).toBeGreaterThan(2);
    // Not even the first digits of it were ever on screen.
    expect(screens.some((s) => /4111/.test(s))).toBe(false);
    expect(done.answer).toBe(text.replace(CARD, "[CARD]"));
    expect(screen).toBe(done.answer);
    expect(done.safety).toEqual({ action: "redact", kinds: [], answer: ["card"] });
  });

  it("a streamed answer under warn is shown as it is written", async () => {
    await setMode("warn");
    const text = `The card on file is ${CARD}.`;
    model.script = () => ({ text });
    const { screen, done } = await streamed("Which card is on file?");
    expect(screen).toBe(text);
    expect(done.answer).toBe(text);
  });

  it("redraws a streamed answer when a later find changes what was shown (a third address makes a contact list)", async () => {
    await setMode("redact");
    const shown: string[] = [];
    let screen = "";
    const out: ModelStream = { text: (d) => shown.push((screen += d)), reset: () => shown.push((screen = "")), signal: new AbortController().signal };
    const live = (await safetyNet("ask").screenStream({ pool }, out))!;
    const text = `Write to an@example.com or binh@example.com about the order, they both know the customer well enough to help. If neither answers, chi@example.com does.`;
    for (let i = 0; i < text.length; i += 4) live.stream.text(text.slice(i, i + 4));
    const final = (await safetyNet("ask").screenResponse({ pool }, lan, { text, toolCalls: [] })).text;
    live.end(final);
    expect(final).not.toContain("@example.com");
    expect(screen).toBe(final);
    expect(shown).toContain("");
    // A backend that failed part-way starts over: nothing of the first attempt stays.
    live.stream.reset();
    expect(screen).toBe("");
    // Under "warn" there is nothing to hold back: the caller's stream is used as it is.
    await setMode("warn");
    expect(await safetyNet("ask").screenStream({ pool }, out)).toBeNull();
  });
});
