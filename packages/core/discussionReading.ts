import type { Project } from "../contracts";
import type { DiscussionEntry, Voice } from "../contracts/discussions";
import { ownEntries } from "./assignments";
import {
  type Dealt,
  deliveries,
  inOrder,
  type Notice,
  namesIn,
  notices,
  type Receipt,
  readerKey,
  unread,
  type Watch,
} from "./discussionInbox";
import {
  type Discussion,
  entryShown,
  onceShown,
  readDiscussion,
  type Seat,
  seenFrom,
} from "./discussions";
import {
  alsoText,
  changePage,
  type FeedCount,
  feedText,
  leftOpen,
  noticeRow,
  type Place,
  type ReaderView,
  type Thread,
  talkOn,
} from "./discussionTools";
import { issueNews } from "./issueNews";
import { spotOf, standsOn } from "./issueTalk";
import { itemKeys } from "./keys";
import { workspace } from "./work";

/**
 * Discussions as one agent has them in one project: the project's own, and those
 * that others share with it (PH-14, PH-15). Everything an agent is given comes
 * through here, so nothing outside its seat is searched, counted or listed.
 */

type Given = { discussion: string; entry: string; revision: number };
type Kept = Dealt & { id: string };
/** What keeps discussions, and what is kept beside them for whoever reads. */
export interface DiscussionShelf {
  /** A project's discussions, or one of them, each as its entries in order (PH-12). */
  discussions?(projectId: string, only?: string): DiscussionEntry[][];
  /** Other projects' that were ever shared with it, each with its own project (PH-14). */
  shared?(projectId: string, only?: string): { home: string; entries: DiscussionEntry[] }[];
  /** The ID of the last entry in them, or of `others` when later. Null before the first (PH-13). */
  lastDiscussed?(projectId: string, others?: readonly string[]): string | null;
  /** The discussion that an entry is in, in any project (PH-14). */
  discussionWith?(entry: string): string | null;
  /** The next entries stored after one of them, or undefined when there is no such entry. */
  discussedSince?(
    projectId: string,
    after: string | null,
    limit: number,
    only?: string,
  ): { discussion: string; entry: DiscussionEntry }[] | undefined;
  /** What Hub gave out of a project's own, and to whom (PH-15). */
  receipts?(projectId: string, only?: string): Receipt[];
  receive?(projectId: string, reader: string, given: Given[]): void;
  /**
   * What sessions of agents were given of a project's own, and when this one was, or null when that
   * was only others (B150).
   */
  heard?(
    projectId: string,
    session: string,
  ): { entry: string; revision: number | null; at: string | null }[];
  /** What a reader follows and mutes, and how to change it. */
  watches?(projectId: string, reader: string): Watch[];
  watch?(projectId: string, reader: string, discussion: string, how: Watch["how"] | null): void;
  alertAcknowledgements?(projectId: string): Kept[];
  /** Who has dealt with what in one discussion, from any project (PH-14). */
  dealtIn?(discussion: string): (Kept & { projectId: string })[];
  /** Moves with anything that changed in the discussions of these projects (B141). */
  talked?(projects: Iterable<string>): string;
}

/** The discussions a seat can read, or `only` one of them. The owner's name is null. */
export function readable(
  db: DiscussionShelf,
  projectId: string,
  name: string | null,
  only?: string,
): Thread[] {
  const from = (seat: Seat, home: string, entries: DiscussionEntry[]) => {
    const d = seenFrom(readDiscussion(entries), seat);
    return d ? [{ home, entries, d, project: seat.project }] : [];
  };
  return [
    ...(db.discussions?.(projectId, only) ?? []).flatMap((entries) =>
      from({ project: null, name }, projectId, entries),
    ),
    ...(db.shared?.(projectId, only) ?? []).flatMap(({ home, entries }) =>
      from({ project: projectId, name }, home, entries),
    ),
  ];
}
/** The same without those of other projects, so that nothing wrong with one of them is in the way. */
export const ownOnly = (db: DiscussionShelf): DiscussionShelf => ({
  discussions: (projectId, only) => db.discussions?.(projectId, only) ?? [],
});
/** What was dealt with in discussions, with the other project of whoever did it there. */
export function dealtWith(
  db: DiscussionShelf,
  projectId: string,
  threads: readonly { home: string; d: Discussion }[],
): Kept[] {
  const own = new Set(
    threads.filter((t) => t.home === projectId && !t.d.shares.length).map((t) => t.d.id),
  );
  return [
    ...(db.alertAcknowledgements?.(projectId) ?? []).filter((k) => own.has(k.id)),
    ...threads
      .filter((t) => !own.has(t.d.id))
      .flatMap((t) =>
        (db.dealtIn?.(t.d.id) ?? []).map(({ projectId: from, ...k }) =>
          from === t.home ? k : { ...k, project: from },
        ),
      ),
  ];
}

/**
 * An agent as a reader of discussions: its name, the grant it reads with, and the session it is as
 * its claims have it.
 */
export type Agent = { kind: "Agent"; name: string; grant: string; client: string };
const clientOf = ({ grant, session }: { grant: string; session?: string | undefined }) =>
  session ? `${grant}/${session}` : grant;
/**
 * How one session is kept beside its name, since what one was given another one of that name may
 * never have seen (B150).
 */
export const sessionKey = ({ client }: Pick<Agent, "client">) => `session:${client}`;
/** Keeps that Hub gave these to a reader. A read answers also when that fails (PH-15). */
export function handOver(
  db: DiscussionShelf,
  t: Pick<Thread, "home" | "project">,
  reader: Agent,
  rows: (Given & { by: Voice })[],
) {
  // Kept with the discussion's own project, where a guest is named with its project.
  const key = readerKey({ ...reader, project: t.project });
  const keep = (as: string, some: typeof rows) => {
    const given = some.map(({ discussion, entry, revision }) => ({ discussion, entry, revision }));
    if (given.length) db.receive?.(t.home, as, given);
  };
  const wrote = (v: Voice) => v.kind === "Agent" && clientOf(v) === reader.client;
  try {
    // The session first: without it, its name would stand for each session.
    if (!t.project)
      keep(
        sessionKey(reader),
        rows.filter((r) => !wrote(r.by)),
      );
    keep(
      key,
      rows.filter((r) => readerKey(r.by) !== key),
    );
  } catch {
    // It counts as not given out, and comes again.
  }
}
/** The topics that show on the issue of some work. A guest's stand on none (B150). */
export function onIssueOf(p: Project, threads: readonly Thread[], id: string) {
  const at = standsOn(p, id)?.id;
  return threads.filter((t) => !t.project && !!at && spotOf(p, t.d)?.item.id === at);
}
/**
 * The questions on an issue that nobody answered, for whoever finishes it or closes it. A step has
 * none of its own, so closing one says nothing (B150).
 */
export const openQuestionsOn = (
  p: Project,
  threads: readonly Thread[],
  id: string,
  reader: Agent,
  place: Place,
) => (standsOn(p, id)?.id === id ? leftOpen(p, onIssueOf(p, threads, id), reader, place) : {});
/** So many rows about one issue at a time, in the feed and in the reply to a write (B150). */
const issueRows = 3;
/** So many messages at the most are in one of them, and so long is it, and all of `said`, as text. */
const [inRow, rowSize, saidSize] = [8, 2000, 4000];
/** Since when a session has had some work the last time that it did. */
function heldSince(p: Project, id: string, client: string) {
  let since: string | undefined;
  for (const { at, work } of [...ownEntries(p, id)].reverse()) {
    const its = work.item.lease?.client === client;
    if (since && !its) break;
    if (its) since = at;
  }
  return since;
}
const inTime = (a: Notice | undefined, b: Notice | undefined) =>
  (a?.at ?? "").localeCompare(b?.at ?? "") || (a?.event ?? "").localeCompare(b?.event ?? "");
/**
 * A project's discussions as one reader has them, with what is kept beside them (PH-15). With `own`
 * only those that are its own, and nothing is read of another project.
 */
export function talk(
  db: DiscussionShelf,
  p: Project,
  reader: Agent,
  reach: (name: string, projectId: string) => boolean,
  place: Place,
  o: { own?: boolean } = {},
) {
  const from = o.own ? ownOnly(db) : db;
  const threads = new Map(readable(from, p.id, reader.name).map((t) => [t.d.id, t]));
  const all = [...threads.values()];
  const items = [...workspace(p).items.values()];
  const own = all.filter((t) => !t.project);
  const names = [
    ...namesIn(
      own.map((t) => t.d),
      items,
    ),
  ];
  const homeKey = readerKey(reader);
  const guestKey = readerKey({ ...reader, project: p.id });
  const dealt = dealtWith(db, p.id, all);
  const ownReceipts = db.receipts?.(p.id) ?? [];
  const guestReceipts = all.flatMap((t) =>
    t.project ? (db.receipts?.(t.home, t.d.id) ?? []) : [],
  );
  const receipts = [...ownReceipts, ...guestReceipts];
  const homes = new Set(all.flatMap((t) => (t.project ? [t.home] : [])));
  const watches = [
    ...(db.watches?.(p.id, homeKey) ?? []),
    ...[...homes].flatMap((home) => db.watches?.(home, guestKey) ?? []),
  ].filter((w) => threads.has(w.discussion));
  // In a shared discussion the plain name is its own project's agent, not this one.
  const mine = new Map(
    [
      ...ownReceipts.filter((r) => r.reader === homeKey),
      ...guestReceipts.filter((r) => r.reader === guestKey),
    ].map((r) => [r.entry, r]),
  );
  const given = new Set(mine.keys());
  const as = (t: Thread) => ({ ...reader, project: t.project });
  // The names used in a shared discussion count there too.
  const namesFor = (t: Thread) => (t.project ? [...names, ...namesIn([t.d])] : names);
  const view: ReaderView = {
    unread: (d) => unread(d, { ...reader, project: d.guest?.project ?? null }, given),
    watch: (id) => watches.find((w) => w.discussion === id)?.how ?? null,
    delivery: (d, m) => {
      const t = threads.get(d.id);
      if (!t) return [];
      const kept = { receipts, dealt: dealt.filter((k) => k.id === d.id) };
      const has = (name: string, project: string | null) => reach(name, project ?? t.home);
      return deliveries(d, m, namesFor(t), kept, has, spot(d));
    },
  };
  const spot = (d: Discussion) => spotOf(p, d);
  const kept = { receipts, dealt, watches };
  /** Its place in the discussion, since two can be written at the same moment. */
  const order = ({ kind, message, resolution: r }: Notice) =>
    message?.revision ?? (kind === "reopened" ? r?.ended?.revision : r?.revision) ?? 0;
  /** What is for the reader. */
  const found = () =>
    [
      ...notices(
        own.map((t) => t.d),
        reader,
        names,
        { ...kept, spot },
      ),
      ...all.filter((t) => t.project).flatMap((t) => notices([t.d], as(t), namesFor(t), kept)),
    ].sort(inOrder);
  /** Why something is asked again, which says a question of its own (B150). */
  const askedAgain = ({ kind, resolution, discussion: d }: Notice) => {
    const last = resolution ?? d.resolutions.at(-1);
    const asks = kind === "reopened" || kind === "question" || kind === "decision";
    return asks && last?.ended?.how === "reopened" ? last.ended : undefined;
  };
  /** What a row is about. An invitation is an entry too. */
  const entryOf = ({ kind, message, resolution, event }: Notice) =>
    message?.id ?? resolution?.id ?? (kind === "shared" ? event.split("@")[1] : undefined);
  type Had = (entry: string) => { at: string; revision: number } | undefined;
  const byName: Had = (entry) => mine.get(entry);
  /** Whether the reader was told that it is asked again. */
  const toldAgain = (n: Notice, had: Had) => {
    const again = askedAgain(n);
    const first = had(entryOf(n) ?? "");
    return !!again && (!!had(again.id) || (!!first && first.revision >= again.revision));
  };
  /** Not given to the reader yet, or asked again since. */
  const isNew = (n: Notice) =>
    !mine.has(entryOf(n) ?? "") || (!!askedAgain(n) && !toldAgain(n, byName));
  /** A row about something, with others of the same discussion in it, and what it hands over. */
  const written = (
    first: Notice,
    o: { had: Had; also?: readonly Notice[]; feed?: FeedCount | undefined },
  ) => {
    const { discussion: d, message: m } = first;
    const t = threads.get(d.id);
    if (!t) return undefined;
    const { also = [], had, feed } = o;
    // A question whose opening is not shared has no entry to give.
    const entry = entryOf(first);
    const on = m && !first.mine && first.to ? readerKey(first.to) : null;
    const delivery = on
      ? view.delivery(d, m as NonNullable<typeof m>).find((x) => readerKey(x.to) === on)
      : undefined;
    const row = noticeRow(p, first, t, reader, place, {
      delivery: delivery?.state,
      given: entry ? had(entry) : undefined,
      toldAgain: toldAgain(first, had),
      ...(feed ? { feed } : {}),
      also,
    });
    const again = "reopened" in row ? askedAgain(first) : undefined;
    // A row that says no more than when it was given hands over nothing to this session.
    const silent = !!feed && !!entry && !!had(entry);
    const given = [
      ...(entry && !silent ? [{ entry, by: first.by }] : []),
      ...(again ? [{ entry: again.id, by: again.by }] : []),
      ...also.flatMap(({ message, by }) => (message ? [{ entry: message.id, by }] : [])),
    ].map((one) => ({ ...one, discussion: d.id, revision: d.revision }));
    return { t, row, given };
  };
  type Written = NonNullable<ReturnType<typeof written>>;
  /** Hands over what is in some rows, in one write for each project's discussions. */
  const give = (all: readonly Written[]) => {
    const out = new Map<string, { t: Thread; given: Written["given"] }>();
    for (const { t, given } of all) {
      const to = out.get(t.home) ?? { t, given: [] };
      to.given.push(...given);
      out.set(t.home, to);
    }
    for (const { t, given } of out.values()) handOver(db, t, reader, given);
    return all.map(({ row }) => row);
  };
  /**
   * One row with as much of what is new in a discussion on an issue as fits, in the order in which
   * it was written, and with how much that leaves. When not all fits, the owner's words go first,
   * then how it ended or began again and what waits for the reader (B150).
   */
  const inOne = (
    fresh: readonly Notice[],
    had: Had,
    most: number,
    left: (n: Notice[]) => number,
  ) => {
    const turn = (n: Notice) => (n.kind === "outcome" || n.kind === "reopened" ? 0 : 1);
    const weighs = (n: Notice) =>
      n.by.kind === "Owner" ? 0 : !turn(n) || n.state === "waiting" ? 1 : 2;
    const byWeight = [...fresh].sort((a, b) => weighs(a) - weighs(b) || order(a) - order(b));
    for (let n = Math.min(fresh.length, inRow); n > 0; n--) {
      const some = byWeight.slice(0, n).sort((a, b) => turn(a) - turn(b) || order(a) - order(b));
      const [first, ...also] = some;
      const feed = { count: fresh.length, unread: left(some) };
      const one = first && written(first, { had, also, feed });
      if (one && (n === 1 || JSON.stringify(one.row).length <= most)) return one;
    }
    return undefined;
  };
  const reading = {
    threads: all,
    view,
    thread: (id: string) => threads.get(id),
    notices: found,
    /** A row for each of these, as the queue has them. It hands over what they are about. */
    rows: (list: readonly Notice[]) => give(list.flatMap((n) => written(n, { had: byName }) ?? [])),
    /**
     * Rows for the feed. One stands for all there is in a discussion, and says how much that is.
     * About an issue it has all that is new, as far as that fits (B150).
     */
    feedRows: (list: readonly FeedRow[]) =>
      give(
        list.flatMap(({ first, fresh, counts }) => {
          if (!fresh.length) return written(first, { had: byName, feed: counts }) ?? [];
          const whole = ({ message }: Notice) => !!message && message.body.length <= alsoText;
          const one = inOne(
            ...([fresh, byName, rowSize] as const),
            (some) => counts.unread - some.filter(whole).length,
          );
          if (one && "count" in one.row) one.row.count = counts.count;
          return one ?? [];
        }),
      ),
    /** Of each discussion what comes first for the reader, with how much there is in it (B148). */
    feed(list: readonly Notice[]): FeedRow[] {
      const all = new Map<string, Notice[]>();
      for (const n of list) all.set(n.discussion.id, [...(all.get(n.discussion.id) ?? []), n]);
      return [...all.values()]
        .flatMap((some): FeedRow[] => {
          some.sort((a, b) => order(a) - order(b));
          const { discussion } = some[0] as Notice;
          const unread = view.unread(discussion);
          const fresh = some.filter(isNew);
          // On an issue all that is new is in the row, whatever waits there as well (B150).
          if (spot(discussion) && fresh.length) {
            const first = [...fresh].sort(inOrder)[0] as Notice;
            return [{ first, fresh, counts: { count: some.length, unread } }];
          }
          // What waits for the reader comes one by one, what it hasn't had first. Then how the
          // discussion ended or began again, and whatever is new beside what it was given and
          // still waits for it. Then a question nobody answered. Of other news the last will do.
          const waits = some.filter((n) => n.state === "waiting" && n.mine);
          const news = some.filter((n) => n.state === "info");
          const turns = news.filter((n) => n.kind === "outcome" || n.kind === "reopened");
          const first =
            waits.find(isNew) ??
            turns.filter(isNew).at(-1) ??
            (waits.length ? news.slice(-1).find(isNew) : undefined) ??
            waits[0] ??
            some.find((n) => n.state === "waiting") ??
            news.at(-1);
          if (!first) return [];
          const { message } = first;
          // The one in the row itself isn't left to read, unless the row has only its start.
          const here = message && isNew(first) && message.body.length <= feedText ? 1 : 0;
          return [{ first, fresh: [], counts: { count: some.length, unread: unread - here } }];
        })
        .sort((a, b) => inOrder(a.first, b.first));
    },
    /**
     * The same with no more than a few rows about one issue: what the reader hasn't had comes
     * first, so the next read gives what this one left out, and `more` counts that (B150).
     */
    fewOnIssue(rows: FeedRow[]) {
      const by = new Map<string, FeedRow[]>();
      for (const row of rows) {
        const id = spot(row.first.discussion)?.item.id;
        if (id) by.set(id, [...(by.get(id) ?? []), row]);
      }
      const left = new Set<FeedRow>();
      const rank = (row: FeedRow) => (row.fresh.length ? 0 : 2) + (row.first.mine ? 0 : 1);
      const more = [...by].flatMap(([id, all]) => {
        const over = all.sort((a, b) => rank(a) - rank(b)).slice(issueRows);
        for (const row of over) left.add(row);
        return over.length ? [{ id, key: itemKeys(p).get(id) ?? id, count: over.length }] : [];
      });
      return {
        rows: rows.filter((row) => !left.has(row)),
        ...(more.length ? { moreOnIssue: more } : {}),
      };
    },
    /** So many of them, first those with something the reader hasn't had, in the order they are in. */
    page(rows: readonly FeedRow[], most: number) {
      const some = new Set(
        [
          ...rows.filter((row) => isNew(row.first)),
          ...rows.filter((row) => !isNew(row.first)),
        ].slice(0, most),
      );
      return rows.filter((row) => some.has(row));
    },
    /**
     * What a session hasn't heard yet of what is written on the issue that it reports on, so that
     * it hears it without looking for it (B150). What doesn't fit comes with its next report.
     */
    said(id: string) {
      const here = onIssueOf(p, own, id);
      const at = here[0] && spot(here[0].d);
      if (!at) return {};
      const heard = new Map((db.heard?.(p.id, sessionKey(reader)) ?? []).map((r) => [r.entry, r]));
      // One that no session is kept for was given out long ago, and then its name will do.
      const had: Had = (entry) => {
        const one = heard.get(entry);
        if (!one) return mine.get(entry);
        return one.at === null || one.revision === null
          ? undefined
          : { at: one.at, revision: one.revision };
      };
      const isMe = (to: Discussion["to"]) => !!to && readerKey(to) === homeKey;
      const me = {
        ...{ had, isMe, holds: isMe(at.holder) },
        since: heldSince(p, id, reader.client) ?? at.since,
        wrote: (v: Voice) => v.kind === "Agent" && clientOf(v) === reader.client,
        known: (entry: string) => mine.has(entry),
      };
      const topics = here
        .map(({ d }) => {
          const raw = notices([d], reader, names, { receipts: [], dealt: [], watches, spot });
          const muted = view.watch(d.id) === "mute";
          const forMe = raw.filter((n) => n.mine);
          return issueNews(d, at, forMe, { ...me, muted }).sort((a, b) => order(a) - order(b));
        })
        .filter((fresh) => fresh.length > 0);
      const rank = (fresh: Notice[]) =>
        fresh.some((n) => n.by.kind === "Owner")
          ? 0
          : fresh.some((n) => n.state === "waiting")
            ? 1
            : 2;
      topics.sort((a, b) => rank(a) - rank(b) || inTime(a[0], b[0]));
      const rows: Written[] = [];
      let room = saidSize;
      for (const fresh of topics.slice(0, issueRows)) {
        const one = inOne(
          fresh,
          had,
          Math.min(rowSize, room),
          (some) => fresh.length - some.length,
        );
        const size = one ? JSON.stringify(one.row).length + 1 : 0;
        if (!one || size > room) break;
        room -= size;
        rows.push(one);
      }
      if (!rows.length) return {};
      const left = topics.length - rows.length;
      return { said: give(rows), ...(left ? { moreSaid: left } : {}) };
    },
    /** What `inspect` says of the talk on an issue, or nothing where there is none (B150). */
    talk(id: string) {
      const here = onIssueOf(p, own, id);
      if (!here.length) return {};
      const { talk, shown } = talkOn(p, here, reader, place);
      const given = shown.map(({ t, m }) => ({
        ...{ discussion: t.d.id, entry: m.id, revision: t.d.revision },
        by: m.by,
      }));
      const [first] = here;
      if (first) handOver(db, first, reader, given);
      return { talk };
    },
  };
  return reading;
}
/**
 * A row of the feed: what comes first in a discussion for the reader, and how much there is. On an
 * issue `fresh` has all that the reader wasn't given yet.
 */
type FeedRow = { first: Notice; fresh: Notice[]; counts: FeedCount };
/**
 * Where a reader is in the discussions it can read: the last entry of them that it
 * can read. It gives away nothing written elsewhere (PH-14).
 */
export function cursorOf(db: DiscussionShelf, projectId: string, name: string) {
  const last = readable({ shared: db.shared?.bind(db) }, projectId, name).flatMap(
    ({ d, entries }) => entries.filter((e) => entryShown(d, e)).at(-1)?.id ?? [],
  );
  return db.lastDiscussed?.(projectId, last) ?? "start";
}
/** Whether a place is one that this reader was given. Any other is as good as unknown. */
function knownPlace(db: DiscussionShelf, projectId: string, name: string, entry: string) {
  const only = db.discussionWith?.(entry);
  if (!only) return false;
  const holds = (entries: DiscussionEntry[], project: string | null) => {
    const e = entries.find((x) => x.id === entry);
    return !!e && onceShown(readDiscussion(entries), e, { project, name });
  };
  return (
    (db.discussions?.(projectId, only) ?? []).some((entries) => holds(entries, null)) ||
    (db.shared?.(projectId, only) ?? []).some(({ entries }) => holds(entries, projectId))
  );
}
/**
 * Up to a page of the entries after a place that a reader can read, and one more
 * when there is one. Undefined when the place is unknown.
 */
export function entriesSince(
  db: DiscussionShelf,
  projectId: string,
  name: string,
  after: string | null,
  only: string | undefined,
  thread: (id: string) => Thread | undefined,
) {
  const found: { discussion: string; entry: DiscussionEntry }[] = [];
  const limit = changePage + 1;
  if (after !== null && !knownPlace(db, projectId, name, after)) return undefined;
  for (let from = after; ; ) {
    const next = db.discussedSince?.(projectId, from, limit, only);
    if (!next) return undefined;
    for (const row of next) {
      const t = thread(row.discussion);
      if (t && entryShown(t.d, row.entry)) found.push(row);
    }
    const last = next.at(-1);
    if (!last || next.length < limit || found.length >= limit) return found.slice(0, limit);
    from = last.entry.id;
  }
}
