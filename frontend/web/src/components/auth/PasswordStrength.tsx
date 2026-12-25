"use client";

import { useT } from "@/lib/i18n/client";
import { cx } from "@/lib/ui";
import { passwordStrength, type StrengthLevel } from "@/lib/password-strength";

const LABEL = { 0: "auth.strength.level0", 1: "auth.strength.level1", 2: "auth.strength.level2", 3: "auth.strength.level3", 4: "auth.strength.level4" } as const;
const DETAIL = {
  too_short: "auth.strength.tooShort",
  too_long: "auth.strength.tooLong",
  letters_and_digits: "auth.strength.lettersDigits",
  common: "auth.strength.common",
  personal: "auth.strength.personal",
  pattern: "auth.strength.pattern",
  longer: "auth.strength.longer",
} as const;
// Red only for what the server would refuse; amber while it is guessable; green once it is not.
const FILL: Record<StrengthLevel, string> = { 0: "bg-danger-fill", 1: "bg-warn-fill", 2: "bg-warn-fill", 3: "bg-ok-fill", 4: "bg-ok-fill" };
const INK: Record<StrengthLevel, string> = { 0: "text-block", 1: "text-warn", 2: "text-warn", 3: "text-ok", 4: "text-ok" };

/**
 * The meter under a "new password" field: four segments and, in words, how strong it is and the one thing that
 * would help (never colour alone). `context` is what else the person typed (email, name): a password made of it is
 * weak. The words are a live region, so a screen reader hears the change after typing stops.
 */
export function PasswordStrength({ value, context, id }: { value: string; context?: readonly string[]; id?: string }) {
  const tx = useT();
  if (!value) return <p id={id} className="text-ink-2 m-0 min-h-[28px] text-xs font-normal" aria-live="polite" />;
  const s = passwordStrength(value, context);
  const detail = s.problem ?? s.tip;
  // A refused password still fills one segment, so the bar is never empty while there is text.
  const filled = Math.max(1, s.level);
  return (
    <div className="grid min-h-[28px] content-start gap-1.5 font-normal">
      <div className="grid grid-cols-4 gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={cx("h-1 rounded-full", i <= filled ? FILL[s.level] : "bg-progress-track")} />
        ))}
      </div>
      <p id={id} className="text-ink-2 m-0 text-xs" aria-live="polite">
        <span className="sr-only">{tx("auth.strength.label")} </span>
        <b className={cx("font-semibold", INK[s.level])}>{tx(LABEL[s.level])}</b>
        {detail ? <> · {tx(DETAIL[detail])}</> : null}
      </p>
    </div>
  );
}
