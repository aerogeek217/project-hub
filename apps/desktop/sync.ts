import type { JoinedComputer } from "../../packages/contracts/computers";
import type { AgentHere, CloudRules, News } from "../../packages/contracts/desk";
import type { Listed } from "../../packages/contracts/sync";
import type { SyncStatus } from "../../packages/contracts/syncing";
import type { Colleague } from "../../packages/core/elsewhere";
import type { OnlyThere } from "../../packages/core/joined";
import { type Closed, isApart, SyncClosed } from "../../packages/core/syncing";
import type { openCatalog } from "../../packages/sqlite";
import type { Synced } from "../../packages/sqlite/synced";
import { type Joined, type Line, NoAnswer, Strange } from "./calls";
import {
  type CopyingDesk,
  type CopyingOptions,
  copyingDesk,
  type Done,
  failed as didNot,
} from "./copying";
import type { TrustHere } from "./joined";
import { type Server, serverOf } from "./server";
import { type Ended, isRefusal, type Store, sleep, syncingDesk, whyClosed } from "./syncing";
import { type Lists, trustingDesk } from "./trusting";

/*
 * All of syncing on this computer (B106, PH-23, ADR 0099): what the rest of Hub writes through, and
 * the look at the server every few seconds. The parts are in syncing.ts (one change at a time),
 * copying.ts (whole projects) and trusting.ts (whom this computer trusts, and the owner's lists).
 */
export type SyncOptions = {
  profile: string;
  store: Store &
    Pick<
      Awaited<ReturnType<typeof openCatalog>>,
      "sync" | "get" | "isRemoved" | "titleOf" | "refits" | "unfit"
    >;
  /** The server that this computer joined, and its key, or nothing while it isn't in. */
  joined(): Promise<Joined | undefined>;
  /** What the server last said of who has joined. */
  computers(): readonly JoinedComputer[];
  request: typeof fetch;
  own: Lists;
  /** Who has access here to these projects. */
  agents(projects: readonly string[]): AgentHere[];
  /** The owner's rules for agents, as the ones in the cloud get them for these projects. */
  rules(projects: readonly string[]): CloudRules;
  /** A backup that is made and checked before anything is replaced. */
  backup(): Promise<void>;
  /** The server says that this computer was removed. */
  removed(): void;
  /** Names and titles that the server gave, which the owner may read. */
  heard(names: readonly string[]): void;
  /** Something changed that the window, or an agent that waits, should see. No ID is for all. */
  changed(projectId?: string): void;
  failed(error: unknown): void;
  /** Whether somebody is at work, so that news should come soon. */
  isActive?(): boolean;
  now?: () => number;
  patience?: number;
  waits?: number;
  part?: CopyingOptions["part"];
  pause?: (ms: number) => Promise<void>;
  readOnly?: boolean;
};
/** Why nothing can be changed now, as the server or its silence last said. */
export type Trouble = { why: Closed; until?: number | undefined };
/** How often this computer looks for what is new, in milliseconds. */
export const looksAfter = { active: 15_000, quiet: 60_000, trouble: 30_000 } as const;

/** What came of it, or nothing where that took longer than so many milliseconds. */
async function within<T>(work: Promise<T>, ms: number): Promise<{ is: T } | undefined> {
  let timer: number | NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((done) => {
    timer = setTimeout(done, Math.max(0, ms));
  });
  return Promise.race([work.then((is) => ({ is })), late]).finally(() => clearTimeout(timer));
}

export function syncDesk(o: SyncOptions) {
  const now = o.now ?? Date.now;
  const { sync } = o.store;
  let stopped = false;
  const over = new AbortController();
  const line: Line = {
    ...{ request: o.request, now, patience: o.patience ?? 15_000, signal: over.signal },
  };
  let had: { joined: Joined; server: Server } | undefined;
  /** The server to ask, as long as this computer is in there. */
  async function server(): Promise<Server | undefined> {
    const joined = stopped || o.readOnly ? undefined : await o.joined();
    if (!joined) had = undefined;
    else if (had?.joined.me.key !== joined.me.key || had.joined.address !== joined.address) {
      had = { joined, server: serverOf(joined, line) };
      // What another one said doesn't hold for this one.
      if (joined.address !== heard) {
        [last, others, heard] = [undefined, [], joined.address];
        isWithheld = false;
      }
    }
    return had?.server;
  }
  /** Whether a project syncs with the server that this computer is in, and not with one before. */
  const isWith = ({ of }: Synced) => of.address === had?.joined.address;
  /** What was cut off since Hub is closing is no fault. */
  const failed = (error: unknown) => void (stopped || o.failed(error));
  let trouble: Trouble | undefined;
  /** How often something was wrong, and how often before this look. Only what is new in it stays. */
  let [wrong, before] = [0, 0];
  function told(why: Closed | undefined, until?: number) {
    if (why === "out") o.removed();
    stands(why && { why, until });
  }
  /** What isn't over just because the server took something: only a whole look says that. */
  const lasting: readonly (Closed | undefined)[] = ["withheld", "server", "fault"];
  function answered() {
    if (!lasting.includes(trouble?.why)) told(undefined);
  }
  function stands(next: Trouble | undefined) {
    if (next) wrong++;
    if (trouble?.why === next?.why && trouble?.until === next?.until) return;
    trouble = next;
    o.changed();
  }
  /** Whether every project here goes by the lists. After a start nobody knows. */
  let isFit = false;
  const own: Lists = {
    ...o.own,
    async takes(...lists) {
      isFit = false;
      await o.own.takes(...lists);
    },
  };
  const trust = trustingDesk({
    ...{ profile: o.profile, sync, get: o.store.get, computers: o.computers, own },
    ...{ agents: o.agents, changed: () => o.changed(), failed, now },
    readOnly: o.readOnly ?? false,
  });
  /** Whether a computer isn't in any more, once the server has said who is, this one with them. */
  const isGone = (key: string) => {
    const isIn = (one: string | undefined) =>
      o.computers().some((other) => other.key === one && other.removed === undefined);
    return isIn(had?.joined.me.key) ? !isIn(key) : undefined;
  };
  /** That it keeps something back holds until it gave that, whatever else goes wrong meanwhile. */
  let isWithheld = false;
  const barred = () => (isWithheld ? ("withheld" as const) : undefined);
  const desk = syncingDesk({
    ...{ store: o.store, server, trusted: trust.trusted, told, answered, now, failed },
    isGone,
    changed(id) {
      copying.came(id);
      o.changed(id);
    },
    barred,
    ...(o.waits === undefined ? {} : { waits: o.waits }),
    ...(o.pause === undefined ? {} : { pause: o.pause }),
  });
  /** How many computers are in, as far as the server says. */
  const count = () => o.computers().filter(({ removed }) => removed === undefined).length;
  const copying: CopyingDesk = copyingDesk({
    ...{ store: o.store, desk, trusted: trust.trusted, changed: o.changed, failed, now },
    ...{ canBegin: () => !barred() && trust.canBegin(count()), backup: o.backup, barred },
    part: o.part,
    strange: (id) => trust.strange(id, true),
    decides: (server, id) => trust.begins(server, id),
  });

  /** The projects on the server, as it last listed them, and the agents elsewhere. */
  let last: Pick<News, "projects" | "left" | "agents" | "rules"> | undefined;
  /** The projects that only some of the owner's computers have, and that this one could get. */
  let others: Listed[] = [];
  /** The server that both are from. */
  let heard: string | undefined;

  /** Whether a project is here and goes on with what others write, which any wait can change. */
  const isKept = ({ mode }: { mode?: Synced["mode"] } = {}) => mode === "on" || mode === "away";
  const kept = () => sync.synced().filter((one) => isWith(one) && isKept(one));
  /** Stops what was signed by a computer that doesn't count for it. */
  function checks() {
    for (const { id } of kept()) {
      const strange = trust.strange(id);
      if (strange) desk.parts.stops(id, strange);
    }
  }
  /**
   * Gives each project what took the place of a status or a priority on another computer. One that
   * can't be changed keeps no other from it, and no look from going on. It's tried again once that
   * can have gone by, and after the next start.
   */
  async function fits() {
    isFit = true;
    for (const id of o.store.unfit()) {
      try {
        await desk.through(() => o.store.refits(id));
      } catch (error) {
        if (!(error instanceof SyncClosed)) throw error;
        isFit &&= ["full", "refused"].includes(error.closed);
      }
    }
  }
  /** The projects that are behind what another computer has, where the server said nothing of it. */
  const behind = new Set<string>();
  /**
   * Stops what isn't as others of the owner's computers have it. What one of them says it has can be
   * newer than what came here with this look, so the server is asked for that first. If it gives
   * nothing more, it holds that back. If it refuses to say, that counts from the second time on.
   */
  async function compares() {
    const apartIn = (id: string) => (isKept(sync.syncedAt(id)) ? trust.apart(id) : []);
    for (const { id, mode } of kept()) {
      // Another computer has it to itself, and the server kept nothing that this one could ask for.
      if (mode === "away" && last?.left.some((one) => one.id === id)) continue;
      const no = apartIn(id).length ? await desk.pull(id) : undefined;
      if (no?.is === "closed" && no.all) return;
      // There was no answer, which the owner sees, and it says nothing of what is there.
      if (no && wrong > before && trouble?.why !== "fault") continue;
      const [apart] = apartIn(id);
      if (!apart) behind.delete(id);
      else if (no && !behind.has(id)) behind.add(id);
      else desk.parts.stops(id, { doubt: "withheld", key: apart.by });
    }
  }
  /** Whether the server gives what it lists of a project that stopped here. */
  const gives = (id: string) => desk.parts.alone(() => desk.parts.gives(id));
  /** Up to where the computer that a project stopped for counted when it was last tried again. */
  const tried = new Map<string, string>();
  /**
   * Goes on by itself with a project where the owner has done what it stopped for: they confirmed the
   * computer that wrote in it, or its next key says that this one counts up to there. Or they gave
   * one of two projects with the same issue prefix another one, or settled it on the computer that
   * had more of it than the server gives. Or the server failed for a while and gives that now.
   */
  async function goOn() {
    for (const { id } of sync.synced().filter(isWith)) {
      const { mode, why } = sync.syncedAt(id) ?? {};
      if (mode !== "stopped" || !why) continue;
      const counts = why.key !== undefined && trust.trusted().get(why.key);
      const isByKey = why.doubt === "unknown" || why.doubt === "removed" || why.doubt === "behind";
      const until = isByKey && counts && JSON.stringify([why.key, counts.until?.[id]]);
      // Whether that is far enough shows only with what comes, so each is tried once.
      const isNew = until && counts.until?.[id] && tried.get(id) !== until;
      if (isNew) tried.set(id, until);
      const listed = last?.projects.find((one) => one.id === id)?.at.revision ?? 0;
      const isFree = why.prefix !== undefined && !sync.inTheWay(why.prefix, id);
      const holds = why.doubt === "withheld" ? why.key : undefined;
      const isOver =
        (why.doubt === "unknown" && counts && !counts.until) ||
        isNew ||
        (holds !== undefined &&
          (trust.agrees(id, holds) || (listsMore(id) && (await gives(id))))) ||
        (why.doubt === "former" && why.key !== undefined && isGone(why.key) === true) ||
        (why.doubt === "named" && (isFree || listed > (why.revision ?? 0)));
      if (!isOver) continue;
      behind.delete(id);
      await copying.settles.again(id);
    }
  }
  /**
   * The rules for agents only go up, and from one computer: the first that sent some, as long as it
   * counts and is in. Agents in the cloud go by them, and agents here by what the owner wrote here.
   */
  async function sendsRules({ joined: { me }, rules }: Server, from: News["rules"]) {
    const isMine = !from || from.key === me.key;
    const isIn = o.computers().some(({ key, removed }) => key === from?.key && !removed);
    const by = from && trust.trusted().get(from.key);
    if (!isMine && isIn && by && !by.until) return;
    const all = o.rules(trust.shared());
    if (!(from?.key === me.key && from.digest === all.digest)) await rules(all);
  }
  /** What this computer is to get and couldn't take, with why, and how everything stood then. */
  const unfit = new Map<
    string,
    { was: string; had?: string; why: Done; until: number; passes: boolean }
  >();
  /** The projects in which the server lists more than it gave this computer with the last look. */
  let late: ReadonlySet<string> = new Set();
  /** Which copy of a project goes on here, or nothing where none does. */
  const goesOnWith = (one: Synced | undefined) => (one?.mode === "on" ? one.of.id : undefined);
  /**
   * Whether the server has something of a project that isn't here, by its list: more of it, another
   * copy, or that a computer has it to itself.
   */
  const hasMore = (id: string) => sync.syncedAt(id)?.mode === "on" && listsMore(id);
  function listsMore(id: string): boolean {
    const [one, there] = [sync.syncedAt(id), last?.projects.find((all) => all.id === id)];
    if (!one) return false;
    if (!there) return !!last?.left.some((all) => all.id === id && all.copy === one.of.id);
    const { copy, home, at } = there;
    return copy !== one.of.id || !!home || at.revision > one.at.revision || at.said > one.at.said;
  }
  /** `had` is what went on here when the list came. It says nothing of one that began since. */
  function compared(had: ReadonlyMap<string, string>) {
    const isOld = ({ id, of }: Synced) => had.get(id) !== of.id;
    const all = new Set(kept().flatMap((one) => (!isOld(one) && hasMore(one.id) ? [one.id] : [])));
    const isSame = all.size === late.size && [...all].every((id) => late.has(id));
    late = all;
    if (!isSame) o.changed();
  }
  /**
   * Gets the projects that the owner wants to have on this computer. One that can't come is as large
   * as any other, so it isn't asked for again before something changed that it can depend on. Where
   * somebody only went on with it, here or elsewhere, or it can be right again by itself, as after a
   * full disk or something wrong on the server, that's in an hour. It keeps nothing from the others.
   */
  async function gets({ joined: { me, address } }: Server) {
    for (const id of unfit.keys()) if (!others.some((one) => one.id === id)) unfit.delete(id);
    for (const { id, copy, n, prefix } of others) {
      if (!trust.copiesOf(id)?.includes(me.key) || trust.difference()) continue;
      // The owner said on this computer that it doesn't go on with that server.
      if (sync.syncedAt(id)?.of.address === address) continue;
      const taken = prefix && sync.inTheWay(prefix, id);
      const isOut = o.store.isRemoved(id);
      const was = JSON.stringify([copy, taken, isOut, [...trust.trusted()]]);
      const all = JSON.stringify([n, sync.sizeOf(id)]);
      const last = unfit.get(id);
      const isSoon = !!last && (last.until > now() || (last.had === all && !last.passes));
      if (last?.was === was && isSoon) continue;
      const until = now() + 60 * 60_000;
      const got = isOut ? didNot("removed") : await desk.parts.alone(() => copying.brings(id));
      if (!got) {
        unfit.set(id, { was, why: didNot("fault"), until, passes: true });
        o.changed();
        continue;
      }
      const waits =
        !got.ok && ["apart", "strange", "named", "stopped", "removed", "damaged"].includes(got.why);
      // What the server had wrong can be right again without another change in it.
      const passes = !got.ok && ["stopped", "damaged"].includes(got.why);
      if (waits) unfit.set(id, { was, had: all, why: got, until, passes });
      if (waits || unfit.delete(id)) o.changed();
    }
  }
  /** Asks the server for all that is new, and does what is still to be done. */
  async function looks(): Promise<Trouble | undefined> {
    before = wrong;
    const at = await server();
    if (!at) {
      // The server didn't say so: the owner left it, or this computer can't read its key now.
      stands(sync.synced().length ? { why: "out" } : undefined);
      return trouble;
    }
    // What was sent before comes first, since nothing else changes in that project until then.
    const waits = await desk.resumes();
    if (waits?.is === "closed") return waits;
    const { asking, went } = await trust.asks(at);
    const news = await newsOf(at, asking);
    if (isRefusal(news)) {
      const no = desk.parts.refused(news);
      if (no?.is === "closed" && no.all) return no;
      stands({ why: barred() ?? "server" });
      return trouble;
    }
    o.heard([
      ...news.projects.flatMap(({ title, prefix = "", home }) => [title, prefix, home?.name ?? ""]),
      ...news.left.map(({ home }) => home.name),
    ]);
    went(news);
    await trust.hears(at, news);
    const isUsed = trust.shared(at.joined.address).length > 0;
    if (news.settings || isUsed) await trust.settles(at, news);
    last = news;
    const began = new Map(sync.synced().map((one) => [one.id, goesOnWith(one) ?? ""]));
    // Nothing of the server counts while it keeps back what the owner said on another computer.
    isWithheld = isUsed && (await trust.looks(at, news)).length > 0;
    if (isWithheld) {
      stands({ why: "withheld" });
      return trouble;
    }
    if (trouble?.why === "withheld") told(undefined);
    await goOn();
    others = await desk.follows(at, news.projects, news.left);
    await trust.leavesFormer(at, news.projects);
    await trust.names(at, news.projects);
    checks();
    if (!isFit) await fits();
    await compares();
    compared(began);
    if (isUsed) await sendsRules(at, news.rules);
    await gets(at);
    await copying.looks();
    // Whoever looks at a project shouldn't take it for up to date.
    if (desk.broke()) stands({ why: "fault" });
    else if (trust.isRefused()) stands({ why: "server" });
    else if (wrong === before) told(undefined);
    return trouble;
  }
  /** What is new. One that is asked too often in a second says so, and is asked once more. */
  async function newsOf(at: Server, asking: Parameters<Server["news"]>[0]) {
    for (let tries = 0; ; tries++) {
      const news = await at.news(asking);
      if (!isRefusal(news) || news.reason !== "limited" || tries >= 5) return news;
      await (o.pause ?? sleep)(1_000);
    }
  }
  const troubleOf = (ended: Ended | undefined): Trouble | undefined =>
    ended?.is === "closed" ? ended : undefined;

  /** What the owner changed here of what all computers share, where the server didn't get it. */
  let unsent: SyncStatus["unsent"];
  /** Which computers don't go by this one, or this one by them, as the window read it last. */
  let strangers = "";
  const apart = () => ({ unreached: trust.unreached(), unconfirmed: trust.unconfirmed() });
  function sees() {
    const paused = trust.paused();
    const now = paused === undefined ? trust.unsaid() : paused ? "paused" : "resumed";
    const others = JSON.stringify(apart());
    if (now === unsent && others === strangers) return;
    unsent = now;
    strangers = others;
    o.changed();
  }

  let looking: Promise<Trouble | undefined> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** One look at a time. Whoever asks while one is on its way gets another one after it. */
  let more = false;
  function look(): Promise<Trouble | undefined> {
    if (looking) {
      more = true;
      return looking;
    }
    looking = (async () => {
      let found: Trouble | undefined;
      do {
        more = false;
        try {
          found = await looks().catch((error) => troubleOf(desk.parts.without(error)));
        } catch (error) {
          // Whoever looks at a project shouldn't take it for up to date.
          if (!stopped) stands({ why: "fault" });
          failed(error);
        }
      } while (more && !stopped && !found);
      sees();
      return found;
    })();
    const all = looking;
    void all.finally(() => {
      looking = undefined;
      if (timer) again();
    });
    return all;
  }
  function again() {
    clearTimeout(timer);
    if (stopped) return;
    const { active, quiet, trouble: bad } = looksAfter;
    // Nothing is asked of a server whose day is used up until the next one begins.
    const rest = trouble?.until === undefined ? 0 : trouble.until - now();
    const wait = Math.max(
      trouble ? bad : o.isActive?.() ? active : quiet,
      Math.min(rest, 3_600_000),
    );
    timer = setTimeout(() => void look(), wait);
    timer.unref?.();
  }

  /**
   * How far the other projects are on the server. This computer can't tell whether that's true, but
   * it names a past that was there before the removal, and nobody can add to that one later. It's
   * never asked for afterwards, or a server could wait until the removed one has written more.
   */
  const heads = (now: Pick<News, "projects"> | undefined, not: ReadonlySet<string>) =>
    Object.fromEntries(
      (now?.projects ?? []).flatMap(({ id, at }) => (not.has(id) ? [] : [[id, at] as const])),
    );
  /** All that the server says now, or nothing where it doesn't answer. */
  async function asks(at: Server | undefined): Promise<News | undefined> {
    const news = await at?.news({}).catch((error) => void desk.parts.without(error));
    return news && !isRefusal(news) ? news : undefined;
  }
  /**
   * Takes the owner's lists and Pause all agents as they are now, before a computer is removed that
   * may have changed them. Whatever comes of it, nothing keeps the owner from removing that one.
   */
  async function settlesNow(at: Server, news: News) {
    try {
      await trust.hearsNow(at, news);
      await trust.settles(at, news);
    } catch (error) {
      if (!(error instanceof NoAnswer) && !(error instanceof Strange)) failed(error);
    }
  }
  /** The titles of the projects that only this computer has, for the owner before they remove it. */
  async function only(key: string): Promise<OnlyThere> {
    const at = await server();
    const news = await asks(at);
    // Which computers have a copy is in what they signed last.
    if (at && news) await trust.hearsNow(at, news).catch((error) => void desk.parts.without(error));
    const { projects = [], left = [] } = news ?? last ?? {};
    const titles = new Map(projects.map(({ id, title }) => [id, title]));
    const homes = new Map(left.map(({ id, home }) => [id, home.key]));
    for (const { id, home } of projects) if (home) homes.set(id, home.key);
    for (const { id, mode, home } of sync.synced())
      if (mode === "away" && home && !homes.has(id)) homes.set(id, home.key);
    // It can have had them to itself before it left the server and joined again.
    const { name } = o.computers().find((one) => one.key === key) ?? {};
    const before = o.computers().filter((one) => one.removed && one.name === name);
    const keys = new Set([key, ...before.map((one) => one.key)]);
    const moved = [...homes].filter(([, by]) => keys.has(by)).map(([id]) => id);
    const named = moved.flatMap((id) => titles.get(id) ?? o.store.titleOf(id) ?? []);
    const lone = projects.filter(
      ({ id, home }) => !home && !sync.syncedAt(id) && !trust.haveIt(id).some((by) => by !== key),
    );
    return {
      ...{ moved: named, unnamed: moved.length - named.length },
      lone: lone.map(({ title }) => title),
    };
  }

  /** What the desk for joining a server asks of whom this computer trusts (joined.ts). */
  const trusts: TrustHere = {
    view: trust.view,
    async joins() {
      const at = await server();
      if (at) trust.joins(at);
      void look();
    },
    async lets(key, name) {
      const at = await server();
      if (at) await trust.lets(at, key, name);
      void look();
    },
    only,
    async removes(key, name, stays) {
      const at = await server();
      if (!at) return;
      // What was done on it before now counts, so all of that comes first. But a server that takes
      // its time with each answer can't put the removal off.
      const over = performance.now() + 2 * line.patience;
      const inTime = <T>(work: Promise<T>) => within(work, over - performance.now());
      const news = (await inTime(asks(at)))?.is;
      if (news) await inTime(settlesNow(at, news));
      const pulled = new Set<string>();
      for (const { id } of kept()) {
        const pull = await inTime(desk.pull(id));
        if (pull && !pull.is && isKept(sync.syncedAt(id))) pulled.add(id);
      }
      const now = (await inTime(asks(at)))?.is ?? last;
      await trust.removes(at, key, name, stays, heads(now, pulled));
      checks();
      void look();
    },
    read: trust.read,
    removedBy: trust.removedBy,
  };

  return {
    ...{ through: desk.through, trusts },
    look,
    /** Looks now, and then every few seconds. */
    begins() {
      void server().then((at) => at && trust.starts());
      timer = setTimeout(() => void look(), 1_000);
      timer.unref?.();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      timer = undefined;
      over.abort();
    },
    ...{ server, trust, copying },
    pull: desk.pull,
    /** Why this project can't be changed now, once the server was asked, or nothing where it can be. */
    async reaches(id: string): Promise<Closed | undefined> {
      const mode = sync.syncedAt(id)?.mode;
      if (mode === "away" || mode === "stopped") return mode;
      const ended = mode === "on" ? await desk.pull(id) : undefined;
      const now = sync.syncedAt(id)?.mode;
      if (now === "away" || now === "stopped") return now;
      return ended?.is === "closed" ? ended.why : undefined;
    },
    /** Why this project can't be changed now, by what Hub heard last. */
    shut(id: string): Closed | undefined {
      const one = sync.syncedAt(id);
      if (one?.mode === "away" || one?.mode === "stopped") return one.mode;
      if (one?.mode !== "on") return undefined;
      return had && !isWith(one) ? "out" : trouble?.why;
    },
    /**
     * Who else works in this project: agents with a key for the cloud, and those on computers that
     * count here. The server says so, and Hub goes by it for words and for whom work waits.
     */
    elsewhere(id: string): Colleague[] {
      const one = sync.syncedAt(id);
      if (!one || !isKept(one) || !isWith(one)) return [];
      const all = trust.trusted();
      return (last?.agents ?? []).flatMap(({ id: key, computer, sessions, ...one }) => {
        const by = computer === undefined ? undefined : all.get(computer);
        if (!one.projects.includes(id) || (computer !== undefined && (!by || by.until))) return [];
        return [{ ...one, key, ...(computer === undefined ? {} : { sessions: sessions ?? [] }) }];
      });
    },
    /**
     * The other computer that wrote an entry, with its name where Hub knows that, or nothing where
     * this one did or the project is only here.
     */
    wroteThere(id: string, revision: number): { computer?: string } | undefined {
      const one = sync.syncedAt(id);
      // What isn't on the list yet was only written here.
      if (!one || revision > one.at.revision) return undefined;
      const key = sync.signedBy(id, revision);
      if (key === undefined) return {};
      if (trust.isOwn(key, had?.joined.name)) return undefined;
      const listed = o.computers().find((one) => one.key === key);
      const computer = listed?.name ?? trust.trusted().get(key)?.name;
      return computer ? { computer } : {};
    },
    /** Something of what all computers share that the owner changed here. */
    wants(change: Parameters<typeof trust.wants>[0]) {
      trust.wants(change);
      void look();
    },
    trouble: () => trouble,
    /** Whether what goes to the server in a project didn't get there with the last try. */
    fails: desk.parts.fails,
    /** Whether the server says that there's something new in a project, and didn't give it. */
    isLate: (id: string) => late.has(id) && hasMore(id),
    /** What of the owner's changes here isn't on the server yet: a pause first, or its end. */
    unsent: () => unsent,
    /** For the window, which hears of it again once it is something else than what it read here. */
    apart() {
      const now = apart();
      strangers = JSON.stringify(now);
      return now;
    },
    /** The projects that this computer could get a copy of: they aren't here, or here by themselves. */
    others: () =>
      others.filter(({ id }) => {
        const one = sync.syncedAt(id);
        return !one || (heard !== undefined && isApart(one, heard));
      }),
    /** Why one of these that this computer is to get didn't come. */
    unfit: (id: string): Done | undefined => unfit.get(id)?.why,
    /** What the server last said of all projects and agents. */
    last: () => last,
    closed: whyClosed,
  };
}
export type SyncDesk = ReturnType<typeof syncDesk>;
export type { Done };
