import { randomUUID } from "node:crypto";
import { format } from "../../packages/contracts/format";
import type { CopyOf, Reached, Written } from "../../packages/contracts/sync";
import { Conflict } from "../../packages/core";
import { arriving, Doubtful, type Got } from "../../packages/core/arriving";
import { clockOff } from "../../packages/core/computers";
import { PrefixTaken } from "../../packages/core/keys";
import { haveText, isAt, nothing } from "../../packages/core/synced";
import { Apart, type Closed, isApart, type Stopped } from "../../packages/core/syncing";
import type { Trusted } from "../../packages/core/trust";
import { chained, signedIt, signText } from "../../packages/platform/signing";
import type { Instead, Synced } from "../../packages/sqlite/synced";
import type { Refusing } from "./calls";
import { howFar } from "./howFar";
import type { Server } from "./server";
import {
  type News as Coming,
  type Ended,
  isRefusal,
  neverRead,
  noParts,
  type Parts,
  type SyncingDesk,
  type SyncingOptions,
} from "./syncing";

/*
 * Whole projects on their way (B106, PH-23, ADR 0099): the first copy to the server, a copy from
 * there, moving one to a computer and back, and what the owner decides about one that stopped.
 *
 * Each of these can be cut off anywhere. What was sent of a first copy counts for nothing until the
 * server has said that all of it is there, and it goes on from what the server has by then. While the
 * last word on a copy or a move is out, nothing changes in the project (`ending`), and it's asked for
 * again.
 */
/** Bytes of a part of a copy before it's packed, and how many texts are in one. */
const usual = { bytes: 3_000_000, texts: 4_000 };
/**
 * Which share of the time some of it takes, as measured with a project of 3,000 entries: signing what
 * goes, before any of it is sent, and getting all of it, before it's checked and written.
 */
const takesOf = { signing: 0.2, getting: 0.9 } as const;
/** What came of a project that was cut off is kept so long for the next try, in milliseconds. */
const partsKept = 10 * 60_000;
/** How much of a copy the server has. The signatures are those of its changes. */
type Sent = { copy: string; revision: number; said: number; signed: number };
/** What the owner is told when a step didn't work. */
export type Failed =
  | Closed
  | ("gone" | "moved" | "changed" | "busy" | "named" | "new" | "kept" | "removed")
  /** The server answered: it has nothing of it, or can't read it itself, or doesn't give it now. */
  | ("missing" | "damaged" | "later" | "room")
  /** What is here isn't the beginning of what the server has, so the owner says which one stays. */
  | "apart"
  /** Nothing of the two is the same. */
  | "strange"
  /** It syncs with another server than the one that this computer is in. */
  | "elsewhere";
export type Done =
  | { ok: true }
  | {
      ok: false;
      why: Failed;
      until?: number | undefined;
      /** The issue prefix that another project here has, where that is why. */
      prefix?: string | undefined;
      /** What didn't fit in what the server gave, where nothing of it was taken for that. */
      about?: Omit<Stopped, "at"> | undefined;
    };
const done: Done = { ok: true };
export const failed = (why: Failed, until?: number): Done => ({
  ...{ ok: false, why },
  ...(until === undefined ? {} : { until }),
});
/** The owner stopped a copy on its way. */
class Cancelled extends Error {}
const saved: Ended = { is: "saved" };
const closed = (why: Closed, until?: number): Ended => ({ is: "closed", why, until });
const toldOf = (ended: Ended): Done =>
  ended.is === "closed" ? failed(ended.said ?? ended.why, ended.until) : done;

export type CopyingOptions = Pick<
  SyncingOptions,
  "store" | "changed" | "failed" | "trusted" | "now" | "barred"
> & {
  desk: SyncingDesk;
  /** Whether a computer that is new here knows enough to begin (trust.ts). */
  canBegin(): boolean;
  /** Another size of the parts, for tests with projects that aren't as large as real ones. */
  part?: typeof usual | undefined;
  /** A backup, made and checked, before anything of the owner's is replaced. */
  backup(): Promise<void>;
  /** From which entry and message on a computer signed something that doesn't count (trust.ts). */
  strange(id: string): { revision: number; said: number } | undefined;
  /** The owner said that this version of a project is the one, with all that's in it (trust.ts). */
  decides(server: Server, id: string): Promise<void>;
};

export function copyingDesk(o: CopyingOptions) {
  const { store, desk } = o;
  const { sync } = store;
  const { part = usual } = o;
  const now = o.now ?? Date.now;
  const { inTurn, signs, serverFor, without, refused, stops, sendsPictures, everything, takes } =
    desk.parts;
  const { alone, drops, settles, ends } = desk.parts;
  /** What a first copy failed with, for the owner to see until they try again. */
  const failures = new Map<string, Failed>();
  /** The projects that the owner doesn't want to send after all, while the copy still goes. */
  const cancelled = new Set<string>();
  const far = howFar({ changed: o.changed, now });
  /** How much of each copy on its way the server has, as far as Hub knows since it started. */
  const sent = new Map<string, Sent>();
  /** What came of each project whose parts were cut off, until it's asked for again. */
  const partly = new Map<string, { address: string; parts: Parts; over: NodeJS.Timeout }>();
  /** The copy of each project of which the pictures were compared with the server's since Hub started. */
  const pictured = new Map<string, string>();

  /**
   * Makes a backup that has all of a project as it is here. Hub's window and agents go on meanwhile,
   * and what they write once it has begun isn't in it. Then another one is made. Says whether one has
   * it all, and nothing can come between that and what the caller does next, unless it waits.
   */
  async function backsUp(id: string): Promise<boolean> {
    const size = () => JSON.stringify(sync.sizeOf(id));
    for (let tries = 0; tries < 3; tries++) {
      const had = size();
      await o.backup();
      if (size() === had) return true;
    }
    return false;
  }
  /** Lets others have a turn, since a long history is made ready in one go. */
  const breath = () => new Promise<void>((next) => setImmediate(next));
  /** Puts everything of a project in the list of what goes, in parts, each with a signature. */
  async function lists(server: Server, id: string) {
    const left = sync.unlisted(id);
    let done = 0;
    for (let some = next(); some; some = next()) {
      done += some.bytes;
      far.at(id, (takesOf.signing * done) / Math.max(done, left));
      await breath();
      wanted(id);
    }
    function next() {
      return sync.extend(id, signs(server, id));
    }
  }
  function wanted(id: string) {
    if (cancelled.has(id)) throw new Cancelled();
  }
  const read = (id: string): Synced => {
    const one = sync.syncedAt(id);
    if (!one) throw Error("This project doesn't sync");
    return one;
  };
  /** Whether nothing happened to it since, such as while the server was asked. */
  const isAs = (id: string, had: Synced | undefined) =>
    JSON.stringify(sync.syncedAt(id)) === JSON.stringify(had);
  const isBack = { home: undefined, ending: undefined, back: undefined };
  const unlocks = (id: string) => sync.stands(id, { ending: undefined });
  /** With these the server doesn't say whether it did what was asked. */
  const isUnsure = ({ reason }: Refusing) => reason === "internal" || reason === "today";

  /** The texts from one on, as much as fits in a part. */
  function some(id: string, kind: "entry" | "message", from: number, to: number): string[] {
    const texts = sync.textsOf(id, kind, from, Math.min(to, from + part.texts));
    let bytes = 0;
    const fits = texts.findIndex((text) => {
      bytes += Buffer.byteLength(text) + 1;
      return bytes > part.bytes;
    });
    return fits < 0 ? texts : texts.slice(0, Math.max(1, fits));
  }
  const none = { revision: 0, said: 0, signed: 0 };
  /** How much of the list here a copy that isn't whole has there, or none where it's another one. */
  function begunAt(id: string, there: Refusing["at"]) {
    const chains = there && !there.whole ? sync.chainsAt(id)(there) : undefined;
    if (!there || !chains || !isAt({ ...there, ...chains }, there)) return none;
    return { revision: there.revision, said: there.said, signed: 0 };
  }
  /**
   * How much of a copy the server has by now, so that one that was cut off goes on from there. After
   * a start of Hub only the server knows, and it says so of one that takes no other's place.
   */
  async function sentOf(server: Server, id: string): Promise<Sent> {
    const { of, instead } = read(id);
    const had = sent.get(id);
    if (had?.copy === of.id) return had;
    const there = instead ? undefined : (await server.stands(id)).at;
    const one = { copy: of.id, ...begunAt(id, there) };
    sent.set(id, one);
    return one;
  }
  /**
   * Sends what is in the list and not on the server yet. `sent` says how far that is, and moves on
   * with each part, so whoever calls it again goes on from there.
   */
  async function sendsCopy(
    server: Server,
    id: string,
    sent: Sent,
    instead: Instead | undefined,
  ): Promise<Refusing | undefined> {
    const { at, of } = read(id);
    const { signing } = takesOf;
    const hears = () => far.at(id, signing + (1 - signing) * sync.shareOf(id, sent));
    hears();
    const sends = async (what: "entries" | "messages" | "written", from: number, all: string[]) => {
      wanted(id);
      const reply = await server.copies(id, { what, from: from + 1, texts: all, instead });
      if (isRefusal(reply)) return reply;
      // It goes on again, whatever was in its way before.
      desk.parts.answered();
      desk.parts.tries(id, true);
      return undefined;
    };
    while (sent.revision < at.revision) {
      const texts = some(id, "entry", sent.revision, at.revision);
      const no = await sends("entries", sent.revision, texts);
      if (no) return no;
      sent.revision += texts.length;
      hears();
    }
    while (sent.said < at.said) {
      const texts = some(id, "message", sent.said, at.said);
      const no = await sends("messages", sent.said, texts);
      if (no) return no;
      sent.said += texts.length;
      hears();
    }
    const ranges = sync.ranges(id, of);
    while (sent.signed < ranges.length) {
      const texts = ranges
        .slice(sent.signed, sent.signed + 1_000)
        .map((one) => JSON.stringify(one));
      const no = await sends("written", sent.signed, texts);
      if (no) return no;
      sent.signed += texts.length;
    }
    return undefined;
  }
  /** Says that the server has all of it now. Only once it agrees does the project sync. */
  async function finishesCopy(server: Server, id: string): Promise<Ended> {
    const { at: to, of } = read(id);
    const { me } = server.joined;
    const signature = signText(me, haveText(of, id, to));
    const former = sync.former(id);
    const reply = await server.copied(id, {
      ...{ copy: of.id, n: of.n, to, signature, format, former },
    });
    if (isRefusal(reply)) return refusedCopy(id, reply, isUnsure(reply));
    const copied = { of, to, key: me.key, signature };
    const over = { ending: undefined, home: undefined, instead: undefined };
    sync.stands(id, { mode: "on", copied, ...over });
    failures.delete(id);
    far.ends(id);
    sent.delete(id);
    o.changed(id);
    return saved;
  }
  /**
   * The server didn't take a part of a copy, or its end. Where that end may be there all the same,
   * nothing changes in the project before it was asked for again.
   */
  function refusedCopy(id: string, no: Refusing, mayBeThere = false): Ended {
    const why = refused(no);
    if (!mayBeThere) unlocks(id);
    // These go by, and then the copy goes on.
    if (why?.is === "closed" && why.why !== "full" && why.why !== "older") return why;
    if (["internal", "limited"].includes(no.reason)) return closed("offline");
    // What the server has of it isn't what was sent, so all of it goes there once more.
    sent.set(id, { copy: read(id).of.id, ...none });
    if (["order", "differs", "gone"].includes(no.reason)) return closed("offline");
    // Somebody went on with what this one was to take the place of, and the owner hasn't seen that.
    if (read(id).instead && ["moved", "there", "away"].includes(no.reason)) {
      stops(id, { doubt: "taken" });
      return closed("stopped");
    }
    if (!why) o.failed(Error(`The server refused a copy: ${no.reason} ${no.why ?? ""}`));
    // Anything else stays like that, so the project is on this computer alone, as before.
    sync.stands(id, { mode: "here", home: undefined, instead: undefined });
    far.ends(id);
    const isClosed = why?.is === "closed" ? why.why : "refused";
    failures.set(id, no.reason === "there" ? "moved" : isClosed === "full" ? "room" : isClosed);
    o.changed(id);
    return closed(why?.is === "closed" ? why.why : "refused");
  }
  /** The first copy, from its beginning to its end, or as far as it gets. In the turn of its project. */
  async function copies(id: string): Promise<Ended> {
    if (sync.syncedAt(id)?.mode !== "first") return saved;
    const server = await serverFor(id);
    if (!server) return closed("out");
    /** It may be there already, by what was sent before. */
    let mayBeThere = !!read(id).ending;
    try {
      // It got there, and another computer took it with nothing kept before this one heard of that.
      const took = mayBeThere && (await whoTook(server, id));
      if (took) return took;
      if (mayBeThere) {
        // The server says that again for the same signature.
        const ended = await finishesCopy(server, id);
        // As long as nobody knows, sending all of it again would only find that it's there.
        if (ended.is === "saved" || sync.syncedAt(id)?.ending) return ended;
        mayBeThere = false;
      }
      if (sync.syncedAt(id)?.mode !== "first") return saved;
      const { me } = server.joined;
      if (sync.ranges(id, read(id).of).some((one) => !one.of && one.key !== me.key)) {
        // This computer left the server and came back since, with another key.
        again(id, { instead: read(id).instead });
      }
      const { of, instead } = read(id);
      const sent = await sentOf(server, id);
      far.begins(id);
      /** Whether this goes on from what was sent before, which may be gone. */
      const isOld = sent.revision > 0;
      for (let tries = 0; ; ) {
        await lists(server, id);
        const { at } = read(id);
        const isSaid = sent.revision === at.revision && sent.said === at.said;
        const isAll = isSaid && sent.signed === sync.ranges(id, of).length;
        // What is written from here on waits until the copy is there.
        if (isAll) sync.stands(id, { ending: true });
        await lists(server, id);
        const no = await sendsCopy(server, id, sent, instead);
        // A part got there without an answer to it, or what was sent before isn't there any more.
        const isElsewhere =
          no?.reason === "order" || (isOld && /^(gone|there)$/.test(no?.reason ?? ""));
        if (no && isElsewhere && tries++ < 3) {
          Object.assign(sent, begunAt(id, no.at));
          unlocks(id);
          continue;
        }
        if (no) return refusedCopy(id, no);
        if (isAll) break;
      }
      if (read(id).of.id !== of.id) return closed("offline");
      wanted(id);
      return await finishesCopy(server, id);
    } catch (error) {
      if (error instanceof Cancelled) {
        unlocks(id);
        return { is: "again" };
      }
      const ended = without(error);
      // While the end of it may be there nobody changes anything, and it's asked for again.
      if (!mayBeThere && neverRead(error) && sync.syncedAt(id)?.ending) unlocks(id);
      return ended;
    }
  }

  /** Sends what changed while a project was on this computer alone, and gives it back to all. */
  async function returns(id: string): Promise<Ended> {
    const server = await serverFor(id);
    if (!server) return closed("out");
    const { me } = server.joined;
    /** It may be back already, by what was sent before. */
    let mayBeThere = !!read(id).ending;
    let isTaken = false;
    try {
      for (;;) {
        const { mode, ending } = read(id);
        if (mode !== "here") return saved;
        await lists(server, id);
        const reply = await server.stands(id);
        if (isRefusal(reply) && reply.reason !== "gone") return refusedMove(id, reply, mayBeThere);
        const took = isRefusal(reply) && (await whoTook(server, id));
        if (took) return took;
        if (isRefusal(reply) || !reply.at.whole) {
          // The server kept nothing of it, so all of it goes there again. What another computer began
          // to send and didn't finish is nothing either.
          again(id);
          return copies(id);
        }
        const { home } = reply.at;
        // This computer still has it to itself there, so that didn't get there.
        if (home?.key === me.key) mayBeThere = false;
        // It did, and another computer took it after that, without anything new in it.
        else if (mayBeThere && home && isSame(reply.at, id)) {
          sync.stands(id, { mode: "away", home, ending: undefined, back: undefined });
          o.changed(id);
          return saved;
        }
        const { at: there } = reply;
        const here = read(id).at;
        const chains = sync.chainsAt(id)(there);
        if (!chains) {
          // Others went on with it meanwhile. Whether that is on top of what is here comes out there.
          // Or this computer did, and an older backup was put back here since. Then it goes on after.
          const isMine = home?.key === me.key ? (true as const) : undefined;
          // The server said that it had more, and then gave nothing that goes on after what is here.
          if (isTaken) {
            unlocks(id);
            stops(id, { doubt: "unsound", revision: there.revision, said: there.said });
            return closed("stopped");
          }
          const isAlone = !read(id).home;
          sync.stands(id, { mode: "on", ...isBack, back: isMine, moving: isMine });
          const no = await desk.pull(id);
          const { why } = read(id);
          // The same as below, where the other one did more than this one.
          if (isAlone && why?.doubt === "changed")
            sync.stands(id, { why: { doubt: "taken", at: why.at } });
          if (no || !isMine) return no ?? saved;
          isTaken = true;
          continue;
        }
        if (!isAt({ ...there, ...chains }, there)) {
          unlocks(id);
          // The server doesn't know of one that went on by itself here, so others could do the same.
          stops(id, { doubt: read(id).home ? "changed" : "taken" });
          return closed("stopped");
        }
        if (reply.at.home && reply.at.home.key !== me.key) {
          const mine = await desk.parts.renews(server, id);
          if (typeof mine === "object") return mine;
          const former = desk.parts.elsewhere(read(id), reply.at.home.key);
          if (!mine && former.doubt === "former") {
            unlocks(id);
            stops(id, former);
            return closed("stopped");
          }
        }
        const later = ({ to: [revision, said] }: Written) =>
          revision > there.revision || said > there.said;
        const left = sync.ranges(id, read(id).of).filter(later);
        if (!isWhole(left, there, here)) {
          // Something that an agent in the cloud wrote isn't there any more, as after the server was
          // put back. It goes there only as a part of a whole copy, which is for the owner to say.
          unlocks(id);
          stops(id, { doubt: "behind" });
          return closed("stopped");
        }
        if (left.some(({ key }) => key !== me.key)) {
          // This computer left the server and came back since, with another key.
          sync.unlist(id, there);
          continue;
        }
        for (const one of left) {
          const no = await sendsPictures(
            server,
            id,
            sync.textsOf(id, "entry", one.from[0], one.to[0]),
          );
          if (no) return refusedMove(id, no);
          const reply = await server.adds(id, addingOf(id, one));
          if (isRefusal(reply)) return refusedMove(id, reply);
        }
        // Only the end of it has to be sent with the project locked.
        if (!ending) {
          sync.stands(id, { ending: true });
          continue;
        }
        const back = await server.moves(id, "back", here);
        if (isRefusal(back)) return refusedMove(id, back, isUnsure(back));
        sync.stands(id, { mode: "on", ...isBack });
        o.changed(id);
        return saved;
      }
    } catch (error) {
      const ended = without(error);
      if (!mayBeThere && neverRead(error) && sync.syncedAt(id)?.ending) unlocks(id);
      return ended;
    }

    function addingOf(id: string, one: Written) {
      const { of } = read(id);
      const reachedAt = ([revision, said]: Written["from"]): Reached => {
        const chains = sync.chainsAt(id)({ revision, said });
        if (!chains) throw Error("A part of the list is missing");
        return { revision, said, ...chains };
      };
      return {
        ...{ copy: of.id, from: reachedAt(one.from), to: reachedAt(one.to) },
        ...{ signature: one.signature, format: one.format },
        entries: sync.textsOf(id, "entry", one.from[0], one.to[0]),
        messages: sync.textsOf(id, "message", one.from[1], one.to[1]),
      };
    }
  }
  /**
   * Which other computer took a project from the server and left nothing there. It has it to itself,
   * so this one doesn't send its copy again. Nothing where nobody did.
   */
  async function whoTook(server: Server, id: string): Promise<Ended | undefined> {
    const now = await server.stands(id);
    if (!isRefusal(now) || now.reason !== "gone") return undefined;
    const news = await server.news({});
    if (isRefusal(news)) return refused(news) ?? closed("offline");
    const { of, home: had, ending } = read(id);
    const { home, copy } = news.left.find((one) => one.id === id) ?? {};
    // Another copy than this one was there before, or it was this computer that took it.
    if (!home || copy !== of.id || home.key === server.joined.me.key || home.key === had?.key)
      return undefined;
    if (ending) {
      sync.stands(id, { mode: "away", ...isBack, home, instead: undefined });
      failures.delete(id);
      o.changed(id);
      return saved;
    }
    stops(id, { doubt: "taken", key: home.key });
    return closed("stopped");
  }
  /** Whether the server has the same copy of a project, up to the same point. */
  const isSame = (there: Reached & { copy?: string }, id: string) => {
    const { of, at } = read(id);
    return there.copy === of.id && isAt(there, at);
  };
  /** The server didn't take a project back, or may have done it and couldn't say so. */
  function refusedMove(id: string, no: Refusing, mayBeThere = false): Ended {
    const why = refused(no);
    if (!mayBeThere) unlocks(id);
    if (why) return why;
    if (["internal", "limited", "moved"].includes(no.reason)) return closed("offline");
    // Another computer took it back, or sent it anew. Both are for the owner to settle.
    if (no.reason === "away" || no.reason === "anew") stops(id, { doubt: "taken" });
    else stops(id, { doubt: "refused", why: no.why });
    return closed("stopped");
  }
  /**
   * A change that has no answer from the server yet is written here, since this computer's version
   * counts from now on, whatever the server has. Nobody would find it anywhere else.
   */
  function keepsHere(id: string) {
    if (!sync.held(id)) return;
    try {
      settles(id);
    } catch (error) {
      o.failed(error);
      drops(id);
    }
  }
  /** Gets all of a project, from where it was cut off before. */
  async function getsAll(server: Server, id: string): Promise<Coming | Refusing> {
    const { address } = server.joined;
    const had = partly.get(id);
    clearTimeout(had?.over);
    partly.delete(id);
    const parts = had?.address === address ? had.parts : noParts();
    const keeps = () => {
      const over = setTimeout(() => {
        partly.delete(id);
        far.ends(id);
      }, partsKept).unref();
      partly.set(id, { address, parts, over });
      far.rests(id);
    };
    far.begins(id);
    try {
      const got = await everything(server, id, nothing, parts, (share) => {
        desk.parts.answered();
        far.at(id, takesOf.getting * share);
      });
      if ("ok" in got && ["internal", "limited"].includes(got.reason)) keeps();
      return got;
    } catch (error) {
      if (!(error instanceof Doubtful)) keeps();
      throw error;
    }
  }
  /** Why the server doesn't give a project that this computer wants. */
  function declined(no: Refusing): Done {
    if (no.reason === "older") return { ok: false, why: "stopped", about: { doubt: "newer" } };
    const why = refused(no);
    if (why) return toldOf(why);
    if (no.reason === "damaged") return failed("damaged");
    return failed(no.reason === "gone" ? "missing" : "later");
  }
  /** Another whole copy of what is here, with the next number. */
  function again(
    id: string,
    { n = 0, instead, address }: { n?: number; instead?: Instead; address?: string } = {},
  ) {
    const { of } = sync.syncedAt(id) ?? {};
    const to = address ?? read(id).of.address;
    fresh(id, { address: to, id: randomUUID(), n: Math.max(n, of?.n ?? 0) + 1 }, instead);
    o.changed(id);
  }
  /** A copy begins, of which nothing was sent before. */
  function fresh(id: string, of: CopyOf, instead?: Instead) {
    sync.begin(id, of, instead);
    far.ends(id);
    sent.set(id, { copy: of.id, ...none });
  }
  /** What is here takes the place of what the server has, for all of the owner's computers. */
  async function sendsInstead(server: Server, id: string): Promise<Done> {
    try {
      const there = await server.newer(id, nothing);
      let instead: { n: number; instead: Instead } | undefined;
      if (!isRefusal(there)) {
        const { of } = there.copy;
        const { revision, said } = there.at;
        // Whoever has it to itself hears that this one took its place.
        const by = there.home ? { home: there.home.key } : {};
        instead = { n: of.n, instead: { id: of.id, revision, said, ...by } };
      } else {
        const why = refused(there);
        if (why) return toldOf(why);
        // Any other answer says nothing of what is there, so nothing can take its place yet.
        if (there.reason !== "gone" && there.reason !== "damaged") return failed("offline");
        const { of, at } = sync.syncedAt(id) ?? { of: { id: randomUUID(), n: 0 }, at: nothing };
        const { revision, said } = at;
        // It can't be read any more, so nothing says how far it was.
        if (there.reason === "damaged")
          instead = { n: of.n, instead: { id: of.id, revision, said } };
      }
      keepsHere(id);
      // The owner chose what is here, with what a computer did after it was removed on another one.
      // This computer signs that itself, or it would stop everywhere once more.
      const no = o.strange(id);
      if (no) sync.unlist(id, { revision: no.revision - 1, said: no.said - 1 });
      again(id, { ...instead, address: server.joined.address });
      begins(id);
      return done;
    } catch (error) {
      return toldOf(without(error));
    }
  }
  /**
   * Who counts, once the owner wants what the server gives of a project. A server that was put back
   * doesn't go as far as a removed computer counts. What that one wrote is all here as well, so it
   * counts up to there, and nobody has made it up since. Never further, in entries or in messages.
   */
  function countingIn(id: string, { copy, at, entries, messages, written }: Got) {
    const same = sync.alike(id, entries, messages);
    const isHere = ([revision, said]: readonly [number, number]) =>
      revision <= same.revision && said <= same.said;
    const all = new Map(o.trusted());
    for (const [key, one] of all) {
      const until = one.until?.[id];
      if (!until || (until.revision <= at.revision && until.said <= at.said)) continue;
      const its = [
        ...written.filter((part) => part.key === key).map(({ to }) => to),
        ...(copy.key === key ? [[copy.to.revision, copy.to.said] as const] : []),
      ];
      const entries = until.revision <= at.revision ? until : at;
      const messages = until.said <= at.said ? until : at;
      const least = {
        ...{ revision: entries.revision, chain: entries.chain },
        ...{ said: messages.said, saidChain: messages.saidChain },
      };
      if (its.every(isHere)) all.set(key, { ...one, until: { ...one.until, [id]: least } });
    }
    return all;
  }
  /** Checks all that the server gave of a project, as on a computer that has nothing of it. */
  function checks(server: Server, id: string, got: Got, trusted: ReadonlyMap<string, Trusted>) {
    const { address } = server.joined;
    const latest = now() + clockOff;
    const judges = { chained, signed: signedIt, trusted, format, latest };
    const chainsAt = () => ({ chain: "", saidChain: "" });
    arriving({ id, address, had: undefined, from: nothing, chainsAt }, got, judges);
  }
  /**
   * What the server has takes the place of what is here. All of it was checked, and whatever isn't in
   * it is in a backup. The project goes back to where the two are the same, and if anything can't be
   * taken after all, it stays as it is here.
   */
  function replaces(
    server: Server,
    id: string,
    got: Coming,
    decided: number | undefined,
    trusted: ReadonlyMap<string, Trusted>,
    moving?: true,
  ): Done {
    const { at } = read(id);
    const same = sync.alike(id, got.entries, got.messages);
    // Where all of it was signed as one, none of the list stays, and all of it comes anew.
    const to = lastWithin(got.written, {
      revision: Math.min(same.revision, at.revision),
      said: Math.min(same.said, at.said),
    });
    if (!same.revision) return failed("strange");
    const waits = sync.held(id)?.adding.signature;
    sync.together(() => {
      if (!to) sync.unlist(id, nothing);
      sync.cut(id, to ?? same);
      const over = { why: undefined, was: undefined, copied: undefined, instead: undefined };
      sync.stands(id, { mode: "on", ...isBack, ...over, emptying: undefined, moving, decided });
      const [revision, said] = to ? [to.revision, to.said] : [0, 0];
      const rest = {
        ...got,
        entries: got.entries.slice(revision),
        messages: got.messages.slice(said),
        written: got.written.filter((one) => one.to[0] > revision || one.to[1] > said),
      };
      takes(server, id, rest, trusted);
    });
    const isIn = got.written.some(({ signature }) => signature === waits);
    if (waits) ends(waits, isIn ? saved : { is: "again" });
    return done;
  }

  /**
   * The owner wanted the server to keep nothing of a project that is here alone, and what came of
   * that isn't known yet. In the turn of its project.
   */
  async function empties(id: string): Promise<Ended> {
    const server = await serverFor(id);
    if (!server) return closed("out");
    // Whether it was moved here at all, only the server knows.
    const no = sync.syncedAt(id)?.mode === "on" ? await desk.pull(id) : undefined;
    if (no) return no;
    const { key } = server.joined.me;
    if (read(id).home && read(id).home?.key !== key) {
      const mine = await desk.parts.renews(server, id);
      if (typeof mine === "object") return mine;
    }
    sync.stands(id, { moving: undefined });
    const { mode, home, emptying } = read(id);
    if (!emptying) return saved;
    if (mode === "here" && home?.key === key) {
      try {
        const reply = await server.leaves(id);
        const why = isRefusal(reply) ? refused(reply) : undefined;
        if (why) return why;
        // Another answer than this says that it went on elsewhere, which a look finds out.
        if (isRefusal(reply) && isUnsure(reply)) return closed("offline");
      } catch (error) {
        return without(error);
      }
    }
    sync.stands(id, { emptying: undefined });
    o.changed(id);
    return saved;
  }

  desk.parts.ending(async (id) => {
    const one = sync.syncedAt(id);
    if (!one?.ending) return { is: "again" };
    const ended = one.mode === "first" ? await copies(id) : await returns(id);
    return ended.is === "closed" ? ended : { is: "again" };
  });

  /** Compares the pictures of a project with the server's, and sends and fetches what is missing. */
  async function pictures(id: string) {
    const server = await serverFor(id);
    const had = sync.syncedAt(id);
    if (!server || had?.mode !== "on") return;
    let some = false;
    // A history can be long, so Hub's window goes on between its parts. Once the project is on this
    // computer alone, nothing more of it goes.
    for (let from = 0; from < had.at.revision; from += 1_000) {
      if (sync.syncedAt(id)?.mode !== "on") return;
      const to = Math.min(from + 1_000, had.at.revision);
      const texts = sync.textsOf(id, "entry", from, to);
      if (await sendsPictures(server, id, texts)) return;
      for (const digest of desk.parts.named(texts)) {
        if (store.picture(digest)) continue;
        const bytes = await server.picture(id, digest);
        if (bytes) some = store.takePicture(digest, bytes) || some;
      }
      await breath();
    }
    // Nobody looked at the pictures of what came meanwhile.
    const one = sync.syncedAt(id);
    if (one?.mode === "on" && one.of.id === had.of.id && isAt(one.at, had.at))
      pictured.set(id, one.of.id);
    if (some) o.changed(id);
  }

  const copying = {
    /** Why the first copy of a project didn't work, until the owner tries once more. */
    failure: (id: string) => failures.get(id),
    /**
     * The owner said that this project syncs from now on. It gives nothing but that this began: the
     * first copy goes by itself (`goesOn`).
     */
    async start(id: string, of: Pick<CopyOf, "address">, instead = false): Promise<Done> {
      const had = sync.syncedAt(id);
      if (had && had.mode !== "here") return failed("busy");
      failures.delete(id);
      // The owner knows that the server has it, and this one is to take its place.
      if (instead)
        return inTurn(id, async () => {
          const server = await desk.parts.server();
          if (server?.joined.address !== of.address) return failed("out");
          return isAs(id, had) ? sendsInstead(server, id) : failed("busy");
        });
      // What the server still has of it is compared first, so nobody's work is written over.
      if (!had || had.of.address !== of.address) {
        fresh(id, { address: of.address, id: randomUUID(), n: (had?.of.n ?? 0) + 1 });
      } else sync.stands(id, { back: true, emptying: undefined });
      o.changed(id);
      begins(id);
      return done;
    },
    goesOn,
    /** How far it is on its way for the first time, in percent, or nothing where none is. */
    far: far.of,
    /**
     * The owner doesn't want a project to go to the server after all, while it's on its way there.
     * What the server has of a first copy goes too. It stays there of one that was to come back, and
     * so does what a copy was to take the place of.
     */
    async stops(id: string): Promise<Done> {
      cancelled.add(id);
      const { mode: was, instead: other } = sync.syncedAt(id) ?? {};
      const keeps = was !== "first" || !!other;
      const ended = await inTurn(id, async (): Promise<Done> => {
        cancelled.delete(id);
        const { mode, back, ending, instead, of } = read(id);
        if (mode === "here" && back) {
          if (ending) return toldOf(await returns(id));
          sync.stands(id, { back: undefined });
          o.changed(id);
        }
        if (mode !== "first") return done;
        const server = await serverFor(id);
        try {
          // Its end may be there already. Then it syncs, and is taken back from there below.
          if (server && ending) {
            // One that takes the place of another isn't brought to its end only to find that out.
            const there = instead && (await server.stands(id));
            const isThere = !there || (!isRefusal(there) && there.at.copy === of.id);
            const ended = isThere ? await finishesCopy(server, id) : undefined;
            if (ended?.is === "saved") return done;
          }
          if (sync.syncedAt(id)?.mode === "first") {
            const reply = await server?.stops(id);
            // The server has another one than this, which stays there.
            const isOther = reply && isRefusal(reply) && reply.reason === "there" && !!instead;
            if (reply && isRefusal(reply) && !isOther)
              return toldOf(refused(reply) ?? closed("offline"));
            sync.stands(id, { mode: "here", ...isBack, instead: undefined });
          }
          failures.delete(id);
          far.ends(id);
          sent.delete(id);
          o.changed(id);
          return done;
        } catch (error) {
          return toldOf(without(error));
        }
      }).finally(() => cancelled.delete(id));
      return ended.ok && sync.syncedAt(id)?.mode === "on" ? copying.away(id, keeps) : ended;
    },
    /**
     * The project is on this computer alone from now on. The server keeps what it has for the owner's
     * other computers to read, or nothing.
     */
    away: (id: string, keep: boolean): Promise<Done> =>
      inTurn(id, async () => {
        // Others can be writing all the while, and each time it's asked for once more.
        for (const until = now() + 30_000; now() < until; ) {
          const server = await serverFor(id);
          if (!server) return failed("out");
          const no = await desk.pull(id);
          if (no?.is === "closed") return failed(no.why, no.until);
          const had = sync.syncedAt(id);
          if (had?.mode === "on") {
            const waits = await desk.parts.deliver(id);
            if (waits.is === "closed") return toldOf(waits);
            const one = read(id);
            if (sync.held(id) || one.mode !== "on" || !isAt(one.at, had.at)) continue;
            // Nothing changes between this and what the server says to it.
            const at = had.at;
            const { key } = server.joined.me;
            const home = { key, name: server.joined.name, at: now() };
            // Whatever becomes of the answer, what the owner wanted isn't forgotten.
            const emptying = keep ? undefined : (true as const);
            sync.stands(id, { emptying, moving: true });
            let reply: Awaited<ReturnType<Server["moves"]>>;
            try {
              reply = await server.moves(id, "away", at);
            } catch (error) {
              return toldOf(without(error));
            }
            if (isRefusal(reply)) {
              if (!isUnsure(reply)) sync.stands(id, { emptying: undefined, moving: undefined });
              const why = refused(reply);
              if (why) return toldOf(why);
              if (reply.reason === "moved" || reply.reason === "away") continue;
              return failed("refused");
            }
            // A change that was made meanwhile is refused over there, or this is asked once more. One
            // that stopped meanwhile stays like that, for the owner to settle.
            const { mode, at: upTo } = read(id);
            if ((mode !== "on" && mode !== "here") || !isAt(upTo, at)) continue;
            sync.stands(id, { mode: "here", home, emptying, moving: undefined });
            o.changed(id);
          } else if (had?.mode !== "here") return failed(had?.mode === "away" ? "away" : "stopped");
          if (keep) {
            // They can have wanted nothing kept before, with an answer that got lost.
            sync.stands(id, { emptying: undefined });
            return done;
          }
          // It's here now. What the server still has goes with one of the next looks, if not now.
          if (!read(id).emptying) sync.stands(id, { emptying: true });
          const ended = await empties(id);
          return ended.is === "closed" ? failed("kept") : done;
        }
        return failed("moved");
      }),
    /** The computer that had a project to itself is lost, so the owner takes it back here. */
    takeBack: (id: string): Promise<Done> =>
      inTurn(id, async () => {
        const server = await serverFor(id);
        if (!server) return failed("out");
        const had = sync.syncedAt(id);
        if (had?.mode !== "away") return failed("moved");
        try {
          const reply = await server.moves(id, "take", had.at);
          if (isRefusal(reply)) {
            const why = refused(reply);
            if (why) return toldOf(why);
            if (reply.reason === "damaged") {
              stops(id, { doubt: "refused", why: reply.why });
              return failed("stopped");
            }
            if (reply.reason !== "gone") return failed("refused");
            // The server kept nothing of it, so what is here goes there anew.
            if (sync.syncedAt(id)?.mode !== "away") return failed("moved");
            // That was so for a change of this computer without an answer too.
            keepsHere(id);
            again(id);
            begins(id);
            // The others have to know up to where a key counts that this computer had before.
            await o.decides(server, id);
            return done;
          }
          const no = await desk.pull(id);
          return no ? toldOf(no) : done;
        } catch (error) {
          return toldOf(without(error));
        }
      }),
    /**
     * Gets a project that isn't on this computer, or is on it by itself. What was changed only here is
     * never replaced unless the owner said so (`instead`), and is in a backup then.
     */
    brings: (id: string, instead = false): Promise<Done> =>
      inTurn(id, async () => {
        const server = await desk.parts.server();
        if (!server) return failed("out");
        const { address } = server.joined;
        const had = sync.syncedAt(id);
        if (had && !isApart(had, address)) {
          if (had.of.address !== address) return failed("elsewhere");
          if (had.mode === "stopped") return failed("stopped");
          // It's here, and goes on with what others write.
          return had.mode === "on" || had.mode === "away" ? done : failed("busy");
        }
        if (!o.canBegin()) return failed("new");
        try {
          const got = await getsAll(server, id);
          if ("ok" in got) return declined(got);
          if (had) checks(server, id, got, countingIn(id, got));
          if (instead && !(await backsUp(id))) return failed("changed");
          // The owner can have begun to send the one that is here meanwhile.
          if (!isAs(id, had)) return failed("busy");
          const barred = o.barred?.();
          if (barred) return failed(barred);
          if (had) {
            const same = sync.alike(id, got.entries, got.messages);
            if (!same.isAll && !instead) return failed(same.revision ? "apart" : "strange");
            const decided = instead ? now() : undefined;
            const ended = replaces(server, id, got, decided, countingIn(id, got));
            if (!ended.ok) return ended;
            failures.delete(id);
            await o.decides(server, id);
            return ended;
          }
          try {
            takes(server, id, got);
          } catch (error) {
            if (!instead || !(error instanceof Apart) || !error.same.revision) throw error;
            // Back to where the two are the same. If the rest can't come after all, nothing changed.
            sync.together(() => {
              sync.cut(id, error.same);
              takes(server, id, got);
            });
          }
          return done;
        } catch (error) {
          if (error instanceof Doubtful) {
            o.failed(error);
            return { ...failed("stopped"), about: { doubt: error.doubt, ...error.about } };
          }
          if (error instanceof Apart) return failed(error.same.revision ? "apart" : "strange");
          if (error instanceof Conflict) return failed("strange");
          if (error instanceof PrefixTaken)
            return { ok: false, why: "named", prefix: error.prefix };
          return toldOf(without(error));
        } finally {
          if (!partly.has(id)) far.ends(id);
        }
      }),

    /** What the owner decided about a project that stopped. */
    settles: {
      /** Look once more, for what was wrong may be over. */
      again: (id: string): Promise<Done> =>
        inTurn(id, async () => {
          const had = sync.syncedAt(id);
          if (had?.mode !== "stopped") return done;
          sync.stands(id, { mode: had.was ?? "on", why: undefined, was: undefined });
          const no = had.was === "on" || had.was === "away" ? await desk.pull(id) : undefined;
          o.changed(id);
          return no ? toldOf(no) : done;
        }),
      /**
       * What the server has takes the place of what is here. All of it is checked first, as on a
       * computer that has nothing, and a backup is made.
       */
      theirs: (id: string): Promise<Done> =>
        inTurn(id, async () => {
          const server = await serverFor(id);
          if (!server) return failed("out");
          try {
            // One that is on this computer alone stays that, also after it joined again.
            const { home } = read(id);
            if (home && home.key !== server.joined.me.key) {
              const mine = await desk.parts.renews(server, id);
              if (typeof mine === "object") return toldOf(mine);
            }
            const got = await everything(server, id, nothing);
            if ("ok" in got) return declined(got);
            checks(server, id, got, countingIn(id, got));
            if (!(await backsUp(id))) return failed("changed");
            const barred = o.barred?.();
            if (barred) return failed(barred);
            const { why, home: had } = read(id);
            const isHere = why?.doubt === "here";
            // Else nobody here knows that it was moved to this computer, and the owner is asked.
            const moving = isHere || had ? (true as const) : undefined;
            const ended = replaces(server, id, got, now(), countingIn(id, got), moving);
            if (ended.ok) await o.decides(server, id);
            if (ended.ok && read(id).mode === "stopped") return failed("stopped");
            // The owner was asked since it was to sync here, so it does that again.
            if (ended.ok && isHere && read(id).mode === "here") {
              sync.stands(id, { back: true });
              begins(id);
            }
            return ended;
          } catch (error) {
            if (error instanceof Doubtful) {
              const why: Omit<Stopped, "at"> = { doubt: error.doubt, ...error.about };
              stops(id, why);
              return failed("stopped");
            }
            if (error instanceof PrefixTaken)
              return { ok: false, why: "named", prefix: error.prefix };
            return toldOf(without(error));
          }
        }),
      /** What is here goes on by itself, and the server isn't asked about it any more. */
      alone: (id: string): Promise<Done> =>
        inTurn(id, async () => {
          keepsHere(id);
          const over = { why: undefined, was: undefined, emptying: undefined, instead: undefined };
          sync.stands(id, { mode: "here", ...isBack, ...over, moving: undefined });
          failures.delete(id);
          o.changed(id);
          return done;
        }),
      /** What is here takes the place of what the server has, for all of the owner's computers. */
      anew: (id: string): Promise<Done> =>
        inTurn(id, async () => {
          const server = await serverFor(id);
          return server ? sendsInstead(server, id) : failed("out");
        }),
    },

    /** What is still to be done of all that began: copies, moves back and pictures. */
    async looks() {
      for (const { id } of sync.synced())
        await alone(async () => {
          const { mode, ending, back, emptying, moving, of } = sync.syncedAt(id) ?? {};
          const isMoved = mode === "here" || mode === "on";
          if ((emptying || moving) && isMoved) await inTurn(id, () => empties(id));
          else if (mode === "first" || (mode === "here" && (ending || back))) await goesOn(id);
          else if (mode === "on" && pictured.get(id) !== of?.id) await pictures(id).catch(without);
        });
    },
    /** Something new came of a project, which can have pictures that aren't here. */
    came: (id: string) => void pictured.delete(id),
  };
  return copying;

  /** It goes on by itself, and nobody waits for that. */
  function begins(id: string) {
    goesOn(id).catch(o.failed);
  }
  function goesOn(id: string): Promise<Ended> {
    const isOnItsWay = () => {
      const { mode, back, ending } = sync.syncedAt(id) ?? {};
      return mode === "first" || (mode === "here" && (!!back || !!ending));
    };
    return inTurn(id, async () => {
      // The owner can have stopped it before its turn came.
      if (!isOnItsWay()) return saved;
      const ended = await (sync.syncedAt(id)?.mode === "first" ? copies(id) : returns(id));
      desk.parts.tries(id, !isOnItsWay());
      return ended;
    });
  }
}
export type CopyingDesk = ReturnType<typeof copyingDesk>;
/**
 * Whether these ranges go from what is there up to all that is here. Where they don't, something in
 * between was signed by nobody, so none of the owner's computers can add it there.
 */
function isWhole(left: readonly Written[], there: Reached, here: Reached): boolean {
  let [revision, said] = [there.revision, there.said];
  for (const { from, to } of left) {
    if (from[0] > revision || from[1] > said) return false;
    [revision, said] = to;
  }
  return revision >= here.revision && said >= here.said;
}
/**
 * The last point where a change of a computer ends and up to which two copies are the same. What was
 * signed as one is never taken apart.
 */
function lastWithin(written: readonly Written[], same: { revision: number; said: number }) {
  const last = written
    .filter(({ to: [revision, said] }) => revision <= same.revision && said <= same.said)
    .at(-1);
  return last && last.to[0] > 0 ? { revision: last.to[0], said: last.to[1] } : undefined;
}
