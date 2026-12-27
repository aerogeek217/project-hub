import type { Reached, Statement } from "../contracts/sync";

/*
 * Whose signature counts on this computer (B106, ADR 0098). The server doesn't decide that, since a
 * server that was taken over could name any key. A computer trusts itself, and those whose code the
 * owner compared on it. Each of them says the same of others, signed, so it goes on from one to the
 * next. The statements that come here have been checked: whoever they are by did sign them.
 */

/** A computer that counts, and up to where for one that was removed. */
export type Trusted = { name?: string; until?: Readonly<Record<string, Reached>> };
export function trustedBy(
  me: string,
  statements: readonly Statement[],
): ReadonlyMap<string, Trusted> {
  const removals = new Map<string, Statement[]>();
  for (const one of statements)
    if (one.kind === "removes") removals.set(one.about, [...(removals.get(one.about) ?? []), one]);
  const all = new Map<string, Trusted>([[me, {}]]);
  // Who is removed depends on who counts, and that on who was let in before. Those who come in only
  // by the word of one that was removed later need the word of whoever removed it.
  for (let more = true; more; ) {
    more = false;
    for (const { kind, by, about, name } of statements) {
      if (kind !== "trusts" || !all.has(by) || all.has(about)) continue;
      const out = (removals.get(by) ?? []).filter((one) => by !== me && all.has(one.by));
      if (out.some(({ vouched = [] }) => !vouched.includes(about))) continue;
      all.set(about, { name });
      more = true;
    }
  }
  for (const [key, one] of all) {
    if (key === me) continue;
    // Two that removed each other are both out: nobody can tell which of them was stolen.
    const out = (removals.get(key) ?? []).filter(({ by }) => all.has(by));
    const [first, ...rest] = out;
    if (!first) continue;
    const until = { ...first.counts };
    // Where they disagree, the least counts.
    for (const { counts = {} } of rest)
      for (const [id, at] of Object.entries(until)) {
        const other = counts[id];
        if (!other) delete until[id];
        else if (other.revision < at.revision || other.said < at.said) until[id] = other;
      }
    all.set(key, { ...one, until });
  }
  return all;
}
/** Whether what a computer wrote up to there counts as its own. */
export function countsFrom(
  all: ReadonlyMap<string, Trusted>,
  project: string,
  { key, to }: { key: string; to: Pick<Reached, "revision" | "said"> },
): boolean {
  const one = all.get(key);
  if (!one) return false;
  if (!one.until) return true;
  const until = one.until[project];
  return !!until && to.revision <= until.revision && to.said <= until.said;
}
