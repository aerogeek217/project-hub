import { readFileSync } from "node:fs";

/*
 * A clock that the test sets through a file, for a Hub in a process of its own
 * (PH-6). It is imported first, so everything after it reads this time.
 */
const file = process.argv[3] ?? "";
const Real = Date;
const now = () => Number(readFileSync(file, "utf8"));
class Clock extends Real {
  constructor(...args: unknown[]) {
    super(...((args.length ? args : [now()]) as [number]));
  }
  static override now = now;
}
globalThis.Date = Clock as DateConstructor;
