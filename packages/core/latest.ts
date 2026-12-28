import { type Change, mostBefore, type Shared } from "../contracts/sync";

/*
 * What the owner set for each project on any of their computers: the limit on returns, and which
 * computers get a copy (B106, ADR 0098). Each change has an ID and names those before it. So where a
 * server was put back and two versions of the settings came apart, it shows whether one of the two was
 * made by somebody who knew the other. If neither was, nobody can tell which came last: no clock says
 * it, and how often something was changed doesn't either. Then what is safer counts.
 */
type Each<T> = Readonly<Record<string, Change<T>>>;
/** Makes an ID out of a text, the same one for the same text, and none that another text has. */
export type IdOf = (text: string) => string;

const text = (one: unknown) => JSON.stringify(one);
/** Those before a change, the latest first. */
const before = (id: string, ...all: readonly Change<unknown>[]) =>
  [...new Set(all.flatMap((one) => [one.id, ...one.was]))]
    .filter((one) => one !== id)
    .slice(0, mostBefore);

/** The one that counts of two for the same project. `both`: what is to count where neither is later. */
function later<T>(
  a: Change<T>,
  b: Change<T>,
  both: (a: T, b: T) => T,
  makes: (of: string) => string,
): Change<T> {
  if (a.id === b.id) return b.was.length > a.was.length ? b : a;
  if (b.was.includes(a.id)) return b;
  if (a.was.includes(b.id)) return a;
  // In the same order on every computer, so that two which do this at once come to the same.
  const [one, other] = a.id < b.id ? [a, b] : [b, a];
  const to = both(one.to, other.to);
  const same = [one, other].find((it) => text(it.to) === text(to));
  const id = same?.id ?? makes(`${one.id} ${other.id}`);
  return { id, was: before(id, one, other), to };
}
function latest<T>(
  a: Each<T> = {},
  b: Each<T> = {},
  both: (a: T, b: T) => T,
  idOf: IdOf,
): Record<string, Change<T>> {
  const all = { ...a };
  for (const [project, one] of Object.entries(b)) {
    const had = all[project];
    all[project] = had ? later(had, one, both, (of) => idOf(`${project} ${of}`)) : one;
  }
  return all;
}
/** Of two limits the stricter one, where neither came after the other. */
export const latestReturns = (a: Shared["returns"], b: Shared["returns"], idOf: IdOf) =>
  latest(
    ...[a, b],
    (one, other) => (one === null ? other : other === null ? one : Math.min(one, other)),
    idOf,
  );
/** Of two lists of copies both, so that no computer loses one that the owner gave it. */
export const latestCopies = (a: Shared["copies"], b: Shared["copies"], idOf: IdOf) =>
  latest(a, b, (one, other) => [...new Set([...one, ...other])].sort().slice(0, 500), idOf);

/**
 * These with what the owner changed on this computer since. The same change on top of the same ones
 * has the same ID, so `idOf` has to know who makes it, and when.
 */
export function withChanges<T>(
  all: Each<T> = {},
  mine: Readonly<Record<string, T>> = {},
  idOf: IdOf,
): Record<string, Change<T>> {
  const next = { ...all };
  for (const [project, to] of Object.entries(mine)) {
    const had = all[project];
    if (had && text(had.to) === text(to)) continue;
    const id = idOf(`${project} ${had?.id ?? ""} ${text(to)}`);
    next[project] = { id, was: had ? before(id, had) : [], to };
  }
  return next;
}
