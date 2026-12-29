import { type Change, mostCopies, mostOver, mostTimes } from "../contracts/sync";

/*
 * What the owner set for each project on any of their computers: the limit on returns, and which
 * computers get a copy (B106, ADR 0098). Each time they set one has an ID, and names those before it
 * that this computer knew of. So of two versions that came apart, it shows which of the two knew the
 * other. Where neither did, nobody can tell which came last: no clock says it, and how often
 * something was changed doesn't either. Then both stay, and what is safer counts until the owner sets
 * it again. Putting the same together once more changes nothing, so an answer can be lost.
 */
type Each<T> = Readonly<Record<string, Change<T>>>;

/** Of two limits the stricter one. One that was taken out is none. */
const stricter = (a: number | null, b: number | null) =>
  a === null ? b : b === null ? a : Math.min(a, b);
/** The limit that counts: `null` where the owner took it out, and nothing where they never set one. */
export const limitIn = (one: Change<number | null> | undefined): number | null | undefined =>
  one?.on.map(({ to }) => to).reduce(stricter);
/** Who gets a copy: all of them, so that no computer loses one that the owner gave it. */
export const copiesIn = (one: Change<string[]> | undefined): string[] | undefined =>
  one && [...new Set(one.on.flatMap(({ to }) => to))].sort().slice(0, mostCopies);

const keyOf = ({ id, to }: { id: string; to: unknown }) => `${id} ${JSON.stringify(to)}`;
function together<T>(all: readonly Change<T>[]): Change<T> {
  const over = new Set(all.flatMap(({ off }) => off));
  const each = new Map<string, Change<T>["on"][number]>();
  // Two computers can hold a limit under the same ID and not agree how strict it is (trusting.ts).
  for (const one of all.flatMap(({ on }) => on)) each.set(keyOf(one), one);
  const left = [...each.values()].filter(({ id }) => !over.has(id));
  // Two can't each have come after the other, but somebody can say so. No limit is lost by that.
  const on = left.length ? left : [...each.values()];
  for (const { id } of on) over.delete(id);
  return { on: on.slice(-mostTimes), off: [...over].slice(-mostOver) };
}
/** All of these together, by project. */
export function eachOf<T>(...all: readonly (Each<T> | undefined)[]): Record<string, Change<T>> {
  const ids = new Set(all.flatMap((one) => Object.keys(one ?? {})));
  return Object.fromEntries(
    [...ids].map((id) => [id, together(all.flatMap((one) => one?.[id] ?? []))]),
  );
}
/** What the owner sets now, in the place of all that is known of it here. */
export function setNow<T>(id: string, to: T, had: Change<T> | undefined): Change<T> {
  const { on, off } = had ?? { on: [], off: [] };
  return { on: [{ id, to }], off: [...off, ...on.map((one) => one.id)].slice(-mostOver) };
}
/** Those of the owner's changes that these don't have in them. */
export const notIn = <T>(ours: Each<T> = {}, all: Each<T> = {}): Record<string, Change<T>> =>
  Object.fromEntries(
    Object.entries(ours).filter(([project, { on, off }]) => {
      const there = all[project];
      const known = new Set(there?.on.map(keyOf));
      const isKnown = (one: (typeof on)[number]) =>
        there?.off.includes(one.id) || known.has(keyOf(one));
      return !on.every(isKnown) || there?.on.some(({ id }) => off.includes(id));
    }),
  );
