import { describe, expect, it } from "vitest";
import type { T } from "@/lib/i18n/core";
import { failureKind } from "@/components/workflows/run/helpers";
import { safetyNote, sensitiveBlocked } from "./ai-spend";

// The key and its parameters, so a test reads which message was chosen and with what.
const t = ((key: string, p?: Record<string, unknown>) => (p ? `${key}(${Object.values(p).join("|")})` : key)) as unknown as T;

describe("safetyNote", () => {
  it("says nothing when the safety net did nothing", () => {
    expect(safetyNote(t, null)).toBeNull();
    expect(safetyNote(t, undefined)).toBeNull();
  });

  it("names what was hidden from the AI, or what went with a warning", () => {
    expect(safetyNote(t, { action: "redact", kinds: ["card"] })).toBe("aiw.safety.redacted(aiw.sensitive.card)");
    expect(safetyNote(t, { action: "warn", kinds: ["card", "keyword"] })).toBe("aiw.safety.warned(aiw.sensitive.card, aiw.sensitive.keyword)");
  });

  it("tells about the answer on its own line: masked under redact, flagged under warn", () => {
    expect(safetyNote(t, { action: "redact", kinds: [], answer: ["card"] })).toBe("aiw.safety.answerRedacted(aiw.sensitive.card)");
    expect(safetyNote(t, { action: "warn", kinds: [], answer: ["secret"] })).toBe("aiw.safety.answerWarned(aiw.sensitive.secret)");
    expect(safetyNote(t, { action: "redact", kinds: ["contacts"], answer: ["card"] })).toBe(
      "aiw.safety.redacted(aiw.sensitive.contacts) aiw.safety.answerRedacted(aiw.sensitive.card)",
    );
  });

  it("tells about an image that was withheld, and one that went to the AI unread", () => {
    expect(safetyNote(t, { action: "redact", kinds: ["card"], imagesWithheld: 1 })).toBe("aiw.safety.redacted(aiw.sensitive.card) aiw.safety.imageWithheld");
    expect(safetyNote(t, { action: "redact", kinds: [], imagesUnread: 1 })).toBe("aiw.safety.imageUnread");
  });
});

describe("sensitiveBlocked", () => {
  it("is the refusal's message for a 422 sensitive_blocked, and nothing for any other error", () => {
    expect(sensitiveBlocked(t, { status: 422, body: { error: "sensitive_blocked", kinds: ["card"] } })).toBe("aiw.safety.blocked(aiw.sensitive.card)");
    expect(sensitiveBlocked(t, { status: 422, body: { error: "images_unsupported" } })).toBeNull();
    expect(sensitiveBlocked(t, new Error("x"))).toBeNull();
  });
});

describe("failureKind", () => {
  it("reads a run the data safety net stopped as that, whatever its error text says", () => {
    expect(failureKind("the company's safety net blocked this step", { by: "safety" })).toBe("safety");
    expect(failureKind("step ran over the time limit", { by: "safety" })).toBe("safety");
  });

  it("keeps the engine's other stops and plain errors apart", () => {
    expect(failureKind("the run went over its time limit", null)).toBe("time");
    expect(failureKind('the check "QA" did not pass: typo')).toBe("check");
    expect(failureKind("the AI step failed (500)")).toBeNull();
    expect(failureKind(null, null)).toBeNull();
  });
});
