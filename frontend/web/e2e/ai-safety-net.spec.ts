import { expect, test } from "@playwright/test";
import { api, setupWorkspace } from "./helpers";

/**
 * The data safety net on the company's own AI, as the person meets it: under "block" a question with a card number
 * is refused where it was asked, with the reason; under "redact" it is answered and the person is told what was hidden;
 * a workflow step it stops ends as "blocked by the safety rule" and notifies the person who started the run.
 */
const run = Date.now().toString(36);
const CARD = "4111 1111 1111 1111";

test("the safety net refuses or masks what is sent to the company's AI and says so", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await setupWorkspace(page, { company: `AIS ${run}`, name: "Lâm Phong", email: `ais-${run}@example.com` });
  const policy = (mode: "redact" | "block") => api(page, "PUT", "ai/policy", { detail: "summary", captureResponses: false, retentionDays: 180, sensitiveMode: mode });
  const d = (await api(page, "POST", "work/docs", { title: "Hoàn tiền", content: "Hoàn tiền cho khách trong 7 ngày.", visibility: "workspace" })).body;

  // Block, on a document: the question is refused in the panel, naming what was found; nothing is answered.
  expect((await policy("block")).status).toBeLessThan(300);
  await page.goto(`/app/work/docs/${d.id}`);
  await page.getByRole("button", { name: "Thêm thao tác" }).click();
  await page.getByRole("menuitem", { name: "Hỏi AI về trang này" }).click();
  const docAi = page.getByRole("region", { name: "AI cho tài liệu này" });
  await docAi.getByLabel("Hỏi về tài liệu").fill(`Thẻ ${CARD} có được hoàn tiền không?`);
  await docAi.getByRole("button", { name: "Hỏi" }).click();
  await expect(docAi.getByText(/Công ty chặn gửi dữ liệu này cho AI/)).toBeVisible();
  await expect(docAi.getByText(/số thẻ/i)).toBeVisible();

  // Redact, same question: it is answered, and a notice says the card number was hidden from the AI.
  expect((await policy("redact")).status).toBeLessThan(300);
  await docAi.getByRole("button", { name: "Hỏi" }).click();
  await expect(docAi.getByLabel("Kết quả AI")).toBeVisible();
  await expect(page.getByText(/đã được che trước khi gửi cho AI/)).toBeVisible();

  // Block, in AI › Ask: the composer warns first; sent anyway, the server refuses and the question stays to edit.
  expect((await policy("block")).status).toBeLessThan(300);
  await page.goto("/app/ai/ask");
  await page.getByLabel("Nhắn cho Trợ lý AI").fill(`Hoàn tiền vào thẻ ${CARD}`);
  await page.getByRole("button", { name: "Gửi", exact: true }).click();
  await page.getByRole("button", { name: "Vẫn gửi" }).click();
  await expect(page.getByText(/Công ty chặn gửi nó cho AI/)).toBeVisible();

  // Both refusals and the redaction are counted, with where they happened, and never the text.
  const safety = (await api(page, "GET", "ai/oversight/safety?days=7")).body as { total: { redact: number; block: number }; origins: { origin: string }[] };
  expect(safety.total.block).toBe(2);
  expect(safety.total.redact).toBeGreaterThanOrEqual(1);
  expect(safety.origins.map((o) => o.origin).sort()).toEqual(["ask", "doc"]);

  // Block, in a workflow nobody is watching: the run does not just fail. It reads as blocked by the safety rule on
  // the task, and the person who started it is told in their inbox what was stopped and why, with the run to open.
  const wf = (
    await api(page, "POST", "work/workflows", { name: `Tóm tắt ${run}`, runner: "server", steps: [{ title: "Viết tóm tắt", kind: "ai", prompt: "Viết tóm tắt.\n\n{{task}}" }] })
  ).body;
  const task = (await api(page, "POST", "work/tasks", { title: `Hoàn tiền vào thẻ ${CARD}` })).body;
  expect((await api(page, "PUT", `work/tasks/${task.id}/workflow`, { workflowId: wf.id })).status).toBe(200);
  expect((await api(page, "POST", `work/tasks/${task.id}/runs`)).status).toBe(201);
  type RunSeen = { id: string; status: string; blocked: { by: string; kinds: string[]; step: string } | null };
  let stopped: RunSeen | undefined;
  await expect
    .poll(async () => (stopped = ((await api(page, "GET", `work/tasks/${task.id}/runs`)).body as { runs: RunSeen[] }).runs[0])?.status, { timeout: 30_000 })
    .toBe("failed");
  expect(stopped!.blocked).toEqual({ by: "safety", kinds: ["card"], step: "Viết tóm tắt" });
  await expect
    .poll(async () => JSON.stringify((await api(page, "GET", "home/notifications")).body), { timeout: 60_000 })
    .toContain(`Quy tắc an toàn dữ liệu đã chặn AI ở ${task.code}: Viết tóm tắt`);
  const inbox = JSON.stringify((await api(page, "GET", "home/notifications")).body);
  expect(inbox).toContain(`/app/chat/ask/${stopped!.id}`);
  expect(inbox).toContain("số thẻ");
  expect(inbox).not.toContain(CARD);
  // On the task the run says which rule stopped it, not "failed"; the notice's link opens the run, which says the same.
  await page.goto(`/app/work/tasks/${task.code}`);
  await expect(page.getByText("Bị quy tắc an toàn chặn").first()).toBeVisible();
  await expect(page.getByText(/bị quy tắc an toàn dữ liệu của công ty chặn/).first()).toBeVisible();
  await page.goto(`/app/chat/ask/${stopped!.id}`);
  await expect(page.getByText("Quy tắc an toàn dữ liệu của công ty đã dừng lần chạy này.")).toBeVisible();
  await expect(page.getByText(/Hãy bỏ phần đó rồi chạy lại từ bước này/).first()).toBeVisible();
});
