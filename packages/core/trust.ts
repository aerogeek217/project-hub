import type {
  CopyOf,
  Mark,
  Numbered,
  Reached,
  Said,
  Saying,
  SignedShared,
  Statement,
} from "../contracts/sync";
import { mostPassed } from "../contracts/sync";

/*
 * Whose signature counts on this computer (B106, ADR 0098). The server doesn't decide that, since a
 * server that was taken over could name any key. A computer trusts itself, and those whose code the
 * owner compared on it. Each of them says the same of others, signed, so it goes on from one to the
 * next. The lists that come here have been checked: whoever they are by did sign them.
 */

/** A computer that counts, and up to where for one that was removed. */
export type Trusted = {
  name?: string;
  until?: Readonly<Record<string, Reached>>;
  /** Those whose word put it out. */
  by?: readonly string[];
};
export const saidIn = (lists: readonly Saying[]): Statement[] =>
  lists.flatMap(({ by, all }) => all.map((one) => ({ ...one, by })));

/**
 * What two say of one that both removed: the least of each number, each with its chain. One that
 * doesn't name a project knew nothing of it, so it says nothing of that.
 */
function least(all: readonly NonNullable<Statement["counts"]>[]): Record<string, Reached> {
  return Object.fromEntries(
    [...new Set(all.flatMap((one) => Object.keys(one)))].flatMap((id) => {
      const each = all.flatMap((one) => one[id] ?? []);
      const [entries] = [...each].sort((a, b) => a.revision - b.revision);
      const [messages] = [...each].sort((a, b) => a.said - b.said);
      if (!entries || !messages) return [];
      const { revision, chain } = entries;
      const { said, saidChain } = messages;
      return [[id, { revision, chain, said, saidChain }]];
    }),
  );
}
/**
 * The computers that count on this one: itself, those it let in, whom those let in, and so on. A
 * removal counts for as long as the computer that said it does. So one that was removed itself can't
 * put out any other, and what it let in is out with it. Whoever removes a computer therefore takes
 * over the removals that it made and says who of those it let in stays (`removing`).
 *
 * Two that removed each other are both out, and so is whom only one of them removed: nobody can tell
 * here which of them was stolen. That holds as well where one of them counted only because the other
 * had let it in, which that one's list no longer says. What the owner says on this computer goes
 * before all others, so removing the right one of them here settles it. It's the same in whatever
 * order the server gives what they said.
 */
export function trustedBy(
  me: string,
  statements: readonly Statement[],
): ReadonlyMap<string, Trusted> {
  const inOrder = [...statements].sort((a, b) =>
    `${a.by === me ? "" : a.by} ${a.about}` < `${b.by === me ? "" : b.by} ${b.about}` ? -1 : 1,
  );
  const lets = inOrder.filter(({ kind }) => kind === "trusts");
  const removals = inOrder.filter(({ kind, about }) => kind === "removes" && about !== me);
  // Whoever removed one that counted had let it in, or somebody else had that they went by.
  const letsOrLet = inOrder.filter(({ kind, counted }) => kind === "trusts" || counted);
  /** Those that one after the other let in, beginning here. */
  const reached = (isOut: (key: string) => boolean, by = lets) => {
    const all = new Map<string, Trusted>([[me, {}]]);
    for (let more = true; more; ) {
      more = false;
      for (const { by: from, about, name } of by) {
        if (!all.has(from) || all.has(about) || isOut(about)) continue;
        all.set(about, { name });
        more = true;
      }
    }
    return all;
  };
  const out = new Set<string>();
  for (;;) {
    const may = reached((key) => out.has(key), letsOrLet);
    const byThose = new Set(removals.flatMap(({ by, about }) => (may.has(by) ? [about] : [])));
    // Those that nobody who may count removed. What they say is certain.
    const all = reached((key) => out.has(key) || byThose.has(key));
    const had = out.size;
    for (const { by, about } of removals) if (all.has(by)) out.add(about);
    if (out.size > had) continue;
    const certain = new Set(all.keys());
    for (const about of new Set([...out, ...byThose])) {
      const each = removals.filter((one) => one.about === about && may.has(one.by));
      const best = each.filter(({ by }) => certain.has(by));
      const said = best.length ? best : each;
      const until = least(said.map(({ counts = {} }) => counts));
      all.set(about, { name: said[0]?.name ?? "", until, by: said.map(({ by }) => by) });
    }
    return all;
  }
}
/**
 * All that this computer says of the others once the owner removed one here. What that one had
 * removed this one now removes itself, or it would count again. Those that `stays` names the owner
 * confirmed, also where only the removed one had let them in.
 */
export function removing(
  me: string,
  known: readonly Saying[],
  gone: Omit<Said, "kind">,
  stays: readonly Omit<Said, "kind" | "counts">[] = [],
): Said[] {
  const mine = known.find(({ by }) => by === me)?.all ?? [];
  const said: Said[] = stays.map((one) => ({ ...one, kind: "trusts" }));
  const named = new Set([gone.about, ...stays.map(({ about }) => about)]);
  for (const [about, { name = "", until }] of trustedBy(me, saidIn(known)))
    if (until && !named.has(about)) {
      named.add(about);
      const had = mine.find((one) => one.about === about && one.kind === "removes");
      said.push(had ?? { kind: "removes", about, name, at: gone.at, counts: until, counted: true });
    }
  return [...mine.filter(({ about }) => !named.has(about)), { ...gone, kind: "removes" }, ...said];
}
/**
 * What this computer says of the others where the server has another list with its signature: it lost
 * its own, as when its files were put back from a backup, and may have said something since. Of each
 * computer the newest word counts, and between two of the same time the one that puts it out.
 */
export function rejoined(theirs: readonly Said[], ours: readonly Said[]): Said[] {
  const all = new Map(theirs.map((one) => [one.about, one]));
  for (const one of ours) {
    const had = all.get(one.about);
    if (!had || one.at > had.at || (one.at === had.at && one.kind === "removes"))
      all.set(one.about, one);
  }
  return [...all.values()];
}
/**
 * The lists that this computer goes by from now on, once some more came. It never takes an older one
 * than it had, and hears nothing any more from one that somebody who counts here removed: with the
 * key of a stolen computer that could come weeks later. One that is out only because of a computer
 * that it had let in itself is still heard, since it can have removed that one as well. What this
 * computer says itself is only what it signed (`rejoined`).
 */
export function heard(me: string, known: readonly Saying[], came: readonly Saying[]): Saying[] {
  const trusted = trustedBy(me, saidIn(known));
  const isIn = (key: string) => trusted.has(key) && !trusted.get(key)?.until;
  const isOut = (key: string) => key === me || trusted.get(key)?.by?.some(isIn);
  const all = new Map(known.map((one) => [one.by, one]));
  for (const one of came)
    if (!isOut(one.by) && one.n > (all.get(one.by)?.n ?? 0)) all.set(one.by, one);
  return [...all.values()];
}

/**
 * The same without what anybody could fill them with: the lists of computers that count here for
 * something, and of those that did before.
 */
export function counted(me: string, known: readonly Saying[], all: readonly Saying[]): Saying[] {
  const trusted = trustedBy(me, saidIn(all));
  return all.filter(({ by }) => trusted.has(by) || known.some((one) => one.by === by));
}

/** Why what a computer wrote doesn't count as the owner's. */
export type Distrust =
  /** Nobody the owner trusts has let it in. */
  | "unknown"
  /** It was removed, and this is later than what still counts of it. */
  | "removed"
  /** It was removed, and what came doesn't go as far as the point up to which it counts. */
  | "behind"
  /** It was removed, and at that point this project isn't the one it was. */
  | "changed";
/** The chains of a project at a point, or nothing where whoever asks doesn't get that far. */
export type ChainsAt = (
  to: Pick<Reached, "revision" | "said">,
) => Pick<Reached, "chain" | "saidChain"> | undefined;
/**
 * Whether what a computer wrote up to there counts as its own, or why not. For one that was removed
 * the numbers alone say nothing, since it can still sign another past with the same ones. So the
 * project has to have been the same at the point up to which it counts.
 */
export function distrusted(
  all: ReadonlyMap<string, Trusted>,
  project: string,
  { key, to }: { key: string; to: Pick<Reached, "revision" | "said"> },
  chainsAt: ChainsAt,
): Distrust | undefined {
  const one = all.get(key);
  if (!one) return "unknown";
  if (!one.until) return undefined;
  const until = one.until[project];
  if (!until || to.revision > until.revision || to.said > until.said) return "removed";
  const there = chainsAt(until);
  if (!there) return "behind";
  return there.chain === until.chain && there.saidChain === until.saidChain ? undefined : "changed";
}

/**
 * The owner's lists and defaults that a computer goes by, and the digest of each of those before, or
 * of the latest of them after `since`. So it can tell what the chain was at each of these numbers.
 */
export type Settled = {
  settings: SignedShared;
  passed: readonly string[];
  since?: Numbered | undefined;
};
/** How the chain of settings is made: from the one before, and from these by themselves. */
export type SettingsChain = {
  chained(chain: string, text: string): string;
  digest(one: SignedShared): string;
};
/** The chain up to these, which is what a mark names. */
export const chainOf = (one: SignedShared, { chained, digest }: SettingsChain) =>
  chained(one.before, digest(one));
const first: Numbered = { n: 0, hash: "" };
/** Nothing where that was longer ago than what is kept. */
function chainAt({ settings, passed, since = first }: Settled, n: number, by: SettingsChain) {
  if (n === settings.settings.n) return chainOf(settings, by);
  return n < since.n ? undefined : passed.slice(0, n - since.n).reduce(by.chained, since.hash);
}
/**
 * Whether these come after those that count now, also where some lie between, and what is said to be
 * before them is.
 */
export function follows(all: Settled, had: Settled | undefined, by: SettingsChain): boolean {
  const { settings, passed, since = first } = all;
  const { n } = settings.settings;
  const whole =
    since.n + passed.length === n - 1 && passed.reduce(by.chained, since.hash) === settings.before;
  if (!whole || !had) return whole;
  const { n: was } = had.settings.settings;
  return n > was && chainAt(all, was, by) === chainOf(had.settings, by);
}
/** Those that count next, on top of the ones that did, with the latest `most` of all before them. */
export function settledOn(
  had: Settled,
  settings: SignedShared,
  by: SettingsChain,
  most = mostPassed,
): Settled {
  const all = [...had.passed, by.digest(had.settings)];
  const off = Math.max(0, all.length - most);
  const { n, hash } = had.since ?? first;
  const since = off ? { n: n + off, hash: all.slice(0, off).reduce(by.chained, hash) } : had.since;
  return { settings, passed: all.slice(off), ...(since ? { since } : {}) };
}

/** What the server gave of all that isn't in a project. */
export type Given = {
  lists: readonly Saying[];
  marks: readonly Mark[];
  settings: Settled | undefined;
};
/** Something that a computer signed and the server doesn't give, or gives another one for. */
export type Withheld = { by: string; what: "says" | "settings"; apart?: true };
/**
 * What the server holds back, by what the owner's computers signed of it. Each says now and then
 * which list of its own and which settings it had last. Settings that others were put on top of
 * have to be among those that came before, or a change of the owner's is gone.
 */
export function withheld(
  { lists, marks, settings }: Given,
  trusted: ReadonlyMap<string, Trusted>,
  hashes: { saying(one: Saying): string; settings: SettingsChain },
): Withheld[] {
  const missing = (
    had: Numbered | undefined,
    n: number,
    hashAt: (n: number) => string | undefined,
  ) => {
    if (!had) return undefined;
    if (n < had.n) return {};
    const there = hashAt(had.n);
    // One from so long ago that nobody can tell any more says nothing.
    return there === undefined || there === had.hash ? undefined : { apart: true as const };
  };
  return marks.flatMap(({ key: by, says, settings: went }) => {
    const one = trusted.get(by);
    if (!one || one.until) return [];
    const list = lists.find((all) => all.by === by);
    // Each list takes the place of the one before, so an earlier one is nothing to compare with.
    const no =
      says && list && list.n > says.n
        ? undefined
        : missing(says, list?.n ?? 0, () => (list ? hashes.saying(list) : ""));
    const other = missing(went, settings?.settings.settings.n ?? 0, (n) =>
      settings ? chainAt(settings, n, hashes.settings) : "",
    );
    return [
      ...(no ? [{ by, what: "says" as const, ...no }] : []),
      ...(other ? [{ by, what: "settings" as const, ...other }] : []),
    ];
  });
}
/** What one of the owner's computers has seen of a project, and the server doesn't have like that. */
export type Unlike = { by: string; how: "behind" | "changed" };
/**
 * Whether the server gives a project that the owner's other computers don't have. Each says now and
 * then how far every project is, and in which copy. It's the only way to see that the server shows
 * two of them another past, or keeps the newest changes to itself: each by itself fits together and
 * is signed. One that hasn't looked since the project was sent anew says nothing of this copy.
 */
export function unlike(
  project: string,
  { id, n }: Pick<CopyOf, "id" | "n">,
  marks: readonly Pick<Mark, "key" | "projects">[],
  trusted: ReadonlyMap<string, Trusted>,
  chainsAt: ChainsAt,
): Unlike[] {
  return marks.flatMap(({ key: by, projects }): Unlike[] => {
    const [one, seen] = [trusted.get(by), projects[project]];
    if (!one || one.until || !seen || seen.n < n) return [];
    if (seen.n > n) return [{ by, how: "behind" }];
    if (seen.copy !== id) return [{ by, how: "changed" }];
    const there = chainsAt(seen.at);
    if (!there) return [{ by, how: "behind" }];
    const same = there.chain === seen.at.chain && there.saidChain === seen.at.saidChain;
    return same ? [] : [{ by, how: "changed" }];
  });
}
/**
 * Whether a computer that is new here can begin: one that the owner trusts has let it in, and has
 * signed since then how far everything is. An older state can't have that in it.
 */
export const canBegin = (
  me: string,
  { lists, marks }: Pick<Given, "lists" | "marks">,
  trusted: ReadonlyMap<string, Trusted>,
) =>
  lists.some(({ by, n, all }) => {
    const one = trusted.get(by);
    if (by === me || !one || one.until) return false;
    const letIn = all.some(({ kind, about }) => kind === "trusts" && about === me);
    return letIn && marks.some(({ key, says }) => key === by && (says?.n ?? 0) >= n);
  });

/** What came of the owner's lists and defaults, next to those that this computer goes by. */
export type SettingsCame = "same" | "newer" | "older" | "apart" | "unknown";
/**
 * Whether a computer takes settings from the server: only newer ones, on top of its own, also where
 * some lie between, and signed by a computer that counts. They count as well where one that counts
 * says that it goes by them, since the one that signed them can be gone by now. Older ones could take
 * back a pause.
 */
export function settingsCame(
  mine: Settled | undefined,
  all: Settled,
  { trusted, marks }: { trusted: ReadonlyMap<string, Trusted>; marks: readonly Mark[] },
  by: SettingsChain,
): SettingsCame {
  const { settings: came } = all;
  const [had, now] = [mine?.settings.settings.n ?? 0, came.settings.n];
  const hash = chainOf(came, by);
  if (mine && had === now && hash === chainOf(mine.settings, by)) return "same";
  if (now < had) return "older";
  const isIn = (key: string) => trusted.has(key) && !trusted.get(key)?.until;
  const goesBy = marks.some(
    ({ key, settings }) => isIn(key) && settings?.n === now && settings.hash === hash,
  );
  if (!isIn(came.key) && !goesBy) return "unknown";
  if (now === had) return "apart";
  return follows(all, mine, by) ? "newer" : "apart";
}
