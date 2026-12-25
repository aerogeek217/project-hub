/*
 * How often something may be asked for that Hub is busy with for a moment (B162, ADR 0084). An
 * agent chooses the name of its session, so everyone on one access counts together as well. Kept in
 * memory only, and what is refused doesn't count.
 */

const minute = 60_000;

export class HowOften {
  private asked = new WeakMap<object, { at: number; session: string }[]>();
  constructor(private most: { session: number; access: number }) {}

  /** How many seconds this one has to wait, or 0 where it may go on, and then it counts. */
  wait(access: object, session: string, now: number): number {
    // A clock that was set back leaves nothing behind that would count for longer.
    const last = (this.asked.get(access) ?? []).filter(({ at }) => Math.abs(now - at) < minute);
    this.asked.set(access, last);
    const until = (all: typeof last, most: number) => (all.at(-most)?.at ?? now - minute) + minute;
    const own = last.filter((one) => one.session === session);
    const wait = Math.max(until(own, this.most.session), until(last, this.most.access)) - now;
    if (wait > 0) return Math.ceil(wait / 1000);
    last.push({ at: now, session });
    return 0;
  }
}
