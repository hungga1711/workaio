import { describe, expect, it } from "vitest";
import { defaultConfig, effectiveFeatures, readWorkspaceConfig } from "./config.js";

describe("defaults", () => {
  it("has chat, work and attendance on, and reads a row saved with the retired mode key", () => {
    const full = defaultConfig("Acme");
    expect(readWorkspaceConfig({ ...full, mode: "insights" })).toEqual(full);
    expect(effectiveFeatures(full)).toMatchObject({ chat: true, work: true, attendance: true });
  });
  it("reads a stored language this version does not offer as English", () => {
    expect(readWorkspaceConfig({ ...defaultConfig("Acme"), locale: "zh" }).locale).toBe("en");
    expect(readWorkspaceConfig(defaultConfig("Acme", "vi")).locale).toBe("vi");
  });
});

describe("features left out at deploy time (DISABLED_FEATURES)", () => {
  const c = defaultConfig("Acme", "en", "Europe/London", { assistant: true, monitoring: true });
  it("are all on by default, under their own names", () => {
    expect(effectiveFeatures(c, {})).toMatchObject({
      docs: true,
      whiteboards: true,
      calendar: true,
      time: true,
      ai: true,
      attendance: true,
      aiAssistant: true,
      aiMonitoring: true,
    });
  });

  it("outrank what the admin switched on", () => {
    const f = effectiveFeatures(c, { DISABLED_FEATURES: "time,ai,whiteboards" });
    expect(f).toMatchObject({ docs: true, calendar: true, whiteboards: false, time: false, ai: false, attendance: false, aiAssistant: false, aiMonitoring: false });
    // Chat and tasks cannot be left out.
    expect(effectiveFeatures(c, { DISABLED_FEATURES: "chat,work,tasks" })).toMatchObject({ chat: true, work: true });
  });
});
