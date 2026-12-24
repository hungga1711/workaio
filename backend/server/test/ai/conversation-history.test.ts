import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { INestApplication } from "@nestjs/common";
import { PRINCIPAL_HEADER, signInternalToken } from "@workaio/service-kit";
import { newId, type Principal } from "@workaio/shared";
import { createAiApp, depsFromEnv } from "../../src/modules/ai/app.js";
import type { ModelProvider, ModelResponse } from "../../src/modules/ai/providers.js";

/**
 * Hỏi đáp's history (`GET /assistant/conversations`) comes a page at a time, newest first. A person with hundreds of
 * conversations reads them all by following `nextCursor`, each once, and never anyone else's.
 */
const SECRET = "dev-internal-secret-change-me-32bytes!";
const silent: ModelProvider = {
  name: "silent",
  generate: async (): Promise<ModelResponse> => ({ text: "", toolCalls: [], usage: { inputTokens: 0, outputTokens: 0 }, model: "silent" }),
};
const grants = [{ permission: "ai.use", scope: "WORKSPACE" as const }];
const lan: Principal = { type: "user", id: newId(), teamIds: [], departmentId: null, grants };
const huy: Principal = { type: "user", id: newId(), teamIds: [], departmentId: null, grants };

let ai: INestApplication;
let base = "";
let pool: import("pg").Pool;

async function get(p: Principal, path: string) {
  const res = await fetch(`${base}${path}`, { headers: { [PRINCIPAL_HEADER]: await signInternalToken({ principal: p, requestId: newId() }, SECRET) } });
  return { status: res.status, body: (await res.json()) as { conversations: { id: string; title: string; lastAt: string }[]; nextCursor: string | null; policy?: unknown } };
}

beforeAll(async () => {
  const { deps } = depsFromEnv(silent);
  pool = deps.pool;
  delete deps.platform;
  ai = await createAiApp(deps, SECRET);
  await ai.listen(0);
  base = (await ai.getUrl()).replace("[::1]", "127.0.0.1");
  // 230 of Lan's own: most a minute apart, forty written within the same millisecond (an import does that), a few
  // recorded by the browser extension (another list), and three of Huy's.
  await pool.query(
    `INSERT INTO ai_conversations (id, user_id, source, title, messages, last_at)
     SELECT 'h' || lpad(i::text, 4, '0'), $1, 'company', 'Chat ' || i, 2,
            CASE WHEN i <= 40 THEN timestamptz '2026-03-01 08:00:00.123+00' + (i || ' microseconds')::interval ELSE timestamptz '2026-03-01 09:00+00' + (i || ' minutes')::interval END
       FROM generate_series(1, 230) i`,
    [lan.id],
  );
  await pool.query(
    `INSERT INTO ai_conversations (id, user_id, source, external_key, title) SELECT 'x' || i, $1, 'chatgpt', '/c/' || i, 'Elsewhere ' || i FROM generate_series(1, 5) i`,
    [lan.id],
  );
  await pool.query(`INSERT INTO ai_conversations (id, user_id, source, title) SELECT 'o' || i, $1, 'company', 'Huy ' || i FROM generate_series(1, 3) i`, [huy.id]);
});

afterAll(async () => {
  await pool.query("DELETE FROM ai_conversations WHERE user_id = ANY($1)", [[lan.id, huy.id]]);
  await ai?.close();
});

describe("the assistant's conversation history", () => {
  it("answers the newest 50 first, with what the screen needs next to them", async () => {
    const r = await get(lan, "/assistant/conversations");
    expect(r.status).toBe(200);
    expect(r.body.conversations).toHaveLength(50);
    expect(r.body.conversations[0]!.id).toBe("h0230");
    expect(r.body.nextCursor).toEqual(expect.any(String));
    expect(r.body.policy).toBeDefined();
    expect(Object.keys(r.body.conversations[0]!).sort()).toEqual(["id", "lastAt", "messages", "model", "title", "topic"]);
  });

  it.each([50, 7, 200])("walks every page of %i: each conversation once, newest first, none of anyone else's", async (limit) => {
    const seen: string[] = [];
    const sizes: number[] = [];
    let cursor: string | null = null;
    do {
      const r = await get(lan, `/assistant/conversations?limit=${limit}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      expect(r.status).toBe(200);
      seen.push(...r.body.conversations.map((c) => c.id));
      sizes.push(r.body.conversations.length);
      cursor = r.body.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(230);
    expect(new Set(seen).size).toBe(230);
    // h0041…h0230 by the minute, then the forty of one millisecond by their microsecond: the id order, backwards.
    expect(seen).toEqual(Array.from({ length: 230 }, (_, i) => `h${String(230 - i).padStart(4, "0")}`));
    expect(sizes.slice(0, -1).every((n) => n === limit)).toBe(true);
    expect(sizes).toHaveLength(Math.ceil(230 / limit));
  });

  it("a list that fits one page has no next page", async () => {
    const r = await get(huy, "/assistant/conversations");
    expect(r.body.conversations.map((c) => c.title).sort()).toEqual(["Huy 1", "Huy 2", "Huy 3"]);
    expect(r.body.nextCursor).toBeNull();
    // Exactly a page: nothing follows it either.
    expect((await get(huy, "/assistant/conversations?limit=3")).body.nextCursor).toBeNull();
  });

  it("someone else's cursor only ever pages one's own list", async () => {
    const mine = await get(lan, "/assistant/conversations?limit=10");
    const r = await get(huy, `/assistant/conversations?cursor=${encodeURIComponent(mine.body.nextCursor!)}`);
    expect(r.status).toBe(200);
    expect(r.body.conversations.every((c) => c.title.startsWith("Huy"))).toBe(true);
  });

  it("refuses a cursor it did not write, a page size out of range, and anyone without ai.use", async () => {
    const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    expect((await get(lan, "/assistant/conversations?cursor=nope")).status).toBe(400);
    expect((await get(lan, `/assistant/conversations?cursor=${enc(["not a time", "h0001"])}`)).status).toBe(400);
    expect((await get(lan, `/assistant/conversations?cursor=${enc(["2026-03-01T08:00:00Z"])}`)).status).toBe(400);
    expect((await get(lan, "/assistant/conversations?limit=0")).status).toBe(400);
    expect((await get(lan, "/assistant/conversations?limit=1000")).status).toBe(400);
    expect((await get({ ...lan, grants: [] }, "/assistant/conversations")).status).toBe(403);
  });
});
