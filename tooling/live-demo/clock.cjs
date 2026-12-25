/**
 * A shifted clock for recording the live demo at another moment than the real one (README, "Record again"):
 * `node --require tooling/live-demo/clock.cjs …` with CLOCK_OFFSET_MS moves `Date` in that process by so many
 * milliseconds (negative: back). The server, the seed scripts and the recorder's web app all load it, and Postgres
 * runs on the same offset, so every "now" agrees. Timers and durations are untouched. Does nothing without an offset.
 */
const offset = Number(process.env.CLOCK_OFFSET_MS ?? 0);
if (offset) {
  const Real = Date;
  // A function, not a subclass: `Date()` without `new` still answers, and dates stay instances of the one prototype.
  function ShiftedDate(...a) {
    if (!new.target) return new Real(Real.now() + offset).toString();
    return Reflect.construct(Real, a.length ? a : [Real.now() + offset], new.target);
  }
  ShiftedDate.prototype = Real.prototype;
  ShiftedDate.UTC = Real.UTC;
  ShiftedDate.parse = Real.parse;
  ShiftedDate.now = () => Real.now() + offset;
  Real.prototype.constructor = ShiftedDate;
  globalThis.Date = ShiftedDate;
}
