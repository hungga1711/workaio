#!/usr/bin/env node
/**
 * Opens every screen of the built live demo and reports what a person would call broken, in three passes: a wide
 * window, the dark theme and a phone. It catches what unit and end-to-end tests do not look at:
 *
 *   - JavaScript errors, failed requests and pictures that did not load
 *   - text nobody can read (under 2.2:1 against what is behind it), initials drawn by CSS included
 *   - a page wider than the screen (a long title pushing a grid past its column)
 *   - a raw message key, "undefined", "NaN", "Invalid Date" or "could not load" on the screen
 *
 *   node tooling/live-demo/build.mjs && node tooling/live-demo/check.mjs [--only wide|dark|phone]
 *
 * Exits 1 when something is found. KNOWN lists what is not ours to fix.
 */
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const OUT = join(root, "website/out");
const BASE = "/live-demo";
const { chromium } = createRequire(join(root, "frontend/web/package.json"))("@playwright/test");
const { pages } = JSON.parse(readFileSync(join(import.meta.dirname, "fixtures.json"), "utf8"));
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
const PASSES = [
  { name: "wide", width: 1440, dark: false },
  { name: "dark", width: 1440, dark: true },
  { name: "phone", width: 390, dark: false },
].filter((p) => !only || p.name === only);

// What the checks see and is not a defect of the app.
const KNOWN = [
  /ToolIcon__keybinding|To move canvas|excalidraw/, // Excalidraw's own hints and its canvas's fallback text
  /border-hairline\/60 absolute bottom-0 grid place-items-center border-l/, // the Gantt chart's "today" number, on a painted chip
  /Failed to fetch RSC payload/, // a prefetch the demo has no answer for; the click itself is a full load
  /shows "\{yyyy\}"/, // Admin › Settings explains the code format with it
  /df\.dtypes\.to_string/, // code inside a workflow's prompt
];

// ── static files as a host with clean URLs serves them (x.html answers at x, with a redirect from x.html) ──
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".txt": "text/plain",
  ".webmanifest": "application/manifest+json",
  ".ico": "image/x-icon",
};
const isFile = (f) => existsSync(f) && statSync(f).isFile();
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (path.endsWith(".html")) return res.writeHead(301, { location: path.slice(0, -5) }).end();
  const file = [join(OUT, path), join(OUT, `${path}.html`), join(OUT, path, "index.html")].find(isFile);
  if (!file) return res.writeHead(404).end(isFile(join(OUT, "404.html")) ? readFileSync(join(OUT, "404.html")) : "not found");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

/** Runs in the page: what on this screen is unreadable, missing or too wide. */
const inspect = () => {
  const parse = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const p = m[1].split(/[ ,/]+/).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  // The colour behind an element; null when a picture or gradient is (no single colour to compare with).
  const behind = (el) => {
    const stack = [];
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.backgroundImage !== "none") return null;
      const c = parse(s.backgroundColor);
      if (c && c.a > 0) {
        stack.push(c);
        if (c.a === 1) break;
      }
    }
    let base = { r: 255, g: 255, b: 255, a: 1 };
    for (const c of stack.reverse()) base = over(c, base);
    return base;
  };
  const unreadable = new Map();
  const look = (el, text, color) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.top > innerHeight * 3) return;
    for (let e = el; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (Number(s.opacity) < 0.5 || s.visibility === "hidden" || s.display === "none") return;
    }
    const fg = parse(color);
    const bg = behind(el);
    if (!fg || !bg || fg.a < 0.3) return;
    const a = lum(over(fg, bg));
    const b = lum(bg);
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (ratio < 2.2) unreadable.set(`${String(el.className || el.tagName).slice(0, 80)} | ${text.slice(0, 24)}`, ratio.toFixed(2));
  };
  for (const el of document.querySelectorAll("body *")) {
    // Decoration is skipped, except initials: a face is aria-hidden and still has to be readable.
    if (el.closest("[aria-hidden=true]") && !el.matches("[data-initials]")) continue;
    const own = [...el.childNodes]
      .filter((n) => n.nodeType === 3 && n.textContent.trim())
      .map((n) => n.textContent.trim())
      .join(" ");
    if (own) look(el, own, getComputedStyle(el).color);
    const before = getComputedStyle(el, "::before");
    if (/[A-Za-z0-9À-ỹ]/.test(before.content ?? "") && before.content !== "none" && before.content !== "normal") look(el, before.content, before.color);
  }
  const text = document.body.innerText;
  const says = [/could ?n.t (be )?load/i, /could not (be )?load/i, /something went wrong/i, /\bundefined\b/, /\bNaN\b/, /\[object Object\]/, /Invalid Date/, /\{[a-z]+[A-Za-z]*\}/]
    .map((re) => text.match(re)?.[0])
    .filter(Boolean);
  const keys = (text.match(/\b[a-z]+[A-Za-z]*\.[a-z][A-Za-z]*\.[a-zA-Z_.]+\b/g) ?? []).filter(
    (k) => !/\.(com|md|json|ts|tsx|js|mjs|png|csv|pdf|html|io|dev|sql|sh|yml|env)\b/.test(k) && !/example|localhost|www\./.test(k),
  );
  const pictures = [...document.images]
    .filter((i) => i.complete && i.naturalWidth === 0 && i.getBoundingClientRect().width > 0)
    .map((i) => `picture ${i.getAttribute("src")?.slice(0, 80)}`);
  return [
    ...[...unreadable].map(([what, ratio]) => `unreadable (${ratio}:1) ${what}`),
    ...says.map((s) => `shows "${s}"`),
    ...keys.slice(0, 3).map((k) => `message key ${k}`),
    ...pictures.slice(0, 3),
    ...(document.documentElement.scrollWidth > innerWidth + 4 ? [`wider than the screen by ${document.documentElement.scrollWidth - innerWidth}px`] : []),
    ...(text.trim().length < 80 ? ["almost empty"] : []),
  ];
};

const browser = await chromium.launch();
let failed = false;
try {
  for (const pass of PASSES) {
    const context = await browser.newContext({ viewport: { width: pass.width, height: 900 } });
    const queue = [...pages];
    const found = new Map(); // finding → [how many screens, the first one]
    const note = (what, url) => {
      if (KNOWN.some((re) => re.test(what))) return;
      const key = what.replace(/[0-9A-HJKMNP-TV-Z]{26}/g, "<id>");
      found.set(key, [(found.get(key)?.[0] ?? 0) + 1, found.get(key)?.[1] ?? url]);
    };
    const visit = async () => {
      const page = await context.newPage();
      let url;
      page.on("pageerror", (e) => note(`error ${String(e).slice(0, 140)}`, url));
      page.on("console", (m) => m.type() === "error" && !/ResizeObserver|favicon/.test(m.text()) && note(`console ${m.text().slice(0, 140)}`, url));
      page.on(
        "response",
        (r) =>
          r.status() >= 400 &&
          !/favicon/.test(r.url()) &&
          note(
            `${r.status()} ${r
              .url()
              .replace(ORIGIN + BASE, "")
              .split("?")[0]
              .slice(0, 90)}`,
            url,
          ),
      );
      while ((url = queue.shift())) {
        try {
          await page.goto(ORIGIN + BASE + url, { waitUntil: "networkidle", timeout: 30_000 });
          if (pass.dark) await page.evaluate(() => (globalThis.document.documentElement.dataset.theme = "dark"));
          await page.waitForTimeout(600);
          for (const f of await page.evaluate(inspect)) note(f, url);
        } catch (e) {
          note(`did not open: ${String(e).split("\n")[0].slice(0, 100)}`, url);
        }
      }
      await page.close();
    };
    await Promise.all(Array.from({ length: 6 }, visit));
    await context.close();
    console.log(`${pass.name}: ${pages.length} screens, ${found.size} kinds of finding`);
    for (const [what, [n, url]] of [...found].sort((a, b) => b[1][0] - a[1][0])) console.log(`  ${String(n).padStart(4)}×  ${what}\n         e.g. ${url}`);
    if (found.size) failed = true;
  }
} finally {
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
