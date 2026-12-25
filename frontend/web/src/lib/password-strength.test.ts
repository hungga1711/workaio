import { describe, expect, it } from "vitest";
import { passwordProblem, passwordStrength } from "./password-strength";

describe("passwordStrength", () => {
  it("applies the server's rule first: length, bytes, letters and digits", () => {
    expect(passwordStrength("abc1")).toEqual({ level: 0, problem: "too_short", tip: null });
    expect(passwordStrength("abcdefghij").problem).toBe("letters_and_digits");
    expect(passwordStrength("1234567890").problem).toBe("letters_and_digits");
    // 30 Vietnamese letters with tone marks are 90 bytes: over bcrypt's 72.
    expect(passwordStrength(`a1${"ế".repeat(30)}`).problem).toBe("too_long");
    expect(passwordProblem("Passw0rd!dev")).toBeNull();
  });

  it("rates common words, keyboard runs, sequences, repeats and years as weak, and says why", () => {
    for (const pw of ["password1", "Password123", "P@ssw0rd1", "qwerty123", "1q2w3e4r", "abc12345", "iloveyou1", "Hunter2024", "matkhau123", "letmein99"]) {
      const s = passwordStrength(pw);
      expect(s.level, pw).toBe(1);
      expect(["common", "pattern"], pw).toContain(s.tip);
    }
    expect(passwordStrength("aaaaaaa1").level).toBe(1);
    expect(passwordStrength("aaaaaaa1").tip).toBe("pattern");
  });

  it("rates a password built from the person's own name, email or company as weak", () => {
    const s = passwordStrength("Minh1990acme", ["minh.nguyen@acme.vn", "Nguyễn Văn Minh", "Acme"]);
    expect(s.level).toBe(1);
    expect(s.tip).toBe("personal");
    expect(passwordStrength("Minh1990acme").level).toBeGreaterThan(1);
  });

  it("rises with length and variety", () => {
    expect(passwordStrength("kd8mqp2v").level).toBeLessThanOrEqual(2);
    expect(passwordStrength("kd8mqp2v").tip).toBe("longer");
    expect(passwordStrength("kd8#mQp2vL").level).toBeGreaterThanOrEqual(3);
    expect(passwordStrength("river-Lamp-42-quiet")).toEqual({ level: 4, problem: null, tip: null });
    expect(passwordStrength("correct horse battery staple 7").level).toBe(4);
    // The suite's own password: a common word with letters swapped, plus a short tail.
    expect(passwordStrength("Passw0rd!dev").level).toBeLessThanOrEqual(2);
  });

  it("does not count a short piece repeated over and over", () => {
    expect(passwordStrength("x7x7x7x7x7x7").level).toBeLessThanOrEqual(2);
  });
});
