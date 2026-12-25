import { test, expect, chromium, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { createServer, type Server } from "node:http";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Grok inside X (x.com/i/grok), an optional site: off until the person ticks it on the options page, registered for
 * that path only, and inert on every other X page, also when X moves there without reloading.
 *
 * Headless Chromium cannot answer the browser's permission prompt, so two set-ups stand in for it:
 *  - the extension as shipped, with `chrome.permissions` replaced where a test needs the browser's answer (the
 *    options page's request/remove, the worker's contains);
 *  - a copy whose manifest already holds x.com, which is what the browser looks like after the person said yes
 *    (the worker's own code then registers the script, and the browser really injects it).
 * The page at x.com is a stand-in with X's shape (one document, several "pages", a message drawer); it proves the
 * extension's own logic, not X's real selectors. Because those were never checked on the live page (`bestEffort` in
 * sites.js), the last group gives the stand-in a shape the selectors do not match: no message box at all, a send
 * button with an unknown label, a send control nowhere near the box.
 */
declare const chrome: {
  storage: { local: { set(items: Record<string, unknown>): Promise<void>; get(k: string): Promise<Record<string, unknown>>; remove(k: string): Promise<void> } };
  scripting: { getRegisteredContentScripts(): Promise<{ id: string; matches: string[]; js: string[] }[]> };
  permissions: { contains(p: { origins: string[] }): Promise<boolean>; request(p: { origins: string[] }): Promise<boolean>; remove(p: { origins: string[] }): Promise<boolean> };
};
declare function syncOptionalSites(): Promise<void>;

const EXT = fileURLToPath(new URL("../../browser-extension", import.meta.url));
const PATTERN = "https://x.com/i/grok*";
type Ev = Record<string, unknown> & { kind?: string; prompt?: string; url?: string; conversation?: string };

// One document for every X address, like the real site: the links move with pushState, the composer stays in the
// page, and a message drawer sits in the corner of every page, Grok's included.
const X = `<!doctype html><html><body>
<nav><a href="/home" id="to-home">Home</a> <a href="/i/grok" id="to-grok">Grok</a></nav>
<main><div class="box"><textarea id="c"></textarea><div><button type="button" aria-label="Grok something" id="go">↑</button></div></div></main>
<aside data-testid="DMDrawer"><textarea id="dm"></textarea><button type="submit" aria-label="Send" id="dm-send">Send</button></aside>
<ol id="sent"></ol>
<script>
  let n = 0;
  for (const a of document.querySelectorAll("nav a")) a.addEventListener("click", (e) => { e.preventDefault(); history.pushState({}, "", a.getAttribute("href")); });
  const send = (el) => { const t = el.value.trim(); if (!t) return; const li = document.createElement("li"); li.textContent = t; document.querySelector("#sent").append(li); el.value = "";
    // A new conversation gets its id in the address a moment after the first send.
    if (el.id === "c" && location.pathname === "/i/grok" && !location.search) setTimeout(() => { if (location.pathname === "/i/grok") history.replaceState({}, "", "/i/grok?conversation=18" + ++n); }, 200); };
  for (const [field, button] of [["#c", "#go"], ["#dm", "#dm-send"]]) {
    const el = document.querySelector(field);
    document.querySelector(button).addEventListener("click", () => send(el));
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(el); } });
  }
</script></body></html>`;

// The same site after a redesign the selectors do not know: the send button is a labelled div ("Grok it": not a
// <button>, no "send" in its name), and a second control far from the box sends too.
const ODD = X.replace(
  '<button type="button" aria-label="Grok something" id="go">↑</button>',
  '<div role="button" tabindex="0" aria-label="Attach" id="attach">+</div><div role="button" tabindex="0" aria-label="Grok it" id="go">↑</div>',
).replace(
  '<ol id="sent"></ol>',
  '<footer><span id="far">Post it</span></footer><ol id="sent"></ol>\n<script>addEventListener("load", () => document.querySelector("#far").addEventListener("click", () => send(document.querySelector("#c"))));</script>',
);
// And with no message box on the Grok page at all (only the drawer's, which is never the composer).
const NOBOX = X.replace('<textarea id="c"></textarea>', '<div id="c-slot"></div>').replace('[["#c", "#go"], ["#dm", "#dm-send"]]', '[["#dm", "#dm-send"]]');
let shape = X;
/** What the fake workspace answers as the company's policy (the worker takes it from every batch). */
let policy: "warn" | "redact" | "block" = "warn";

let server: Server;
let base = "";
const received: Ev[] = [];
const profiles: string[] = [];

const launch = async (ext: string) => {
  const profile = mkdtempSync(join(tmpdir(), "wx-ext-x-"));
  profiles.push(profile);
  const context = await chromium.launchPersistentContext(profile, { channel: "chromium", headless: true, args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  let sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  for (const p of context.pages()) if (p.url().startsWith("chrome-extension://")) await p.close();
  // A worker seen in its first instant may not have the extension APIs yet (or is the one Chromium is replacing):
  // wait for one that does before using it.
  await expect
    .poll(
      async () => {
        sw = context.serviceWorkers().at(-1) ?? sw;
        return sw.evaluate(() => typeof chrome !== "undefined" && !!chrome.storage?.local).catch(() => false);
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  await sw.evaluate(([server]) => chrome.storage.local.set({ server, token: "aim_testtesttesttesttesttest", status: "connected", sensitiveMode: "warn", keywords: [] }), [base]);
  await context.route("https://x.com/**", (route) => route.fulfill({ contentType: "text/html", body: shape }));
  return { context, sw };
};
const registered = (sw: Worker) => sw.evaluate(() => chrome.scripting.getRegisteredContentScripts());
const pill = (p: Page) => p.locator("[role=status]");
const sentPrompts = (prefix: string) => received.filter((e) => (e.prompt ?? "").startsWith(prefix));
/** Type in a field and send it the way the test says; the stand-in page lists what it "sent" under #sent. */
const say = async (p: Page, field: "#c" | "#dm", text: string, via: "key" | "button") => {
  await p.locator(field).click();
  await p.keyboard.type(text);
  if (via === "key") await p.keyboard.press("Enter");
  else await p.locator(field === "#c" ? "#go" : "#dm-send").click();
  await expect(p.locator("#sent li").last()).toHaveText(text);
};
// A prompt leaves the page 1.5 s after the send; a little over that is long enough to say "nothing came".
const SETTLE = 2500;

test.beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "authorization, content-type");
    res.setHeader("access-control-allow-methods", "POST, OPTIONS");
    if (req.method === "OPTIONS") return res.end();
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const events = (JSON.parse(body || "{}").events ?? []) as Ev[];
      received.push(...events);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ accepted: events.length, captureResponses: false, sensitiveMode: policy, keywords: [] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
test.afterAll(() => {
  server?.close();
  for (const p of profiles) rmSync(p, { recursive: true, force: true });
});

test.describe("as shipped (x.com not granted)", () => {
  let context: BrowserContext;
  let sw: Worker;
  test.beforeAll(async () => ({ context, sw } = await launch(EXT)));
  test.afterAll(() => context?.close());

  test("off by default: nothing is registered and x.com/i/grok is left alone, even with the option set by hand", async () => {
    expect(await registered(sw)).toEqual([]);
    expect(await sw.evaluate((origins) => chrome.permissions.contains({ origins }), [PATTERN])).toBe(false);
    // The option without the browser's permission is not enough: the worker clears it and registers nothing.
    await sw.evaluate(() => chrome.storage.local.set({ xGrokEnabled: true }));
    await expect.poll(() => sw.evaluate(() => chrome.storage.local.get("xGrokEnabled"))).toEqual({});
    expect(await registered(sw)).toEqual([]);

    const p = await context.newPage();
    await p.goto("https://x.com/i/grok");
    await say(p, "#c", "shipped: not asked for", "key");
    await p.waitForTimeout(SETTLE);
    await expect(pill(p)).toHaveCount(0);
    expect(sentPrompts("shipped:")).toEqual([]);
    await p.close();
  });

  test("the options page asks for x.com/i/grok, the worker registers the script for that path; unticking gives both back", async () => {
    const o = await context.newPage();
    await o.goto(`chrome-extension://${new URL(sw.url()).host}/options.html`);
    const box = o.locator("#xgrok");
    await expect(box).not.toBeChecked();
    // The explanation is on the page before anything is asked.
    await expect(o.locator("[data-i18n=optXGrokNote]")).toContainText("x.com/i/grok");

    // The browser says no: the box goes back, nothing is stored or registered.
    await o.evaluate(() => {
      const w = window as unknown as { asked: unknown[]; removed: unknown[]; answer: boolean };
      Object.assign(w, { asked: [], removed: [], answer: false });
      chrome.permissions.request = async (p) => (w.asked.push(p), w.answer);
      chrome.permissions.remove = async (p) => (w.removed.push(p), true);
      chrome.permissions.contains = async () => w.answer;
    });
    await box.click();
    await expect(box).not.toBeChecked();
    await expect(o.locator("#status")).toHaveClass(/err/);
    expect(await o.evaluate(() => (window as unknown as { asked: unknown[] }).asked)).toEqual([{ origins: [PATTERN] }]);
    expect(await sw.evaluate(() => chrome.storage.local.get("xGrokEnabled"))).toEqual({});
    expect(await registered(sw)).toEqual([]);

    // The browser says yes (the worker is told the same): the script is registered for the Grok path only.
    await sw.evaluate(() => void (chrome.permissions.contains = async () => true));
    await o.evaluate(() => void ((window as unknown as { answer: boolean }).answer = true));
    await box.click();
    await expect(box).toBeChecked();
    await expect.poll(() => registered(sw)).toHaveLength(1);
    expect((await registered(sw))[0]).toMatchObject({ id: "workspace-site-x.com", matches: [PATTERN], js: ["sites.js", "content.js"] });
    // Opened again, the page shows it on.
    await o.addInitScript(() => {
      const w = window as unknown as { removed: unknown[] };
      w.removed = [];
      chrome.permissions.remove = async (p) => (w.removed.push(p), true);
      chrome.permissions.request = async () => true;
      chrome.permissions.contains = async () => true;
    });
    await o.reload();
    await expect(o.locator("#xgrok")).toBeChecked();

    // Unticked: the permission is given back and the script is gone.
    await o.locator("#xgrok").click();
    await expect.poll(() => o.evaluate(() => (window as unknown as { removed: unknown[] }).removed)).toEqual([{ origins: [PATTERN] }]);
    await expect.poll(() => registered(sw)).toEqual([]);
    expect(await sw.evaluate(() => chrome.storage.local.get("xGrokEnabled"))).toEqual({});

    // Disconnect gives it back too.
    await o.locator("#xgrok").click();
    await expect.poll(() => registered(sw)).toHaveLength(1);
    await o.locator("#off").click();
    await expect.poll(() => o.evaluate(() => (window as unknown as { removed: unknown[] }).removed)).toEqual([{ origins: [PATTERN] }, { origins: [PATTERN] }]);
    await expect.poll(() => registered(sw)).toEqual([]);
    await expect(o.locator("#xgrok")).not.toBeChecked();
    await o.close();
  });

  test("the permission taken back in the browser's own settings: the script is unregistered and the option cleared", async () => {
    await sw.evaluate(() => void (chrome.permissions.contains = async () => true));
    await sw.evaluate(() => chrome.storage.local.set({ xGrokEnabled: true }));
    await expect.poll(() => registered(sw)).toHaveLength(1);
    // What chrome.permissions.onRemoved runs (the event itself cannot be raised from a test).
    await sw.evaluate(async () => {
      chrome.permissions.contains = async () => false;
      await syncOptionalSites();
    });
    expect(await registered(sw)).toEqual([]);
    expect(await sw.evaluate(() => chrome.storage.local.get("xGrokEnabled"))).toEqual({});
  });
});

test.describe("after the person allowed x.com", () => {
  let context: BrowserContext;
  let sw: Worker;
  let granted: string;
  test.beforeAll(async () => {
    granted = mkdtempSync(join(tmpdir(), "wx-ext-x-granted-"));
    profiles.push(granted);
    cpSync(EXT, granted, { recursive: true });
    const file = join(granted, "manifest.json");
    const manifest = JSON.parse(readFileSync(file, "utf8")) as { host_permissions: string[] };
    manifest.host_permissions.push("https://x.com/*");
    writeFileSync(file, JSON.stringify(manifest));
    ({ context, sw } = await launch(granted));
    await sw.evaluate(() => chrome.storage.local.set({ xGrokEnabled: true }));
    await expect.poll(() => registered(sw)).toHaveLength(1);
  });
  test.afterAll(() => context?.close());

  test("a prompt sent on x.com/i/grok is recorded, by Enter and by the send button, under its conversation", async () => {
    expect((await registered(sw))[0]).toMatchObject({ matches: [PATTERN] });
    const p = await context.newPage();
    await p.goto("https://x.com/i/grok");
    await expect(pill(p)).toBeVisible();
    await say(p, "#c", "grok: by key", "key");
    await expect.poll(() => sentPrompts("grok: by key"), { timeout: 15_000 }).toHaveLength(1);
    // The conversation id arrived in the address after the send, and is what the prompt is filed under.
    expect(sentPrompts("grok: by key")[0]).toMatchObject({ url: "https://x.com/i/grok?conversation=181", conversation: "/i/grok?conversation=181" });
    await say(p, "#c", "grok: by button", "button");
    await expect.poll(() => sentPrompts("grok: by button"), { timeout: 15_000 }).toHaveLength(1);
    expect(sentPrompts("grok: by button")[0]).toMatchObject({ conversation: "/i/grok?conversation=181" });

    // The message drawer is on the Grok page too: what is typed and sent there is not a prompt.
    await say(p, "#dm", "drawer: a private message", "key");
    await say(p, "#dm", "drawer: another one", "button");
    await p.waitForTimeout(SETTLE);
    expect(sentPrompts("drawer:")).toEqual([]);
    await p.close();
  });

  test("inert on another x.com page; active once X moves to Grok without reloading", async () => {
    const p = await context.newPage();
    await p.goto("https://x.com/home");
    await say(p, "#c", "home: a post, by key", "key");
    await say(p, "#c", "home: a post, by button", "button");
    await p.waitForTimeout(SETTLE);
    await expect(pill(p)).toHaveCount(0);
    // The registered script did not load here at all.
    expect(await p.evaluate(() => document.querySelectorAll("html > div").length)).toBe(0);
    expect(sentPrompts("home:")).toEqual([]);

    await p.locator("#to-grok").click();
    await expect(pill(p)).toBeVisible();
    await say(p, "#c", "arrived: on grok now", "key");
    await expect.poll(() => sentPrompts("arrived:"), { timeout: 15_000 }).toHaveLength(1);
    expect(new URL(String(sentPrompts("arrived:")[0]!.url)).pathname).toBe("/i/grok");
    await p.close();
  });

  test("inert after X moves away from Grok without reloading, active again on the way back", async () => {
    const p = await context.newPage();
    await p.goto("https://x.com/i/grok");
    await expect(pill(p)).toBeVisible();

    await p.locator("#to-home").click();
    await expect(pill(p)).toHaveCount(0);
    await say(p, "#c", "away: a post, by key", "key");
    await say(p, "#c", "away: a post, by button", "button");
    await say(p, "#dm", "away: a message", "key");
    await p.waitForTimeout(SETTLE);
    expect(sentPrompts("away:")).toEqual([]);
    expect(received.filter((e) => String(e.url ?? "").includes("/home"))).toEqual([]);

    await p.locator("#to-grok").click();
    await expect(pill(p)).toBeVisible();
    await say(p, "#c", "back: on grok again", "button");
    await expect.poll(() => sentPrompts("back:"), { timeout: 15_000 }).toHaveLength(1);

    // Sent on Grok, then away before the prompt has left: it is filed under the Grok page, never the next one.
    await say(p, "#c", "leaving: sent on grok", "key");
    await p.locator("#to-home").click();
    await expect.poll(() => sentPrompts("leaving:"), { timeout: 15_000 }).toHaveLength(1);
    expect(new URL(String(sentPrompts("leaving:")[0]!.url)).pathname).toBe("/i/grok");
    expect(received.filter((e) => String(e.url ?? "").includes("/home"))).toEqual([]);
    await p.close();
  });

  test("switched off while a Grok page is open: that page stops at once", async () => {
    const p = await context.newPage();
    await p.goto("https://x.com/i/grok");
    await expect(pill(p)).toBeVisible();
    await sw.evaluate(() => chrome.storage.local.remove("xGrokEnabled"));
    await expect(pill(p)).toHaveCount(0);
    await expect.poll(() => registered(sw)).toEqual([]);
    await say(p, "#c", "off: not recorded", "key");
    await p.waitForTimeout(SETTLE);
    expect(sentPrompts("off:")).toEqual([]);

    // Switched on again: the open page gets it back without a reload.
    await sw.evaluate(() => chrome.storage.local.set({ xGrokEnabled: true }));
    await expect(pill(p)).toBeVisible();
    await expect.poll(() => registered(sw)).toHaveLength(1);
    await p.close();
  });

  test.describe("when X's page is not what the selectors expect (best effort)", () => {
    const CARD = "4111 1111 1111 1111";
    // Set from an extension page, not the worker: Chromium stops an idle worker, and these tests run late in the file.
    const setPolicy = async (mode: typeof policy) => {
      policy = mode;
      const o = await context.newPage();
      await o.goto(`chrome-extension://${new URL(sw.url()).host}/options.html`);
      await o.evaluate((sensitiveMode) => chrome.storage.local.set({ sensitiveMode }), mode);
      await o.close();
    };
    const safetyEvents = (action: string) => received.filter((e) => e.kind === "safety" && e.action === action && String(e.url ?? "").includes("/i/grok"));
    const sentOnPage = (p: Page) => p.locator("#sent li");
    test.afterEach(async () => {
      shape = X;
      await setPolicy("warn");
    });

    test("no message box found: the notice says nothing here is recorded or checked, and how to report it; it recovers when one appears", async () => {
      shape = NOBOX;
      const p = await context.newPage();
      await p.goto("https://x.com/i/grok");
      // At first the ordinary notice (X draws its page late); after a few seconds without a box, the truth.
      await expect(pill(p)).toHaveAttribute("data-health", "ok");
      await expect(pill(p)).toHaveAttribute("data-health", "nobox", { timeout: 15_000 });
      await expect(pill(p)).toContainText("could not find the message box");
      await expect(pill(p)).toContainText("best-effort");
      await expect(pill(p)).not.toContainText("records AI use");
      await expect(pill(p).locator("a")).toHaveAttribute("href", /^https:\/\/github\.com\/.+\/issues/);
      // The drawer's box is still not the composer.
      await say(p, "#dm", "nobox: a private message", "key");
      await p.waitForTimeout(SETTLE);
      expect(sentPrompts("nobox:")).toEqual([]);
      // The page draws its box after all: back to normal without a reload.
      await p.evaluate(() => document.querySelector("#c-slot")!.replaceWith(Object.assign(document.createElement("textarea"), { id: "c" })));
      await expect(pill(p)).toHaveAttribute("data-health", "ok");
      await expect(pill(p)).toContainText("records AI use");
      await p.close();
    });

    test("a send button it does not recognise still cannot send sensitive data unchecked: blocked, then redacted", async () => {
      shape = ODD;
      await setPolicy("block");
      const p = await context.newPage();
      await p.goto("https://x.com/i/grok");
      await expect(pill(p)).toBeVisible();
      await p.locator("#c").click();
      await p.keyboard.type(`odd: refund card ${CARD}`);
      const before = safetyEvents("block").length;
      // Not a <button>, no "send" in its name: stopped all the same, because it sits next to the message box.
      await p.locator("#go").click();
      await expect(p.locator("[data-wx=panel]")).toContainText("was not sent");
      await expect(sentOnPage(p)).toHaveCount(0);
      await expect.poll(() => safetyEvents("block").length).toBe(before + 1);
      await p.locator("[data-wx=panel] button").click();
      // Any other button beside the box is held to the same check (it may be the send button for all this script knows).
      await p.locator("#attach").click();
      await expect(p.locator("[data-wx=panel]")).toBeVisible();
      await p.locator("[data-wx=panel] button").click();
      await expect(sentOnPage(p)).toHaveCount(0);

      // Redact: the masked text is put in the box; the person presses the page's own button, which now passes.
      await setPolicy("redact");
      await p.locator("#go").click();
      await expect(p.locator("[data-wx=preview]")).toHaveText("odd: refund card [CARD]");
      await p.locator("[data-wx=panel] button.primary").click();
      await expect(p.locator("#c")).toHaveValue("odd: refund card [CARD]");
      await expect(sentOnPage(p)).toHaveCount(0);
      await p.locator("#go").click();
      await expect(sentOnPage(p)).toHaveText(["odd: refund card [CARD]"]);
      // It left by a button this script did not recognise: recorded afterwards, as the masked text, with what was masked.
      await expect.poll(() => sentPrompts("odd:"), { timeout: 15_000 }).toHaveLength(1);
      expect(sentPrompts("odd:")[0]).toMatchObject({ prompt: "odd: refund card [CARD]", redactions: { card: 1 } });
      expect(received.some((e) => JSON.stringify(e).includes("4111"))).toBe(false);
      await p.close();
    });

    test("a message that leaves by a control nowhere near the box is recorded afterwards, and the page stops claiming it is checked", async () => {
      shape = ODD;
      const p = await context.newPage();
      await p.goto("https://x.com/i/grok");
      await expect(pill(p)).toHaveAttribute("data-health", "ok");
      await p.locator("#c").click();
      await p.keyboard.type("far: a clean question");
      await p.locator("#far").click();
      await expect(sentOnPage(p)).toHaveText(["far: a clean question"]);
      await expect.poll(() => sentPrompts("far: a clean"), { timeout: 15_000 }).toHaveLength(1);
      await expect(pill(p)).toHaveAttribute("data-health", "unchecked");
      await expect(pill(p)).toContainText("sent without being checked");
      await expect(pill(p).locator("a")).toHaveAttribute("href", /issues/);

      // With sensitive data under "block" it could not be stopped there: said to the person at once, and recorded as
      // sent with a warning, never as a block that did not happen.
      await setPolicy("block");
      const warned = safetyEvents("warn").length;
      const blocked = safetyEvents("block").length;
      await p.locator("#c").click();
      await p.keyboard.type(`far: card ${CARD}`);
      await p.locator("#far").click();
      await expect(p.locator("[data-wx=panel]")).toContainText("sent without a check");
      await expect.poll(() => safetyEvents("warn").length).toBe(warned + 1);
      expect(safetyEvents("warn").at(-1)).toMatchObject({ kinds: ["card"] });
      expect(safetyEvents("block").length).toBe(blocked);
      await expect.poll(() => sentPrompts("far: card"), { timeout: 15_000 }).toHaveLength(1);
      await p.close();
    });

    test("text the person deletes themselves is not taken for a message that left", async () => {
      shape = ODD;
      const p = await context.newPage();
      await p.goto("https://x.com/i/grok");
      await expect(pill(p)).toBeVisible();
      await p.locator("#c").click();
      await p.keyboard.type("draft: never sent");
      await p.keyboard.press("ControlOrMeta+A");
      await p.keyboard.press("Backspace");
      await p.waitForTimeout(SETTLE + 1500);
      expect(sentPrompts("draft:")).toEqual([]);
      await expect(pill(p)).toHaveAttribute("data-health", "ok");
      await p.close();
    });
  });
});
