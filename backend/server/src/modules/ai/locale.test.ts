import { describe, expect, it } from "vitest";
import { replyIn, replyLocale, requestLocale } from "./locale.js";
import { replyLanguage } from "./runtime.js";

const req = (l?: string) => ({ headers: l ? { "x-locale": l } : {} });

describe("answer language", () => {
  it("reads the interface language, English when unknown", () => {
    expect(requestLocale(req("en"))).toBe("en");
    expect(requestLocale(req("vi"))).toBe("vi");
    expect(requestLocale(req("vi-VN"))).toBe("vi");
    expect(requestLocale(req("fr"))).toBe("en");
    expect(requestLocale(req())).toBe("en");
  });
  it("prefers the question, then the interface language", () => {
    expect(replyLocale("T-104", req("vi"))).toBe("vi");
    expect(replyLocale("Who is late?", req("vi"))).toBe("en");
    expect(replyLocale("Ai đang trễ việc ở Engineering?", req("en"))).toBe("vi");
  });
  it("names each language in prompts", () => {
    expect(replyIn("en")).toBe("Reply in English.");
    expect(replyIn("vi")).toBe("Reply in Vietnamese.");
    expect(replyLanguage(req("vi"))).toBe("Vietnamese");
  });
});
