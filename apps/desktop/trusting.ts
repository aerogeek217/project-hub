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
import { defaults, type Preferences } from "../../packages/contracts/preferences";
import {
  type Mark,
  mark,
  type Numbered,
  type Reached,
  type Said,
  type Saying,
  type Shared,
  type Statement,
  saying,
  settled,
} from "../../packages/contracts/sync";
import type { Counting, TrustedComputer, TrustView } from "../../packages/contracts/trusted";
import { sameLists } from "../../packages/core/preferences";
import { markText, sayingText, settingsText, sharedText } from "../../packages/core/synced";
import {
  canBegin,
  chainOf,
  counted,
  distrusted,
  follows,
  heard,
  rejoined,
  removing,
  type SettingsChain,
  type Settled,
  saidIn,
  settingsCame,
  settledOn,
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
  /** What was changed on this computer and isn't on the server yet. */
  mine: z
    .strictObject({
      paused: z.boolean().optional(),
      returns: z.record(z.string(), z.int().nullable()).optional(),
      copies: z.record(z.string(), computerKey.array().max(500)).optional(),
    })
    .default({}),
  /** Those of which the owner has read that they were removed on another computer. */
  seen: computerKey.array().max(500).default([]),
  /**
   * The keys that this computer had before, until it has said up to where they count. It has to see
   * first what the server got of them, since an answer can have been lost.
   */
  former: z
    .strictObject({ key: computerKey, name: computerName, at: moment })
    .array()
    .max(500)
    .default([]),
  /** Since when the server says that something doesn't add up. */
  marked: moment.optional(),
});
type TrustFile = z.infer<typeof trustFile>;
/** What the server listed last, and the number of the settings that it had then. */
type Listing = Pick<News, "settings" | "projects">;
/** What the settings are made of, how a chain of them is made. */
export const settingsChain: SettingsChain = { chained, digest: (one) => hashOf(settingsText(one)) };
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
const largest = 32_000_000;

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
  let confirms: ReadonlySet<string> = new Set();
  /** The settings on the server that can't be taken until the owner has said which count. */
  let other: { settled: Settled; why: "first" | "apart" } | undefined;
  /** Whether all agents are paused by what the server has, once it said so. */
  let there: boolean | undefined;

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
    writePrivate(path, JSON.stringify(trustFile.parse(next)));
    known = next;
  }
  /** What is kept for the server that is joined now, with this key. */
  function at(server: Server): TrustFile {
    const { address, me } = server.joined;
    const had = load();
    if (had?.address === address && had.key === me.key) return had;
    const known = [...trusted()];
    const isSame = had?.address === address;
    const former = isSame
      ? [...had.former, { key: had.key, name: server.joined.name, at: now() }].slice(-500)
      : [];
    [counts, asked, agentsSaid, missing, other] = [undefined, undefined, undefined, [], undefined];
    there = undefined;
    save({
      ...{ version: 1, address, key: me.key, lists: [], marks: [], former },
      ...{ mine: had?.mine ?? {}, seen: had?.seen ?? [] },
      ...(isSame && had.settled ? { settled: had.settled } : {}),
    });
    // What the owner said here of the others still holds.
    const all = known.flatMap(([about, { name, until }]): Said[] => {
      if (about === me.key || about === had?.key || former.some(({ key }) => key === about))
        return [];
      const one = { about, name: name || "Unknown", at: now() };
      return [until ? { ...one, kind: "removes", counts: until } : { ...one, kind: "trusts" }];
    });
    if (all.length) says(server, all);
    return known.length ? at(server) : (load() ?? fail());
  }
  /**
   * What this computer did under its old keys goes on counting, up to where each project was once
   * all of that had come. The others hear it as they hear that a computer was removed.
   */
  async function leavesFormer(server: Server, projects: News["projects"]) {
    const { former, lists } = at(server);
    if (!former.length) return;
    const counts = reach();
    for (const { id, at } of projects) {
      const here = counts[id];
      if (!here || here.revision < at.revision || here.said < at.said) counts[id] = at;
    }
    const mine = lists.find(({ by }) => by === server.joined.me.key)?.all ?? [];
    const isOld = (key: string) => former.some((one) => one.key === key);
    const over = former.map(({ key: about, name }): Said => {
      return { kind: "removes", about, name, at: now(), counts, counted: true };
    });
    says(server, [...mine.filter(({ about }) => !isOld(about)), ...over]);
    save({ ...at(server), former: [] });
    await sendsList(server);
    o.changed();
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

  /** Signs all that this computer says of the others, in place of what it said before. */
  function says(server: Server, all: Said[]): Saying {
    const had = at(server);
    const { address, me } = server.joined;
    const before = had.lists.find(({ by }) => by === me.key);
    const one = { by: me.key, n: (before?.n ?? 0) + 1, at: now(), all };
    const next = { ...one, signature: signText(me, sayingText(address, one)) };
    save({ ...had, lists: [...had.lists.filter(({ by }) => by !== me.key), next] });
    return next;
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
    const { settings } = had.settled ?? {};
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
  async function asks(server: Server): Promise<{ asking: Asking; went(): void }> {
    if (!isTaken(at(server))) await sendsList(server);
    const mark = marks(server);
    const agents = o.agents(shared());
    const text = JSON.stringify(agents);
    const asking = { ...(mark ? { mark } : {}), ...(text === agentsSaid ? {} : { agents }) };
    return {
      asking,
      went() {
        agentsSaid = text;
        const had = at(server);
        if (mark)
          save({ ...had, marks: [...had.marks.filter(({ key }) => key !== mark.key), mark] });
      },
    };
  }

  /** Takes in what the others say. Gives whether whom this computer trusts changed with it. */
  async function hears(server: Server, news: Pick<News, "says">): Promise<boolean> {
    const { address, me } = server.joined;
    const old = now() - (asked?.at ?? 0) > asksAfter;
    if (asked && !old && asked.says === news.says && !isWaiting(at(server))) return false;
    const reply = await server.said();
    if (isRefusal(reply)) return false;
    // The owner can have confirmed or removed one meanwhile, so what is here is read only now.
    const had = at(server);
    asked = { at: now(), says: news.says };
    const lists = reply.lists.filter(({ signature, ...one }) =>
      signedIt(one.by, sayingText(address, one), signature),
    );
    const marks = reply.marks.filter(({ signature, ...one }) =>
      signedIt(one.key, markText(address, one), signature),
    );
    const before = JSON.stringify([...trusted()]);
    // Anyone who has the server can put lists and marks of made-up keys there, as many as it likes.
    const all = counted(me.key, had.lists, heard(me.key, had.lists, lists));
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
    const same = JSON.stringify([had.lists, had.marks]);
    if (JSON.stringify([all, [...latest.values()]]) !== same)
      save({ ...had, lists: all, marks: [...latest.values()] });
    const mine = all.find(({ by }) => by === me.key);
    const theirs = lists.find(({ by }) => by === me.key);
    if (theirs && theirs.n >= (mine?.n ?? 0) && theirs.signature !== mine?.signature) {
      // This one lost what it had said, so it goes on from that.
      const next = rejoined(theirs.all, mine?.all ?? []);
      const others = all.filter(({ by }) => by !== me.key);
      save({ ...at(server), lists: [...others, theirs] });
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
  async function settles(server: Server, n: number, news?: Listing) {
    const { address } = server.joined;
    const last = at(server).settled;
    // The catalog was put back from a backup, so the lists in it are older than those that count.
    if (last && (sync.ownLists()?.lists?.n ?? 0) < last.settings.settings.n)
      if (!(await takes(server, last, news))) return;
    let isHeard = false;
    for (let tries = 0; tries < 5; tries++) {
      let had = at(server);
      if (n !== (had.settled?.settings.settings.n ?? 0)) {
        const reply = await server.settings();
        if (isRefusal(reply)) return;
        had = at(server);
        const { settings, passed, since } = reply;
        if (!settings || !passed) {
          // The server lost them. The ones that count here go there again.
          if (had.settled && (await puts(server, had.settled))) return;
          n = had.settled?.settings.settings.n ?? 0;
        } else {
          const all: Settled = { settings, passed, ...(since ? { since } : {}) };
          const { signature, ...said } = settings;
          if (!signedIt(settings.key, sharedText(address, said), signature)) return;
          there = settings.settings.paused;
          const by = { trusted: trusted(), marks: had.marks };
          const came = settingsCame(had.settled, all, by, settingsChain);
          if (came === "older") {
            if (had.settled && (await puts(server, had.settled))) return;
          } else if (came === "apart") {
            if (other?.settled.settings.signature !== signature) o.changed();
            other = { settled: all, why: "apart" };
            return pauses(server);
          } else if (came === "unknown") {
            if (!isHeard) {
              // Another of the owner's computers can have let it in since this one last asked.
              isHeard = true;
              asked = undefined;
              await hears(server, { says: -1 });
              continue;
            }
            if (!(await goesOver(server, all))) return;
            n = -1;
            continue;
          } else if (came === "newer" && !(await takes(server, all, news))) return pauses(server);
          n = settings.settings.n;
          had = at(server);
        }
      } else there = had.settled?.settings.settings.paused;
      other = undefined;
      // What another computer has just begun to sync is in newer settings and not in this list.
      const stay = news?.settings === n ? staysHere(server, news.projects) : [];
      had = leavesOut(had, stay);
      const next = wanted(had, stay);
      if (!next) return;
      const all = signs(server, next, had.settled);
      const no = await puts(server, all);
      if (no) {
        if (no !== "moved") return;
        // Another computer was first, so this goes on top of what it says.
        n = -1;
        continue;
      }
      sent(server, all);
      n = next.n;
    }
  }
  /** Gives the server these settings. Says why, where it doesn't take them. */
  async function puts(server: Server, all: Settled) {
    const reply = await server.sets(all);
    if (isRefusal(reply)) return reply.reason;
    there = all.settings.settings.paused;
    return undefined;
  }
  /** These settings with the next number, on top of those that were there. */
  function signs({ joined: { address, me } }: Server, next: Shared, last: Settled | undefined) {
    const settings = { ...next, n: (last?.settings.settings.n ?? 0) + 1 };
    const before = last ? chainOf(last.settings, settingsChain) : "";
    const one = { settings, before, key: me.key, at: now() };
    const signed = { ...one, signature: signText(me, sharedText(address, one)) };
    return last ? settledOn(last, signed, settingsChain) : { settings: signed, passed: [] };
  }
  /**
   * The server has settings of a computer that doesn't count, as of one that was removed before
   * anybody heard of them. Nothing of them is taken. Those that count here go on top, since the
   * server takes none that don't follow what it has. Gives whether something went there.
   */
  async function goesOver(server: Server, all: Settled): Promise<boolean> {
    const had = at(server);
    const by = trusted().get(all.settings.key);
    // Whoever counts has to be able to check these, so they have to fit together themselves.
    if (!follows(all, undefined, settingsChain)) return false;
    if (!had.settled) {
      // This one never went by any, and the owner removed on it the computer that has the last ones.
      if (by?.until && by.by?.includes(had.key)) {
        if (other?.settled.settings.signature !== all.settings.signature) o.changed();
        other = { settled: all, why: "apart" };
      }
      return false;
    }
    const { settings } = had.settled.settings;
    // One that the owner hasn't confirmed here can't let the agents go on either.
    const isLess = !!by?.until || (settings.paused && !all.settings.settings.paused);
    const next = wanted(had) ?? (isLess ? settings : undefined);
    if (!next) return false;
    const on = signs(server, next, all);
    const no = await puts(server, on);
    if (no) return no === "moved";
    sent(server, on);
    return true;
  }
  /**
   * The owner still has to say which lists count, and pausing all agents doesn't wait for that. So
   * it goes on top of what the server has, and nothing else of this computer does.
   */
  async function pauses(server: Server) {
    const { paused } = at(server).mine;
    if (!other || paused === undefined || other.settled.settings.settings.paused === paused) return;
    const all = signs(server, { ...other.settled.settings.settings, paused }, other.settled);
    if (!(await puts(server, all))) other = { ...other, settled: all };
  }
  const numberOf = ({ settings }: Settled): Numbered => ({
    n: settings.settings.n,
    hash: chainOf(settings, settingsChain),
  });
  /** The projects that this computer has to itself, also by what the server lists. */
  function staysHere({ joined: { me } }: Server, projects: News["projects"]): string[] {
    const listed = new Map(projects.map((one) => [one.id, one]));
    return sync.synced().flatMap(({ id, mode }) => {
      const isMine = !listed.has(id) || listed.get(id)?.home?.key === me.key;
      return mode === "here" && !isShared(id) && isMine ? [id] : [];
    });
  }
  const without = <T>(all: Record<string, T> | undefined, ids: readonly string[]) =>
    Object.fromEntries(Object.entries(all ?? {}).filter(([id]) => !ids.includes(id)));
  /** What the owner changed here without what stays here, so that nothing waits for ever to go up. */
  function leavesOut(had: TrustFile, ids: readonly string[]): TrustFile {
    const { returns, copies, ...rest } = had.mine;
    const [limits, lists] = [without(returns, ids), without(copies, ids)];
    const mine = {
      ...rest,
      ...(Object.keys(limits).length ? { returns: limits } : {}),
      ...(Object.keys(lists).length ? { copies: lists } : {}),
    };
    if (JSON.stringify(mine) !== JSON.stringify(had.mine)) save({ ...had, mine });
    return { ...had, mine };
  }
  /**
   * What the settings should be by what is here, or nothing where that is what they are. What the
   * owner set for a project that `stays` on this computer isn't in them any more. The one that has
   * it takes that out, so nothing is lost of a project that begins to sync somewhere else.
   */
  function wanted(
    { settled: had, mine }: TrustFile,
    stays: readonly string[] = [],
  ): Shared | undefined {
    const lists = o.own.lists();
    const own = sync.ownLists();
    const { settings: was } = had?.settings ?? {};
    const isOver = stays.some((id) => id in (was?.returns ?? {}) || id in (was?.copies ?? {}));
    const changed = !was || !!own?.changed || isOver || Object.keys(mine).length > 0;
    if (!changed) return undefined;
    const paused = mine.paused ?? was?.paused ?? o.own.paused();
    const returns = without(returnsOf(was?.returns ?? limits(true), mine), stays);
    const copies = without({ ...was?.copies, ...mine.copies }, stays);
    return { n: (was?.n ?? 0) + 1, lists, returns, paused, copies };
  }
  /** The limits on returns that these are once what the owner changed here is on top. */
  function returnsOf(all: Shared["returns"], { returns: mine }: TrustFile["mine"]) {
    const next = { ...all };
    for (const [id, one] of Object.entries(mine ?? {}))
      if (one === null) delete next[id];
      else next[id] = one;
    return next;
  }
  /** The limits on returns of the projects that sync, or of the others here, which stay here. */
  const limits = (synced: boolean) =>
    Object.fromEntries(
      Object.entries(o.own.returns()).filter(([id]) =>
        synced ? isShared(id) : !isShared(id) && !!o.get(id),
      ),
    );
  const kept = ({ passed, ...all }: Settled) => ({ ...all, passed: [...passed] });
  /** The server has them. What the owner changed while they were on their way goes next. */
  function sent(server: Server, all: Settled) {
    const { settings } = all.settings;
    const had = at(server);
    const { paused, returns, copies } = had.mine;
    const left = {
      ...(paused === undefined || paused === settings.paused ? {} : { paused }),
      ...(Object.entries(returns ?? {}).every(([id, n]) => (settings.returns?.[id] ?? null) === n)
        ? {}
        : { returns }),
      ...(Object.entries(copies ?? {}).every(
        ([id, keys]) => JSON.stringify(settings.copies?.[id]) === JSON.stringify(keys),
      )
        ? {}
        : { copies }),
    };
    save({ ...had, settled: kept(all), mine: left });
    const same = sameLists(settings.lists, o.own.lists());
    sync.listsAre({ lists: numberOf(all), ...(same ? {} : { changed: true }) });
  }
  /** Takes over settings of another computer. Gives false where the owner has to choose first. */
  async function takes(server: Server, all: Settled, news?: Listing): Promise<boolean> {
    const { settings } = all.settings;
    const own = sync.ownLists();
    const ours = o.own.lists();
    // Lists that nobody ever changed are nothing to lose.
    if (!own && !sameLists(settings.lists, ours) && !sameLists(ours, defaults())) {
      if (other?.settled.settings.signature !== all.settings.signature) o.changed();
      other = { settled: all, why: "first" };
      return false;
    }
    // The ones that both had last say what each of the two changed since. After a backup was put
    // back the lists here come from others than those.
    const last = at(server).settled;
    const isSame = !!last && own?.lists?.hash === numberOf(last).hash;
    const before = isSame ? last.settings.settings.lists : undefined;
    await o.own.takes(settings.lists, numberOf(all), !before && !!own?.changed, before);
    goesBy(server, all, news);
    return true;
  }
  function goesBy(server: Server, all: Settled, news?: Listing) {
    // What the owner did here while the lists were taken over counts, such as to pause all agents.
    const had = at(server);
    save({ ...had, settled: kept(all) });
    const { settings } = all.settings;
    if (had.mine.paused === undefined && settings.paused !== o.own.paused())
      o.own.setPaused(settings.paused);
    // One that another computer has to itself can come back from here, with the limit it had. The
    // list says so before this computer has followed it.
    const { key } = server.joined.me;
    const homes = new Map((news?.projects ?? []).map(({ id, home }) => [id, home?.key ?? key]));
    const isAway = (id: string) =>
      sync.syncedAt(id)?.mode === "away" || (homes.get(id) ?? key) !== key;
    const away = Object.entries(o.own.returns()).filter(([id]) => isAway(id));
    o.own.setReturns({
      ...Object.fromEntries(away),
      ...returnsOf(settings.returns, had.mine),
      ...limits(false),
    });
    other = undefined;
    o.changed();
  }
  /** Something the owner changed here, which counts here at once and goes to the server when it can. */
  function wants(change: TrustFile["mine"]) {
    const had = load();
    if (!had) return;
    // What the owner sets for a project that doesn't sync stays here.
    const goes = <T>(all: Record<string, T> = {}) =>
      Object.fromEntries(Object.entries(all).filter(([id]) => isShared(id)));
    const [returns, copies] = [goes(change.returns), goes(change.copies)];
    const { mine } = had;
    save({
      ...had,
      mine: {
        ...mine,
        ...(change.paused === undefined ? {} : { paused: change.paused }),
        ...(Object.keys(returns).length ? { returns: { ...mine.returns, ...returns } } : {}),
        ...(Object.keys(copies).length ? { copies: { ...mine.copies, ...copies } } : {}),
      },
    });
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
    const statements = saidIn(lists);
    const joined = o.computers();
    const names = new Map(joined.map((one) => [one.key, one.name]));
    const marked = new Map(had.marks.map(({ key, at }) => [key, at]));
    const spoken = statements.filter(({ by }) => all.has(by));
    const keys = [
      ...new Set([
        ...[me, ...joined.map(({ key }) => key), ...all.keys()],
        ...spoken.map(({ about }) => about),
      ]),
    ].slice(0, 500);
    const by = (kind: Said["kind"], about: string, who: (key: string) => boolean) =>
      spoken
        .filter((one) => one.kind === kind && one.about === about && who(one.by))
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
      const at = statements
        .filter((one) => one.kind === "removes" && one.about === key && removedBy.includes(one.by))
        .map((one) => one.at);
      const said = all.get(key)?.name || spoken.find(({ about }) => about === key)?.name;
      return {
        ...{ key, code: codeFor(key), counts, removedBy },
        name: key === me ? name : (names.get(key) ?? (said || "Unknown")),
        confirmedBy: by("trusts", key, isIn),
        ...(at.length ? { removedAt: Math.min(...at) } : {}),
        confirmedThis:
          confirms.has(key) ||
          statements.some((one) => one.by === key && one.about === me && one.kind === "trusts"),
        ...(marked.has(key) && key !== me ? { heard: marked.get(key) } : {}),
        leaves: counts === "counts" || counts === "disputed" ? leaves(lists, me, key) : [],
      };
    });
    const others = computers.filter(({ key }) => key !== me);
    return {
      code: codeFor(me),
      alone: joined.length > 1 && !others.some(({ counts }) => counts === "counts"),
      computers,
      gone: others
        .filter(
          ({ key, counts, removedBy }) =>
            counts === "removed" && !removedBy.includes(me) && !had.seen.includes(key),
        )
        .map(({ key }) => key),
    };
  }
  /** Whom the owner has to decide about when they remove that one. */
  function leaves(lists: readonly Saying[], me: string, key: string): TrustedComputer["leaves"] {
    const all = trusted();
    const gone = { about: key, name: all.get(key)?.name || "Unknown", at: now(), counts: {} };
    const mine = { by: me, n: 1, at: 0, signature: "", all: removing(me, lists, gone) };
    const { former = [] } = load() ?? {};
    const left = trustedBy(me, [
      ...saidIn([...lists.filter(({ by }) => by !== me), mine]),
      ...formerIn({ key: me, former }),
    ]);
    const removers = (about: string) =>
      saidIn(lists).filter(
        (one) => one.kind === "removes" && one.about === about && all.has(one.by),
      );
    return [...all].flatMap(([one, { until }]): TrustedComputer["leaves"] => {
      if (one === key || one === me) return [];
      if (!until)
        return left.has(one) && !left.get(one)?.until ? [] : [{ key: one, was: "confirmed" }];
      const its = removers(one);
      return its.length && its.every(({ by }) => by === key) ? [{ key: one, was: "removed" }] : [];
    });
  }

  return {
    trusted,
    asks,
    hears,
    /** The same, also where nothing new was counted, as what each of them has isn't. */
    hearsNow(server: Server, news: News) {
      asked = undefined;
      return hears(server, news);
    },
    settles,
    leavesFormer,
    /** Hub starts, and the owner had paused all agents on all their computers and in the cloud. */
    starts() {
      const had = load();
      if ((had?.mine.paused ?? had?.settled?.settings.settings.paused) && !o.own.paused())
        o.own.setPaused(true);
    },
    wants,
    apart,
    strange,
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
        const { lists, marks, settled } = at(server);
        // Those that wait for the owner's word on which count did come.
        const settings = other?.settled ?? settled;
        return withheld({ lists, marks, settings }, trusted(), by);
      };
      if (found().length) {
        asked = undefined;
        await hears(server, news);
        await settles(server, -1);
      }
      missing = found();
      return missing;
    },
    withheld: () => missing,
    /**
     * What the owner did last with Pause all agents, as long as the server doesn't have it. Then it
     * counts on this computer alone. Before anything syncs there, nobody else goes by it.
     */
    paused(): boolean | undefined {
      const { mine, settled } = load() ?? {};
      if (!settled && there === undefined && !shared().length) return undefined;
      const had = settled?.settings.settings.paused ?? false;
      const last = mine?.paused ?? (had || undefined);
      return last === (there ?? had) ? undefined : last;
    },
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
    /** This computer was let in, and so far trusts nobody but itself. */
    joins: (server: Server) => void at(server),
    /** The owner compared the code of that computer here, so what is done on it counts. */
    async lets(server: Server, about: string, name: string) {
      const mine = at(server).lists.find(({ by }) => by === server.joined.me.key)?.all ?? [];
      const one: Said = { kind: "trusts", about, name, at: now() };
      if (!isIn(about) || !mine.some((had) => had.about === about))
        says(server, [...mine.filter((had) => had.about !== about), one]);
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
      const gone = { about, name, at: now(), counts: { ...reach(), ...heads }, ...counted };
      const keep = stays.map((one) => ({ about: one.key, name: one.name, at: now() }));
      says(server, removing(server.joined.me.key, had.lists, gone, keep));
      await sendsList(server);
      o.changed();
    },
    /**
     * A project begins to sync. What a computer that was removed did in it before counts, since it's
     * here, and the others have to know up to where. Nothing said so while the project didn't sync, so
     * this one says it, also where another one that counts removed that computer.
     */
    async begins(server: Server, id: string) {
      const one = sync.syncedAt(id);
      const mine = at(server).lists.find(({ by }) => by === server.joined.me.key)?.all ?? [];
      if (!one) return;
      const all = new Map(mine.map((said) => [said.about, said]));
      for (const about of new Set(sync.ranges(id, one.of).map(({ key }) => key))) {
        const { name = "", until, by = [] } = trusted().get(about) ?? {};
        const said = all.get(about);
        // Of two that removed each other, only the owner says which one it is.
        if (!until || until[id] || (said?.kind !== "removes" && !by.some(isIn))) continue;
        const gone: Said =
          said?.kind === "removes"
            ? said
            : { kind: "removes", about, name, at: now(), counted: true };
        all.set(about, { ...gone, counts: { ...(gone.counts ?? until), [id]: one.at } });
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
      return had?.mine.copies?.[id] ?? had?.settled?.settings.settings.copies?.[id];
    },
    /** The owner's lists on the server, where they have to say which ones count. */
    difference: () =>
      other && {
        theirs: other.settled.settings.settings.lists,
        ours: o.own.lists(),
        why: other.why,
      },
    /** The owner said which of them count: those on the server, or both with everything of this one. */
    async chooses(server: Server, which: "theirs" | "ours") {
      if (!other) return;
      const { settled: all } = other;
      await o.own.takes(all.settings.settings.lists, numberOf(all), which === "ours");
      goesBy(server, all);
      await settles(server, all.settings.settings.n);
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
