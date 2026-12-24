#!/usr/bin/env node
/**
 * The README's pictures, taken from the live demo (real screens, sample data):
 *
 *   docs/assets/hero.png              the headline over a task's agent map, with the agent's log beside it
 *   docs/assets/readme/process.png    close-up: a process measured before and after, and who does each step
 *   docs/assets/readme/agents.png     close-up: an agent's run on a task, step by step
 *   docs/assets/readme/ask.png        close-up: AI › Ask answering from the company's documents
 *   docs/assets/readme/board.png      close-up: a project's board
 *
 *   node tooling/live-demo/build.mjs && npx serve -l 4791 website/out
 *   node tooling/scripts/readme-images.mjs [--base http://localhost:4791/live-demo]
 *
 * Colours, fonts and shadows follow DESIGN.md: the cool grey ground, white cards, slate ink, one indigo accent.
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const { chromium } = createRequire(join(root, "frontend/web/package.json"))("@playwright/test");
const i = process.argv.indexOf("--base");
const BASE = i > 0 ? process.argv[i + 1] : "http://localhost:4791/live-demo";
// The screens come from the demo's own data, so a new recording needs no edit here.
const fx = JSON.parse(readFileSync(join(root, "tooling/live-demo/fixtures.json"), "utf8"));
const answer = (path) => JSON.parse(fx.get[path].b);
const PROCESS = "Answer a customer ticket";
const proc = answer("/api/work/processes").processes.find((p) => p.name === PROCESS);
const TASK = "T-004"; // a task with a finished agent run
const RUN_CARD = "Fix a bug: reproduce"; // that run's card on the map
const task = answer(`/api/work/tasks/${TASK}`).task;
const PAGES = {
  process: `/app/ai/processes/${proc.id}`,
  map: `/app/work/tasks/${task.id}/map`,
  // The first project's board, and a conversation in AI › Ask that answers from the company's documents.
  board: `/app/work/tasks?project=${answer("/api/work/projects").projects[0].id}`,
  ask: fx.pages.find((p) => /^\/app\/ai\/ask\?c=/.test(p)),
};
const BAR = 36; // the live demo's notice bar, cut from every screenshot
const out = (f) => join(root, "docs/assets", f);
const font = (f) => `data:font/woff2;base64,${readFileSync(join(root, "frontend/web/src/fonts", f)).toString("base64")}`;
const logo = `data:image/svg+xml;base64,${readFileSync(out("logo.svg")).toString("base64")}`;

const STYLE = `
  @font-face { font-family: Geist; src: url(${font("geist-sans.woff2")}); font-weight: 100 900; }
  @font-face { font-family: "Inter Tight"; src: url(${font("inter-tight-latin.woff2")}); font-weight: 100 900; }
  :root { --ground: #f3f5fa; --surface: #fff; --ink: #0f172a; --ink-soft: #334155; --ink-2: #5a6478; --hairline: #e3e7ef;
    --accent-text: #4338ca; --ok: #157a3a; --ok-wash: #e3f4ea; --violet-text: #5b4bc4; --violet-wash: #efedfb;
    --shadow-card: 0 0 0 1px rgb(15 23 42 / .06), 0 1px 2px rgb(15 23 42 / .05), 0 6px 16px -10px rgb(15 23 42 / .12);
    --shadow-popover: 0 0 0 1px rgb(0 0 0 / .09), 0 2px 4px rgb(0 0 0 / .04), 0 12px 32px -8px rgb(0 0 0 / .18),
      0 28px 56px -20px rgb(0 0 0 / .16); }
  * { box-sizing: border-box; }
  html, body { margin: 0; overflow: hidden; background: transparent; font-family: Geist, sans-serif; color: var(--ink);
    -webkit-font-smoothing: antialiased; }
`;

const browser = await chromium.launch();
try {
  // A crop of a screenshot (already without the notice bar): x, y, w, h in its CSS pixels, drawn at scale s; `full` is
  // the width the screenshot was taken at.
  const crop = (src, x, y, w, h, s, full = 1440) =>
    `<div style="width:${w * s}px;height:${h * s}px;overflow:hidden;position:relative">` +
    `<img src="${src}" style="position:absolute;width:${full * s}px;left:${-x * s}px;top:${-y * s}px"></div>`;
  const render = async (file, width, height, body) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${STYLE}</style></head><body>${body}</body></html>`, {
      waitUntil: "load",
    });
    await page.evaluate(() => globalThis.document.fonts.ready);
    // Rounded corners on nothing: the picture sits well on GitHub's light and dark pages alike.
    await page.screenshot({ path: out(file), type: "png", omitBackground: true });
    await page.close();
    console.log(`saved ${out(file)}`);
  };

  // The agent map of one task, moved up a little so its cards sit in the part of the window the hero shows; then the
  // same map with the run's card opened (its log).
  const open = async (path, width = 1440) => {
    const page = await browser.newPage({ viewport: { width, height: 900 + BAR }, deviceScaleFactor: 2 });
    await page.goto(BASE + path, { waitUntil: "networkidle" });
    await page.waitForTimeout(2500);
    return page;
  };
  const grab = async (page, width = 1440) => `data:image/png;base64,${(await page.screenshot({ type: "png", clip: { x: 0, y: BAR, width, height: 900 } })).toString("base64")}`;
  const mapPage = await open(PAGES.map);
  await mapPage.mouse.move(460, 800);
  await mapPage.mouse.down();
  await mapPage.mouse.move(460, 700, { steps: 8 });
  await mapPage.mouse.up();
  await mapPage.waitForTimeout(400);
  const shots = { map: await grab(mapPage) };
  await mapPage.getByText(RUN_CARD).first().click();
  await mapPage.waitForTimeout(1500);
  shots.log = await grab(mapPage);
  await mapPage.close();
  // The hero: the promise on top; under it the agent map, with the agent's log at its right, clear of the navigation.
  await render(
    "hero.png",
    1280,
    820,
    `<style>
      body { width: 1280px; height: 820px; position: relative; }
      .stage { position: absolute; inset: 0; border-radius: 24px; overflow: hidden; background: var(--ground); }
      .top { position: absolute; left: 0; right: 0; top: 44px; text-align: center; }
      .brand { display: inline-flex; align-items: center; gap: 10px; font: 600 18px "Inter Tight"; letter-spacing: -.02em; }
      .brand img { width: 30px; height: 30px; border-radius: 8px; background: var(--surface); box-shadow: var(--shadow-card); padding: 3px; }
      h1 { margin: 18px 0 0; font: 600 54px/1.04 "Inter Tight"; letter-spacing: -.04em; }
      h1 span { color: var(--accent-text); }
      p { margin: 14px auto 0; font: 400 19px/1.5 Geist; color: var(--ink-soft); max-width: 640px; }
      .window { position: absolute; left: 64px; top: 268px; border-radius: 16px 16px 0 0; overflow: hidden;
        background: var(--surface); box-shadow: var(--shadow-popover); }
      .card { position: absolute; border-radius: 14px; overflow: hidden; background: var(--surface);
        box-shadow: var(--shadow-popover); }
      .log { left: 904px; top: 296px; width: 356px; }
      .head { height: 42px; padding: 0 14px; border-bottom: 1px solid var(--hairline); display: flex; align-items: center; gap: 9px; }
      .tile { width: 24px; height: 24px; border-radius: 7px; background: var(--violet-wash); color: var(--violet-text);
        display: grid; place-items: center; font: 600 10px Geist; }
      .title { font: 600 13px Geist; flex: 1; white-space: nowrap; }
      .title small { font: 400 12px Geist; color: var(--ink-2); margin-left: 5px; }
      .pill { height: 20px; padding: 0 8px; border-radius: 9999px; font: 600 12px/20px Geist; background: var(--ok-wash); color: var(--ok); }
    </style>
    <div class="stage">
    <div class="top">
      <div class="brand"><img src="${logo}">Workaio</div>
      <h1>Work, redesigned with <span>AI</span>.</h1>
      <p>Design processes with AI, hand tasks to agents, and see whether it helped. Self-hosted and open source.</p>
    </div>
    <div class="window">${crop(shots.map, 0, 0, 1440, 800, 0.6944)}</div>
    <div class="card log">
      <div class="head"><span class="tile">AI</span><span class="title">Agent log<small>${TASK} · step 1 of 6</small></span><span class="pill">Done</span></div>
      ${crop(shots.log, 941, 494, 484, 226, 0.7355)}
    </div>
    </div>`,
  );

  // Close-ups: one part of a screen at reading size (a whole window shrunk to the README's width is too small to
  // read), on a soft ground with rounded corners.
  mkdirSync(out("readme"), { recursive: true });
  const closeup = async (file, path, viewport, clip, tint = "#eef0fb") => {
    const page = await browser.newPage({ viewport: { width: viewport, height: 1000 }, deviceScaleFactor: 2 });
    await page.goto(BASE + path, { waitUntil: "networkidle" });
    await page.waitForTimeout(2500);
    const png = await page.screenshot({ type: "png", clip });
    await page.close();
    const W = 1000;
    const inner = W - 88;
    const h = Math.round((clip.height * inner) / clip.width);
    await render(
      file,
      W,
      h + 88,
      `<div style="position:absolute;inset:0;border-radius:22px;background:linear-gradient(160deg, ${tint}, var(--ground) 70%)"></div>
       <img src="data:image/png;base64,${png.toString("base64")}" style="position:absolute;left:44px;top:44px;width:${inner}px;height:${h}px;border-radius:14px;box-shadow:var(--shadow-popover)">`,
    );
  };
  // Clips are in the page's own pixels (the demo's notice bar is its first 36).
  await closeup("readme/process.png", PAGES.process, 1180, { x: 244, y: 152, width: 910, height: 462 });
  await closeup("readme/agents.png", PAGES.map, 1440, { x: 290, y: 322, width: 950, height: 500 }, "#efedfb");
  await closeup("readme/ask.png", PAGES.ask, 1180, { x: 232, y: 142, width: 934, height: 452 }, "#e3f4ea");
  await closeup("readme/board.png", PAGES.board, 1180, { x: 244, y: 150, width: 910, height: 478 }, "#fff4e5");
} finally {
  await browser.close();
}
