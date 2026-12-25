import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { breachCount, onlineBreachCheckEnabled, passwordProblem, passwordRejection } from "./password-policy.js";

const sha1 = (s: string) => createHash("sha1").update(s).digest("hex").toUpperCase();
/** A range answer as Have I Been Pwned gives it: suffixes of other hashes, padding rows (count 0), and maybe ours. */
const range = (pw: string, count: number | null) =>
  ["0018A45C4D1DEF81644B54AB7F969B88D65:1", "00D4F6E8FA6EECAD2A3AA415EEC418D38EC:0", ...(count === null ? [] : [`${sha1(pw).slice(5)}:${count}`])].join("\r\n");
const answering = (body: string, status = 200) => vi.fn(async () => new Response(body, { status })) as unknown as typeof fetch;

describe("passwordProblem", () => {
  it("keeps the rule: length, bytes, letters and digits", () => {
    expect(passwordProblem("abc1")?.reason).toBe("too_short");
    expect(passwordProblem("abcdefghij")?.reason).toBe("letters_and_digits");
    expect(passwordProblem("1234567890")?.reason).toBe("letters_and_digits");
    expect(passwordProblem(`a1${"ế".repeat(30)}`)?.reason).toBe("too_long");
    expect(passwordProblem("Passw0rd!dev")).toBeNull();
    expect(passwordProblem("river-Lamp-42-quiet")).toBeNull();
  });

  it("refuses the most common passwords without any network, whatever the case or trailing punctuation", () => {
    for (const pw of ["password1", "Password1", "PASSWORD123", "qwerty123", "1q2w3e4r", "abc12345", "Password1!", "matkhau123", "iloveyou1"]) {
      expect(passwordProblem(pw)?.reason, pw).toBe("common");
    }
    expect(passwordProblem("password1")?.message).toMatch(/harder to guess/);
  });
});

describe("online breach check (Have I Been Pwned, k-anonymity)", () => {
  it("is off unless PASSWORD_BREACH_CHECK=hibp", () => {
    expect(onlineBreachCheckEnabled(undefined)).toBe(false);
    expect(onlineBreachCheckEnabled("")).toBe(false);
    expect(onlineBreachCheckEnabled("off")).toBe(false);
    expect(onlineBreachCheckEnabled("hibp")).toBe(true);
    expect(onlineBreachCheckEnabled(" HIBP ")).toBe(true);
  });

  it("sends only the first five characters of the SHA-1, asks for padding, and finds the suffix", async () => {
    const pw = "river-Lamp-42-quiet";
    const f = answering(range(pw, 37));
    expect(await breachCount(pw, { fetch: f })).toBe(37);
    const [url, init] = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${sha1(pw).slice(0, 5)}`);
    expect(url).not.toContain(sha1(pw).slice(5, 12));
    expect((init.headers as Record<string, string>)["add-padding"]).toBe("true");
    expect(JSON.stringify(init)).not.toContain(pw);
  });

  it("reads a password that is absent, or present only as padding, as not breached", async () => {
    expect(await breachCount("river-Lamp-42-quiet", { fetch: answering(range("x", null)) })).toBe(0);
    expect(await breachCount("river-Lamp-42-quiet", { fetch: answering(range("river-Lamp-42-quiet", 0)) })).toBe(0);
  });

  it("never blocks when the service fails, answers an error or is too slow", async () => {
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const slow = ((_u: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("timeout", "TimeoutError"))))) as unknown as typeof fetch;
    expect(await breachCount("river-Lamp-42-quiet", { fetch: down })).toBeNull();
    expect(await breachCount("river-Lamp-42-quiet", { fetch: answering("", 503) })).toBeNull();
    expect(await breachCount("river-Lamp-42-quiet", { fetch: slow, timeoutMs: 20 })).toBeNull();
    expect(await passwordRejection("river-Lamp-42-quiet", { online: true, fetch: down })).toBeNull();
  });

  it("passwordRejection: the rule first (no request), the network only when turned on, a breach with what to do", async () => {
    const pw = "river-Lamp-42-quiet";
    const f = answering(range(pw, 5));
    expect((await passwordRejection("password1", { online: true, fetch: f }))?.reason).toBe("common");
    expect(await passwordRejection(pw, { online: false, fetch: f })).toBeNull();
    expect(f).not.toHaveBeenCalled();
    const r = await passwordRejection(pw, { online: true, fetch: f });
    expect(r?.reason).toBe("breached");
    expect(r?.message).toMatch(/Choose a different one/);
    expect(await passwordRejection(pw, { online: true, fetch: answering(range(pw, null)) })).toBeNull();
  });
});
