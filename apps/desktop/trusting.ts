import { randomBytes, randomUUID } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { Project } from "../../packages/contracts";
import {
  computerKey,
  computerName,
  type JoinedComputer,
  moment,
} from "../../packages/contracts/computers";
import type { AgentHere, Asking, News } from "../../packages/contracts/desk";
import { defaults, type Preferences, preferences } from "../../packages/contracts/preferences";
import {
  allCopies,
  allLimits,
  type Change,
  type Mark,
  mark,
  mostAfter,
  mostCopies,
  mostOver,
  mostPauses,
  mostWith,
  type Numbered,
  numbered,
  type Pause,
  pause,
  projectId,
  type Reached,
  type Said,
  type Saying,
  type Shared,
  type SignedShared,
  type Statement,
  saying,
  settled,
} from "../../packages/contracts/sync";
import type { Counting, TrustedComputer, TrustView } from "../../packages/contracts/trusted";
import {
  backTo,
  eachMine,
  listsOf,
  type Mine,
  type Signed,
  withEarlier,
  withMine,
} from "../../packages/core/earlier";
import { copiesIn, eachOf, limitIn, notIn, setNow } from "../../packages/core/latest";
import { isPaused, samePause, together } from "../../packages/core/pauses";
import { sameLists } from "../../packages/core/preferences";
import { markText, sayingText, settingsText, sharedText } from "../../packages/core/synced";
import {
  canBegin,
  chainOf,
  counted,
  distrusted,
  fitting,
  follows,
  groups,
  hasIn,
  heard,
  isAmong,
  isMoreThan,
  latestOf,
  onTop,
  passedBy,
  passesOver,
  pointsIn,
  rejoined,
  removing,
  type SettingsChain,
  type Settled,
  saidIn,
  settingsCame,
  settingsCount,
  settledOn,
  signedCounts,
  type Trusted,
  trustedBy,
  unlike,
  type Withheld,
  withheld,
} from "../../packages/core/trust";
import { chained, codeFor, hashOf, signedIt, signText } from "../../packages/platform/signing";
import type { SyncShelf } from "../../packages/sqlite/synced";
import { NoAnswer, Strange } from "./calls";
import { writePrivate } from "./githubKeys";
import type { Server } from "./server";
import { isRefusal, whyClosed } from "./syncing";

/*
 * Whom this computer trusts, and what the owner's computers share besides projects (B106, S08, ADR
 * 0098): what each says of the others, how far each was with everything, and the owner's lists,
 * their limits and whether agents are paused. All of it is signed and checked here, since the server
 * only passes it on.
 *
 * It's in a file of its own beside the key of this computer. A computer that joins again has a new
 * key, and says once more by itself what it knew before, so that its projects go on.
 */
/** What the owner changed on this computer. */
const mine = z.strictObject({
  /** Of Pause all agents: what they turned on here, and what they ended. */
  pause: pause.optional(),
  returns: allLimits.optional(),
  copies: allCopies.optional(),
});
/** What counted before this computer took settings of another one (packages/core/earlier.ts). */
const earlier = z.strictObject({
  at: moment,
  took: numbered.extend({ by: computerKey }).array().max(20),
  own: numbered.array().max(20),
  settled: settled.optional(),
  ...{ lists: preferences, last: preferences },
  limits: z.record(z.string(), z.int()),
  gone: mine.pick({ returns: true, copies: true }),
  asked: z.boolean(),
  mine,
});
const mostLeft = 50;
/** So many settings that this computer went by are kept, and so many of them from one server. */
const [mostWent, mostOnce] = [300, 100];
const trustFile = z.strictObject({
  version: z.literal(1),
  address: z.string().max(300),
  key: computerKey,
  /** What each says of the others, this one as well. */
  lists: saying.array().max(500),
  /** How far each was when it last said so. */
  marks: mark.array().max(500),
  /** The settings that count here. */
  settled: settled.optional(),
  /**
   * Those on the server, as long as the owner has to say here which lists count. All else of them
   * counts here already, and they have in them what this computer went by.
   */
  waits: z.strictObject({ settled, why: z.enum(["first", "apart"]) }).optional(),
  /** The last ones that put those here together with others (`joins`), as the answer can be lost. */
  joining: numbered.optional(),
  /**
   * What counted here before the settings of other computers did, the oldest first. In case it turns
   * out that the owner had removed one of those by then.
   */
  before: earlier.array().max(10).default([]),
  /**
   * Settings that this computer passed over, by who signed them. Without `by` they're ones that a
   * computer put on top of such before it knew better, and those never count again.
   */
  left: numbered.extend({ by: computerKey.optional() }).array().max(mostLeft).default([]),
  /**
   * The settings that this computer went by, the latest ones last. A removal names them, since they
   * counted until then (`lastSettings`).
   */
  went: numbered.array().max(mostWent).default([]),
  /** The next settings of this computer say that some of its own before them don't count. */
  takesBack: z.literal(true).optional(),
  /** What was changed on this computer and isn't on the server yet. */
  mine: mine.default({}),
  /** What the settings said last of projects here of which they say nothing any more. */
  gone: mine.pick({ returns: true, copies: true }).default({}),
  /** The projects that are here alone, and of which the settings say nothing any more. */
  out: projectId.array().max(5_000).default([]),
  /** Those of which the owner has read that they were removed on another computer. */
  seen: computerKey.array().max(500).default([]),
  /**
   * The keys that this computer had before, until it has said up to where they count. It has to see
   * first what the server got of them, since an answer can have been lost. `n`: the last that each
   * said of the others, as far as this computer knew when it got a new key.
   */
  former: z
    .strictObject({
      ...{ key: computerKey, name: computerName, at: moment },
      n: z.int().nonnegative().default(0),
    })
    .array()
    .max(500)
    .default([]),
  /**
   * What the server had with the signature of this computer and this one didn't know: of whom that
   * says something, and the last list of its own before it. The owner can have said it before the
   * files here were put back from a backup, or somebody else who has the key of this computer.
   */
  came: z
    .strictObject({ n: z.int().nonnegative(), about: computerKey.array().max(1_000) })
    .optional(),
  /** Since when the server says that something doesn't add up. */
  marked: moment.optional(),
});
type TrustFile = z.infer<typeof trustFile>;
/** Which settings the server had last, and what it listed then. */
type Listing = Pick<News, "settings"> & Partial<Pick<News, "settled" | "projects">>;
/** Settings without what this computer says of their place among the others. */
type Content = Pick<Shared, "lists" | "returns" | "pause" | "copies">;
/** What the owner can change here of all that counts everywhere. */
type Changed = {
  paused?: boolean | undefined;
  returns?: Record<string, number | null>;
  copies?: Record<string, string[]>;
};
/** The last time that a statement can have (contracts/computers.ts). */
const latestMoment = 253_402_214_400_000;
/** Nobody can be made to go on from a number that none comes after. */
const highest = Number.MAX_SAFE_INTEGER - 1_000_000;
/** What the settings are made of, how a chain of them is made. */
export const settingsChain: SettingsChain = { chained, digest: (one) => hashOf(settingsText(one)) };
const nameOf = ({ n, hash }: Numbered) => `${n} ${hash}`;
/** Each of these once, where it comes last. */
const onceEach = <T extends Numbered>(all: readonly T[]): T[] => {
  const last = new Map(all.map((one, i) => [nameOf(one), i]));
  return all.filter((one, i) => last.get(nameOf(one)) === i);
};
/** A UUID that follows from a text, in the form for those that somebody makes by a rule (RFC 9562). */
function uuidFrom(hash: string): string {
  const hex = Buffer.from(hash, "base64url").toString("hex");
  const at = (from: number, to: number) => hex.slice(from, to);
  return [at(0, 8), at(8, 12), `8${at(13, 16)}`, `a${at(17, 20)}`, at(20, 32)].join("-");
}
/** The pause, and the limit of a project, that hold because of settings that don't count (`holds`). */
const pauseOf = (hash: string) => uuidFrom(hashOf(`pause ${hash}`));
const limitOf = (hash: string, project: string) => hashOf(`limit ${hash} ${project}`).slice(0, 8);
const hashOfSaying = (address: string) => (one: Saying) => hashOf(sayingText(address, one));

/** The owner's own lists and limits on this computer. */
export type Lists = {
  lists(): Preferences;
  /** `before` is what both had last, where that's known. */
  takes(
    theirs: Preferences,
    numbered: Numbered,
    all?: boolean,
    before?: Preferences,
  ): Promise<void>;
  returns(): Record<string, number>;
  setReturns(returns: Record<string, number>): void;
  paused(): boolean;
  setPaused(on: boolean): void;
};
export type TrustingOptions = {
  profile: string;
  sync: Omit<SyncShelf, "writer">;
  get(id: string): Project | undefined;
  /** What the server says of the computers that joined. */
  computers(): readonly JoinedComputer[];
  own: Lists;
  /** Who has access here to these projects, as the other computers may know it. */
  agents(projects: readonly string[]): AgentHere[];
  changed(): void;
  failed(error: unknown): void;
  now?: () => number;
  readOnly?: boolean;
};
/** How often a computer says how far it is, when something changed since, and when nothing did. */
const marksAfter = { changed: 10 * 60_000, same: 24 * 60 * 60_000 } as const;
/** How often it asks how far the others say they are. */
const asksAfter = 10 * 60_000;
const largest = 64_000_000;
/**
 * So many letters of what other computers said, and so many of them asked one by one. Those that the
 * owner confirmed on this computer always come as well.
 */
const mostKept = 10_000_000;
const mostAsked = 40;

export function trustingDesk(o: TrustingOptions) {
  const { sync } = o;
  const now = o.now ?? Date.now;
  const path = join(o.profile, "server.trust.json");
  let known: TrustFile | undefined;
  /** What was worked out of it, until something in it changes. */
  let counts:
    | { of: readonly Saying[]; former: TrustFile["former"]; all: ReadonlyMap<string, Trusted> }
    | undefined;
  /** When the lists and marks were last asked for, and what the server counted then. */
  let asked: { at: number; says: number } | undefined;
  /** What was last said of the agents here. */
  let agentsSaid: string | undefined;
  let missing: Withheld[] = [];
  /** Those that have confirmed this computer, also where they don't count here themselves. */
  let confirms: ReadonlySet<string> | undefined;
  /** The last settings, by a computer that the owner removed here, where nobody else knows any. */
  let other: Settled | undefined;
  /** Which settings this computer went by as it began to wait for another one, and when. */
  let waitsFor: { hash: string; at: number } | undefined;
  /** What the server has of Pause all agents, once it said so. */
  let given: Pause | undefined;
  /** Whether each of the others goes by this computer, until something that they say changes. */
  let hearing: { of: readonly Saying[]; all: Map<string, boolean> } | undefined;
  /** The settings that it took last, until it gave them again. */
  let put: string | undefined;
  /** Whether it said that it has them, and didn't. */
  let isDoubtful = false;
  /** Why the server doesn't have what the owner changed here last, where it answered. */
  let unsaid: "lists" | "large" | undefined;
  /** What it found too large, by its hash, so that it isn't sent again with every look. */
  let large: string[] = [];
  /**
   * Which settings of this one each computer had passed over when this one put its own on top, by
   * what that one had said of the others, and when that was.
   */
  const passed = new Map<string, { hash: string; at: number }>();

  function load(): TrustFile | undefined {
    if (known || o.readOnly) return known;
    try {
      const info = lstatSync(path);
      if (!info.isFile() || info.size > largest) return undefined;
      known = trustFile.parse(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      known = undefined;
    }
    return known;
  }
  function save(next: TrustFile) {
    const all = { ...next, went: wentBy(next) };
    writePrivate(path, JSON.stringify(trustFile.parse(all)));
    known = all;
  }
  /** Which settings this computer went by, with the ones that it goes by from now on. */
  function wentBy(next: TrustFile): Numbered[] {
    // Whoever saves can have what was here a moment ago, so what is stored is what goes on.
    const last = known?.address === next.address ? known : next;
    const now = basis(next);
    if (!now || last.went.at(-1)?.hash === numberOf(now).hash) return last.went;
    return onceEach([...last.went, ...pointsIn(now, settingsChain, mostOnce)]).slice(-mostWent);
  }
  /** What is kept for the server that is joined now, with this key. */
  function at(server: Server): TrustFile {
    const { address, me } = server.joined;
    const had = load();
    if (had?.address === address && had.key === me.key) return had;
    const isSame = had?.address === address;
    // Also on another server, where the project has in it what this computer signed before.
    const last = had?.lists.find(({ by }) => by === had.key);
    const n = had?.came?.n ?? last?.n ?? 0;
    const former = had
      ? [...had.former, { key: had.key, name: server.joined.name, at: now(), n }]
          .filter(({ key }) => key !== me.key)
          .slice(-500)
      : [];
    [counts, asked, agentsSaid, missing, other] = [undefined, undefined, undefined, [], undefined];
    [given, put, unsaid, large] = [undefined, undefined, undefined, []];
    isDoubtful = false;
    // On another server nobody knows of a pause here yet. It keeps its ID, or letting the agents go on
    // there would end it only until the next computer comes from the same server.
    const here = pauseHere(had);
    const isNew = o.own.paused() && !isPaused(here);
    const paused = isNew ? { on: [randomUUID()], off: here.off } : here;
    const isAny = paused.on.length || paused.off.length;
    // Of what the owner set for projects it hears once those sync there, and not before.
    const others = {
      ...{ lists: [], marks: [], out: [], before: [], left: [], gone: {}, went: [] },
      mine: isAny ? { pause: paused } : {},
    };
    save({
      ...{ version: 1, address, key: me.key, seen: had?.seen ?? [], former },
      // What the others signed of each other holds, whichever key this one has.
      ...(isSame
        ? {
            ...{ lists: had.lists, marks: had.marks, mine: had.mine, out: had.out },
            ...{ before: had.before, left: had.left, gone: had.gone, went: had.went },
            ...basedOn(had),
          }
        : others),
    });
    // What the owner said here themselves still holds, from when they said it. Of what this computer
    // only heard it says nothing, or it would let in whoever another one did. That's so as well for
    // what only the server had with its signature (`leavesFormer`).
    const own = last?.all ?? [];
    const isOwn = (key: string) => key === me.key || former.some((one) => one.key === key);
    const all = own.filter(({ about }) => !isOwn(about) && !had?.came?.about.includes(about));
    if (all.length) says(server, all);
    return load() ?? fail();
  }
  const basedOn = ({ settled, waits, joining, takesBack }: TrustFile) => ({
    ...(settled ? { settled } : {}),
    ...(waits ? { waits } : {}),
    ...(joining ? { joining } : {}),
    ...(takesBack ? { takesBack } : {}),
  });
  /**
   * What this computer did under its old keys goes on counting, up to where each project was once
   * all of that had come. The others hear it as they hear that a computer was removed. What the owner
   * said of others under one of those keys this one has said again as it got its new one (`at`).
   *
   * An old key can have said more of others than was said on this computer, as after its files were
   * put back from a backup. Nobody can tell whether that was the owner, or somebody who has the
   * computer that the backup is of. So this one doesn't take it over, and that key goes on counting
   * like any other computer until the owner removes it. Then Hub asks about each that it let in or
   * put out.
   */
  async function leavesFormer(server: Server, projects: News["projects"]) {
    const { former, lists } = at(server);
    if (!former.length) return;
    // What the server doesn't have can be older here than elsewhere. Whoever sends it says how far.
    const isListed = (id: string) => projects.some((one) => one.id === id);
    const counts = Object.fromEntries(Object.entries(reach()).filter(([id]) => isListed(id)));
    for (const { id, at } of projects) {
      const here = counts[id];
      if (!here || here.revision < at.revision || here.said < at.said) counts[id] = at;
    }
    const mine = lists.find(({ by }) => by === server.joined.me.key)?.all ?? [];
    const isOld = (key: string) => former.some((one) => one.key === key);
    const had = at(server);
    const saidMore = ({ key, n }: { key: string; n: number }) =>
      isIn(key) && lists.some((one) => one.by === key && one.n > n);
    const over = former.map(({ key: about, name, at, n }): Said => {
      if (saidMore({ key: about, n })) return { kind: "trusts", about, name, at };
      const settings = lastSettings(had);
      return { kind: "removes", about, name, at: now(), counts, ...settings, counted: true };
    });
    says(server, [...mine.filter(({ about }) => !isOld(about)), ...over]);
    save({ ...at(server), former: [] });
    await sendsList(server);
    o.changed();
  }
  /**
   * A project can be on this computer and come to the server only later, as in the middle of a first
   * copy. If somebody who was removed here worked in it, or this computer itself under another key,
   * then nobody has said up to where that counts. What is here was checked when it came, so it's up
   * to there. Each is looked at once.
   */
  async function names(server: Server, projects: News["projects"]) {
    const mine = at(server).lists.find(({ by }) => by === server.joined.me.key)?.all ?? [];
    const here = projects.flatMap(({ id }) => {
      const one = sync.syncedAt(id);
      return one ? [{ id, one }] : [];
    });
    const next = mine.map((said) => {
      if (said.kind !== "removes") return said;
      const counts = { ...said.counts };
      for (const { id, one } of here) {
        const which = `${said.about} ${id}`;
        if (counts[id] || named.has(which)) continue;
        named.add(which);
        if (trusted().get(said.about)?.until?.[id]) continue;
        if (sync.ranges(id, one.of).some(({ key }) => key === said.about)) counts[id] = one.at;
      }
      const isNew = Object.keys(counts).length > Object.keys(said.counts ?? {}).length;
      return isNew ? { ...said, at: Math.min(said.at + 1, latestMoment), counts } : said;
    });
    if (next.every((said, i) => said === mine[i])) return;
    says(server, next);
    await sendsList(server);
    o.changed();
  }
  const named = new Set<string>();
  /**
   * The last settings that count here, for whoever is told that a computer was removed, and the ones
   * that this computer went by until then. It names none that it only heard of from others: whoever
   * is removed could have named some that nobody has seen yet.
   */
  function lastSettings(had: TrustFile) {
    const last = sound(basis(had));
    if (!last) return {};
    const no = [numberOf(last), ...had.left, ...lateIn(last, (one) => isOff(one))].map(nameOf);
    const others = had.went.filter((one) => !no.includes(nameOf(one))).slice(-mostWith);
    return { settings: { ...numberOf(last), ...(others.length ? { with: others } : {}) } };
  }
  /**
   * When the owner says something of a computer. That's after what they said of it here before, also
   * where the clock was ahead then: the newest word counts once files are put back from a backup.
   */
  function saidAt(server: Server, about: string): number {
    const mine = at(server).lists.find(({ by }) => by === server.joined.me.key)?.all ?? [];
    const last = mine.find((one) => one.about === about)?.at ?? 0;
    return Math.min(Math.max(now(), last + 1), latestMoment);
  }
  const fail = () => {
    throw Error("What this computer knows of the others can't be read");
  };
  /** The projects that sync with that server now, or are on their way there or back. */
  const shared = (address = load()?.address) =>
    sync
      .synced()
      .filter(({ of, mode, back, ending }) => {
        const goes = mode !== "here" || back || ending;
        return of.address === address && goes;
      })
      .map(({ id }) => id);
  const isShared = (id: string) => shared().includes(id);
  /** Where each of them is on this computer. */
  const reach = (): Record<string, Reached> =>
    Object.fromEntries(
      sync.synced().flatMap(({ id, at }) => (isShared(id) ? [[id, at] as const] : [])),
    );
  function trusted(): ReadonlyMap<string, Trusted> {
    const had = load();
    if (!had) return new Map();
    if (counts?.of !== had.lists || counts.former !== had.former)
      counts = { of: had.lists, former: had.former, all: trustedBy(had.key, saidHere(had)) };
    return counts.all;
  }
  /** What all of them say, and that a key which this computer had before is its own. */
  const saidHere = (had: TrustFile) => [...saidIn(had.lists), ...formerIn(had)];
  const formerIn = ({ key: by, former }: Pick<TrustFile, "key" | "former">): Statement[] =>
    former.map(({ key: about, name, at }) => ({ kind: "trusts", by, about, name, at }));
  const isIn = (key: string) => trusted().has(key) && !trusted().get(key)?.until;
  /**
   * Whether that computer takes what is done here, worked out from what they all say, as it does it
   * itself. It needn't have confirmed this one, as long as another one that counts there has.
   */
  function goesByThis(key: string): boolean {
    const had = load();
    if (!had) return false;
    if (hearing?.of !== had.lists) hearing = { of: had.lists, all: new Map() };
    const known = hearing.all.get(key);
    if (known !== undefined) return known;
    const mine = trustedBy(key, saidIn(had.lists)).get(had.key);
    const goes = !!mine && !mine.until;
    hearing.all.set(key, goes);
    return goes;
  }
  /**
   * The names of the others that are in, by their keys. What computers signed says who that is: one
   * that counts here, and one that counted until whoever had let it in was out. The server can only add
   * to those. One that it leaves out or calls removed is in as long as nobody signed that it's out.
   */
  function others(): ReadonlyMap<string, string> {
    const had = load();
    if (!had) return new Map();
    const said = saidIn(had.lists);
    const out = new Set(said.flatMap(({ kind, about }) => (kind === "removes" ? [about] : [])));
    const isMine = (key: string) => key === had.key || had.former.some((one) => one.key === key);
    const listed = o.computers().filter(({ removed }) => removed === undefined);
    const all = new Map(listed.map(({ key, name }) => [key, name]));
    for (const { kind, about, name } of said)
      if (kind === "trusts" && !out.has(about) && !trusted().has(about)) all.set(about, name);
    for (const [key, { name }] of trusted()) if (isIn(key) && name) all.set(key, name);
    for (const key of all.keys()) if (isMine(key) || trusted().get(key)?.until) all.delete(key);
    return all;
  }
  /**
   * The same, once this computer shares a pause with them. It still does so after the last project
   * stopped syncing here.
   */
  function sharedWith(): ReadonlyMap<string, string> {
    const had = load();
    return had && (basis(had) || shared().length) ? others() : new Map();
  }

  /** In which projects here each computer signed something. */
  const wrote = () => {
    const all = new Map<string, Set<string>>();
    for (const { id, of } of sync.synced())
      for (const { key } of sync.ranges(id, of))
        all.set(key, (all.get(key) ?? new Set<string>()).add(id));
    return all;
  };
  /**
   * Signs all that this computer says of the others, in place of what it said before. `named`: those
   * of which the owner says something just now.
   */
  function says(server: Server, whole: Said[], named: readonly string[] = []): Saying {
    const had = at(server);
    const all = fitting(had.key, had.lists, whole, named, wrote);
    const { address, me } = server.joined;
    const before = had.lists.find(({ by }) => by === me.key);
    const one = { by: me.key, n: (before?.n ?? 0) + 1, at: now(), all };
    const next = { ...one, signature: signText(me, sayingText(address, one)) };
    // What the owner says of one here is their word, whatever came of it from the server before.
    const { came, ...rest } = had;
    const about = (came?.about ?? []).filter((key) => !named.includes(key));
    save({
      ...{ ...rest, lists: [...had.lists.filter(({ by }) => by !== me.key), next] },
      ...(came ? { came: { ...came, about } } : {}),
    });
    return next;
  }
  /** Whether the server didn't want to say what the computers said or share, since it was asked. */
  let isRefused = false;
  function declined(): undefined {
    isRefused = true;
  }
  /** Sends what this computer says of the others. Where that didn't work, the next look does it. */
  async function sendsList(server: Server) {
    const { lists, key } = at(server);
    const mine = lists.find(({ by }) => by === key);
    if (!mine) return;
    asked = undefined;
    try {
      const reply = await server.says(mine);
      if (isRefusal(reply) && !whyClosed(reply) && reply.reason !== "moved")
        o.failed(Error(`The server refused what this computer says: ${reply.reason}`));
      if (!isRefusal(reply)) taken = mine.signature;
    } catch (error) {
      if (!(error instanceof NoAnswer) && !(error instanceof Strange)) throw error;
    }
  }

  /** The list of this computer that the server is known to have. */
  let taken: string | undefined;
  const isTaken = ({ lists, key }: TrustFile) => {
    const mine = lists.find(({ by }) => by === key);
    return !mine || mine.signature === taken;
  };
  /** How far this computer is with everything, signed, when it's time to say so. */
  function marks(server: Server): Mark | undefined {
    const had = at(server);
    // The others would take a list that isn't there yet for one that the server keeps back.
    if (!isTaken(had)) return undefined;
    const { address, me } = server.joined;
    const projects = Object.fromEntries(
      sync.synced().flatMap(({ id, at, of, mode }) => {
        const counts = of.address === address && (mode === "on" || mode === "away");
        return counts ? [[id, { copy: of.id, n: of.n, at }]] : [];
      }),
    );
    const mine = had.lists.find(({ by }) => by === me.key);
    // Settings that no longer count here nobody else can give, and none has to wait for them.
    const { settings } = sound(basis(had)) ?? {};
    const said = {
      projects,
      ...(mine ? { says: { n: mine.n, hash: hashOfSaying(address)(mine) } } : {}),
      ...(settings
        ? { settings: { n: settings.settings.n, hash: chainOf(settings, settingsChain) } }
        : {}),
    };
    const last = had.marks.find(({ key }) => key === me.key);
    const same = (a: Partial<Mark>, b: Partial<Mark>) =>
      JSON.stringify([a.says, a.settings]) === JSON.stringify([b.says, b.settings]);
    const old = now() - (last?.at ?? 0);
    // Whom it let in can only begin with a mark from after that, so that one goes at once.
    const isDue =
      !last ||
      !same(last, said) ||
      old > marksAfter.same ||
      (old > marksAfter.changed && JSON.stringify(last.projects) !== JSON.stringify(projects));
    if (!isDue || (!last && !Object.keys(projects).length && !said.says && !said.settings))
      return undefined;
    const one = { key: me.key, at: Math.max(now(), (last?.at ?? 0) + 1), ...said };
    return { ...one, signature: signText(me, markText(address, one)) };
  }

  /** What this computer says with each look at what is new. */
  async function asks(
    server: Server,
  ): Promise<{ asking: Asking; went(news: Pick<News, "unmarked">): void }> {
    isRefused = false;
    if (!isTaken(at(server))) await sendsList(server);
    const mark = marks(server);
    const agents = o.agents(shared());
    const text = JSON.stringify(agents);
    const asking = { ...(mark ? { mark } : {}), ...(text === agentsSaid ? {} : { agents }) };
    return {
      asking,
      went({ unmarked }) {
        agentsSaid = text;
        const had = at(server);
        if (mark && !unmarked)
          save({ ...had, marks: [...had.marks.filter(({ key }) => key !== mark.key), mark] });
      },
    };
  }

  /**
   * What the computers say, each with its own signature. What was too much for one answer comes one
   * by one, and only from computers that count here. So those that were removed, or that nobody ever
   * confirmed, can't fill it up. Those that the owner confirmed here come first and always, since one
   * of them can say that others are out. After those come the ones that said something before, and
   * whoever is nearest. Nothing where the server refuses it.
   */
  async function allSaid(server: Server): Promise<Pick<TrustFile, "lists" | "marks"> | undefined> {
    const { address } = server.joined;
    const lists: Saying[] = [];
    const marks: Mark[] = [];
    const rest = new Set<string>();
    let [size, others] = [0, 0];
    let of: string | undefined;
    do {
      const reply = await server.said(of);
      if (isRefusal(reply)) return declined();
      const by = ({ signature, ...one }: Saying) =>
        signedIt(one.by, sayingText(address, one), signature);
      const its = ({ signature, ...one }: Mark) =>
        signedIt(one.key, markText(address, one), signature);
      lists.push(...reply.lists.filter(by));
      marks.push(...reply.marks.filter(its));
      if (of === undefined) for (const { key } of reply.rest ?? []) rest.add(key);
      else size += JSON.stringify(reply).length;
      const had = at(server);
      const former = formerIn(had);
      const all = trustedBy(had.key, [
        ...saidIn(heard(had.key, had.lists, lists, former)),
        ...former,
      ]);
      const isOut = (key: string) => all.get(key)?.by?.some((one) => !all.get(one)?.until);
      const waits = [...all.keys()].filter((key) => rest.has(key) && !isOut(key));
      const spoke = new Set(had.lists.map(({ by }) => by));
      const mine = had.lists.find(({ by }) => by === had.key)?.all ?? [];
      const own = new Set([had.key, ...mine.map(({ about }) => about)]);
      const first = waits.find((key) => own.has(key));
      of = first ?? waits.find((key) => spoke.has(key)) ?? waits[0];
      if (of === undefined) break;
      rest.delete(of);
      if (first === undefined) others++;
      // Something of one that counts stays unread, and that can be what the owner has to know.
      if (first === undefined && (size > mostKept || others > mostAsked)) {
        declined();
        break;
      }
    } while (of !== undefined);
    return { lists, marks };
  }
  /**
   * The same without what no longer fits: first the longest of those that don't count here. They
   * only matter once whoever removed them doesn't count either, and the server gives them again.
   */
  function withRoom(
    all: Pick<TrustFile, "lists" | "marks">,
    counting: ReadonlyMap<string, Trusted>,
  ): Pick<TrustFile, "lists" | "marks"> {
    const sizes = new Map<string, number>();
    const adds = (key: string, one: object) =>
      sizes.set(key, (sizes.get(key) ?? 0) + JSON.stringify(one).length);
    for (const one of all.lists) adds(one.by, one);
    for (const one of all.marks) adds(one.key, one);
    let size = [...sizes.values()].reduce((a, b) => a + b, 0);
    if (size <= 2 * mostKept && sizes.size <= 400) return all;
    const isIn = (key: string) => counting.has(key) && !counting.get(key)?.until;
    const out = new Set<string>();
    for (const [key, one] of [...sizes].sort((a, b) => b[1] - a[1])) {
      if (size <= 2 * mostKept && sizes.size - out.size <= 400) break;
      if (isIn(key)) continue;
      out.add(key);
      size -= one;
    }
    return {
      lists: all.lists.filter(({ by }) => !out.has(by)),
      marks: all.marks.filter(({ key }) => !out.has(key)),
    };
  }

  /** Takes in what the others say. Gives whether whom this computer trusts changed with it. */
  async function hears(server: Server, news: Pick<News, "says">): Promise<boolean> {
    const { me } = server.joined;
    const old = now() - (asked?.at ?? 0) > asksAfter;
    if (asked && !old && asked.says === news.says && !isWaiting(at(server))) return false;
    const reply = await allSaid(server);
    if (!reply) return false;
    const { lists, marks } = reply;
    // The owner can have confirmed or removed one meanwhile, so what is here is read only now.
    const had = at(server);
    asked = { at: now(), says: news.says };
    const before = JSON.stringify([...trusted()]);
    // Anyone who has the server can put lists and marks of made-up keys there, as many as it likes.
    const former = formerIn(had);
    const came = heard(me.key, had.lists, lists, former);
    const all = counted(me.key, had.lists, came, former);
    const counting = trustedBy(me.key, saidIn(all));
    confirms = new Set(
      lists.flatMap(({ by, all }) =>
        all.some(({ kind, about }) => kind === "trusts" && about === me.key) ? [by] : [],
      ),
    );
    const latest = new Map(had.marks.map((one) => [one.key, one]));
    for (const one of marks)
      if (one.key !== me.key && counting.has(one.key) && one.at > (latest.get(one.key)?.at ?? 0))
        latest.set(one.key, one);
    const kept = withRoom({ lists: all, marks: [...latest.values()] }, counting);
    if (JSON.stringify(kept) !== JSON.stringify({ lists: had.lists, marks: had.marks }))
      save({ ...had, ...kept });
    const mine = all.find(({ by }) => by === me.key);
    const theirs = lists.find(({ by }) => by === me.key);
    if (theirs && theirs.n >= (mine?.n ?? 0) && theirs.signature !== mine?.signature) {
      // This one lost what it had said, so it goes on from that.
      const next = rejoined(theirs.all, mine?.all ?? []);
      const others = all.filter(({ by }) => by !== me.key);
      const own = new Map((mine?.all ?? []).map((one) => [one.about, one]));
      const isNew = ({ about, kind, at }: Said) =>
        own.get(about)?.kind !== kind || (own.get(about)?.at ?? 0) < at;
      const { came } = at(server);
      const about = [...(came?.about ?? []), ...theirs.all.filter(isNew).map((one) => one.about)];
      save({
        ...{ ...at(server), lists: [...others, theirs] },
        came: { n: came?.n ?? mine?.n ?? 0, about: [...new Set(about)].slice(-1_000) },
      });
      if (JSON.stringify(next) !== JSON.stringify(theirs.all)) says(server, next);
      o.changed();
    }
    // The server lost it, as when it was taken back to an earlier point, or doesn't have it yet.
    const last = at(server).lists.find(({ by }) => by === me.key);
    if (last && (theirs?.n ?? 0) < last.n) await sendsList(server);
    else taken = last?.signature;
    return JSON.stringify([...trusted()]) !== before;
  }
  /** Others have joined, and this one can't begin until one that let it in has said how far it is. */
  const isWaiting = ({ key, lists, marks }: TrustFile) =>
    lists.some(({ by, all }) => isIn(by) && all.some(({ about }) => about === key)) &&
    !canBegin(key, { lists, marks }, trusted());

  /**
   * Goes by the owner's lists and limits as another computer left them, and sends what was changed
   * here. What the owner changed on both sides comes together, and what they did here counts.
   */
  async function settles(server: Server, news: Listing, isAnew = false) {
    const no = await settling(server, news, isAnew);
    const isLate = !!Object.keys(at(server).mine).length || !!sync.ownLists()?.changed;
    const isRefused = no === "unheard" || (isLate && !!no && no !== "closed");
    unsaid = no === "large" ? "large" : isRefused || isDoubtful ? "lists" : undefined;
  }
  /**
   * Whether nobody goes by what the owner changed here last, though the server has it: they haven't
   * confirmed this computer on any of the others yet.
   */
  function isUnheard(): boolean {
    const had = load();
    if (!had || basis(had)?.settings.key !== had.key) return false;
    // Nobody knows it before the server has said who confirmed whom.
    if (!confirms) return false;
    const all = [...others().keys()];
    return all.length > 0 && !all.some((key) => confirms?.has(key));
  }
  /**
   * The settings that this computer went by came from one that had been removed by then, or it put
   * its own on top of such. Nothing of them counts, but for a pause and a stricter limit: whoever set
   * those, they hold until the owner says otherwise (`keepsSafer`). What counted before them does again, with what the owner
   * changed here since. `there`: what the server has, where that counts.
   */
  async function leavesThose(server: Server, there?: Settled) {
    const { before, waits: asks, key: me } = at(server);
    const last = basis(at(server));
    const isWrong = (one: Settled, took: readonly Signed[] = []) =>
      !sound(one, there) ||
      (one.settings.key === me && took.some((it) => isOff(it, there) && isPartOf(one, it)));
    if (!last) return;
    if (!isWrong(last, before.at(-1)?.took)) return holdsLate(server, last, there);
    const to = backTo(before, isWrong);
    if (to) {
      const { settled, limits, gone, asked, mine } = to.at;
      if (settled && !asks && sync.ownLists()?.lists?.hash === numberOf(last).hash) {
        await o.own.takes(listsOf(to.at, o.own.lists()), numberOf(settled));
        const isSame = sameLists(settled.settings.settings.lists, o.own.lists());
        sync.listsAre({ lists: numberOf(settled), ...(isSame ? {} : { changed: true }) });
      }
      // The owner can have changed something while the lists were taken over.
      const { joining: _, takesBack: __, waits, ...had } = at(server);
      const own = to.since.flatMap((one) => one.own);
      const off = to.since.flatMap((one) => one.took.filter((it) => isOff(it, there)));
      const goesBy = settled ?? kept(last);
      const next: TrustFile = {
        ...{ ...had, before: [...to.before], left: withLeft(had, [...off, ...own]), gone },
        ...(waits && asked ? { waits: { ...waits, settled: goesBy } } : { settled: goesBy }),
        ...(settled && own.length ? { takesBack: true as const } : {}),
      };
      save(next);
      const { returns } = withOwn(
        settled?.settings.settings,
        saves(next, eachMine(mine, had.mine)),
      );
      const ids = Object.keys({ ...limits, ...o.own.returns(), ...returns });
      setsLimits(ids.map((id) => [id, returns[id] ? limitIn(returns[id]) : limits[id]]));
      appliesPause();
      o.changed();
    }
    // It was too long ago for this computer to know what counted before.
    const now = basis(at(server));
    if (now && isWrong(now)) {
      holds(
        server,
        now,
        lateIn(now, (one) => isOff(one, there)),
      );
      appliesPause();
    }
    keepsSafer(server, last, there);
  }
  const isPartOf = (all: Settled, one: Numbered) => hasIn(all, one, settingsChain);
  type Left = TrustFile["left"];
  /** Those that still don't count: the owner can have confirmed whoever signed them since. */
  const leftNow = ({ left }: { left: Left }) =>
    left.filter(({ by, ...one }) => !by || !signedCounts({ ...one, by }, trusted()));
  const isLeft = (had: { left: Left }, { n, hash }: Numbered) =>
    leftNow(had).some((one) => one.n === n && one.hash === hash);
  /** Those that don't count, with these. */
  const withLeft = ({ left }: { left: Left }, more: Left) => {
    const all = [...left, ...more].map((one) => [`${one.n} ${one.hash}`, one] as const);
    return [...new Map(all).values()].slice(-mostLeft);
  };
  /**
   * Another computer put its settings on top of some that don't count, before it heard of that. So a
   * pause of the owner's can have ended by those, or a limit gone, and nobody can tell what in them is
   * from whom. So Hub doesn't try to: the agents wait once for each of those, until the owner lets
   * them go on, and as long as they wait the stricter limits hold. `was`: the limits before these.
   *
   * The pause and the limits that hold have their IDs from the ones that don't count. So each computer
   * that comes to this has the same, and once the owner said otherwise on one of them, it's over on
   * all. Whoever signed those can't have named the IDs in them: that would change the IDs.
   */
  function holds(
    server: Server,
    { settings: { settings } }: Settled,
    late: readonly Numbered[],
    was: Record<string, Change<number | null>> = {},
  ) {
    const had = at(server);
    const now = together(settings.pause, had.mine.pause);
    const open = late.filter(({ hash }) => !now.off.includes(pauseOf(hash)));
    const last = open.at(-1);
    if (!last) return had;
    const both = eachOf(settings.returns, had.mine.returns);
    const looser: Record<string, Change<number | null>> = {};
    for (const [project, one] of Object.entries(was)) {
      const [is, to, there] = [limitIn(one), limitIn(both[project]), both[project]];
      const id = limitOf(last.hash, project);
      // The owner has set it again since these.
      if (!is || (to && to <= is) || there?.off.includes(id)) continue;
      const over = (there?.on ?? []).map((it) => it.id).filter((it) => it !== id);
      looser[project] = {
        on: [{ id, to: is }],
        off: [...(there?.off ?? []), ...over].slice(-mostOver),
      };
    }
    return saves(had, {
      pause: together(had.mine.pause, { on: open.map(({ hash }) => pauseOf(hash)) }),
      returns: { ...had.mine.returns, ...looser },
    });
  }
  /** Those that don't count among these and the ones that they came after, the latest ones last. */
  function lateIn(all: Settled | undefined, isOver: (one: Signed) => boolean): Signed[] {
    if (!all) return [];
    const last = { ...numberOf(all), by: all.settings.key };
    const each = [...(all.settings.settings.after ?? []), last].filter(isOver);
    // What a computer put on top of late ones, it did for these.
    const left = leftNow({ left: load()?.left ?? [] }).flatMap(({ by, ...one }) =>
      by ? [{ ...one, by }] : [],
    );
    const late = [...each, ...left];
    return late.length ? latestOf(all, late, settingsChain).slice(-mostPauses) : [];
  }
  /**
   * The same for what the owner says now, and why the agents wait. While the server doesn't answer
   * nobody can tell whether some came too late, but the pause itself says that they did.
   */
  function heldFor(had: TrustFile): Signed[] {
    const { on, off } = pauseHere(had);
    const isHeld = ({ hash }: Signed) => on.includes(pauseOf(hash)) || off.includes(pauseOf(hash));
    return lateIn(basis(had), (one) => isHeld(one) || isOff(one));
  }
  /** The same for new ones that this computer is about to take. */
  function holdsNew(server: Server, all: Settled) {
    const had = at(server);
    const last = basis(had);
    // One that was removed long ago signed others before its last ones, and those did count.
    const late = lateIn(all, (one) => !signedCounts(one, trusted(), isBefore(all)));
    if (late.every((one) => last && isPartOf(last, one))) return had;
    return holds(server, all, late, withOwn(last?.settings.settings, had).returns);
  }
  /** And for the ones that this computer goes by, once it hears that some before them don't count. */
  function holdsLate(server: Server, last: Settled, there?: Settled) {
    const had = at(server);
    const lates = (one?: Settled) => lateIn(one, (it) => isOff(it, there));
    const late = lates(last);
    if (!late.length) return;
    const was = had.before.filter(({ settled }) => !lates(settled).length).at(-1);
    const { returns } = withOwn(was?.settled?.settings.settings, {
      mine: eachMine(was?.mine ?? {}, had.mine),
    });
    if (holds(server, last, late, returns) === had) return;
    takesLimits(last);
    appliesPause();
    o.changed();
  }
  /**
   * Settings that don't count can still be what the owner did on that computer before they removed
   * it. So whoever paused the agents, they wait, and where the limit there is stricter, it holds. The
   * owner sees both and can say otherwise.
   */
  function keepsSafer(server: Server, all: Settled, there?: Settled) {
    const { pause, returns = {} } = all.settings.settings;
    keepsPaused(at(server), pause.on, there);
    const had = at(server);
    const ours = withOwn(sound(basis(had), there)?.settings.settings, had).returns;
    const kept = Object.entries(returns).flatMap(([id, one]) => {
      const is = limitIn(ours[id]);
      const on = one.on.filter(
        ({ id: which, to }) => to && (!is || to < is) && !ours[id]?.off.includes(which),
      );
      const next: [string, Change<number | null>] = [id, { on, off: [] }];
      return on.length && isShared(id) ? [next] : [];
    });
    if (!kept.length) return;
    const next = saves(had, { returns: eachOf(had.mine.returns, Object.fromEntries(kept)) });
    setsLimits(kept.map(([id]) => [id, limitIn(eachOf(ours, next.mine.returns)[id])]));
    o.changed();
  }
  /**
   * Those pauses count here as if the owner had begun them here, but for the ones that are over. As
   * far as there's room for them, since they may not put out one that the owner began.
   */
  function keepsPaused(had: TrustFile, on: readonly string[], there?: Settled) {
    const here = sound(basis(had), there) ? pauseHere(had) : (had.mine.pause ?? none);
    const next = on
      .filter((id) => !here.off.includes(id) && !here.on.includes(id))
      .slice(0, mostPauses - here.on.length);
    if (!next.length) return;
    saves(had, { pause: together({ on: next }, had.mine.pause) });
    appliesPause();
  }
  /** Says why the server doesn't have the settings of this computer, where it answered. */
  async function settling(
    server: Server,
    news: Listing,
    isAnew: boolean,
  ): Promise<string | undefined> {
    const { address } = server.joined;
    await leavesThose(server);
    const last = at(server).settled;
    // The catalog was put back from a backup, so the lists in it are older than those that count.
    if (last && !at(server).waits && (sync.ownLists()?.lists?.n ?? 0) < last.settings.settings.n)
      await takes(server, last);
    let isHeard = false;
    let there: Pick<Listing, "settings" | "settled"> = news;
    for (let tries = 0; tries < 5; tries++) {
      const now = basis(at(server));
      const isThere = isAt(there, now);
      if (isThere && there.settled) isGiven(now?.settings.settings.pause);
      if (!isThere || (now && !isAnew && !sound(now))) {
        const reply = await server.settings();
        if (isRefusal(reply)) return declined();
        const { settings, passed, since } = reply;
        let base = sound(basis(at(server)));
        if (!settings || !passed) {
          // The server lost them. The ones that count here go there again.
          given = none;
          const no = base && (await puts(server, base));
          if (no) return no;
        } else {
          const all: Settled = { settings, passed, ...(since ? { since } : {}) };
          const { signature, ...said } = settings;
          if (!signedIt(settings.key, sharedText(address, said), signature)) return "strange";
          given = settings.settings.pause;
          const counting = settingsCount(all, trusted(), settingsChain) ? all : undefined;
          await leavesThose(server, counting);
          base = sound(basis(at(server)), counting);
          // This one put those on top of some that don't count, before it heard of that.
          const { takesBack, key: me } = at(server);
          const isOwn = !!takesBack && settings.key === me;
          const isBack = isOwn && leftNow(at(server)).some((it) => isPartOf(all, it));
          const came = isBack ? "unknown" : settingsCame(base, all, trusted(), settingsChain);
          if (came === "same") isGiven(given);
          // They can also come after some of a computer that this one doesn't know.
          const isAfter = settings.settings.after?.some(({ by }) => !trusted().has(by));
          const isUnsure =
            came === "unknown" ? !isBack : (came === "newer" || came === "apart") && isAfter;
          if (isUnsure && !isHeard) {
            // Another of the owner's computers can have let it in since this one last asked.
            isHeard = true;
            asked = undefined;
            await hears(server, { says: -1 });
            there = { settings: -1 };
            continue;
          }
          if (came === "newer") await takes(server, all);
          const no =
            came === "older" && base
              ? await putsBack(server, base, all)
              : came === "unknown"
                ? await goesOver(server, all, news.projects)
                : came === "apart" && base
                  ? await joins(server, base, all, news.projects)
                  : undefined;
          if (no === "moved") {
            there = { settings: -1 };
            continue;
          }
          if (no) return no;
        }
      }
      other = undefined;
      const had = at(server);
      const base = basis(had);
      // What another computer has just begun to sync is in newer settings and not in this list.
      const stay = isAt(news, base) && news.projects ? staysHere(server, news.projects) : [];
      const synced = (news.projects ?? []).filter(({ home }) => !home).map(({ id }) => id);
      const next = wanted(keepsLimits(leavesOut(had, stay), synced), { stays: stay, isAnew });
      if (!next) {
        if (news.projects) keepsOut(stay);
        // A project can have come back from the computer that had it to itself.
        if (base) takesLimits(base);
        return undefined;
      }
      const made = (one: Content) => signs(server, one, base);
      const { no, all } = await putsMost(server, next, made, news.projects);
      if (no === "large" && base && !samePause(contentOf(base).pause, next.pause)) {
        // The lists are too long for the server, and a pause doesn't wait until they're shorter.
        const alone = signs(server, { ...contentOf(base), pause: next.pause }, base);
        if (!(await puts(server, alone))) sent(server, alone);
      }
      if (no && no !== "moved") return no;
      // Another computer was first, so this goes on top of what it says.
      there = { settings: no ? -1 : all.settings.settings.n };
      if (no) continue;
      sent(server, all);
      if (news.projects) keepsOut(stay);
      isAnew = false;
    }
    // However often it was tried, somebody else was first, or the server says so.
    return "moved";
  }
  /**
   * The same with nothing of projects that nobody has, or of computers that don't count here. The
   * owner can't see those, so they could never make room themselves. Nothing where there is no such.
   */
  function withoutMadeUp(next: Content, projects: News["projects"]): Content | undefined {
    const ids = new Set([...projects, ...sync.synced()].map(({ id }) => id));
    const real = <T>(all: Record<string, T> = {}) =>
      Object.fromEntries(Object.entries(all).filter(([id]) => ids.has(id)));
    const copies = Object.entries(real(next.copies)).map(([id, one]) => {
      const on = one.on.map((each) => ({ ...each, to: each.to.filter(isIn) }));
      return [id, { ...one, on }];
    });
    const less = { ...next, returns: real(next.returns), copies: Object.fromEntries(copies) };
    return JSON.stringify(less).length < JSON.stringify(next).length ? less : undefined;
  }
  /** Gives the server these settings, without what nobody has (`withoutMadeUp`) where it's too much. */
  async function putsMost(
    server: Server,
    next: Content,
    made: (next: Content) => Settled,
    projects: News["projects"] | undefined,
  ): Promise<{ no: string | undefined; all: Settled }> {
    const all = made(next);
    const no = await puts(server, all);
    const less = no === "large" && projects && withoutMadeUp(next, projects);
    if (!less) return { no, all };
    const rest = made(less);
    return { no: await puts(server, rest), all: rest };
  }
  /** The server gave the settings that count here, so it has them. */
  function isGiven(pause: Pause | undefined) {
    [given, put, isDoubtful] = [pause ?? given, undefined, false];
  }
  const none: Pause = { on: [], off: [] };
  /**
   * The settings that this computer went by, unless it heard since that whoever signed them had been
   * removed before. Then nothing of them counts, and it takes those of the others. `there`: what the
   * server has, where that counts.
   */
  const sound = (one: Settled | undefined, there?: Settled) =>
    one && !isOff({ ...numberOf(one), by: one.settings.key }, there) ? one : undefined;
  /**
   * Whether settings that this computer went by don't count any more. Where those on the server pass
   * over the ones of a removed computer, whoever put them on top knew that these came too late. And
   * a computer can take back its own (`takesBack`).
   */
  function isOff(one: Signed, there?: Settled) {
    if (!signedCounts(one, trusted(), isBefore(there))) return true;
    if (!there || !passesOver(there, one, settingsChain)) return false;
    const { key, settings } = there.settings;
    return !isIn(one.by) || (key === one.by && !!settings.takesBack);
  }
  /**
   * Whether settings came before the last ones that count of whoever signed them. A number alone
   * doesn't say that, since a server that was put back gives the same ones again. As long as the
   * server hasn't said what it has now, nobody can tell, so they do.
   */
  const isBefore = (there?: Settled) => (one: Numbered, last: Numbered) => {
    const mine = load();
    const all = [there, mine && basis(mine)].find((it) => it && isAmong(it, last, settingsChain));
    return all ? isAmong(all, one, settingsChain) : !there;
  };
  /** The settings on the server that this computer goes by, but for the lists where those wait. */
  const basis = ({ waits, settled }: Pick<TrustFile, "waits" | "settled">) =>
    waits?.settled ?? settled;
  const isAt = ({ settings: n, settled }: Pick<Listing, "settings" | "settled">, one?: Settled) =>
    n === (one?.settings.settings.n ?? 0) &&
    (settled === undefined || settled === one?.settings.signature);
  /** What counts here of Pause all agents: what is on the server, and what the owner did here. */
  const pauseHere = (had: Pick<TrustFile, "waits" | "settled" | "mine"> | undefined) =>
    together(had && basis(had)?.settings.settings.pause, had?.mine.pause);
  function appliesPause() {
    const now = isPaused(pauseHere(load()));
    if (o.own.paused() !== now) o.own.setPaused(now);
  }
  /** Gives the server these settings. Says why, where it doesn't take them. */
  async function puts(server: Server, all: Settled) {
    const text = hashOf(JSON.stringify(contentOf(all)));
    if (large.includes(text)) return "large";
    const reply = await server.sets(all);
    if (isRefusal(reply)) {
      if (reply.reason === "large") large = [...large, text].slice(-4);
      return whyClosed(reply) ? "closed" : reply.reason;
    }
    const { signature, settings } = all.settings;
    // It took the very same before, and gave others after that.
    isDoubtful = put === signature;
    if (!isDoubtful) given = settings.pause;
    put = signature;
    return undefined;
  }
  /**
   * These settings with the next number, on top of those that the server has. `ours`: the ones that
   * this computer went by, where those don't have them in them. Without `isWith` these pass over
   * what the server has.
   */
  function signs(
    { joined: { address, me } }: Server,
    next: Content & Pick<Shared, "over" | "takesBack">,
    last: Settled | undefined,
    ours?: Settled,
    isWith = true,
  ) {
    const after = afterThose(me.key, last, ours);
    const settings = {
      ...{ ...next, n: (last?.settings.settings.n ?? 0) + 1 },
      ...(after.length ? { after } : {}),
      ...(last ? onTop(last, ours, isWith, settingsChain) : {}),
    };
    const before = last ? chainOf(last.settings, settingsChain) : "";
    const one = { settings, before, key: me.key, at: now() };
    const signed = { ...one, signature: signText(me, sharedText(address, one)) };
    return last ? settledOn(last, signed, settingsChain) : { settings: signed, passed: [] };
  }
  /** The last ones that others signed among these and the ones before them. */
  function afterThose(me: string, last?: Settled, ours?: Settled): Signed[] {
    const [there, here] = [last, ours].map((one) => {
      if (!one) return [];
      const { key, settings } = one.settings;
      const own = key === me ? [] : [{ ...numberOf(one), by: key }];
      const all = [...(settings.after ?? []), ...own];
      const parts = latestOf(one, all, settingsChain).map(nameOf);
      return all.filter((it) => parts.includes(nameOf(it)));
    });
    // Both have the same room, and what came in last goes last. What's further ahead can be made up.
    const [a, b] = [[...(there ?? [])].reverse(), [...(here ?? [])].reverse()];
    const each = Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]);
    const once = onceEach(
      each
        .flat()
        .filter((one) => one !== undefined)
        .reverse(),
    );
    // Of these are also the ones that the last ones pass over, and that this computer goes by.
    const parts = (last ? latestOf(last, once, settingsChain) : []).map(nameOf);
    const isOut = (one: Signed) => last && isPartOf(last, one) && !parts.includes(nameOf(one));
    return once.filter((one) => !isOut(one)).slice(-mostAfter);
  }
  const contentOf = ({ settings: { settings } }: Settled): Content => {
    const { lists, returns, pause, copies } = settings;
    return { lists, returns, pause, copies };
  };
  /** The server was put back to earlier ones, so it gets those that count here again. */
  async function putsBack(server: Server, ours: Settled, all: Settled) {
    const no = await puts(server, ours);
    // What it has isn't in the chain of these, so it takes them only on top of that.
    if (no !== "moved" || !follows(all, undefined, settingsChain)) return no;
    const on = signs(server, contentOf(ours), all, ours, false);
    const again = await puts(server, on);
    if (!again) sent(server, on);
    return again;
  }
  /**
   * The server has settings of a computer that doesn't count, as of one that was removed before
   * anybody heard of them. Nothing of them is taken. Those that count here go on top, and say that
   * they pass over them. Gives why that didn't happen, also where it needn't.
   */
  async function goesOver(
    server: Server,
    all: Settled,
    projects: News["projects"] | undefined,
  ): Promise<string | undefined> {
    const { settings: theirs, key } = all.settings;
    const by = trusted().get(key);
    // A computer that was removed can only make it stricter by that. The one that removed it may not
    // have known of what the owner did there.
    if (by) keepsSafer(server, all);
    const left = withLeft(at(server), [{ ...numberOf(all), by: key }]);
    if (left.length !== at(server).left.length) save({ ...at(server), left });
    const had = at(server);
    const ours = sound(basis(had));
    // Whoever counts has to be able to check these, so they have to fit together themselves.
    if (!follows(all, undefined, settingsChain) || theirs.n >= highest) return "strange";
    if (!ours) {
      // This one never went by any, and the owner removed on it the computer that has the last ones.
      if (by?.until && by.by?.includes(had.key)) {
        if (other?.settings.signature !== all.settings.signature) o.changed();
        other = all;
      }
      return "strange";
    }
    // Another of the owner's computers has newer ones than this one, so it's the one to do that. But
    // it can have gone by these themselves, or by others that don't count. And it can be off, so this
    // one doesn't wait for long. Once that one is on again, what the owner did there comes on top.
    const knowsMore = had.marks.some(
      ({ key, settings }) =>
        key !== had.key &&
        isIn(key) &&
        settings &&
        !isLeft(had, settings) &&
        isMoreThan(all, ours, settings, settingsChain),
    );
    if (knowsMore && !had.mine.pause?.on.length && isSoon(numberOf(ours).hash)) return "strange";
    // One that the owner hasn't confirmed here can't let the agents go on either. And whoever is out
    // by what the server says makes no others, also where only a removed one had let it in.
    const isGone = o.computers().some((one) => one.key === key && one.removed !== undefined);
    const isLess = !!by?.until || isGone || (isPaused(pauseHere(had)) && !isPaused(theirs.pause));
    const isBack = had.takesBack ? { takesBack: true as const } : {};
    const next = wanted(had) ?? (isLess || had.takesBack ? contentOf(ours) : undefined);
    if (!next) return "strange";
    const over = (one: Content) =>
      signs(server, { ...one, over: key, ...isBack }, all, ours, false);
    const { no, all: on } = await putsMost(server, next, over, projects);
    if (no === "large") {
      const alone = over({ ...contentOf(ours), pause: next.pause });
      if (!(await puts(server, alone))) sent(server, alone);
    }
    if (!no) sent(server, on);
    return no;
  }
  /** Whether this computer began to wait for another one only just now, while it goes by these. */
  function isSoon(hash: string): boolean {
    if (waitsFor?.hash !== hash) waitsFor = { hash, at: now() };
    return now() - waitsFor.at < marksAfter.changed;
  }
  /**
   * The server has others than this computer went by, and neither came after the other. That happens
   * where the server was put back and another computer was the first to change something. Both come
   * together at once, so that nobody else has to wait and no pause is lost. Only the lists wait for
   * the owner where they differ, since nobody can tell which of the two are the newer ones.
   */
  async function joins(
    server: Server,
    ours: Settled,
    all: Settled,
    projects: News["projects"] | undefined,
  ) {
    const waiting = at(server);
    const { waits } = waiting;
    const [mine, theirs] = [ours.settings.settings, all.settings.settings];
    // Whoever made these knew those of this computer and passed over them, as the owner hasn't
    // confirmed it there. Until they have, that one would do the same again with every look. But what
    // the owner paused or ended there counts here as well. And a pause that isn't in them goes on
    // top, since whoever passes over these keeps that.
    if (passesOver(all, numberOf(ours), settingsChain) && !isKnownTo(all.settings, waiting, ours)) {
      const now = saves(waiting, { pause: together(theirs.pause, waiting.mine.pause) });
      appliesPause();
      const no = await pausesOn(server, all, pauseHere(now).on);
      if (no) return no;
      const { returns, copies } = left(mine, theirs);
      const isLess = [returns, copies].some((each) => Object.keys(each).length);
      return isLess || !sameLists(mine.lists, theirs.lists) ? "unheard" : "strange";
    }
    const had = holdsNew(server, all);
    const { returns, copies } = withOwn(mine, had);
    const next = {
      lists: theirs.lists,
      returns: eachOf(theirs.returns, returns),
      pause: together(theirs.pause, mine.pause, had.mine.pause),
      copies: eachOf(theirs.copies, copies),
    };
    // Of lists that already wait, this computer has only its own. If the answer is lost, it knows
    // by these that the lists still have to come together.
    const made = (one: Content) => {
      const on = signs(server, one, all, waits ? had.settled : ours);
      save({ ...at(server), joining: numberOf(on) });
      return on;
    };
    const { no, all: on } = await putsMost(server, next, made, projects);
    if (no === "large") await pausesOn(server, all, next.pause.on);
    if (no) return no;
    const isSame = [mine.lists, o.own.lists()].some((one) => sameLists(one, theirs.lists));
    save(takesOn(at(server), all, o.own.lists()));
    if (waits || !isSame) {
      const why = waits?.why ?? "apart";
      save({ ...at(server), waits: { settled: kept(on), why } });
    }
    sent(server, on);
    // What was taken out of them before can be in them again.
    const { out, ...rest } = at(server);
    const isIn = (id: string) => !!next.returns[id] || !!next.copies[id];
    if (out.some(isIn)) save({ ...rest, out: out.filter((id) => !isIn(id)) });
    takesLimits(on);
    o.changed();
    return undefined;
  }
  /** Puts these pauses on top of the settings that the server has, and says why that didn't work. */
  async function pausesOn(server: Server, all: Settled, on: readonly string[]) {
    const last = contentOf(all);
    const pause = together(last.pause, { on: [...on] });
    if (pause.on.every((id) => last.pause.on.includes(id))) return undefined;
    return await puts(server, signs(server, { ...last, pause }, all));
  }
  /** What the owner set for projects, with what they changed here. */
  const withOwn = (all: Partial<Content> = {}, { mine }: Pick<TrustFile, "mine">) => ({
    returns: eachOf(all.returns, mine.returns),
    copies: eachOf(all.copies, mine.copies),
  });
  /**
   * Whether this computer counts on that one, by what they say of each other. One that also passes
   * over what this one then put on top doesn't, whatever this one heard of it. It can know of a
   * removal that this one doesn't hear, and the two would go on like that for ever. A day later this
   * one tries again. Where those of somebody else were on top of the ones here, it was for them.
   */
  function isKnownTo(
    { key, settings: { over } }: SignedShared,
    { key: me, lists }: TrustFile,
    ours: Settled,
  ): boolean {
    const one = trustedBy(key, saidIn(lists)).get(me);
    if (!one || one.until) return false;
    if (over !== me) return true;
    const which = `${key} ${lists.find(({ by }) => by === key)?.n}`;
    const { hash } = numberOf(ours);
    const last = passed.get(which);
    if (last && last.hash !== hash && now() - last.at < marksAfter.same) return false;
    if (last?.hash !== hash) passed.set(which, { hash, at: now() });
    return true;
  }
  const numberOf = ({ settings }: Settled): Numbered => ({
    n: settings.settings.n,
    hash: chainOf(settings, settingsChain),
  });
  /** The projects that this computer has to itself, also by what the server lists. */
  function staysHere({ joined: { me } }: Server, projects: News["projects"]): string[] {
    const listed = new Map(projects.map((one) => [one.id, one]));
    return sync.synced().flatMap(({ id }) => {
      const isMine = !listed.has(id) || listed.get(id)?.home?.key === me.key;
      return isAlone(id) && isMine ? [id] : [];
    });
  }
  const isAlone = (id: string) => sync.syncedAt(id)?.mode === "here" && !isShared(id);
  const without = <T>(all: Record<string, T> | undefined, ids: readonly string[]) =>
    Object.fromEntries(Object.entries(all ?? {}).filter(([id]) => !ids.includes(id)));
  /** What the owner changed here without what stays here, so that nothing waits for ever to go up. */
  function leavesOut(had: TrustFile, ids: readonly string[]): TrustFile {
    const { returns, copies } = had.mine;
    const next = saves(had, { returns: without(returns, ids), copies: without(copies, ids) });
    if (next === had) return had;
    const gone = {
      returns: eachOf(had.gone.returns, returns),
      copies: eachOf(had.gone.copies, copies),
    };
    const all = { ...next, gone: withGone(gone, next.mine) };
    save(all);
    return all;
  }
  /**
   * What was known of projects here of which these say nothing any more. A project can come back from
   * the computer that had it to itself, and what the owner sets for it then comes after all of that.
   */
  function withGone(
    { returns, copies }: TrustFile["gone"],
    now: Pick<Mine, "returns" | "copies">,
  ): TrustFile["gone"] {
    const only = <T>(all: Record<string, T> = {}, there: object = {}) =>
      Object.fromEntries(
        Object.entries(all).filter(([id]) => !Object.hasOwn(there, id) && sync.syncedAt(id)),
      );
    return { returns: only(returns, now.returns), copies: only(copies, now.copies) };
  }
  /** The same once these settings are the ones that count here. */
  const goneBy = (had: TrustFile, all: Settled) => {
    const { returns, copies } = basis(had)?.settings.settings ?? {};
    const was = {
      returns: eachOf(had.gone.returns, returns),
      copies: eachOf(had.gone.copies, copies),
    };
    return withGone(was, all.settings.settings);
  };
  /**
   * The settings can say nothing of a project that is `synced` by what the server lists, as after it
   * was put back. Then the limit that this computer kept goes along. Only one that no settings had
   * is the owner's from here, so another isn't saved as something that they changed.
   */
  function keepsLimits(had: TrustFile, synced: readonly string[]): TrustFile {
    const { returns } = withOwn(basis(had)?.settings.settings, had);
    const own = o.own.returns();
    const ours: Record<string, Change<number | null>> = {};
    const theirs: typeof ours = {};
    for (const id of synced) {
      const [to, was] = [own[id], had.gone.returns?.[id]];
      if (!to || returns[id] || !isShared(id)) continue;
      if (was && limitIn(was) === to) theirs[id] = was;
      else ours[id] = setNow(newId(), to, was);
    }
    const next = saves(had, { returns: { ...had.mine.returns, ...ours } });
    if (!Object.keys(theirs).length) return next;
    return { ...next, mine: { ...next.mine, returns: { ...next.mine.returns, ...theirs } } };
  }
  /** Keeps what isn't on the server yet of what the owner changed here, and nothing empty. */
  function saves(had: TrustFile, more: Partial<TrustFile["mine"]>): TrustFile {
    const { pause = none, returns = {}, copies = {} } = { ...had.mine, ...more };
    const mine = {
      ...(pause.on.length || pause.off.length ? { pause } : {}),
      ...(Object.keys(returns).length ? { returns } : {}),
      ...(Object.keys(copies).length ? { copies } : {}),
    };
    if (JSON.stringify(mine) === JSON.stringify(had.mine)) return had;
    save({ ...had, mine });
    return { ...had, mine };
  }
  /** The projects that are here alone, and of which these settings say nothing any more. */
  function keepsOut(ids: readonly string[]) {
    const had = load();
    if (!had) return;
    const out = [...new Set([...had.out.filter(isAlone), ...ids])].slice(-5_000);
    if (JSON.stringify(out) !== JSON.stringify(had.out)) save({ ...had, out });
  }
  /**
   * What the settings should be by what is here, or nothing where that is what they are. What the
   * owner set for a project isn't in them any more once it `stays` on this computer. The one that has
   * it takes that out, and only once: what is there later is of another one, where it goes to the
   * server anew. While the owner still has to say which lists count, only those of the server do.
   */
  function wanted(
    had: TrustFile,
    { stays = [], isAnew = false }: { stays?: readonly string[]; isAnew?: boolean } = {},
  ): Content | undefined {
    const was = basis(had)?.settings.settings;
    const { mine, waits } = had;
    const over = stays.filter((id) => !had.out.includes(id));
    const { returns, copies } = withOwn(was, had);
    const next = {
      lists: waits ? waits.settled.settings.settings.lists : o.own.lists(),
      returns: without(returns, over),
      pause: together(was?.pause, mine.pause),
      copies: without(copies, over),
    };
    if (!was || isAnew || (!waits && sync.ownLists()?.changed)) return next;
    const isSame =
      samePause(was.pause, next.pause) &&
      sameFields(was.returns, next.returns) &&
      sameFields(was.copies, next.copies);
    if (isSame) saves(had, left(mine, was));
    return isSame ? undefined : next;
  }
  const sameFields = (a: object = {}, b: object = {}) => {
    const text = (one: object) => JSON.stringify(Object.entries(one).sort());
    return text(a) === text(b);
  };
  const kept = ({ passed, ...all }: Settled) => ({ ...all, passed: [...passed] });
  /** What of the owner's changes here isn't in these settings. */
  function left(mine: Partial<Content>, settings: Shared) {
    const { pause = none, returns, copies } = mine;
    const { on, off } = settings.pause;
    const isThere = (id: string) => on.includes(id) || off.includes(id);
    return {
      pause: {
        on: pause.on.filter((id) => !isThere(id)),
        off: pause.off.filter((id) => !off.includes(id)),
      },
      returns: notIn(returns, settings.returns),
      copies: notIn(copies, settings.copies),
    };
  }
  /**
   * The same file as these settings begin to count here. It keeps what did until then, in case they
   * turn out to be of a computer that the owner had removed. These can have in them what the owner
   * changed here since, where that got there and the answer was lost. `was`: the lists until then.
   */
  function takesOn(had: TrustFile, all: Settled, was: Preferences): TrustFile {
    const { takesBack: _, ...rest } = had;
    const [last, by, one] = [basis(had), all.settings.key, numberOf(all)];
    const isOver = all.settings.settings.takesBack;
    // The ones that whoever signed these takes back can't be missing.
    const over = isOver ? passedBy(all, settingsChain, mostLeft) : [];
    const left = withLeft(had, over).filter((it) => !isPartOf(all, it));
    const before = withMine(had.before, had.mine, by === had.key ? one : undefined);
    const next = { ...rest, left, before, gone: goneBy(had, all) };
    if (by === had.key || last?.settings.signature === all.settings.signature) return next;
    const settled = sound(last, all);
    const since = {
      ...{ at: now(), took: [{ ...one, by }], lists: was, limits: { ...o.own.returns() } },
      ...{ gone: had.gone, asked: !!had.waits, mine: had.mine },
      ...(settled ? { settled: kept(settled) } : {}),
    };
    return { ...next, before: withEarlier(before, since, o.own.lists()) };
  }
  /** The server has them. What the owner changed while those were on their way goes next. */
  function sent(server: Server, all: Settled) {
    const { joining: _, takesBack: __, ...was } = at(server);
    const before = withMine(was.before, was.mine, numberOf(all));
    const had = { ...was, before, gone: goneBy(was, all) };
    const { settings } = all.settings;
    const { waits } = had;
    const now = waits
      ? { ...had, waits: { ...waits, settled: kept(all) } }
      : { ...had, settled: kept(all) };
    save(now);
    saves(now, left(had.mine, settings));
    appliesPause();
    if (waits) return;
    const same = sameLists(settings.lists, o.own.lists());
    sync.listsAre({ lists: numberOf(all), ...(same ? {} : { changed: true }) });
  }
  /** Takes over settings of another computer. Its lists wait where the owner has to choose first. */
  async function takes(server: Server, all: Settled) {
    const { settings } = all.settings;
    holdsNew(server, all);
    const { joining, ...had } = at(server);
    const { settled: last, waits } = had;
    const own = sync.ownLists();
    const ours = o.own.lists();
    // Lists that nobody ever changed are nothing to lose.
    const isFirst = !own && !sameLists(ours, defaults());
    // This one put them together with others, and never heard that they got there.
    const isJoined = !!joining && hasIn(all, joining, settingsChain);
    if ((waits || isFirst || isJoined) && !sameLists(settings.lists, ours)) {
      const why = waits?.why ?? (isFirst ? "first" : "apart");
      save({ ...takesOn(had, all, ours), waits: { settled: kept(all), why } });
      saves(at(server), left(had.mine, settings));
      appliesPause();
      takesLimits(all);
      if (!waits) o.changed();
      return;
    }
    // The ones that both had last say what each of the two changed since. After a backup was put
    // back the lists here come from others than those.
    const isSame = !!last && own?.lists?.hash === numberOf(last).hash;
    const before = isSame ? last.settings.settings.lists : undefined;
    await o.own.takes(settings.lists, numberOf(all), !before && !!own?.changed, before);
    goesBy(server, all, ours);
  }
  function goesBy(server: Server, all: Settled, was: Preferences) {
    // What the owner did here while the lists were taken over counts, such as to pause all agents.
    const { joining: _, ...had } = at(server);
    const { waits: __, ...next } = takesOn(had, all, was);
    save({ ...next, settled: kept(all) });
    saves(at(server), left(had.mine, all.settings.settings));
    appliesPause();
    takesLimits(all);
    other = undefined;
    o.changed();
  }
  /**
   * The limits on returns, as these have them. Where they say nothing of a project, it keeps the one
   * it has here: it can come back from the computer that has it to itself. And one that is here alone
   * has nothing to do with them.
   */
  function takesLimits({ settings: { settings } }: Settled) {
    const { returns } = withOwn(settings, load() ?? { mine: {} });
    setsLimits(Object.keys(returns).map((id) => [id, limitIn(returns[id])]));
  }
  function setsLimits(all: readonly (readonly [id: string, to: number | null | undefined])[]) {
    const had = o.own.returns();
    const next = { ...had };
    for (const [id, to] of all) {
      if (!isShared(id) && o.get(id)) continue;
      if (to) next[id] = to;
      else delete next[id];
    }
    if (!sameFields(had, next)) o.own.setReturns(next);
  }
  const newId = () => randomBytes(6).toString("base64url");
  /** Something the owner changed here, which counts here at once and goes to the server when it can. */
  function wants(change: Changed) {
    const had = load();
    if (!had) return;
    const all = withOwn(basis(had)?.settings.settings, had);
    const returns = eachOf(had.gone.returns, all.returns);
    const copies = eachOf(had.gone.copies, all.copies);
    // It takes the place of what another computer can still hold to be safe (`holds`).
    const late = heldFor(had).map(({ hash }) => hash);
    const withLate = <T>(id: string, { on, off }: Change<T> = { on: [], off: [] }) => ({
      ...{ on, off: [...new Set([...off, ...late.map((hash) => limitOf(hash, id))])] },
    });
    // What the owner sets for a project that doesn't sync stays here.
    const goes = <T>(all: Record<string, T> = {}, known: Record<string, Change<T>>) =>
      Object.fromEntries(
        Object.entries(all).flatMap(([id, to]) =>
          isShared(id) ? [[id, setNow(newId(), to, withLate(id, known[id]))]] : [],
        ),
      );
    saves(had, {
      ...(change.paused === undefined ? {} : { pause: pausedNow(had, change.paused) }),
      returns: { ...had.mine.returns, ...goes(change.returns, returns) },
      copies: { ...had.mine.copies, ...goes(withRoomFor(change.copies), copies) },
    });
  }
  /** No more computers than the settings take: those that count here come first. */
  const withRoomFor = (all: Record<string, string[]> = {}) =>
    Object.fromEntries(
      Object.entries(all).map(([id, keys]) => {
        const first = keys.filter(isIn);
        const others = keys.filter((key) => !isIn(key));
        return [id, [...new Set([...first, ...others])].slice(0, mostCopies)];
      }),
    );
  /** Letting the agents go on ends every pause that is known here, and none that isn't. */
  function pausedNow(had: TrustFile, paused: boolean): Pause {
    const now = pauseHere(had);
    const { on, off } = had.mine.pause ?? none;
    if (paused) return isPaused(now) ? { on, off } : { on: [...on, randomUUID()], off };
    // Also those that another computer still comes to because of settings that don't count.
    const late = heldFor(had).map(({ hash }) => pauseOf(hash));
    return together({ off: [...off, ...now.on, ...late] });
  }
  /**
   * What the computers that count have of a project, and the server doesn't give like that. What any
   * of them said before the owner took the server's version, this one as well, is part of what they
   * decided about. If it still has more, it says so again.
   */
  function apart(id: string) {
    const one = sync.syncedAt(id);
    const had = load();
    if (!one || !had) return [];
    const later = had.marks.filter(({ at }) => one.decided === undefined || at > one.decided);
    return unlike(id, one.of, later, trusted(), sync.chainsAt(id));
  }
  /**
   * What of a project was signed by a computer that doesn't count for that, as after it was removed.
   * `anywhere`: also where only the others would say so.
   */
  function strange(id: string, anywhere = false) {
    const one = sync.syncedAt(id);
    if (!one || !load()) return undefined;
    const chainsAt = sync.chainsAt(id);
    for (const { key, from, to } of sync.ranges(id, one.of)) {
      const until = trusted().get(key)?.until;
      // Where no removal names this project, what is here was taken while that computer still counted.
      // Nothing more of it is.
      if (until && !until[id] && !anywhere) continue;
      const doubt = distrusted(
        trusted(),
        id,
        { key, to: { revision: to[0], said: to[1] } },
        chainsAt,
      );
      if (doubt) return { doubt, key, revision: from[0] + 1, said: from[1] + 1 };
    }
    return undefined;
  }

  /** Everything the page on Sync shows of whom this computer trusts. */
  function view(name: string, key: string): TrustView | undefined {
    const had = load();
    // What was kept for another server, or before this computer was removed, says nothing here.
    if (had?.key !== key) return undefined;
    const { key: me, lists } = had;
    const all = trusted();
    const statements = groups(saidIn(lists), ({ about }) => about);
    const joined = o.computers();
    const names = new Map(joined.map((one) => [one.key, one.name]));
    const marked = new Map(had.marks.map(({ key, at }) => [key, at]));
    const spokenOf = (about: string) =>
      (statements.get(about) ?? []).filter(({ by }) => all.has(by));
    /** What the notes on every page name as not confirmed, so each of these has a row here. */
    const unsettled = new Set([...others().keys()].filter((key) => !all.has(key)));
    // Those that the owner can know go first, since a removed one can have made up any number.
    const own = lists.find(({ by }) => by === me)?.all ?? [];
    const keys = [
      ...new Set([
        ...[me, ...joined.map(({ key }) => key), ...[...all.keys()].filter(isIn), ...unsettled],
        ...[...own.map(({ about }) => about), ...all.keys()],
        ...[...statements.keys()].filter((about) => spokenOf(about).length),
      ]),
    ].slice(0, 500);
    const by = (kind: Said["kind"], about: string, who: (key: string) => boolean) =>
      spokenOf(about)
        .filter((one) => one.kind === kind && who(one.by))
        .map((one) => one.by)
        .sort((a) => (a === me ? -1 : 0));
    const isFormer = (key: string) => had.former.some((one) => one.key === key);
    const countsOf = (key: string): Counting => {
      if (key === me) return "here";
      if (isFormer(key)) return "removed";
      const one = all.get(key);
      if (!one) return "unknown";
      if (!one.until) return "counts";
      return by("removes", key, isIn).length ? "removed" : "disputed";
    };
    const disputed = (key: string) => countsOf(key) === "disputed";
    const computers = keys.map((key): TrustedComputer => {
      const counts = countsOf(key);
      const removers = by("removes", key, (one) => isIn(one) || disputed(one));
      // One that counted here only because of the one it removed counts no more, and is named too.
      const named = removers.length ? removers : [...(all.get(key)?.by ?? [])];
      const removedBy = isFormer(key) ? [me] : named;
      const at = (statements.get(key) ?? [])
        .filter((one) => one.kind === "removes" && removedBy.includes(one.by))
        .map((one) => one.at);
      const said = all.get(key)?.name || (spokenOf(key)[0] ?? statements.get(key)?.[0])?.name;
      const confirmedThis =
        confirms?.has(key) ||
        !!statements.get(me)?.some((one) => one.by === key && one.kind === "trusts");
      return {
        ...{ key, code: codeFor(key), counts, removedBy },
        name: key === me ? name : (names.get(key) ?? (said || "Unknown")),
        confirmedBy: by("trusts", key, isIn),
        ...(at.length ? { removedAt: Math.min(...at) } : {}),
        confirmedThis,
        ...(counts === "counts" && !confirmedThis && goesByThis(key) ? { throughOther: true } : {}),
        ...(counts === "unknown" && unsettled.has(key) ? { unsettled: true } : {}),
        ...(marked.has(key) && key !== me ? { heard: marked.get(key) } : {}),
        leaves: counts === "counts" || counts === "disputed" ? leaves(had, key) : [],
      };
    });
    const rest = computers.filter(({ key }) => key !== me);
    return {
      code: codeFor(me),
      // Of one that is out, or was this one before, there's nothing to confirm.
      alone:
        joined.some(
          ({ key, removed }) =>
            key !== me && removed === undefined && countsOf(key) !== "removed" && !isFormer(key),
        ) && !rest.some(({ counts }) => counts === "counts"),
      computers,
      gone: rest
        .filter(
          ({ key, counts, removedBy }) =>
            counts === "removed" && !removedBy.includes(me) && !had.seen.includes(key),
        )
        .map(({ key }) => key),
    };
  }
  /** Whom the owner has to decide about when they remove that one, as it was worked out last. */
  const leaving = {
    of: undefined as TrustFile["lists"] | undefined,
    former: undefined as TrustFile["former"] | undefined,
    all: new Map<string, TrustedComputer["leaves"]>(),
  };
  function leaves({ lists, key: me, former }: TrustFile, key: string): TrustedComputer["leaves"] {
    // Nobody counts here, or is out, only by one that said nothing.
    if (!lists.some(({ by }) => by === key)) return [];
    if (leaving.of !== lists || leaving.former !== former)
      Object.assign(leaving, { of: lists, former, all: new Map() });
    const had = leaving.all.get(key);
    if (had) return had;
    const next = dependOn(lists, former, me, key);
    leaving.all.set(key, next);
    return next;
  }
  function dependOn(
    lists: readonly Saying[],
    former: TrustFile["former"],
    me: string,
    key: string,
  ): TrustedComputer["leaves"] {
    const all = trusted();
    const gone = { about: key, name: all.get(key)?.name || "Unknown", at: now(), counts: {} };
    const mine = { by: me, n: 1, at: 0, signature: "", all: removing(me, lists, gone) };
    const stay = trustedBy(me, [
      ...saidIn([...lists.filter(({ by }) => by !== me), mine]),
      ...formerIn({ key: me, former }),
    ]);
    const removals = saidIn(lists).filter((one) => one.kind === "removes" && all.has(one.by));
    const removers = groups(removals, ({ about }) => about);
    return [...all].flatMap(([one, { until }]): TrustedComputer["leaves"] => {
      if (one === key || one === me) return [];
      if (!until)
        return stay.has(one) && !stay.get(one)?.until ? [] : [{ key: one, was: "confirmed" }];
      const its = removers.get(one) ?? [];
      return its.length && its.every(({ by }) => by === key) ? [{ key: one, was: "removed" }] : [];
    });
  }

  return {
    trusted,
    asks,
    hears,
    isRefused: () => isRefused,
    /** The same, also where nothing new was counted, as what each of them has isn't. */
    hearsNow(server: Server, news: News) {
      asked = undefined;
      return hears(server, news);
    },
    settles,
    leavesFormer,
    names,
    /** Hub starts, and the owner had paused all agents on all their computers and in the cloud. */
    starts() {
      const had = load();
      if (isPaused(pauseHere(had)) && !o.own.paused()) o.own.setPaused(true);
    },
    wants,
    apart,
    /** Whether that computer has the project as it is here, or doesn't count any more. */
    agrees(id: string, key: string): boolean {
      const one = trusted().get(key);
      if (!one || one.until) return true;
      const said = load()?.marks.find((mark) => mark.key === key);
      return !!said?.projects[id] && !apart(id).some(({ by }) => by === key);
    },
    strange,
    /**
     * Whether this computer has that key, or had it before. Once it has said up to where an old one
     * counts, that's known from its own removal of a computer with its own name.
     */
    isOwn(key: string, name?: string): boolean {
      const had = load();
      if (!had) return false;
      const mine = had.lists.find(({ by }) => by === had.key)?.all ?? [];
      const isOut = mine.some(
        (one) => one.kind === "removes" && one.about === key && one.name === name,
      );
      return key === had.key || had.former.some((one) => one.key === key) || isOut;
    },
    view,
    shared,
    /**
     * What the server keeps to itself of what the owner's computers signed. Another one can have said
     * something between two of the questions, so all is asked once more before that counts.
     */
    async looks(server: Server, news: News): Promise<readonly Withheld[]> {
      const { address } = server.joined;
      const by = { saying: hashOfSaying(address), settings: settingsChain };
      const found = () => {
        const { lists, marks, settled, waits, former } = at(server);
        // Those that wait for the owner's word on which count did come.
        const settings = other ?? basis({ waits, settled });
        const isOut = (one: Numbered) =>
          isLeft(at(server), one) || (!!settings && passesOver(settings, one, settingsChain));
        // Nobody can take back what a key of this computer from before said it went by.
        const isOver = ({ what, by, apart }: Withheld) =>
          what === "settings" &&
          ((apart && former.some(({ key }) => key === by)) ||
            // It went by some that don't count, as another one that counts has said since.
            marks.some(({ key, settings: it }) => key === by && it && isOut(it)));
        return withheld({ lists, marks, settings }, trusted(), by).filter((one) => !isOver(one));
      };
      if (found().length) {
        asked = undefined;
        await hears(server, news);
        await settles(server, { settings: -1 });
      }
      missing = found();
      return missing;
    },
    withheld: () => missing,
    /**
     * Whether the server doesn't have the lists or limits that the owner changed here last, though it
     * answered. `large`: they're more than it takes. `alone`: it has them, and nobody goes by them.
     */
    unsaid: () => unsaid ?? (isUnheard() ? "alone" : undefined),
    /**
     * What the owner did last with Pause all agents, as long as the server doesn't have it. Then it
     * counts on this computer alone. Before anything syncs there, nobody else goes by it.
     */
    paused(): boolean | undefined {
      const had = load();
      const base = had && basis(had)?.settings.settings.pause;
      if (!base && !given && !shared().length) return undefined;
      const { on, off } = pauseHere(had);
      const there = (given ?? base ?? none).on;
      if (on.length) return there.length ? undefined : true;
      return there.some((id) => off.includes(id)) ? false : undefined;
    },
    /**
     * The names of those that Pause all agents doesn't reach from here, since this computer doesn't
     * count there. One that doesn't count here is in `unconfirmed`, as what it says isn't known.
     */
    unreached: (): string[] =>
      o.own.paused()
        ? [...sharedWith()].flatMap(([key, name]) => (isIn(key) && !goesByThis(key) ? [name] : []))
        : [],
    /** The names of those that nobody who counts here has confirmed. */
    unconfirmed: (): string[] =>
      [...sharedWith()].flatMap(([key, name]) => (trusted().has(key) ? [] : [name])),
    /** Whether this one may take a copy: it was let in, and knows how far everything is since then. */
    canBegin(joined: number): boolean {
      const had = load();
      if (!had) return false;
      // The first computer of all has nobody who could let it in, and nor has the last one left. The
      // server alone says how many there are, so that counts for nothing where this one knows of
      // another that the owner didn't remove here.
      const isAlone = [...trusted()].every(
        ([key, { by }]) =>
          key === had.key || by?.includes(had.key) || had.former.some((one) => one.key === key),
      );
      return (joined <= 1 && isAlone) || canBegin(had.key, had, trusted());
    },
    /**
     * The name of a removed computer whose settings came too late, as long as the agents wait here
     * because of that. The owner is asked to look at the limits before they let them go on.
     */
    heldBy(): string | undefined {
      const had = load();
      const { on } = pauseHere(had);
      const all = had && on.length ? heldFor(had) : [];
      const one = all.reverse().find(({ hash }) => on.includes(pauseOf(hash)));
      return one && (trusted().get(one.by)?.name || "Unknown");
    },
    /** This computer was let in, and so far trusts nobody but itself. */
    joins: (server: Server) => void at(server),
    /** The owner compared the code of that computer here, so what is done on it counts. */
    async lets(server: Server, about: string, name: string) {
      const mine = at(server).lists.find(({ by }) => by === server.joined.me.key)?.all ?? [];
      const one: Said = { kind: "trusts", about, name, at: saidAt(server, about) };
      const isNew = !mine.some((had) => had.about === about);
      // What only the server had with this computer's signature isn't what the owner said here.
      if (!isIn(about) || isNew || at(server).came?.about.includes(about))
        says(server, [...mine.filter((had) => had.about !== about), one], [about]);
      await sendsList(server);
      o.changed();
    },
    /**
     * The owner removed that one here. What it did up to where this computer is goes on counting. For
     * the projects that this one doesn't have, `heads` says how far they were on the server just then.
     */
    async removes(
      server: Server,
      about: string,
      name: string,
      stays: readonly { key: string; name: string }[],
      heads: Readonly<Record<string, Reached>> = {},
    ) {
      const had = at(server);
      const counted = trusted().has(about) ? { counted: true as const } : {};
      const said = { counts: { ...reach(), ...heads }, ...lastSettings(had), ...counted };
      const gone = { about, name, at: saidAt(server, about), ...said };
      const keep = stays.map(({ key, name }) => ({ about: key, name, at: saidAt(server, key) }));
      const all = removing(server.joined.me.key, had.lists, gone, keep);
      says(server, all, [about, ...keep.map((one) => one.about)]);
      await sendsList(server);
      o.changed();
    },
    /**
     * The owner said which version of a project they want: they let this one begin to sync, or took
     * the server's. All that a removed computer did in it counts, and the others have to know up to
     * where. This one says so, also where another one that counts removed that computer. The same for
     * one that isn't on this server at all, as where the project was on another one before: what is
     * here was checked when it came.
     */
    async begins(server: Server, id: string) {
      const one = sync.syncedAt(id);
      const mine = at(server).lists.find(({ by }) => by === server.joined.me.key)?.all ?? [];
      if (!one) return;
      const all = new Map(mine.map((said) => [said.about, said]));
      const [ranges, chainsAt] = [sync.ranges(id, one.of), sync.chainsAt(id)];
      const hadIt = { counted: true as const };
      for (const about of new Set(ranges.map(({ key }) => key))) {
        const known = trusted().get(about);
        const its = o.computers().find(({ key }) => key === about);
        // Whoever is on this server is for the owner to confirm.
        const isGone = !known && (!its || its.removed !== undefined);
        const until = isGone ? {} : known?.until;
        const { name = its?.name ?? "Unknown", settings, by = [] } = known ?? {};
        const rest = settings ? { settings } : {};
        const said = all.get(about);
        // Of two that removed each other, only the owner says which one it is.
        if (!until || (!isGone && said?.kind !== "removes" && !by.some(isIn))) continue;
        const counts = ranges.every(({ key, to: [revision, said] }) => {
          const its = { key, to: { revision, said } };
          return key !== about || !distrusted(trusted(), id, its, chainsAt);
        });
        if (counts) continue;
        const gone: Said =
          said?.kind === "removes"
            ? said
            : { kind: "removes", about, name, at: now(), ...rest, ...(isGone ? {} : hadIt) };
        // Also where the clock was ahead when they said it last, since the latest counts.
        const here = { ...one.at, decided: Math.max(now(), (until[id]?.decided ?? 0) + 1) };
        // Later than the word it takes the place of, or a backup could bring that one back.
        const at = Math.min(gone.at + 1, latestMoment);
        const { taken: _, ...word } = gone;
        all.set(about, { ...word, at, counts: { ...(gone.counts ?? until), [id]: here } });
      }
      const next = [...all.values()];
      if (next.length === mine.length && next.every((said, i) => said === mine[i])) return;
      says(server, next);
      await sendsList(server);
    },
    /** The owner has read that these were removed on another computer. */
    read(keys: readonly string[]) {
      const had = load();
      if (had) save({ ...had, seen: [...new Set([...had.seen, ...keys])].slice(-500) });
    },
    /** The computers that count and have this project, as they last signed. */
    haveIt(id: string): string[] {
      const all = trusted();
      return (load()?.marks ?? []).flatMap(({ key, projects }) =>
        projects[id] && all.has(key) && !all.get(key)?.until ? [key] : [],
      );
    },
    /** Which computers get a copy of a project, as the owner said on one of them. */
    copiesOf(id: string): readonly string[] | undefined {
      const had = load();
      return had && copiesIn(withOwn(basis(had)?.settings.settings, had).copies[id]);
    },
    /** The owner's lists on the server, where they have to say which ones count. */
    difference() {
      const { settled: theirs = other, why = "apart" } = load()?.waits ?? {};
      return theirs && { theirs: theirs.settings.settings.lists, ours: o.own.lists(), why };
    },
    /** The owner said which of them count: those on the server, or both with everything of this one. */
    async chooses(server: Server, which: "theirs" | "ours") {
      const { waits } = at(server);
      const all = waits?.settled ?? other;
      if (!all) return;
      const was = o.own.lists();
      await o.own.takes(all.settings.settings.lists, numberOf(all), which === "ours");
      goesBy(server, all, was);
      // The others don't know those of a computer that was removed here, so this one signs them.
      await settles(server, { settings: all.settings.settings.n }, !waits);
    },
    /** Which computer that counts here signed that this one was removed, where it got to know. */
    removedBy() {
      const had = load();
      if (!had) return undefined;
      const all = trusted();
      const by = saidIn(had.lists).find(
        (one) => one.kind === "removes" && one.about === had.key && all.has(one.by),
      )?.by;
      return by && (all.get(by)?.name || "Unknown");
    },
  };
}
export type TrustingDesk = ReturnType<typeof trustingDesk>;
