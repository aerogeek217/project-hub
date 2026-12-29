import type { Change } from "../contracts/sync";

/*
 * What the owner set for each project on any of their computers: the limit on returns, and which
 * computers get a copy (B106, ADR 0098). Each names the settings that it came with. So where a server
 * was put back and two versions of the settings came apart, it shows what was changed in either of
 * them since then. If both changed the same one, nobody can tell which came last: no clock says it,
 * and how often something was changed doesn't either. Then what is safer counts.
 */
type Each<T> = Readonly<Record<string, Change<T>>>;
/** What the owner changed on this computer, and by which settings it went then. */
export type Mine<T> = Readonly<Record<string, { on: number; to: T }>>;
/** What counts where both changed the same. */
type Both<T> = (a: T, b: T) => T;
const isSame = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Of two limits the stricter one. One that was taken out is none. */
export const stricter: Both<number | null> = (a, b) =>
  a === null ? b : b === null ? a : Math.min(a, b);
/** Of two lists of copies all of both, so that no computer loses one that the owner gave it. */
export const eachCopy: Both<string[]> = (a, b) => [...new Set([...a, ...b])].sort().slice(0, 500);

/** Where two versions of the settings come together: up to which both are the same, and what is next. */
type Meeting = { split: number; next: number };
/** Two versions together. */
export function meet<T>(
  theirs: Each<T> = {},
  ours: Each<T> = {},
  { split, next }: Meeting,
  both: Both<T>,
): Record<string, Change<T>> {
  const all = { ...theirs };
  for (const [project, our] of Object.entries(ours)) {
    const their = all[project];
    if (their && isSame(their.to, our.to)) continue;
    const isLater = our.n > split;
    if (!their || (isLater && their.n <= split))
      all[project] = isLater ? { n: next, to: our.to } : our;
    else if (isLater || their.n <= split) all[project] = { n: next, to: both(their.to, our.to) };
  }
  return all;
}
/** This version on top of another one that it passes over. */
export const onOther = <T>(ours: Each<T> = {}, { split, next }: Meeting) =>
  Object.fromEntries(
    Object.entries(ours).map(([project, one]) => [
      project,
      one.n > split ? { ...one, n: next } : one,
    ]),
  );
/**
 * These with what the owner changed on this computer, which comes with the settings `next`. Another
 * computer can have changed the same before this one heard of it, and then neither came after the
 * other.
 */
export function withMine<T>(
  all: Each<T> = {},
  mine: Mine<T> = {},
  next: number,
  both: Both<T>,
): Record<string, Change<T>> {
  const now = { ...all };
  for (const [project, { on, to }] of Object.entries(mine)) {
    const had = all[project];
    const one = had && had.n > on ? both(had.to, to) : to;
    if (!had || !isSame(had.to, one)) now[project] = { n: next, to: one };
  }
  return now;
}
/** What of the owner's changes here isn't in these. */
export const notIn = <T>(mine: Mine<T> = {}, all: Each<T> = {}, both: Both<T>): Mine<T> => {
  const now = withMine(all, mine, 0, both);
  return Object.fromEntries(Object.entries(mine).filter(([project]) => now[project]?.n === 0));
};
