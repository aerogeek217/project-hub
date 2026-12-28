import type { Shared } from "../contracts/sync";

/*
 * What the owner set for each project on any of their computers: the limit on returns, and which
 * computers get a copy (B106, ADR 0098). `v` says how many times that was changed. So where a server
 * was put back and two versions of the settings came apart, it shows which computer knew more. No
 * clock says it, and taking a limit out counts as a change like any other.
 */
type Each<T> = Record<string, { v: number; to: T }>;
/** What counts of the two. `both` is for one that was changed on each side as many times. */
function latest<T>(a: Each<T> = {}, b: Each<T> = {}, both: (a: T, b: T) => T): Each<T> {
  const all = { ...a };
  for (const [id, one] of Object.entries(b)) {
    const had = all[id];
    if (!had || one.v > had.v) all[id] = one;
    else if (one.v === had.v) all[id] = { v: had.v, to: both(had.to, one.to) };
  }
  return all;
}
/** Of two limits the stricter one. */
export const latestReturns = (a: Shared["returns"], b: Shared["returns"]) =>
  latest(a, b, (one, other) =>
    one === null ? other : other === null ? one : Math.min(one, other),
  );
/** Of two lists of copies both, so that no computer loses one that the owner gave it. */
export const latestCopies = (a: Shared["copies"], b: Shared["copies"]) =>
  latest(a, b, (one, other) => [...new Set([...one, ...other])].sort().slice(0, 500));
/**
 * These with what the owner changed on this computer since. `n` is the number that these settings
 * get. A project that they say nothing of begins with that, so it's newer than all that was said of
 * it before it was taken out.
 */
export function withChanges<T>(
  all: Each<T> = {},
  mine: Readonly<Record<string, T>> = {},
  n = 1,
  isSame: (a: T, b: T) => boolean = (a, b) => a === b,
): Each<T> {
  const next = { ...all };
  for (const [id, to] of Object.entries(mine)) {
    const had = all[id];
    if (!had || !isSame(had.to, to)) next[id] = { v: had ? had.v + 1 : n, to };
  }
  return next;
}
