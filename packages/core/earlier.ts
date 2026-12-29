import type { Preferences } from "../contracts/preferences";
import type { Change, Numbered, Pause } from "../contracts/sync";
import { eachOf } from "./latest";
import { together } from "./pauses";
import { bothLists, sameLists } from "./preferences";
import type { Settled } from "./trust";

/*
 * What counted on this computer before it took the settings of another one (B106, ADR 0098). It can
 * hear later that the owner had removed that one by then. So it goes back to this, with what the
 * owner changed here since, and leaves out what came with those settings.
 */
export type Signed = Numbered & { by: string };
/** What the owner changed on this computer. */
export type Mine = {
  pause?: Pause | undefined;
  returns?: Record<string, Change<number | null>> | undefined;
  copies?: Record<string, Change<string[]>> | undefined;
};
export type Earlier = {
  /** When this computer took the settings after it, by its clock. */
  at: number;
  /** Those that it took then, and the ones that it put on top of them itself. */
  took: Signed[];
  own: Numbered[];
  /** The ones that counted until then. None where it went by the first ones of all. */
  settled?: (Settled & { passed: string[] }) | undefined;
  /** The owner's lists and limits as they were here. */
  lists: Preferences;
  limits: Record<string, number>;
  /** What was known then of projects of which the settings said nothing any more. */
  gone: Pick<Mine, "returns" | "copies">;
  /** Whether the owner had to say then which lists count. */
  asked: boolean;
  /** The lists as they were here last, so that what the owner changed of them since can be told. */
  last: Preferences;
  /** What else the owner changed here since. */
  mine: Mine;
};
/** So many are kept: the oldest and the latest ones. And an old one no longer than two days. */
const most = 3;
const keeps = 2 * 24 * 60 * 60_000;
const mostTaken = 20;

export const eachMine = (a: Mine, b: Mine): Mine => ({
  pause: together(a.pause, b.pause),
  returns: eachOf(a.returns, b.returns),
  copies: eachOf(a.copies, b.copies),
});
/** What the lists would be, had this computer never taken those. */
export const listsOf = ({ last, lists }: Earlier, now: Preferences): Preferences =>
  sameLists(last, now) ? lists : bothLists(last, lists, now);
/** The same with what the owner changed since, before that is part of the settings. */
export const withMine = (all: readonly Earlier[], mine: Mine, own?: Numbered): Earlier[] =>
  all.map((one, i) => ({
    ...{ ...one, mine: eachMine(one.mine, mine) },
    own: own && i === all.length - 1 ? [...one.own, own].slice(-mostTaken) : one.own,
  }));
/** Another computer's settings take the place of those that counted. `now`: the lists since then. */
export function withEarlier(
  all: readonly Earlier[],
  next: Omit<Earlier, "own" | "last">,
  now: Preferences,
): Earlier[] {
  const [first, ...rest] = [
    ...all.map((one) => ({ ...one, lists: listsOf(one, next.lists), last: now })),
    { ...next, own: [], last: now },
  ];
  if (!first) return [];
  // The owner would have removed that computer long ago.
  if (rest[0] && rest[0].at < next.at - keeps) return rest;
  while (rest.length >= most) {
    const [one] = rest.splice(0, 1);
    first.took = [...first.took, ...(one?.took ?? [])].slice(-mostTaken);
    first.own = [...first.own, ...(one?.own ?? [])].slice(-mostTaken);
  }
  return [first, ...rest];
}
/**
 * The latest of these that has nothing in it that doesn't count, with those after it. `isWrong`:
 * whether the settings before it have any such in them, given what was taken shortly before.
 */
export function backTo(
  all: readonly Earlier[],
  isWrong: (settled: Settled, took: readonly Signed[]) => boolean,
): { at: Earlier; since: readonly Earlier[]; before: readonly Earlier[] } | undefined {
  for (let i = all.length - 1; i >= 0; i--) {
    const one = all[i];
    if (!one || (i && one.settled && isWrong(one.settled, all[i - 1]?.took ?? []))) continue;
    return { at: one, since: all.slice(i), before: all.slice(0, i) };
  }
  return undefined;
}
