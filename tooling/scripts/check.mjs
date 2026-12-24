#!/usr/bin/env node
// Every check that needs no database, side by side: lint, format, shell scripts, the generated documents, types and
// the unit tests of the web app and the contracts. `pnpm check` before a push; CI's `checks` job runs the same file.
// Each one's output is kept and printed only when it fails, so the failures are the last thing on screen.
import { spawn, spawnSync } from "node:child_process";

const sh = (cmd) =>
  new Promise((done) => {
    const started = Date.now();
    const child = spawn(cmd, { shell: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FORCE_COLOR: "0" } });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => done({ code, out, seconds: Math.round((Date.now() - started) / 1000) }));
  });

// The generated documents are read from the packages' build output (CI's setup has just built it).
if (!process.env.CI) {
  const built = spawnSync("pnpm", ["build:packages"], { stdio: "inherit" });
  if (built.status !== 0) process.exit(built.status ?? 1);
}

const checks = {
  lint: "pnpm lint",
  format: "pnpm format:check",
  types: "pnpm -r typecheck",
  "unit tests (web, contracts)": "pnpm --filter @workaio/web --filter @workaio/contracts test",
  "event catalog": "node tooling/scripts/events-catalog.mjs --check",
  "OpenAPI document": "node tooling/scripts/openapi.mjs --check",
};
if (spawnSync("shellcheck", ["--version"], { stdio: "ignore" }).status === 0) checks["shell scripts"] = "git ls-files -z '*.sh' | xargs -0 shellcheck -S style";
else if (process.env.CI) checks["shell scripts"] = "echo 'shellcheck is not installed' && exit 1";
else console.log("  skip  shell scripts (shellcheck is not installed; CI runs it)");

const results = await Promise.all(
  Object.entries(checks).map(async ([name, cmd]) => {
    const r = await sh(cmd);
    console.log(`  ${r.code === 0 ? "ok  " : "FAIL"}  ${name} (${r.seconds}s)`);
    return { name, cmd, ...r };
  }),
);
const failed = results.filter((r) => r.code !== 0);
for (const r of failed) console.log(`\n──── ${r.name}: ${r.cmd}\n${r.out.trimEnd()}`);
if (failed.length) {
  console.log(`\n${failed.length} of ${results.length} failed: ${failed.map((r) => r.name).join(", ")}`);
  process.exit(1);
}
