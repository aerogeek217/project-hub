import type { Project } from "../contracts";
import type { DiscussionEntry, Voice } from "../contracts/discussions";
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
  isOver,
  onceShown,
  readDiscussion,
  type Seat,
  seenFrom,
} from "./discussions";
import {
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

/** An agent as a reader of discussions: its name, and the grant it reads with. */
export type Agent = { kind: "Agent"; name: string; grant: string };
/** Keeps that Hub gave these to a reader. A read answers also when that fails (PH-15). */
export function handOver(
  db: DiscussionShelf,
  t: Pick<Thread, "home" | "project">,
  reader: Agent,
  rows: (Given & { by: Voice })[],
) {
  // Kept with the discussion's own project, where a guest is named with its project.
  const key = readerKey({ ...reader, project: t.project });
  const others = rows
    .filter((r) => readerKey(r.by) !== key)
    .map(({ discussion, entry, revision }) => ({ discussion, entry, revision }));
  try {
    if (others.length) db.receive?.(t.home, key, others);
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
/** A project's discussions as one reader has them, with what is kept beside them (PH-15). */
export function talk(
  db: DiscussionShelf,
  p: Project,
  reader: Agent,
  reach: (name: string, projectId: string) => boolean,
  place: Place,
) {
  const threads = new Map(readable(db, p.id, reader.name).map((t) => [t.d.id, t]));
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
  /** Not given to the reader yet. A reopening is said of an outcome it may well have had. */
  const isNew = (n: Notice) => {
    const had = mine.get(n.message?.id ?? n.resolution?.id ?? "");
    return !had || (n.kind === "reopened" && had.revision < order(n));
  };
  /**
   * What is for the reader. With `begun` it has only just taken the work on some issue, so what
   * was written there before is for it as well.
   */
  const found = (begun = false) =>
    [
      ...notices(
        own.map((t) => t.d),
        reader,
        names,
        { ...kept, spot, begun },
      ),
      ...all.filter((t) => t.project).flatMap((t) => notices([t.d], as(t), namesFor(t), kept)),
    ].sort(inOrder);
  const reading = {
    threads: all,
    view,
    thread: (id: string) => threads.get(id),
    notices: () => found(),
    /**
     * Rows for the feed and the queue, which hand over what they are about. In the feed one row
     * stands for all there is in a discussion, and `counts` says how much that is.
     */
    rows(list: Notice[], counts?: ReadonlyMap<string, FeedCount>) {
      // One write for each project's discussions, not one for each row.
      const out = new Map<string, { t: Thread; given: (Given & { by: Voice })[] }>();
      const rows = list.flatMap((n) => {
        const { discussion: d, message: m, resolution: r } = n;
        const t = threads.get(d.id);
        if (!t) return [];
        // An invitation is an entry too. A question whose opening is not shared gives none.
        const entry = m?.id ?? r?.id ?? (n.kind === "shared" ? n.event.split("@")[1] : undefined);
        const on = m && !n.mine && n.to ? readerKey(n.to) : null;
        const delivery = on
          ? view.delivery(d, m as NonNullable<typeof m>).find((x) => readerKey(x.to) === on)
          : undefined;
        const row = noticeRow(p, n, t, reader, place, {
          delivery: delivery?.state,
          given: entry ? mine.get(entry) : undefined,
          ...(counts ? { feed: counts.get(d.id) ?? { count: 1, unread: 0 } } : {}),
        });
        if (entry) {
          const to = out.get(t.home) ?? { t, given: [] };
          to.given.push({ discussion: d.id, entry, revision: d.revision, by: n.by });
          out.set(t.home, to);
        }
        return [row];
      });
      for (const { t, given } of out.values()) handOver(db, t, reader, given);
      return rows;
    },
    /** Of each discussion what comes first for the reader, with how much there is in it (B148). */
    feed(list: Notice[]) {
      const all = new Map<string, Notice[]>();
      for (const n of list) all.set(n.discussion.id, [...(all.get(n.discussion.id) ?? []), n]);
      return [...all.values()]
        .flatMap((some) => {
          some.sort((a, b) => order(a) - order(b));
          // What waits for the reader comes one by one, what it hasn't had first. Then how the
          // discussion ended or began again, then a question nobody answered. Of other news the
          // last will do.
          const waits = some.filter((n) => n.state === "waiting" && n.mine);
          const news = some.filter((n) => n.state === "info");
          const turns = news.filter((n) => n.kind === "outcome" || n.kind === "reopened");
          const first =
            waits.find(isNew) ??
            waits[0] ??
            turns.filter(isNew).at(-1) ??
            some.find((n) => n.state === "waiting") ??
            news.at(-1);
          if (!first) return [];
          const { discussion, message } = first;
          // The one in the row itself isn't left to read, unless the row has only its start.
          const here = message && isNew(first) && message.body.length <= feedText ? 1 : 0;
          const unread = view.unread(discussion) - here;
          return [{ first, counts: { count: some.length, unread } }];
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
      const rank = ({ first }: FeedRow) => (isNew(first) ? 0 : 2) + (first.mine ? 0 : 1);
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
    /**
     * What is new for the reader on the issue it writes about, each once, so that it hears it
     * without looking for it (B150). When it has just begun, the last of the earlier remarks are in
     * it as well, but nothing that is settled.
     */
    said(id: string, begun: boolean) {
      const here = new Set(onIssueOf(p, own, id).map((t) => t.d.id));
      const list = found(begun).filter(
        (n) => n.mine && here.has(n.discussion.id) && !(begun && isOver(n.discussion)),
      );
      const fresh = reading.feed(list).filter(({ first }) => isNew(first));
      const [waits, news] = [
        fresh.filter(({ first }) => first.state === "waiting"),
        fresh.filter(({ first }) => first.state !== "waiting"),
      ];
      if (begun) news.reverse();
      const some = [...waits, ...news].slice(0, issueRows);
      if (!some.length) return {};
      const counts = new Map(some.map(({ first, counts }) => [first.discussion.id, counts]));
      return {
        said: reading.rows(
          some.map(({ first }) => first),
          counts,
        ),
        ...(fresh.length > some.length ? { moreSaid: fresh.length - some.length } : {}),
      };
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
/** A row of the feed: what comes first in a discussion for the reader, and how much there is. */
type FeedRow = { first: Notice; counts: FeedCount };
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
