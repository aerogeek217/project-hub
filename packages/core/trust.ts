import type {
  CopyOf,
  Mark,
  Numbered,
  Reached,
  Said,
  Saying,
  Shared,
  SignedShared,
  Statement,
  UpTo,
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
  until?: Readonly<Record<string, UpTo>>;
  /** The last settings that counted when it was removed. */
  settings?: Statement["settings"];
  /** Those whose word put it out. */
  by?: readonly string[];
};
/** The same ones together, in the order in which they are. */
export function groups<T>(all: Iterable<T>, by: (one: T) => string): ReadonlyMap<string, T[]> {
  const each = new Map<string, T[]>();
  for (const one of all) {
    const had = each.get(by(one));
    if (had) had.push(one);
    else each.set(by(one), [one]);
  }
  return each;
}
export const saidIn = (lists: readonly Saying[]): Statement[] =>
  lists.flatMap(({ by, all }) => all.map((one) => ({ ...one, by })));

/**
 * What two say of one that both removed: the least of each number, each with its chain. One that
 * doesn't name a project knew nothing of it, so it says nothing of that. What the owner decided last
 * about a version of a project goes before both, where it's certain that the owner said it.
 */
function least(
  all: readonly NonNullable<Statement["counts"]>[],
  isCertain: boolean,
): Record<string, UpTo> {
  return Object.fromEntries(
    [...new Set(all.flatMap((one) => Object.keys(one)))].flatMap((id) => {
      const each = all.flatMap((one) => one[id] ?? []);
      const [decided] = each
        .filter((one) => isCertain && one.decided !== undefined)
        .sort((a, b) => (b.decided ?? 0) - (a.decided ?? 0));
      if (decided) return [[id, decided]];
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
 * before all others, so removing the right one of them here settles it. Until then nobody's word
 * counts on which of the two settings are the last ones, or on what the owner decided. And none can
 * say of itself up to where it counts. It's the same in whatever order the server gives what they said.
 */
export const trustedBy = (
  me: string,
  statements: readonly Statement[],
): ReadonlyMap<string, Trusted> => whoCounts(me, statements).all;
/** Those, and `may`: whoever would count if it weren't for a removal that's in dispute. */
function whoCounts(me: string, statements: readonly Statement[]) {
  const inOrder = [...statements].sort((a, b) =>
    a.by === b.by ? (a.about < b.about ? -1 : 1) : a.by < b.by ? -1 : 1,
  );
  const removals = inOrder.filter(
    ({ kind, about, by }) => kind === "removes" && about !== me && about !== by,
  );
  const lets = groups(
    inOrder.filter(({ kind }) => kind === "trusts"),
    ({ by }) => by,
  );
  // Whoever removed one that counted had let it in, or somebody else had that they went by.
  const letsOrLet = groups(
    inOrder.filter(({ kind, counted }) => kind === "trusts" || counted),
    ({ by }) => by,
  );
  const removers = groups(removals, ({ about }) => about);
  /** Those that one after the other let in, beginning here, so the nearest come first. */
  const reached = (isOut: (key: string) => boolean, by = lets) => {
    const all = new Map<string, Trusted>([[me, {}]]);
    // What is added while this goes on comes at the end of it.
    for (const from of all.keys())
      for (const { about, name } of by.get(from) ?? [])
        if (!all.has(about) && !isOut(about)) all.set(about, { name });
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
      const each = (removers.get(about) ?? []).filter((one) => may.has(one.by));
      const best = each.filter(({ by }) => certain.has(by));
      const said = best.length ? best : each;
      const until = least(
        said.map(({ counts = {} }) => counts),
        best.length > 0,
      );
      const [settings] = best.flatMap((one) => one.settings ?? []).sort((a, b) => a.n - b.n);
      all.set(about, { name: said[0]?.name ?? "", until, settings, by: said.map(({ by }) => by) });
    }
    return { all, may: new Set(may.keys()) };
  }
}
/**
 * All that this computer says of the others once the owner removed one here. What that one had
 * removed this one now removes itself, or it would count again. Which settings counted last is what
 * this computer knows of that, since the removed one can have named any. Those that `stays` names the
 * owner confirmed, also where only the removed one had let them in.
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
  const its = new Map(
    mine.filter(({ kind }) => kind === "removes").map((one) => [one.about, one] as const),
  );
  const { n = 0, hash = "" } = gone.settings ?? {};
  const settings = gone.settings ? { settings: { n, hash } } : {};
  for (const [about, { name = "", until }] of trustedBy(me, saidIn(known)))
    if (until && !named.has(about)) {
      named.add(about);
      const one = { about, name, at: gone.at, counts: until, ...settings };
      const taken = { counted: true, taken: true } as const;
      said.push(its.get(about) ?? { kind: "removes", ...one, ...taken });
    }
  return [...mine.filter(({ about }) => !named.has(about)), { ...gone, kind: "removes" }, ...said];
}
/**
 * How much one computer says of the others: so many of them, and so many bytes. The server takes a
 * little more, so the next word of the owner's always has room.
 */
export const mostSaid = { computers: 900, bytes: 800_000 } as const;
const bytesOf = (one: unknown) => new TextEncoder().encode(JSON.stringify(one)).length;
/** The projects here in which each computer signed something. */
export type Wrote = () => ReadonlyMap<string, ReadonlySet<string>>;
/**
 * What this computer says of the others, as far as that has room. A stolen computer can have said
 * that it removed a thousand which never were, and whoever removes it takes that over (`removing`).
 * What the owner says just now goes first (`named`), then all else that they said here. Of what was
 * taken over, whom others would count again without this word goes before those that wrote something
 * here, and at last comes the rest. What was taken over earlier goes before what is new.
 */
export function fitting(
  me: string,
  known: readonly Saying[],
  all: readonly Said[],
  named: readonly string[],
  wrote: Wrote,
): Said[] {
  const { computers, bytes } = mostSaid;
  if (all.length <= computers && bytesOf(all) <= bytes) return [...all];
  const parts = wrote();
  const isNamed = ({ about }: Said) => named.includes(about);
  const sure = all.filter((one) => isNamed(one) || !one.taken);
  const others = saidIn(known.filter(({ by }) => by !== me));
  const left = trustedBy(me, [...others, ...sure.map((one) => ({ ...one, by: me }))]);
  const before = new Set(known.find(({ by }) => by === me)?.all.map(({ about }) => about));
  const isBack = ({ about }: Said) => left.has(about) && !left.get(about)?.until;
  const rank = (one: Said) => {
    if (isNamed(one)) return 0;
    if (!one.taken) return one.kind === "trusts" ? 1 : 2;
    return (isBack(one) ? 3 : parts.has(one.about) ? 5 : 7) + (before.has(one.about) ? 0 : 1);
  };
  const next: Said[] = [];
  let size = 0;
  for (const one of [...all].sort((a, b) => rank(a) - rank(b))) {
    if (next.length >= computers) break;
    const its = parts.get(one.about);
    // Of one that is too long, only how far the projects were in which it wrote something here.
    const counts = Object.entries(one.counts ?? {}).filter(([id]) => its?.has(id));
    const shorter = { ...one, ...(one.counts ? { counts: Object.fromEntries(counts) } : {}) };
    const fit = [one, shorter].find((it) => size + bytesOf(it) < bytes);
    if (!fit) continue;
    size += bytesOf(fit) + 1;
    next.push(fit);
  }
  return next;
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
 * computer says itself is only what it signed (`rejoined`). `former`: that it had other keys before.
 */
export function heard(
  me: string,
  known: readonly Saying[],
  came: readonly Saying[],
  former: readonly Statement[] = [],
): Saying[] {
  const trusted = trustedBy(me, [...saidIn(known), ...former]);
  const isIn = (key: string) => trusted.has(key) && !trusted.get(key)?.until;
  const isOut = (key: string) => key === me || trusted.get(key)?.by?.some(isIn);
  const all = new Map(known.map((one) => [one.by, one]));
  for (const one of came)
    if (!isOut(one.by) && one.n > (all.get(one.by)?.n ?? 0)) all.set(one.by, one);
  return [...all.values()];
}

/**
 * The same without what anybody could fill them with: the lists of computers that count here for
 * something, and of those that did before. Also of the ones that don't as long as a removal is in
 * dispute. Without them it would look as if nobody had removed anybody, until they come again.
 */
export function counted(
  me: string,
  known: readonly Saying[],
  all: readonly Saying[],
  former: readonly Statement[] = [],
): Saying[] {
  const { all: trusted, may } = whoCounts(me, [...saidIn(all), ...former]);
  const isKept = (key: string) => trusted.has(key) || may.has(key);
  return all.filter(({ by }) => isKept(by) || known.some((one) => one.by === by));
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
/** What the chain was at each number, as far back as that is kept. */
function pointsOf({ settings, passed, since }: Settled, by: SettingsChain): Map<number, string> {
  const all = new Map(since ? [[since.n, since.hash]] : []);
  let { n, hash } = since ?? first;
  for (const one of passed) {
    n++;
    hash = by.chained(hash, one);
    all.set(n, hash);
  }
  return all.set(settings.settings.n, chainOf(settings, by));
}
/**
 * Whether these settings have others in them: those came before, and nobody passed over them, or a
 * computer that had them put these on top. Nothing where that was too long ago for anybody to tell.
 */
function inside(all: Settled, by: SettingsChain): (one: Numbered) => boolean | undefined {
  const at = pointsOf(all, by);
  const { joined = [], skips = [] } = all.settings.settings;
  return ({ n, hash }) => {
    if (joined.some((one) => one.n === n && one.hash === hash)) return true;
    if (n < (all.since?.n ?? 1)) return undefined;
    return at.get(n) === hash && !skips.some(([from, to]) => n >= from && n <= to);
  };
}
/**
 * Whether these came after that one, and the ones that this computer went by don't have it in them.
 * One that those passed over themselves is nothing new to it.
 */
export const isMoreThan = (all: Settled, ours: Settled, one: Numbered, by: SettingsChain) =>
  pointsOf(all, by).get(one.n) === one.hash &&
  pointsOf(ours, by).get(one.n) !== one.hash &&
  inside(ours, by)(one) === false;
/** Whether these have that one in them, as far as anybody can tell. */
export const hasIn = (all: Settled, one: Numbered, by: SettingsChain) =>
  inside(all, by)(one) === true;
/** Whether those came before these on the same server, also where somebody passed over them since. */
export const isAmong = (all: Settled, { n, hash }: Numbered, by: SettingsChain) =>
  pointsOf(all, by).get(n) === hash;
/**
 * Those of these that are part of `all`, the latest ones last. Of the ones before them on the same
 * server only the last of each computer: it has the others in it. Of the rest, that came in from
 * other ones, nobody can tell, so all of them.
 */
export function latestOf<T extends Numbered & { by: string }>(
  all: Settled,
  each: readonly T[],
  by: SettingsChain,
): T[] {
  const at = pointsOf(all, by);
  const has = inside(all, by);
  const parts = each.filter((one) => has(one) === true).sort((a, b) => a.n - b.n);
  const isHere = ({ n, hash }: Numbered) => at.get(n) === hash;
  const last = new Map(parts.filter(isHere).map((one) => [one.by, one]));
  const once = new Map(parts.map((one) => [`${one.n} ${one.hash}`, one]));
  const [others, here] = [[...once.values()].filter((one) => !isHere(one)), [...last.values()]];
  return [...others, ...here.sort((a, b) => a.n - b.n)];
}
/** The latest of these settings and the ones before them, but for those that they pass over. */
export function pointsIn(all: Settled, by: SettingsChain, most: number): Numbered[] {
  const has = inside(all, by);
  const each = [...pointsOf(all, by)].map(([n, hash]) => ({ n, hash }));
  return each.filter((one) => one.n > 0 && has(one) !== false).slice(-most);
}
/** What new settings on top of the ones that the server has say of those before them. */
export function onTop(
  /** The ones that the server has. */
  all: Settled,
  /** The ones that this computer went by, where the server's don't have them in them. */
  ours: Settled | undefined,
  /** Whether what the server has is in the new ones too. Otherwise they pass over it. */
  isWith: boolean,
  by: SettingsChain,
): Pick<Shared, "joined" | "skips"> {
  const at = pointsOf(all, by);
  const each = [...(ours ? [inside(ours, by)] : []), ...(isWith ? [inside(all, by)] : [])];
  const skips: [number, number][] = [];
  for (const [n, hash] of at) {
    if (n < 1 || each.some((is) => is({ n, hash }) !== false)) continue;
    const last = skips.at(-1);
    if (last && last[1] === n - 1) last[1] = n;
    else skips.push([n, n]);
  }
  const before = [...(ours ? pointsOf(ours, by) : [])].map(([n, hash]) => ({ n, hash }));
  const has = ours && inside(ours, by);
  const joined = new Map(
    [
      ...(isWith ? (all.settings.settings.joined ?? []) : []),
      ...(ours?.settings.settings.joined ?? []),
      ...before.filter((one) => one.n > 0 && has?.(one) !== false),
    ]
      .filter(({ n, hash }) => at.get(n) !== hash)
      .map((one) => [`${one.n} ${one.hash}`, one]),
  );
  return {
    ...(joined.size ? { joined: [...joined.values()].slice(-200) } : {}),
    ...(skips.length ? { skips: skips.slice(-200) } : {}),
  };
}
/**
 * Whether these come after those that count now, also where some lie between, and what is said to be
 * before them is. Nobody signed where that begins. So it begins later only where there are more than
 * are kept, or a server could make this computer believe that nobody can tell any more.
 */
export function follows(
  all: Settled,
  had: Settled | undefined,
  by: SettingsChain,
  most = mostPassed,
): boolean {
  const { settings, passed, since = first } = all;
  const { n } = settings.settings;
  const whole =
    (!since.n || passed.length === most) &&
    since.n + passed.length === n - 1 &&
    passed.reduce(by.chained, since.hash) === settings.before;
  if (!whole || !had) return whole;
  const { n: was } = had.settings.settings;
  return n > was && pointsOf(all, by).get(was) === chainOf(had.settings, by);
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
  const has = settings && inside(settings, hashes.settings);
  const at = settings && pointsOf(settings, hashes.settings);
  const missing = (had: Numbered | undefined, n: number, isThere: boolean, isOther: boolean) => {
    if (!had || isThere) return undefined;
    return n >= had.n && isOther ? { apart: true as const } : {};
  };
  return marks.flatMap(({ key: by, says, settings: went }) => {
    const one = trusted.get(by);
    if (!one || one.until) return [];
    const list = lists.find((all) => all.by === by);
    // Each list takes the place of the one before, so an earlier one is nothing to compare with.
    const isLater = !!list && !!says && list.n > says.n;
    const isSame = !!list && !!says && list.n === says.n && hashes.saying(list) === says.hash;
    const no = missing(says, list?.n ?? 0, isLater || isSame, true);
    // Settings from so long ago that nobody can tell any more say nothing.
    const other = missing(
      went,
      settings?.settings.settings.n ?? 0,
      !!went && !!has && has(went) !== false,
      !!went && at?.get(went.n) !== went.hash,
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

/**
 * What came of the owner's lists and defaults, next to those that this computer goes by. `apart`:
 * neither has the other in it, so what the owner did last is in both.
 */
export type SettingsCame = "same" | "newer" | "older" | "apart" | "unknown";
/** Whether settings came before the last ones that count of the same computer. */
type Before = (one: Numbered, last: Numbered) => boolean;
/**
 * Whether settings count by who signed them: a computer that does, or one that was removed, where the
 * removal names just these as the last that count. What that one signs later says nothing, whoever
 * else goes by it. The same for one that only a removed computer had let in. `isHad`: this computer
 * went by them already, so they count as well where they came before the ones that the removal of
 * whoever signed them names, or where that names none.
 */
export function settingsCount(
  { settings: one }: Settled,
  trusted: ReadonlyMap<string, Trusted>,
  by: SettingsChain,
  isHad?: Before,
): boolean {
  const { n } = one.settings;
  return signedCounts({ n, hash: chainOf(one, by), by: one.key }, trusted, isHad);
}
/** The same by their number, their hash and who signed them. */
export function signedCounts(
  { n, hash, by }: Numbered & { by: string },
  trusted: ReadonlyMap<string, Trusted>,
  isHad?: Before,
): boolean {
  const signer = trusted.get(by);
  if (signer && !signer.until) return true;
  const last = signer?.settings;
  // Whoever let that one in is gone too, so nothing says of it itself up to where it counts. All that
  // came before the settings that the owner went by at a removal had counted until then.
  const named = last ? [last] : [...trusted.values()].flatMap(({ settings }) => settings ?? []);
  const isIt = (it: Numbered) => it.n === n && it.hash === hash;
  if (named.some((it) => isIt(it) || it.with?.some(isIt))) return true;
  if (!isHad) return false;
  const isBefore = named.some((it) => it.n > n && isHad({ n, hash }, it));
  return isBefore || (!last && (!!signer || !named.length));
}
/** Whether whoever made these had that one before them, and said that they pass over it. */
export const passesOver = (all: Settled, one: Numbered, by: SettingsChain) =>
  pointsOf(all, by).get(one.n) === one.hash && inside(all, by)(one) === false;
/** Those before them that these pass over, the latest ones. */
export const passedBy = (all: Settled, by: SettingsChain, most: number): Numbered[] => {
  const { skips = [] } = all.settings.settings;
  const isOver = (n: number) => skips.some(([from, to]) => n >= from && n <= to);
  return [...pointsOf(all, by)]
    .flatMap(([n, hash]) => (isOver(n) ? [{ n, hash }] : []))
    .slice(-most);
};
/**
 * Whether a computer takes settings from the server: only newer ones that have its own in them, also
 * where some lie between, and that count (`settingsCount`). Older ones could take back a pause.
 */
export function settingsCame(
  mine: Settled | undefined,
  all: Settled,
  trusted: ReadonlyMap<string, Trusted>,
  by: SettingsChain,
  most = mostPassed,
): SettingsCame {
  const { settings: came } = all;
  const [had, now] = [mine?.settings.settings.n ?? 0, came.settings.n];
  const hash = chainOf(came, by);
  if (mine && had === now && hash === chainOf(mine.settings, by)) return "same";
  const isPast =
    mine &&
    (inside(mine, by)({ n: now, hash }) !== false ||
      (now < had && pointsOf(mine, by).get(now) === hash));
  if (isPast) return "older";
  // What doesn't fit together itself is nobody's.
  if (!settingsCount(all, trusted, by) || !follows(all, undefined, by, most)) return "unknown";
  if (!mine || inside(all, by)({ n: had, hash: chainOf(mine.settings, by) })) return "newer";
  return "apart";
}
