import { format } from "../../packages/contracts/format";
import type { Home, Listed, Reached } from "../../packages/contracts/sync";
import { arriving, Doubtful, type Got } from "../../packages/core/arriving";
import { clockOff } from "../../packages/core/computers";
import { PrefixTaken } from "../../packages/core/keys";
import type { Entry } from "../../packages/core/light";
import { isAt, writtenText } from "../../packages/core/synced";
import {
  type Closed,
  isApart,
  type Stopped,
  SyncClosed,
  Waiting,
} from "../../packages/core/syncing";
import type { Trusted } from "../../packages/core/trust";
import { chained, signedIt, signText } from "../../packages/platform/signing";
import type { openCatalog } from "../../packages/sqlite";
import { picturesOf } from "../../packages/sqlite/send";
import type { Draft, Signs, Synced } from "../../packages/sqlite/synced";
import { BadKey, NoAnswer, type Refusing, Strange, TooLarge } from "./calls";
import type { Server } from "./server";

/*
 * Projects that sync, on the side of the computer (B106, PH-23, ADR 0099). A change goes to the
 * server first and counts once the server has it. What others changed comes from there, and nothing
 * of it is taken before this computer has checked it against what it has and whom the owner trusts.
 *
 * A change is kept with its signature before it's sent. So whatever happens to the answer or to
 * Hub, exactly that one is sent again until the server says whether it has it.
 */
export type Store = Pick<
  Awaited<ReturnType<typeof openCatalog>>,
  "sync" | "get" | "picture" | "takePicture"
>;
export type SyncingOptions = {
  store: Store;
  /** The server that this computer joined, or nothing while it isn't in. */
  server(): Promise<Server | undefined>;
  /** Whose signatures count here. */
  trusted(): ReadonlyMap<string, Trusted>;
  /** Why nothing of the server counts now, although it answers. */
  barred?(): Closed | undefined;
  /** What the server said last of itself: why nothing can be changed now, or that all is well. */
  told(why: Closed, until?: number): void;
  /** It took something, so it can be reached. */
  answered(): void;
  /** Something changed that the window or an agent that waits should see. */
  changed(id: string): void;
  /**
   * Whether the computer with that key isn't in the server any more, or nothing while this one
   * hasn't heard who is.
   */
  isGone(key: string): boolean | undefined;
  /** Something that nobody expects, for the log. */
  failed(error: unknown): void;
  now?: () => number;
  /** How long a change waits for others of the same project and for its answer, in milliseconds. */
  waits?: number;
  /** How long to wait before asking a server again that has too much to do. */
  pause?: (ms: number) => Promise<void>;
};
/** What sending came to: the change counts, it has to be made again on what is there now, or neither. */
export type Ended =
  | { is: "saved" }
  | { is: "again" }
  /**
   * `all`: the server does nothing for any project now, so nobody needs to ask for another one.
   * `said`: it answered, and either has nothing of the project or doesn't give it now.
   */
  | {
      is: "closed";
      why: Closed;
      until?: number | undefined;
      all?: true;
      said?: "missing" | "later";
    };
const saved: Ended = { is: "saved" };
const again: Ended = { is: "again" };
const closed = (why: Closed, until?: number): Ended => ({ is: "closed", why, until });
const closedToAll = (why: Closed, until?: number): Ended => ({
  is: "closed",
  why,
  until,
  all: true,
});
/** Everything that is new in a project, from one place on. */
export type News = Got & { home?: Home | undefined };
/** What came so far of a project that comes in parts. */
export type Parts = Pick<Got, "entries" | "messages" | "written"> & { of: string | undefined };
export const noParts = (): Parts => ({ entries: [], messages: [], written: [], of: undefined });
export const isRefusal = <T extends { ok: true }>(reply: T | Refusing): reply is Refusing =>
  !reply.ok;
/** Midnight at Cloudflare, where each day's limit begins again. */
export const nextDay = (now: number) => new Date(now).setUTCHours(24, 0, 0, 0);
/** Why nothing can be changed, where the server refused something for a reason of its own. */
export function whyClosed(no: Refusing): Closed | undefined {
  switch (no.reason) {
    case "removed":
    case "unauthorized":
      return "out";
    case "clock":
      return "clock";
    case "today":
      return "today";
    case "full":
      return "full";
    // It doesn't know a kind of entry that this Hub writes.
    case "newer":
      return "older";
    default:
      return undefined;
  }
}
/** Whether the server never saw what was sent, so that nothing can have come of it. */
export const neverRead = (error: unknown) =>
  (error instanceof NoAnswer || error instanceof Strange) && !error.arrived;
export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export function syncingDesk(o: SyncingOptions) {
  const { store } = o;
  const { sync } = store;
  const now = o.now ?? Date.now;
  const pause = o.pause ?? sleep;
  const waits = o.waits ?? 40_000;
  /** The signatures of changes that never left this computer. After a start nobody knows that. */
  const unsent = new Set<string>();
  /**
   * The changes that are out, and what became of one where the news said it before the answer did.
   * `refused`: the server doesn't have it and won't take it any more, whether there's news or not.
   */
  const out = new Map<string, "saved" | "dropped" | "refused" | undefined>();
  /**
   * Who waits for a change of theirs, by its signature. What came of it often comes out while somebody
   * else has the turn, so whoever settles or drops one says so here.
   */
  const asked = new Map<string, (how: Ended) => void>();
  /** The pictures of each project that the server is known to have, for one copy of it there. */
  const pictured = new Map<string, { of: string; there: Set<string> }>();
  /** What is being asked of each project. */
  const pulls = new Map<string, Promise<Ended>>();

  /** One thing after the other for each project, so that no two are sent at once. */
  const turns = new Map<string, Promise<unknown>>();
  function inTurn<T>(id: string, run: () => Promise<T>): Promise<T> {
    const next = (turns.get(id) ?? Promise.resolve()).then(run, run);
    const over = next.catch(() => {});
    turns.set(id, over);
    void over.then(() => {
      if (turns.get(id) === over) turns.delete(id);
    });
    return next;
  }
  /** The same for whoever waits only until then. If their turn hasn't come by that time, it's gone. */
  async function inTime<T>(id: string, until: number, run: () => Promise<T>) {
    let isLate = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((done) => {
      const over = () => {
        isLate = true;
        done(undefined);
      };
      timer = setTimeout(over, Math.max(0, until - now()));
    });
    const turn = inTurn(id, async () => (isLate ? undefined : run()));
    // Nobody hears any more what went wrong in it then.
    turn.catch((error) => isLate && o.failed(error));
    try {
      return await Promise.race([turn, late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The server has the change that waits. */
  function settles(id: string) {
    const signature = sync.held(id)?.adding.signature;
    sync.settle(id);
    if (signature) ends(signature, saved);
    tries(id, true);
  }
  /**
   * The change that waits never counted and never will. `why` is for whoever made it. If they aren't
   * waiting any more, all they heard is that nobody knows, so the owner sees what it was.
   */
  function drops(
    id: string,
    why: Ended = again,
    how: { isTold?: boolean; isUnsure?: boolean } = {},
  ) {
    const signature = sync.held(id)?.adding.signature;
    if (!signature) return;
    sync.drop(id, { ...how, isTold: how.isTold ?? asked.has(signature) });
    ends(signature, why);
    tries(id, true);
  }
  function ends(signature: string, how: Ended) {
    unsent.delete(signature);
    asked.get(signature)?.(how);
  }

  const signs =
    ({ joined: { me } }: Server, id: string): Signs =>
    (of, from, to, format) => ({
      key: me.key,
      signature: signText(me, writtenText(of, id, from, to, format)),
    });
  /** The server that this project is on, if this computer is in there. */
  async function serverFor(id: string): Promise<Server | undefined> {
    const server = await o.server();
    return server?.joined.address === sync.syncedAt(id)?.of.address ? server : undefined;
  }
  /** What it says when there's no answer, or none that Hub knows. */
  function without(error: unknown): Ended {
    const ended = why(error);
    if (ended.is === "closed") o.told(ended.why, ended.until);
    return ended;
  }
  function why(error: unknown): Ended {
    if (error instanceof Strange) {
      // Cloudflare itself answers like that once the requests of a day are used up.
      if (error.status === 429) return closedToAll("today", nextDay(now()));
      o.failed(error);
      return closed("offline");
    }
    // Something may be wrong with this one alone where the server got it and never answered.
    if (error instanceof NoAnswer)
      return error.arrived ? closed("offline") : closedToAll("offline");
    if (error instanceof BadKey) return closedToAll("out");
    if (!(error instanceof TooLarge)) throw error;
    o.failed(error);
    return closed("offline");
  }

  /** The project stops here, and the owner says what happens next. */
  function stops(id: string, why: Omit<Stopped, "at">) {
    const had = sync.syncedAt(id);
    if (!had || had.mode === "stopped") return;
    const at = new Date(now()).toISOString();
    sync.stands(id, { mode: "stopped", was: had.mode, why: { ...why, at } });
    o.changed(id);
  }

  const named = (texts: Iterable<string>) =>
    picturesOf([...texts].map((text): Entry => JSON.parse(text)));
  /** Sends the pictures that these entries name and the server doesn't have. */
  async function sendsPictures(server: Server, id: string, texts: Iterable<string>) {
    const of = `${server.joined.address} ${sync.syncedAt(id)?.of.id}`;
    const had = pictured.get(id);
    const there = had?.of === of ? had.there : new Set<string>();
    pictured.set(id, { of, there });
    const asks = named(texts).filter((digest) => !there.has(digest));
    for (let from = 0; from < asks.length; from += 1_000) {
      const some = asks.slice(from, from + 1_000);
      const reply = await server.lacks(id, some);
      if (isRefusal(reply)) return reply;
      // The server names only what it was asked about, or it would get pictures of other projects.
      const missing = new Set(reply.misses);
      for (const digest of some.filter((one) => missing.has(one))) {
        // One that is missing here too can't go. The project is all there without it.
        const bytes = store.picture(digest);
        const put = bytes && (await server.puts(id, digest, bytes));
        if (put && isRefusal(put)) return put;
      }
      for (const digest of some) there.add(digest);
    }
    return undefined;
  }

  /**
   * Sends the change that waits, and says what came of it. One that never left is dropped where the
   * server can't be reached. Any other stays until the server has said whether it has it.
   */
  async function deliver(id: string): Promise<Ended> {
    const one = sync.held(id);
    if (!one) return again;
    const { signature } = one.adding;
    out.set(signature, undefined);
    try {
      return await delivers(id, one);
    } finally {
      out.delete(signature);
      tries(id, !sync.held(id));
    }
  }
  /** The projects in which something was sent and didn't get there, with the last try of each. */
  const failing = new Set<string>();
  function tries(id: string, isDone: boolean) {
    if (isDone ? failing.delete(id) : !failing.has(id) && failing.add(id)) o.changed(id);
  }
  async function delivers(
    id: string,
    { adding, key }: NonNullable<ReturnType<typeof sync.held>>,
  ): Promise<Ended> {
    const { signature } = adding;
    /** What the news said of it, which goes before what the answer to it says. */
    const known = (): Ended | undefined => {
      const said = out.get(signature);
      return said === "saved" ? saved : said === "dropped" ? again : undefined;
    };
    /** It wasn't made, which only holds for what never left or what the server refused. */
    const never = (why: Ended) => {
      if (sync.held(id)?.adding.signature === signature) drops(id, why);
      return why;
    };
    const stays = (why: Ended) => (unsent.has(signature) ? never(why) : why);
    const server = await serverFor(id);
    if (!server) return stays(closed("out"));
    // Another key of this computer signed it, before it left the server and came back. Nobody can send
    // that one any more, so only what is on the server says whether it got there.
    if (key !== server.joined.me.key) {
      out.set(signature, "refused");
      const no = await pull(id);
      return known() ?? no ?? never(again);
    }
    for (let tries = 0; ; tries++) {
      /** Whether the server never had it before this try. */
      let isFirst = false;
      let reply: Awaited<ReturnType<Server["adds"]>>;
      try {
        const no = await sendsPictures(server, id, adding.entries);
        const said = known();
        if (said) return said;
        if (no?.reason === "limited" && tries < 5) {
          await pause(1_000);
          continue;
        }
        if (no) {
          const passes = ["internal", "limited"].includes(no.reason);
          const why = refused(no) ?? closed(passes ? "offline" : "refused");
          const isOver = why.is === "closed" && ["refused", "full"].includes(why.why);
          if (unsent.has(signature) || !isOver) return stays(why);
          // It can't go without them any more, and only the server knows whether it got there before.
          out.set(signature, "refused");
          const ended = await pull(id);
          return out.get(signature) === "saved" ? saved : (ended ?? never(why));
        }
        isFirst = unsent.has(signature);
        unsent.delete(signature);
        try {
          reply = await server.adds(id, adding);
        } catch (error) {
          if (isFirst && neverRead(error)) unsent.add(signature);
          throw error;
        }
      } catch (error) {
        return known() ?? stays(without(error));
      }
      const said = known();
      if (said) return said;
      if (!isRefusal(reply)) {
        o.answered();
        settles(id);
        o.changed(id);
        return saved;
      }
      if (reply.reason === "limited") {
        // It did nothing for this one.
        if (isFirst) unsent.add(signature);
        if (tries >= 5) return stays(closed("offline"));
        await pause(1_000);
        continue;
      }
      if (reply.reason === "internal") return closed("offline");
      // It can have counted before the day was over, so it stays and is sent again.
      if (reply.reason === "today") return refused(reply) ?? closed("today");
      if (["moved", "away", "anew", "gone", "damaged"].includes(reply.reason)) {
        out.set(signature, "refused");
        const no = await pull(id);
        // Where it's not among what is there, it never was.
        return known() ?? no ?? never(again);
      }
      const why = refused(reply);
      // An earlier try can have got there, or this very one that somebody sent twice on its way. What
      // is wrong with this try says nothing of that. Only what is there now does.
      if (!isFirst || reply.reason === "repeated") {
        if (why?.is === "closed" && why.all) return why;
        out.set(signature, "refused");
        const no = await pull(id);
        if (out.get(signature) === "saved") return saved;
        if (no) return no;
      }
      if (!why) o.failed(Error(`The server refused a change: ${reply.reason} ${reply.why ?? ""}`));
      return never(why ?? closed("refused"));
    }
  }
  /** Why the server does nothing for this computer now, and that it's out where it says so. */
  function refused(no: Refusing): Ended | undefined {
    const why = whyClosed(no);
    const day = nextDay(now());
    // A server can name any time, and no day has more hours than this.
    const isTime = no.until !== undefined && no.until > now() && no.until <= day + 3_600_000;
    const until = why === "today" ? (isTime ? no.until : day) : undefined;
    // One that is full says nothing of the others.
    if (why && why !== "full") o.told(why, until);
    const isForAll = why === "out" || why === "clock" || why === "today";
    return why && (isForAll ? closedToAll(why, until) : closed(why, until));
  }

  /**
   * Does something that may write, and sends it first where it changes a project that syncs. What it
   * gives counts. Where the change can't be made, `run` meets a `SyncClosed` that says why, and makes
   * an answer of it or lets it through.
   */
  async function through<T>(run: () => T): Promise<T> {
    let server: Server | undefined;
    let until = now() + waits;
    let no: SyncClosed | undefined;
    const refuse = (id: string, why: Closed) => {
      if (no?.projectId === id) throw no;
      no = new SyncClosed(id, why);
    };
    const hears = (id: string, ended: Ended) => {
      if (ended.is === "closed") refuse(id, ended.why);
      else if (now() > until) refuse(id, "offline");
    };
    for (;;) {
      let tried: { result: T; draft?: Draft };
      try {
        tried = sync.attempt(run, no);
      } catch (error) {
        if (!(error instanceof Waiting)) throw error;
        const { projectId } = error;
        const ended = await inTime(projectId, until, () => finishes(projectId));
        hears(projectId, ended ?? closed("offline"));
        continue;
      }
      const { result, draft } = tried;
      if (!draft) return result;
      const { id, of, from, to } = draft;
      if (server?.joined.address !== of.address) {
        // It has to be known before anything is kept, and then all of it is tried anew.
        server = await o.server();
        if (server?.joined.address !== of.address) refuse(id, "out");
        continue;
      }
      const barred = o.barred?.();
      if (barred) {
        refuse(id, barred);
        continue;
      }
      const by = signs(server, id)(of, from, to, draft.format);
      sync.hold(draft, by);
      unsent.add(by.signature);
      const ended = await sends(id, by.signature, until);
      if (ended.is === "saved" && draft.whole) return result;
      // What is left is another change, for which there's as much time again.
      if (ended.is === "saved") until = now() + waits;
      else hears(id, ended);
      // It can have left the server meanwhile, or joined it again with another key.
      server = await o.server();
    }
  }
  /** Sends a change that was just kept, and says what came of that one, whoever found it out. */
  async function sends(id: string, signature: string, until: number): Promise<Ended> {
    let known: Ended | undefined;
    const heard = new Promise<void>((done) => {
      asked.set(signature, (how) => {
        known = how;
        done();
      });
    });
    const waits = () => sync.held(id)?.adding.signature === signature;
    try {
      const turn = inTime(id, until, async () => {
        if (waits()) await deliver(id);
      });
      await Promise.race([heard, turn]);
    } catch (error) {
      if (!waits()) throw error;
      o.failed(error);
    } finally {
      asked.delete(signature);
    }
    if (known) return known;
    if (!waits()) throw Error("Nobody said what became of a change");
    // Its turn never came, so it's as if nobody had made it.
    if (unsent.has(signature) && !out.has(signature)) {
      drops(id, again, { isTold: true });
      return closed("offline");
    }
    return closed("unsure");
  }
  /** How a move or a copy comes to its end that was asked for and has no answer. */
  let moves: (id: string) => Promise<Ended> = async () => again;
  /** Ends what a project waits for: a change without an answer, or a move. */
  async function finishes(id: string): Promise<Ended> {
    if (!sync.held(id)) return moves(id);
    const ended = await deliver(id);
    // What the server had against that one says nothing of the next.
    const isOver = ended.is === "closed" && ["refused", "full"].includes(ended.why);
    return isOver && !sync.held(id) ? again : ended;
  }

  /**
   * All that is new in a project after some of it, in as many parts as it takes. `parts` keeps what
   * came where it's cut off, for whoever asks again. `hears` is told what share is there.
   */
  async function everything(
    server: Server,
    id: string,
    after: Pick<Reached, "revision" | "said">,
    parts = noParts(),
    hears: (share: number) => void = () => {},
  ): Promise<News | Refusing> {
    const { entries, messages, written } = parts;
    let anew = 0;
    for (;;) {
      const reply = await server.newer(id, {
        revision: after.revision + entries.length,
        said: after.said + messages.length,
      });
      if (isRefusal(reply)) return reply;
      const isOther = parts.of !== undefined && parts.of !== reply.copy.of.id;
      parts.of = reply.copy.of.id;
      if (isOther) {
        // Another copy took its place between two parts, and the first ones are of the former.
        if (++anew > 5) throw new Doubtful("unsound", { revision: 1, said: 1 });
        for (const some of [entries, messages, written]) some.length = 0;
        parts.of = undefined;
        continue;
      }
      entries.push(...reply.entries);
      messages.push(...reply.messages);
      // A change that is in two parts comes with both.
      written.push(...reply.written.filter((one) => one.signature !== written.at(-1)?.signature));
      const { copy, at, home } = reply;
      hears((entries.length + messages.length) / Math.max(1, at.revision + at.said));
      if (after.revision + entries.length >= at.revision && after.said + messages.length >= at.said)
        return { copy, at, entries, messages, written, home };
      // It says that there is more, and gives nothing of it.
      if (!reply.entries.length && !reply.messages.length)
        throw new Doubtful("unsound", {
          revision: after.revision + entries.length + 1,
          said: after.said + messages.length + 1,
        });
    }
  }
  /** What came of a project, checked and written. It throws `Doubtful` for what can't be taken. */
  function takes(server: Server, id: string, got: News, trusted = o.trusted()) {
    const { key } = server.joined.me;
    const { home, copy } = got;
    const one = sync.held(id)?.adding;
    let rest = got;
    if (one) {
      const isOut = out.has(one.signature);
      const isRefused = out.get(one.signature) === "refused";
      const more = got.at.revision > one.from.revision || got.at.said > one.from.said;
      const isClosed = (!!home && home.key !== key) || copy.of.id !== one.copy;
      // Nothing is new, and the server can still take it, or is being asked for just that.
      if (!more && !isRefused && (isOut || !isClosed)) return;
      const { signature, entries, messages, to } = one;
      const isIn = got.written.some((other) => other.signature === signature);
      if (out.has(signature)) out.set(signature, isIn ? "saved" : "dropped");
      if (isIn) {
        settles(id);
        rest = {
          ...got,
          entries: got.entries.slice(entries.length),
          messages: got.messages.slice(messages.length),
          written: got.written.filter(({ to: [n, said] }) => n > to.revision || said > to.said),
        };
      } else drops(id);
    }
    const latest = now() + clockOff;
    const judges = { chained, signed: signedIt, trusted, format, latest };
    const address = server.joined.address;
    const arrived = arriving({ ...sync.here(id), address }, rest, judges);
    // Only this computer can move a project here, so it knows of that.
    const isStrange = home?.key === key && !sync.syncedAt(id)?.moving;
    const mode = !home || isStrange ? "on" : home.key === key ? "here" : "away";
    sync.arrive(id, { ...rest, mode }, arrived);
    if (isStrange) stops(id, { doubt: "here" });
    o.changed(id);
  }
  /** Asks for what is new in a project, and says why not where there's a reason. One at a time. */
  function pull(id: string): Promise<Ended | undefined> {
    // One that is on its way can have been asked before what whoever calls this knows of.
    const before = pulls.get(id) ?? Promise.resolve();
    const next = before.then(
      () => pulled(id),
      () => pulled(id),
    );
    const over = next.then(
      (ended) => ended ?? again,
      () => again,
    );
    pulls.set(id, over);
    void over.then(() => {
      if (pulls.get(id) === over) pulls.delete(id);
    });
    return next;
  }
  async function pulled(id: string): Promise<Ended | undefined> {
    const server = await serverFor(id);
    if (!server) return closed("out");
    const barred = o.barred?.();
    if (barred) return closed(barred);
    for (let tries = 0; tries < 5; tries++) {
      const had = sync.syncedAt(id);
      if (had?.mode !== "on" && had?.mode !== "away") return undefined;
      let got: News | Refusing;
      try {
        got = await everything(server, id, had.at);
      } catch (error) {
        if (!(error instanceof Doubtful)) return without(error);
        stops(id, { doubt: error.doubt, ...error.about });
        return closed("stopped");
      }
      // A change of this computer counted meanwhile, so these begin at a point that is over. Or it
      // moved or was sent anew.
      if (!isStill(had)) continue;
      const barred = o.barred?.();
      if (barred) return closed(barred);
      if ("ok" in got) return declined(id, got);
      try {
        takes(server, id, got);
        return sync.syncedAt(id)?.mode === "stopped" ? closed("stopped") : undefined;
      } catch (error) {
        if (error instanceof PrefixTaken) {
          const { prefix } = error;
          stops(id, { doubt: "named", prefix, revision: got.at.revision, said: got.at.said });
        } else if (error instanceof Doubtful) stops(id, { doubt: error.doubt, ...error.about });
        else throw error;
        return closed("stopped");
      }
    }
    return closed("offline");
  }
  /**
   * Whether that was this computer, which had the project to itself, left the server and joined again
   * with another key. While the other key is still in there, it can as well be the computer that this
   * one's catalog was copied from. Nothing as long as that isn't known.
   */
  function wasThis(server: Server, id: string, home: Pick<Home, "key">): boolean | undefined {
    const before = sync.syncedAt(id)?.home?.key;
    return home.key === before && home.key !== server.joined.me.key ? o.isGone(before) : false;
  }
  /**
   * Tells the server that this computer still has a project to itself, where it knows that by the key
   * from before. It gives why that can't be said now, or whether this computer has it.
   */
  async function renews(server: Server, id: string): Promise<Ended | boolean> {
    // Any other answer says nothing of who has it.
    const isAnswer = ({ reason }: Refusing) => ["gone", "away", "moved"].includes(reason);
    const no = (reply: Refusing) => refused(reply) ?? (isAnswer(reply) ? false : closed("offline"));
    try {
      const now = await server.stands(id);
      if (isRefusal(now)) return no(now);
      let { home } = now.at;
      const was = home && wasThis(server, id, home);
      if (home && was === undefined) return closed("offline");
      if (home && was) {
        const { revision, chain, said, saidChain } = now.at;
        const at = { revision, chain, said, saidChain };
        const reply = await server.moves(id, "away", at, home.key);
        if (isRefusal(reply)) return no(reply);
        home = reply.at.home;
      }
      if (home?.key !== server.joined.me.key) return false;
      if (sync.syncedAt(id)?.home) sync.stands(id, { home });
      return true;
    } catch (error) {
      return without(error);
    }
  }
  /** Whether the server gives what is new in a project now, or says that it's gone. It takes nothing. */
  async function gives(id: string): Promise<boolean> {
    const [server, had] = [await serverFor(id), sync.syncedAt(id)];
    if (!server || !had) return false;
    try {
      const got = await everything(server, id, had.at);
      return !("ok" in got) || got.reason === "gone";
    } catch (error) {
      if (!(error instanceof Doubtful)) without(error);
      return false;
    }
  }
  /** Why the server doesn't give what is new in a project. */
  function declined(id: string, no: Refusing): Ended {
    const why = refused(no);
    if (why) return why;
    // This Hub is older than what is in the project.
    if (no.reason === "older") stops(id, { doubt: "newer" });
    else if (no.reason === "behind") stops(id, { doubt: "behind" });
    // The list of projects says where it is now, or that nobody knows of it (`listed`).
    else if (no.reason === "gone") return { is: "closed", why: "offline", said: "missing" };
    else if (no.reason === "damaged") stops(id, { doubt: "refused", why: no.why });
    else return { is: "closed", why: "offline", said: "later" };
    return closed("stopped");
  }

  /** Whether a project is still as it was read before the server was asked something. */
  const isStill = (had: Synced) => JSON.stringify(sync.syncedAt(had.id)) === JSON.stringify(had);

  /** Something that Hub got wrong with one project keeps nothing from the others. */
  let broke = false;
  async function alone<T>(run: () => Promise<T>): Promise<T | undefined> {
    try {
      return await run();
    } catch (error) {
      broke = true;
      o.failed(error);
      return undefined;
    }
  }
  /**
   * Goes by the list of projects that the server gave: takes in what is new in each that is here, and
   * sees where one is now. Gives those that aren't here, or are here by themselves.
   */
  async function follows(
    server: Server,
    projects: readonly Listed[],
    left: readonly { id: string; home: Home }[],
  ): Promise<Listed[]> {
    const there = new Map(projects.map((one) => [one.id, one]));
    const gone = new Map(left.map(({ id, home }) => [id, home]));
    const here = sync.synced().filter(({ of }) => of.address === server.joined.address);
    for (const { id } of here) {
      const ended = await alone(() => follow(server, id, there.get(id), gone.get(id)));
      if (ended?.is === "closed" && ended.all) break;
    }
    // One that goes on by itself here leaves what the server has of it to the owner.
    for (const { id } of here) {
      const one = sync.syncedAt(id);
      if (one && !isApart(one, server.joined.address)) there.delete(id);
    }
    return [...there.values()];
  }
  /**
   * The same for one project, which is listed, or left for one computer with nothing kept, or
   * neither. The list only says where to look: it can be older than what this computer did
   * meanwhile. So nothing changes here before the project itself was asked.
   */
  async function follow(
    server: Server,
    id: string,
    one: Listed | undefined,
    left: Home | undefined,
  ): Promise<Ended | undefined> {
    const { key } = server.joined.me;
    const had = sync.syncedAt(id);
    if (!had || had.mode === "first" || had.mode === "stopped") return undefined;
    // One that is on its way back may be there already, which `copying.ts` finds out.
    const isHere = had.mode === "here";
    if (had.ending || (isHere && had.back)) return undefined;
    // One that was moved here without telling the server has nothing to do with what is there.
    if (isHere && !had.home) return undefined;
    if (
      isHere ? had.home?.key === key && (one?.home ?? left)?.key === key : one && isSame(had, one)
    )
      return undefined;
    // The server knows this computer by the key that it had before it joined again.
    if (isHere && had.home?.key !== key) {
      if (!one && left && wasThis(server, id, left) !== false) return undefined;
      const mine = one?.home && (await renews(server, id));
      if (mine) return typeof mine === "object" ? mine : undefined;
      if (!isStill(had)) return undefined;
    }
    if (one && !isHere) return pull(id);
    const mode = left?.key === key ? "here" : "away";
    /** What still waits here can't get there any more, once its last try is over. */
    const leaves = () => {
      const waits = sync.held(id)?.adding.signature;
      if (waits && !out.has(waits)) drops(id, again, { isUnsure: true });
    };
    if (left && had.mode === mode && had.home?.key === left.key) {
      if (mode === "away") leaves();
      return undefined;
    }
    let there: Awaited<ReturnType<Server["stands"]>>;
    try {
      there = await server.stands(id);
    } catch (error) {
      return without(error);
    }
    // Something happened to it here since, and the next look sees what the server makes of that.
    if (!isStill(had)) return undefined;
    if (!isRefusal(there)) {
      const { home, whole } = there.at;
      if (!isHere) return pull(id);
      // Where another copy is on its way, that one says nothing before it's complete.
      if (whole && home?.key !== key) stops(id, elsewhere(had, home?.key));
      return undefined;
    }
    // The list is behind where it still has one that is gone.
    if (there.reason !== "gone" || one) return refused(there);
    if (!left) stops(id, { doubt: "behind" });
    else if (isHere) stops(id, elsewhere(had, left.key));
    else if (mode === "here" && !had.moving) stops(id, { doubt: "here" });
    else {
      leaves();
      sync.stands(id, { mode, home: left, moving: undefined });
      o.changed(id);
    }
    return undefined;
  }
  /** Another computer has it, or the one that this was before it joined again and that is still in. */
  const elsewhere = (had: Synced, key: string | undefined): Omit<Stopped, "at"> => ({
    doubt: key !== undefined && key === had.home?.key ? "former" : "taken",
    key,
  });
  const isSame = ({ at, of, home, copied }: Synced, one: Listed) =>
    !!copied && of.id === one.copy && home?.key === one.home?.key && isAt(at, one.at);

  return {
    through,
    /**
     * Sends what still waits for an answer, as after a start. It says why not only where that holds
     * for every project.
     */
    async resumes() {
      broke = false;
      for (const id of sync.waiting()) {
        const ended = await alone(() => inTurn(id, () => finishes(id)));
        if (ended?.is === "closed" && ended.all) return ended;
      }
      return undefined;
    },
    /** Whether something went wrong in Hub with one of the projects since the last `resumes`. */
    broke: () => broke,
    follows,
    pull,
    /** What copying and moving a project needs of this (copying.ts). */
    parts: {
      ...{ inTurn, signs, serverFor, without, refused, stops, sendsPictures, everything, takes },
      ...{
        elsewhere,
        named,
        server: o.server,
        deliver,
        drops,
        settles,
        ends,
        alone,
        renews,
        gives,
        tries,
      },
      answered: o.answered,
      fails: (id: string) => failing.has(id),
      /** Who ends a copy or a move that was asked for and has no answer. */
      ending(run: (id: string) => Promise<Ended>) {
        moves = run;
      },
    },
  };
}
export type SyncingDesk = ReturnType<typeof syncingDesk>;
