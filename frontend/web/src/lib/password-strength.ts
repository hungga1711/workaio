/**
 * How hard a new password is to guess, for the meter under every "new password" field. Small on purpose (no
 * dictionary library): it applies the server's rule first (backend/packages/shared/src/password-policy.ts: 8+
 * characters, at most 72 bytes, letters and digits), then discounts what guessers try first: common words, keyboard
 * runs, sequences, repeats, years and the person's own name or email. The server stays the judge: it also refuses the
 * most common passwords from its built-in list (and, when the operator turned it on, ones found in breaches).
 */
export type StrengthLevel = 0 | 1 | 2 | 3 | 4;
export type StrengthProblem = "too_short" | "too_long" | "letters_and_digits";
export type StrengthTip = "common" | "personal" | "pattern" | "longer" | null;
export interface Strength {
  /** 0: the server would refuse it (see `problem`); 1 weak, 2 fair, 3 good, 4 strong. */
  level: StrengthLevel;
  problem: StrengthProblem | null;
  /** The one thing that would help most. */
  tip: StrengthTip;
}

// Bases guessers start from, without their digits ("password1", "P@ssw0rd!" and "qwerty123" all reduce to one).
const WORDS = (
  "password passwort matkhau iloveyou anhyeuem emyeuanh letmein welcome admin administrator login master monkey dragon sunshine princess football baseball " +
  "superman batman michael jordan charlie shadow hunter trustno freedom whatever starwars summer winter spring autumn secret changeme default guest " +
  "hello test demo user root pass qwerty qwertz azerty asdf zxcv company office workaio workspace computer internet killer soccer hockey ranger " +
  "ginger pepper cookie cheese banana orange flower purple yellow silver golden diamond mustang harley yankees google samsung iphone android " +
  "vietnam saigon hanoi love baby angel lovely jesus"
).split(" ");
const ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm", "1234567890", "1qaz2wsx3edc4rfv", "qazwsxedc", "1q2w3e4r5t6y", "abcdefghijklmnopqrstuvwxyz"];
const LEET: Record<string, string> = { "0": "o", "1": "l", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };

const utf8Bytes = (s: string) => new TextEncoder().encode(s).length;

export function passwordProblem(pw: string): StrengthProblem | null {
  if (pw.length < 8) return "too_short";
  if (pw.length > 128 || utf8Bytes(pw) > 72) return "too_long";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "letters_and_digits";
  return null;
}

/** Marks the characters of `s` covered by a run of 3+ along one of the rows (either direction). */
function markRuns(s: string, used: boolean[]): boolean {
  let any = false;
  for (const row of ROWS) {
    for (const line of [row, [...row].reverse().join("")]) {
      let start = 0;
      while (start < s.length) {
        let len = 1;
        const at = line.indexOf(s[start]!);
        while (at >= 0 && start + len < s.length && line[at + len] === s[start + len]) len++;
        if (at >= 0 && len >= 3) {
          for (let i = start; i < start + len; i++) used[i] = true;
          any = true;
          start += len;
        } else start++;
      }
    }
  }
  return any;
}

function markAll(s: string, needle: string, used: boolean[]): boolean {
  let any = false;
  for (let i = s.indexOf(needle); i >= 0; i = s.indexOf(needle, i + 1)) {
    for (let j = i; j < i + needle.length; j++) used[j] = true;
    any = true;
  }
  return any;
}

/**
 * `context`: what the person typed elsewhere on the form (email, name, company); a password built from it is weak.
 */
export function passwordStrength(pw: string, context: readonly string[] = []): Strength {
  const problem = passwordProblem(pw);
  if (problem) return { level: 0, problem, tip: null };

  const lower = pw.toLowerCase();
  const plain = [...lower].map((ch) => LEET[ch] ?? ch).join("");
  const used = new Array<boolean>(lower.length).fill(false);
  // Each predictable piece is worth a few bits however long it is.
  let bits = 0;
  let common = false;
  let personal = false;
  let pattern = false;

  for (const raw of context) {
    for (const token of raw.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
      if (token.length < 3) continue;
      if (markAll(lower, token, used) || markAll(plain, token, used)) {
        personal = true;
        bits += 4;
      }
    }
  }
  for (const w of WORDS) {
    if (markAll(lower, w, used) || markAll(plain, w, used)) {
      common = true;
      bits += 7;
    }
  }
  // Years and repeated characters ("2024", "aaaa").
  for (const m of lower.matchAll(/(19|20)\d\d|(.)\2{2,}/g)) {
    for (let i = m.index; i < m.index + m[0].length; i++) used[i] = true;
    pattern = true;
    bits += 5;
  }
  if (markRuns(lower, used)) {
    pattern = true;
    bits += 5;
  }

  // What is left counts in full: each character by the size of the set it comes from.
  let pool = 0;
  const rest = [...pw].filter((_, i) => !used[i]);
  if (rest.some((c) => /[a-z]/.test(c))) pool += 26;
  if (rest.some((c) => /[A-Z]/.test(c))) pool += 26;
  if (rest.some((c) => /\d/.test(c))) pool += 10;
  if (rest.some((c) => /[^A-Za-z0-9]/.test(c))) pool += 33;
  // A repeated leftover adds little ("xyxyxyxy").
  const distinct = new Set(rest).size;
  bits += Math.min(rest.length, distinct * 2) * Math.log2(Math.max(pool, 2));

  const level: StrengthLevel = bits < 30 ? 1 : bits < 45 ? 2 : bits < 62 ? 3 : 4;
  const tip: StrengthTip = level >= 3 ? null : personal ? "personal" : common ? "common" : pattern ? "pattern" : "longer";
  return { level, problem: null, tip };
}
