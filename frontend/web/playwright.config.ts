import { defineConfig } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  // In CI a spec that fails is run once more and reported as flaky when it then passes: two browsers typing into
  // one live draft on a shared runner lose a race now and then. Locally a failure stays a failure.
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  // The specs read Vietnamese labels; /setup and the sign-in pages follow the browser language, so pin it. `locale`
  // sets the browser's Accept-Language only: the header is given too so calls a spec makes itself (`page.request`)
  // ask for the same language, and what the server names for them (a new board's columns) reads as the page does.
  use: {
    baseURL,
    // Every browser the suite opens is the same device to the server (the web app's `wos_dev` cookie), so signing in
    // from a fresh context is not "a new device" with its notification and email. sign-in-security.spec.ts opens one
    // without it to see the notice.
    storageState: {
      cookies: [
        { name: "wos_dev", value: "e2e-suite-device-0000000000000000", domain: new URL(baseURL).hostname, path: "/", expires: -1, httpOnly: true, secure: false, sameSite: "Lax" },
      ],
      origins: [],
    },
    locale: "vi-VN",
    // The same Vietnamese company keeps Vietnamese time: /setup takes the browser's zone for the workspace, and the
    // specs' dates and "Theo công ty" labels are written for it, whatever zone the machine running them is in.
    timezoneId: "Asia/Ho_Chi_Minh",
    extraHTTPHeaders: { "accept-language": "vi-VN,vi;q=0.9" },
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
