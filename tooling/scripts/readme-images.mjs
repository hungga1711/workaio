#!/usr/bin/env node
/**
 * The README's pictures, taken from the live demo (real screens, sample data):
 *
 *   docs/assets/hero.png              the headline over AI › Processes, a process's before and after, an agent's run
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
// The screens and the hero's figures come from the demo's own data, so a new recording needs no edit here.
const fx = JSON.parse(readFileSync(join(root, "tooling/live-demo/fixtures.json"), "utf8"));
const answer = (path) => JSON.parse(fx.get[path].b);
const PROCESS = "Answer a customer ticket";
const proc = answer("/api/work/processes").processes.find((p) => p.name === PROCESS);
const TASK = "T-004"; // a task with a finished agent run
const task = answer(`/api/work/tasks/${TASK}`).task;
const PAGES = {
  processes: "/app/ai/processes",
  process: `/app/ai/processes/${proc.id}`,
  map: `/app/work/tasks/${task.id}/map`,
  home: "/app/home",
  // The first project's board, and a conversation in AI › Ask that answers from the company's documents.
  board: `/app/work/tasks?project=${answer("/api/work/projects").projects[0].id}`,
  ask: fx.pages.find((p) => /^\/app\/ai\/ask\?c=/.test(p)),
};
const { before, after } = proc.results;
const pct = (x) => Math.round(x * 100);
const days = (x) => `${Math.round(x * 10) / 10} d`;
const points = (a, b) => `${a >= b ? "+" : "−"}${Math.abs(pct(a) - pct(b))}`;
const FIGURES = {
  time: days(after.cycleDays),
  timeBefore: days(before.cycleDays),
  timeChange: `${after.cycleDays <= before.cycleDays ? "−" : "+"}${Math.abs(Math.round((1 - after.cycleDays / before.cycleDays) * 100))}%`,
  onTime: `${pct(after.onTimeRate)}%`,
  onTimeChange: points(after.onTimeRate, before.onTimeRate),
  ai: `${pct(after.aiShare)}%`,
  aiChange: points(after.aiShare, before.aiShare),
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
  const shot = async (path, height = 900) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: height + BAR }, deviceScaleFactor: 2 });
    await page.goto(BASE + path, { waitUntil: "networkidle" });
    await page.waitForTimeout(2500);
    const png = await page.screenshot({ type: "png", clip: { x: 0, y: BAR, width: 1440, height } });
    await page.close();
    return `data:image/png;base64,${png.toString("base64")}`;
  };
  // A crop of a 1440-wide screenshot (already without the notice bar): x, y, w, h in its CSS pixels, drawn at scale s.
  const crop = (src, x, y, w, h, s) =>
    `<div style="width:${w * s}px;height:${h * s}px;overflow:hidden;position:relative">` +
    `<img src="${src}" style="position:absolute;width:${1440 * s}px;left:${-x * s}px;top:${-y * s}px"></div>`;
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

  const shots = {
    processes: await shot(PAGES.processes),
    process: await shot(PAGES.process),
    map: await shot(PAGES.map),
  };

  // The hero: the promise on top, the product under it, two real results floating at its sides.
  await render(
    "hero.png",
    1280,
    720,
    `<style>
      body { width: 1280px; height: 720px; position: relative; }
      .stage { position: absolute; inset: 0; border-radius: 24px; overflow: hidden; background: var(--ground); }
      .top { position: absolute; left: 0; right: 0; top: 52px; text-align: center; }
      .brand { display: inline-flex; align-items: center; gap: 10px; font: 600 18px "Inter Tight"; letter-spacing: -.02em; }
      .brand img { width: 30px; height: 30px; border-radius: 8px; background: var(--surface); box-shadow: var(--shadow-card); padding: 3px; }
      h1 { margin: 22px 0 0; font: 600 56px/1.04 "Inter Tight"; letter-spacing: -.04em; }
      h1 span { color: var(--accent-text); }
      p { margin: 16px auto 0; font: 400 19px/1.5 Geist; color: var(--ink-soft); max-width: 640px; }
      .window { position: absolute; left: 150px; top: 282px; border-radius: 16px 16px 0 0; overflow: hidden;
        background: var(--surface); box-shadow: var(--shadow-popover); }
      .card { position: absolute; border-radius: 14px; overflow: hidden; background: var(--surface); box-shadow: var(--shadow-popover); }
      .metric { left: 56px; top: 438px; width: 250px; padding: 16px 18px; }
      .eyebrow { font: 500 11px Geist; letter-spacing: .08em; text-transform: uppercase; color: var(--ink-2); }
      .label { margin-top: 10px; font: 500 13px Geist; color: var(--ink-2); display: flex; justify-content: space-between; align-items: center; }
      .pill { height: 20px; padding: 0 8px; border-radius: 9999px; font: 600 12px/20px Geist; background: var(--ok-wash); color: var(--ok); }
      .big { margin-top: 6px; font: 600 38px/1 "Inter Tight"; letter-spacing: -.035em; font-variant-numeric: tabular-nums; }
      .big s { font: 500 16px Geist; color: var(--ink-2); margin-left: 8px; letter-spacing: 0; }
      .row { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--hairline); display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
      .row b { display: block; font: 600 17px "Inter Tight"; font-variant-numeric: tabular-nums; }
      .row b em { font: 600 11px Geist; color: var(--ok); font-style: normal; margin-left: 4px; }
      .row span { font: 400 12px Geist; color: var(--ink-2); }
      .agent { left: 930px; top: 410px; }
      .head { height: 44px; padding: 0 14px; border-bottom: 1px solid var(--hairline); display: flex; align-items: center; gap: 9px; }
      .tile { width: 24px; height: 24px; border-radius: 7px; background: var(--violet-wash); color: var(--violet-text);
        display: grid; place-items: center; font: 600 10px Geist; }
      .title { font: 600 13px Geist; flex: 1; }
      .title small { font: 400 12px Geist; color: var(--ink-2); margin-left: 5px; }
    </style>
    <div class="stage">
    <div class="top">
      <div class="brand"><img src="${logo}">Workaio</div>
      <h1>Work, redesigned with <span>AI</span>.</h1>
      <p>Design processes with AI, hand tasks to agents, and see whether it helped. Self-hosted and open source.</p>
    </div>
    <div class="window">${crop(shots.processes, 0, 0, 1440, 640, 0.6944)}</div>
    <div class="card metric">
      <div class="eyebrow">${PROCESS}</div>
      <div class="label">Time to done <span class="pill">${FIGURES.timeChange}</span></div>
      <div class="big">${FIGURES.time}<s>${FIGURES.timeBefore}</s></div>
      <div class="row"><div><span>On time</span><b>${FIGURES.onTime}<em>${FIGURES.onTimeChange}</em></b></div><div><span>Done with AI</span><b>${FIGURES.ai}<em>${FIGURES.aiChange}</em></b></div></div>
    </div>
    <div class="card agent">
      <div class="head"><span class="tile">AI</span><span class="title">Agent run<small>${TASK} · Fix a bug</small></span><span class="pill">Done</span></div>
      ${crop(shots.map, 965, 405, 250, 390, 0.74)}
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
