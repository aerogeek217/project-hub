import { z } from "zod";
import { type Cost, days, limits } from "./limits";
import type { Storage } from "./storage";

/*
 * What keys used of the day (B102, ADR 0094). All of them are in one row, so a call reads one and
 * writes one, and what all keys used together is always known. Nothing of it is only in memory: a
 * host lets go of that after a few quiet seconds, and a count that was kept there would begin anew
 * each time.
 */
const cost = z.strictObject({
  ...{ requests: z.number(), read: z.number(), written: z.number(), bytes: z.number() },
});
const used = z.strictObject({
  /** The day in UTC, as Cloudflare counts it. */
  day: z.string(),
  all: cost,
  keys: z.record(
    z.string(),
    z.strictObject({
      /** What it used that day. */
      ...{ spent: cost },
      /** When its last minute began, in milliseconds, and its calls since. */
      ...{ since: z.number(), minute: z.number() },
      /** It has what another key used before it, and nobody called with it yet. */
      unused: z.literal(true).optional(),
    }),
  ),
});
type Used = z.infer<typeof used>;
const nothing: Cost = { requests: 0, read: 0, written: 0, bytes: 0 };
export const sum = (a: Cost, b: Cost): Cost => ({
  ...{ requests: a.requests + b.requests, read: a.read + b.read },
  ...{ written: a.written + b.written, bytes: a.bytes + b.bytes },
});
/** The same so many times. */
export const times = (n: number, { requests, read, written, bytes }: Cost): Cost => ({
  ...{ requests: n * requests, read: n * read, written: n * written, bytes: n * bytes },
});
const within = (a: Cost, most: Cost) =>
  a.requests <= most.requests &&
  a.read <= most.read &&
  a.written <= most.written &&
  a.bytes <= most.bytes;
const day = 24 * 60 * 60_000;
const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

/** Why a key can't go on for now, and for how many seconds. */
export type Wait = { why: "minute" | "day" | "all"; after: number };

export class Days {
  readonly #at: Storage;
  constructor(at: Storage) {
    this.#at = at;
    if (at.run("SELECT 1 FROM sqlite_master WHERE type='table' AND name='used'").length) return;
    at.once(() => {
      at.run("CREATE TABLE used(one INTEGER PRIMARY KEY CHECK(one=1),what TEXT NOT NULL) STRICT");
      this.#keep(this.#before());
      at.run("DROP TABLE IF EXISTS calls");
    });
  }
  /** The calls as they were counted before, with a row for each key. Each stands for a look. */
  #before(): Used {
    const none: Used = { day: "", all: nothing, keys: {} };
    const has = "SELECT 1 FROM sqlite_master WHERE type='table' AND name='calls'";
    if (!this.#at.run(has).length) return none;
    const calls = this.#at.run("SELECT * FROM calls ORDER BY day");
    return calls.reduce<Used>((before, row) => {
      const spent = times(Number(row.today), { ...nothing, requests: 2, written: 1 });
      const [since, minute] = [Number(row.since), Number(row.minute)];
      const { keys, all } = row.day === before.day ? before : this.#next(before, String(row.day));
      const mine = { spent, since, minute };
      return {
        day: String(row.day),
        all: sum(all, spent),
        keys: { ...keys, [String(row.id)]: mine },
      };
    }, none);
  }
  #keep(is: Used) {
    this.#at.run(
      "INSERT INTO used VALUES(1,?) ON CONFLICT DO UPDATE SET what=excluded.what",
      JSON.stringify(is),
    );
  }
  /** Another day, on which nobody used anything yet. When each was last heard from stays. */
  #next({ keys }: Used, day: string): Used {
    const anew = Object.entries(keys).map(([id, one]) => [id, { ...one, spent: nothing }]);
    return { day, all: nothing, keys: Object.fromEntries(anew) };
  }
  #is(): Used {
    const [row] = this.#at.run("SELECT what FROM used WHERE one=1");
    return used.parse(JSON.parse(String(row?.what)));
  }
  /** When each key was last heard from, in milliseconds, to within a minute. */
  heard(): ReadonlyMap<string, number> {
    const called = Object.entries(this.#is().keys).filter(([, { unused }]) => !unused);
    return new Map(called.map(([id, { since }]) => [id, since]));
  }
  /** Why a call with that key is over a limit already, so that turning it away takes one row. */
  over(id: string, costs: Cost, now: number): Wait | undefined {
    return this.#after(id, costs, now, true).wait;
  }
  /**
   * Takes that from what a key and all of them together have left today, or says why it can't, and
   * then takes nothing. With `call` it's counted as another call in this minute too.
   */
  takes(id: string, costs: Cost, now: number, call = false): Wait | undefined {
    const { wait, next } = this.#after(id, costs, now, call);
    if (!wait) this.#keep(next);
    return wait;
  }
  #after(id: string, costs: Cost, now: number, call: boolean): { wait?: Wait; next: Used } {
    const had = this.#is();
    // A clock that is behind doesn't bring back a day that is over. One more than a day ahead comes
    // from a clock that was wrong, and would hold every key back until then.
    const today = dayOf(now);
    const is = today > had.day || had.day > dayOf(now + day) ? this.#next(had, today) : had;
    const mine = is.keys[id] ?? { spent: nothing, since: now, minute: 0 };
    const same = now >= mine.since && now - mine.since < 60_000;
    const { since, minute } = same || !call ? mine : { since: now, minute: 0 };
    const no = (why: Wait["why"], until: number) => ({
      wait: { why, after: Math.max(1, Math.ceil((until - now) / 1000)) },
      next: is,
    });
    if (call && minute >= limits.minute) return no("minute", since + 60_000);
    const midnight = Date.parse(`${is.day}T00:00:00Z`) + day;
    const [spent, all] = [sum(mine.spent, costs), sum(is.all, costs)];
    if (!within(spent, days.key)) return no("day", midnight);
    if (!within(all, days.all)) return no("all", midnight);
    const counted = { spent, since, minute: minute + (call ? 1 : 0) };
    return { next: { ...is, all, keys: { ...is.keys, [id]: counted } } };
  }
  /**
   * A new key goes on with what the one before it used that day and in its last minute, so that nobody
   * gets another day with it. When that one was last heard from says nothing of the new one.
   * Only those in `stay` are kept, besides.
   */
  begins(id: string, before: string | undefined, stay: ReadonlySet<string>) {
    const is = this.#is();
    const mine = before === undefined ? undefined : is.keys[before];
    const keys = Object.entries(is.keys).filter(([one]) => stay.has(one));
    if (mine) keys.push([id, { ...mine, unused: true }]);
    this.#keep({ ...is, keys: Object.fromEntries(keys) });
  }
}
