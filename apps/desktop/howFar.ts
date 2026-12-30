/*
 * How far a project is that goes to the server for the first time, or comes from there (PH-179). It
 * only goes up, also where some of it has to be sent once more or is written meanwhile, and it stays
 * where it was while the server can't be reached.
 */
/** What is done sooner than that shows none, and the window hears of it no more often than that. */
export const farShows = { after: 2_000, again: 500 } as const;

export function howFar(o: { changed(projectId: string): void; now(): number }) {
  type One = {
    began: number;
    percent: number;
    told: { percent: number; at: number };
    /** It was cut off, and nothing of it goes until it's asked for again. */
    rests: boolean;
  };
  const all = new Map<string, One>();
  const isLong = ({ began }: One) => o.now() - began >= farShows.after;
  function tells(id: string, one: One) {
    if (all.get(id) !== one || !isLong(one)) return;
    one.told = { percent: one.percent, at: o.now() };
    o.changed(id);
  }
  return {
    /** Something of it goes from now on. One that was cut off goes on from where it was. */
    begins(id: string) {
      const had = all.get(id);
      if (had) had.rests = false;
      if (had) return;
      const one = { began: o.now(), percent: 0, told: { percent: -1, at: 0 }, rests: false };
      all.set(id, one);
      setTimeout(() => tells(id, one), farShows.after).unref();
    },
    /** So much of it is done, from 0 to 1. It isn't all of it before the last step is. */
    at(id: string, share: number) {
      const one = all.get(id);
      if (!one) return;
      one.percent = Math.max(one.percent, Math.min(99, Math.floor(share * 100)));
      const { percent, at } = one.told;
      if (one.percent > percent && o.now() - at >= farShows.again) tells(id, one);
    },
    /** It was cut off, so nothing shows until it goes on. */
    rests(id: string) {
      const one = all.get(id);
      if (one) Object.assign(one, { rests: true, told: { percent: -1, at: 0 } });
    },
    ends: (id: string) => void all.delete(id),
    /** In percent, or nothing where nothing is on its way, or not for long yet. */
    of(id: string): number | undefined {
      const one = all.get(id);
      return one && !one.rests && isLong(one) ? one.percent : undefined;
    },
  };
}
export type HowFar = ReturnType<typeof howFar>;
