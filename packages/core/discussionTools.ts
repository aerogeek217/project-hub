import type { Project } from "../contracts";
import type { DiscussionEntry, DiscussionKind, Voice } from "../contracts/discussions";
import type { DeliveryState, MessageDelivery, Notice, Watch } from "./discussionInbox";
import {
  type Discussion,
  findDiscussions,
  fold,
  type Message,
  messageLink,
  messageLinks,
  type Resolution,
  sharedWith,
} from "./discussions";
import { brief, clip, withKey } from "./index";
import { overWith, putTo, spotOf, standsOn } from "./issueTalk";
import { formatKey, itemNumbers } from "./keys";
import { workspace } from "./work";

/**
 * How agents see a project's discussions (PH-13, ADR 0058): the entries the app
 * reads too, with who wrote each and never the grant behind it.
 */

const listPage = 25;
/** Entries in one reply to `after`. */
export const changePage = 25;
const messagePage = 20;
/** The last messages of a discussion that is opened, besides its first one (B148). */
const latestPage = 10;
/** So few are given as well, since saying that they are left out takes as much room. */
const fewLeft = 2;
/** The text in one page of messages, of which there is always one. */
const pageText = 24_000;
/** An agent's message longer than this is cut to `cutTo`, unless it is the one that was asked for. */
const longText = 4000;
const cutTo = 3000;
/** Earlier outcomes in one reply. The standing one is given whole besides. */
const outcomes = 5;
/** The text of an outcome, or of a message in the feed, where only its start is wanted. */
const listText = 300;
export const feedText = 500;
/** The same of the others in a row about an issue, which has several (B150). */
export const alsoText = 300;

export type DiscussionQuery = {
  id?: string | undefined;
  from?: number | undefined;
  text?: string | undefined;
  show?: "open" | "resolved" | undefined;
  kind?: DiscussionKind | undefined;
  /** An item's ID. */
  item?: string | undefined;
  to?: string | undefined;
  waiting?: boolean | undefined;
  offset?: number | undefined;
};
/**
 * One discussion as a seat has it: its own project, all its entries, and what the
 * seat can read of it. `project` is the reader's when the discussion is shared with
 * that one (PH-14). Only `d` may be shown: `entries` hold more.
 */
export type Thread = {
  home: string;
  entries: readonly DiscussionEntry[];
  d: Discussion;
  project: string | null;
};
/** How a project is named to someone who shares a discussion with it. */
export type Place = (projectId: string) => { key: string | null; title: string };
/** Who reads: the grant's name and ID. Its other sessions count as the same reader. */
export type Reader = { name: string; grant: string };
/** What is kept for the reader beside the discussions (PH-15). */
export type ReaderView = {
  /** Messages Hub has not given to the reader's name yet. */
  unread: (d: Discussion) => number;
  watch: (discussion: string) => Watch["how"] | null;
  delivery: (d: Discussion, m: Message) => MessageDelivery[];
};

/**
 * Names the writers of one discussion. Agents get a number in the order in which
 * each grant and session first wrote there, which tells two of one name apart. Who
 * writes from another project than the reader's is given with that project.
 */
function writers({ entries, home, project }: Thread, reader: Reader, place: Place) {
  const numbers = new Map<string, number>();
  const key = (v: Voice) => (v.kind === "Owner" ? "" : JSON.stringify([v.grant, v.session]));
  for (const { by } of entries)
    if (by.kind === "Agent" && !numbers.has(key(by))) numbers.set(key(by), numbers.size + 1);
  return (v: Voice) =>
    v.kind === "Owner"
      ? { kind: v.kind, name: "Owner" }
      : {
          kind: v.kind,
          name: v.name,
          session: v.session ?? null,
          participant: numbers.get(key(v)),
          // Written in the cloud, so that nothing in it gives out work on a computer (B106).
          ...(withKey(v.grant) ? { cloud: true as const } : {}),
          ...((v.project ?? null) !== project ? { project: place(v.project ?? home) } : {}),
          ...(v.grant === reader.grant ? { you: true as const } : {}),
        };
}
type Named = ReturnType<typeof writers>;
/** The same in short: who it was, from which other project, and whether that was the reader. */
function writer(t: Thread, reader: Reader, place: Place) {
  const named = writers(t, reader, place);
  return (v: Voice) => {
    const { kind, name, ...rest } = named(v);
    return {
      ...{ kind, name },
      ...("cloud" in rest ? { cloud: rest.cloud } : {}),
      ...("project" in rest ? { project: rest.project } : {}),
      ...("you" in rest ? { you: rest.you } : {}),
    };
  };
}
const short = (text: string) => {
  const { note, ...cut } = brief(text);
  return { body: note, ...cut };
};
/** The start of a text, which says when it isn't all of it. */
const startOf = (text: string, max: number) =>
  text.length > max
    ? { body: clip(text, max), cut: true as const, length: text.length }
    : { body: text };
/** A message in a discussion that is read. The owner's own words are never cut. */
const shown = (m: Message, whole: boolean) =>
  whole || m.by.kind === "Owner" || m.body.length <= longText
    ? { body: m.body }
    : startOf(m.body, cutTo);
const itemKey = (p: Project, id: string) => ({
  id,
  key: formatKey(p.key, itemNumbers(p).get(id), id),
});
/** The issue a discussion shows on now, for its own project (B150, ADR 0079). */
const onIssue = (p: Project, d: Discussion) => {
  const spot = spotOf(p, d);
  return spot ? { on: itemKey(p, spot.item.id) } : {};
};
/** The work it is linked to besides. */
const linkedWork = (d: Discussion) => d.items.filter((i) => i.project || i.id !== d.about);
/**
 * An outcome in a list: its text is cut like a note. The one that stands is given whole when its
 * discussion is read, and an earlier one when its `link` is.
 */
function outcome(d: Discussion, r: Resolution, named: Named, max = 1500) {
  const cut = [r.text, r.rationale, r.ended?.reason ?? ""].some((t) => t.length > max);
  return {
    id: r.id,
    by: named(r.by),
    at: r.at,
    text: clip(r.text, max),
    rationale: clip(r.rationale, max),
    ...(cut ? { cut: true as const } : {}),
    ...(cut && r.id !== d.resolution?.id ? { link: messageLink(d.id, r.id) } : {}),
    ended: r.ended && {
      how: r.ended.how,
      by: named(r.ended.by),
      at: r.ended.at,
      reason: r.ended.reason && clip(r.ended.reason, max),
    },
  };
}
/**
 * Who else can read it (PH-14). Its own project also gets the ID to stop each
 * sharing with, and the number of the first message it gives. Beyond `most` they are only counted.
 */
function audience({ d, home }: Thread, place: Place, most = Number.POSITIVE_INFINITY) {
  const open = sharedWith(d);
  if (!open.length) return {};
  const first = (since: number) => d.messages.find((m) => m.revision >= since)?.number ?? null;
  return {
    shared: {
      ...(d.guest ? { from: place(home) } : {}),
      with: open.slice(0, most).map((s) => ({
        project: place(s.project),
        name: s.name,
        ...(d.guest ? {} : { id: s.id, first: first(s.since) }),
      })),
      ...(open.length > most ? { more: open.length - most } : {}),
      // Messages before the first that is shared with the reader.
      ...(d.guest?.hidden ? { hidden: d.guest.hidden } : {}),
    },
  };
}
/** A discussion as a row in a list. */
function row(p: Project, t: Thread, named: Named, view: ReaderView, place: Place) {
  const { d } = t;
  return {
    id: d.id,
    kind: d.kind,
    subject: d.subject,
    state: d.state,
    answered: d.answered,
    to: d.to,
    by: named(d.by),
    at: d.at,
    last: d.last,
    revision: d.revision,
    messages: d.messages.length,
    unread: view.unread(d),
    ...(view.watch(d.id) ? { watch: view.watch(d.id) } : {}),
    ...onIssue(p, d),
    items: linkedWork(d).map((i) => itemKey(p, i.id)),
    resolution: d.resolution && outcome(d, d.resolution, named, listText),
    ...audience(t, place),
  };
}
const isTo = (d: Discussion, name: string) =>
  !!d.to && fold(d.to.kind === "Owner" ? "owner" : d.to.name) === fold(name);
/** Open, unanswered, and for this reader to answer: put to its name, or to nobody in particular. */
function waitsFor(p: Project, d: Discussion, reader: Reader) {
  const spot = spotOf(p, d);
  if (d.state !== "open" || d.answered || overWith(d, spot)) return false;
  if (d.by.kind === "Agent" && d.by.grant === reader.grant) return false;
  const to = putTo(d, spot);
  return !to || (to.kind === "Agent" && fold(to.name) === fold(reader.name));
}
/** The discussions that match a query, the last written to first. */
export function listDiscussions(
  p: Project,
  all: readonly Thread[],
  query: DiscussionQuery,
  reader: Reader,
  view: ReaderView,
  place: Place,
) {
  const { text, show, kind, item, to, waiting, offset = 0 } = query;
  const read = new Map(all.map((t) => [t.d.id, t]));
  // What is about merged work or a step stands on another issue, and is found from either.
  const home = item && standsOn(p, item)?.id;
  // Only what the reader can read is searched and counted.
  const found = findDiscussions(
    all.map((t) => t.d),
    {
      ...(text ? { text } : {}),
      ...(show ? { show } : {}),
      ...(kind ? { kind } : {}),
    },
  ).filter(
    ({ discussion: d }) =>
      (!item || d.items.some((i) => i.id === item) || (!!home && spotOf(p, d)?.item.id === home)) &&
      (!to || isTo(d, to)) &&
      (!waiting || waitsFor(p, d, reader)),
  );
  const page = found.slice(offset, offset + listPage);
  return {
    discussions: page.flatMap(({ discussion: d, message }) => {
      const match = d.messages.find((m) => m.id === message);
      const t = read.get(d.id);
      if (!t) return [];
      return [
        {
          ...row(p, t, writers(t, reader, place), view, place),
          ...(match ? { match: { id: match.id, number: match.number } } : {}),
        },
      ];
    }),
    next: offset + page.length < found.length ? offset + page.length : null,
  };
}
/** How far a message got, with each other project by its name. */
const delivered = (all: MessageDelivery[], place: Place) =>
  all.length
    ? {
        delivery: all.map(({ to, ...rest }) => ({
          to: to.kind === "Agent" && to.project ? { ...to, project: place(to.project) } : to,
          ...rest,
        })),
      }
    : {};
/** The text around what a notice is about, short. */
const around = 300;
/** Why it was reopened, which nothing else in the row says. */
const reasonText = 1500;
/**
 * Whose words the title is, where someone else wrote what the row is about: an agent's line above
 * the owner's "Thanks." must not read like the owner's (B150). A neutral title is nobody's.
 */
function titleBy(
  t: Thread,
  by: Voice,
  reader: Reader,
  place: Place,
): { subjectBy?: ReturnType<ReturnType<typeof writer>> } {
  const { d } = t;
  if (!d.named && !d.messages.some((m) => m.id === d.id)) return {};
  const [theirs, its] = [d.by, by].map(writer(t, reader, place));
  return JSON.stringify(theirs) === JSON.stringify(its) ? {} : { subjectBy: theirs };
}
/** A row about an issue names so many linked ones and other projects, and counts the rest (B150). */
const [rowItems, rowShares, rowTitle] = [3, 2, 60];
const briefly =
  (place: Place): Place =>
  (id) => {
    const { key, title } = place(id);
    return { key, title: clip(title, rowTitle) };
  };
/** So much of a title is there where it only says which topic something is in. */
const titleText = 100;
/**
 * One thing in a discussion that waits on someone, or news for the reader
 * (PH-15). `delivery` is told of what waits on another agent, and `given` is when
 * the reader's name first got this. `toldAgain` says that it was told of the reopening, and `also`
 * are the other messages that are new on an issue (B150).
 */
export function noticeRow(
  p: Project,
  n: Notice,
  t: Thread,
  reader: Reader,
  place: Place,
  more: {
    delivery?: DeliveryState | undefined;
    given: { at: string; revision: number } | undefined;
    toldAgain: boolean;
    feed?: FeedCount;
    also: readonly Notice[];
  },
) {
  const { discussion: d, message: m, resolution: r } = n;
  const by = writers(t, reader, (id) => inShort(id));
  const parent = m && m.number > 1 ? d.messages.find((x) => x.id === m.to) : undefined;
  const ended = d.resolutions.at(-1)?.ended;
  const again = ended?.how === "reopened" ? ended : null;
  const first = d.messages.some((x) => x.id === d.id) ? d.id : (d.messages[0]?.id ?? d.id);
  const link = m?.id ?? (n.kind === "outcome" ? r?.answer : null) ?? first;
  const { feed, given, also } = more;
  const linked = linkedWork(d);
  // A row about an issue has more in it, and stays short whatever that is.
  const few = !!feed && !!spotOf(p, d);
  const most = few ? rowItems : linked.length;
  const inShort = few ? briefly(place) : place;
  const why = few ? around : reasonText;
  const said = m?.body ?? (n.kind === "outcome" ? r?.text : undefined);
  // The feed is read again and again, so what the reader has had by then isn't said again.
  const had = !!feed && !!given;
  const reasons = n.kind === "outcome" && r ? r.rationale : undefined;
  const text = {
    ...(said === undefined ? {} : feed ? startOf(said, feedText) : short(said)),
    ...(reasons === undefined ? {} : { rationale: clip(reasons, around) }),
    ...(reasons !== undefined && reasons.length > around ? { cut: true as const } : {}),
    ...(parent
      ? { replyTo: { number: parent.number, ...(feed ? {} : startOf(parent.body, around)) } }
      : {}),
  };
  // Why it asks again, unless it was given out since.
  const toldWhy = had && more.toldAgain;
  const reason = again?.reason ?? "";
  const reopened =
    again && !toldWhy && (n.kind === "reopened" || m?.id === d.id)
      ? {
          reopened: {
            by: by(again.by),
            at: again.at,
            reason: clip(reason, why),
            ...(reason.length > why ? { cut: true as const } : {}),
          },
        }
      : {};
  return {
    event: n.event,
    kind: n.kind,
    state: n.state,
    ...feed,
    discussion: d.id,
    subject: d.subject,
    ...titleBy(t, n.by, reader, inShort),
    ...onIssue(p, d),
    link: messageLink(d.id, link),
    ...(m ? { message: { id: m.id, number: m.number } } : {}),
    by: by(n.by),
    at: n.at,
    to: n.to,
    ...(had ? {} : text),
    ...reopened,
    ...(also.length ? { also: also.map((one) => alsoIn(t, one, reader, inShort)) } : {}),
    ...(linked.length ? { items: linked.slice(0, most).map((i) => itemKey(p, i.id)) } : {}),
    ...(linked.length > most ? { moreItems: linked.length - most } : {}),
    ...(more.delivery ? { delivery: more.delivery } : {}),
    ...audience(t, inShort, few ? rowShares : undefined),
    given: given?.at ?? null,
  };
}
/** What a piece of news says: a message, how a topic ended, or why it goes on. */
function wordsIn({ kind, message: m, resolution: r }: Notice, max: number) {
  if (m) return startOf(m.body, max);
  if (kind !== "outcome") return startOf(r?.ended?.reason ?? "", max);
  const { text = "", rationale = "" } = r ?? {};
  const cut = rationale.length > max ? { cut: true as const } : {};
  return { ...startOf(text, max), rationale: clip(rationale, max), ...cut };
}
/** Something else that is new in such a row, with what it is where that is more than a message. */
function alsoIn(t: Thread, n: Notice, reader: Reader, place: Place, links = true): object {
  const { kind, message: m } = n;
  const words = wordsIn(n, alsoText);
  return {
    ...(m ? { id: m.id, number: m.number } : {}),
    ...{ by: writer(t, reader, place)(n.by), at: n.at },
    ...(kind === "message" ? {} : { kind }),
    ...(m?.answer && kind !== "answer" ? { answer: true as const } : {}),
    ...words,
    ...(links && m && "cut" in words ? { link: messageLink(t.d.id, m.id) } : {}),
  };
}
/**
 * What a session hears of one topic with a write (B150): what is new in it, in the order in which it
 * was written. It says each ID once and leaves out what the reader can work out or do nothing with,
 * since every report has it. `on` is the issue, where the report is about a step of it, and `unread`
 * how many messages of the topic the session wasn't given and this row doesn't have.
 */
export function saidRow(
  t: Thread,
  news: readonly Notice[],
  reader: Reader,
  place: Place,
  o: { on: string | undefined; unread: number },
): object | undefined {
  const { d } = t;
  const [n] = news;
  if (!n) return undefined;
  const inShort = briefly(place);
  const by = writer(t, reader, inShort);
  const { kind, message: m, to } = n;
  // The first line stands for a title, and says nothing beside the message it is from.
  const opens = news.some((x) => x.message?.id === d.id);
  const title = { subject: clip(d.subject, titleText), ...titleBy(t, n.by, reader, inShort) };
  const parent = m && m.number > 1 ? d.messages.find((x) => x.id === m.to) : undefined;
  const last = d.resolutions.at(-1)?.ended;
  const again = m?.id === d.id && d.kind !== "update" && last?.how === "reopened" ? last : null;
  const open = sharedWith(d);
  return {
    discussion: d.id,
    ...(o.on ? { on: { key: o.on } } : {}),
    ...(d.named || !opens ? title : {}),
    kind,
    ...(n.state === "waiting" ? { state: n.state } : {}),
    ...(to && !(to.kind === "Agent" && fold(to.name) === fold(reader.name)) ? { to } : {}),
    // The first message has the ID of its topic.
    ...(m && m.id !== d.id ? { message: { id: m.id, number: m.number } } : {}),
    ...(parent && parent.number > 1 ? { replyTo: { number: parent.number } } : {}),
    ...{ by: by(n.by), at: n.at },
    ...(m?.answer && kind !== "answer" ? { answer: true as const } : {}),
    ...wordsIn(n, feedText),
    ...(again
      ? {
          reopened: {
            by: by(again.by),
            reason: clip(again.reason ?? "", around),
            ...((again.reason ?? "").length > around ? { cut: true as const } : {}),
          },
        }
      : {}),
    ...(news.length > 1
      ? { also: news.slice(1).map((one) => alsoIn(t, one, reader, inShort, false)) }
      : {}),
    ...(o.unread ? { unread: o.unread } : {}),
    // Whoever replies has to know that others read it.
    ...(open.length
      ? {
          shared: {
            with: open
              .slice(0, rowShares)
              .map((s) => ({ project: inShort(s.project), ...(s.name ? { name: s.name } : {}) })),
            ...(open.length > rowShares ? { more: open.length - rowShares } : {}),
          },
        }
      : {}),
  };
}
/** That a topic the session was told of is no longer about its issue, or is again (B150). */
export function movedRow(
  t: Thread,
  move: Pick<Notice, "by" | "at">,
  reader: Reader,
  place: Place,
  o: { from: string; to: string | null },
): object {
  const { d } = t;
  const by = briefly(place);
  const says = o.to === o.from ? `is about ${o.from} again` : `is no longer about ${o.from}`;
  return {
    discussion: d.id,
    kind: "moved" as const,
    ...{ subject: clip(d.subject, titleText), ...titleBy(t, move.by, reader, by) },
    ...{ on: o.to ? { key: o.to } : null, says: `This topic ${says}.` },
    ...{ by: writer(t, reader, by)(move.by), at: move.at },
  };
}
/** Of a row that stands for a whole discussion: how much that is, and what wasn't read of it. */
export type FeedCount = { count: number; unread: number };
/** The discussion and the message a query names, by ID or by a message link. */
export function named(id: string) {
  const [link] = messageLinks(id);
  return link ?? { discussion: id, message: undefined };
}
/**
 * Where a page that ends before `end` starts, so that it holds as much as one does. Read from there
 * on, its first message is whole and still leaves room for the others.
 */
function pageBefore(all: readonly Message[], end: number, most: number) {
  let start = end;
  let length = 0;
  while (start > 0 && end - start < most) {
    const m = all[start - 1] as Message;
    if (start < end && length + m.body.length > pageText) break;
    length += shown(m, false).body.length;
    start--;
  }
  return start;
}
/**
 * What a reply leaves out before what it gives, in so many words, so that nobody takes a part of a
 * discussion for all of it. `from` is where the page before begins.
 */
function leftOut(all: readonly Message[], opening: boolean, end: number, view: Unread) {
  const left = all.slice(opening ? 1 : 0, end);
  const [first] = left;
  const last = left.at(-1);
  if (!first || !last) return undefined;
  const from = all[Math.max(pageBefore(all, end, messagePage), opening ? 1 : 0)]?.number;
  const isNew = view(left);
  const which = first === last ? `Message ${first.number} isn't` : "";
  return {
    count: left.length,
    from,
    ...(isNew ? { unread: isNew } : {}),
    says: `${which || `Messages ${first.number} to ${last.number} aren't`} in this reply. To read back, pass from: ${from}.`,
  };
}
type Unread = (messages: readonly Message[]) => number;
/**
 * One discussion: its first message and the last ones, or a page from one of them on. It says what
 * it leaves out on either side. Undefined when there is no such message or outcome.
 */
export function wholeDiscussion(
  p: Project,
  t: Thread,
  from: number | string | undefined,
  reader: Reader,
  view: ReaderView,
  place: Place,
) {
  const { d } = t;
  const all = d.messages;
  const by = writers(t, reader, place);
  /** An outcome that was asked for by its link, which is then given whole. */
  const wanted = typeof from === "string" ? d.resolutions.find((r) => r.id === from) : undefined;
  const latest = from === undefined || !!wanted;
  // Numbers are the discussion's, so a guest's first message may not be 1.
  const first = latest
    ? 0
    : all.findIndex((m) => (typeof from === "string" ? m.id === from : m.number >= from));
  // Shared from now on, and nothing has been written since.
  if (first < 0) return undefined;
  const number = (id: string | null) => all.find((m) => m.id === id)?.number ?? null;
  const back = latest ? pageBefore(all, all.length, latestPage) : first;
  /** Where the page begins. The first message stands before it when it opens at the end. */
  const start = latest && back <= 1 + fewLeft ? 0 : back;
  const opening = latest && start > 0;
  const page: Message[] = [];
  let length = 0;
  for (const m of latest ? all.slice(start) : all.slice(start, start + messagePage)) {
    length += shown(m, !page.length).body.length;
    if (!latest && page.length && length > pageText) break;
    page.push(m);
  }
  const next = all[start + page.length];
  const unread: Unread = (messages) => view.unread({ ...d, messages: [...messages] });
  const earlier = leftOut(all, opening, start, unread);
  const [begin] = all;
  if (opening && begin) page.unshift(begin);
  const ended = d.shares.filter((s) => s.ended).slice(-outcomes);
  const { items } = workspace(p);
  const last = d.resolutions.slice(-outcomes);
  const told = wanted && !last.includes(wanted) ? [wanted, ...last] : last;
  const given = [...page, ...told].map((m) => ({
    discussion: d.id,
    entry: m.id,
    by: m.by,
    revision: d.revision,
  }));
  const { messages: count, ...head } = row(p, t, by, view, place);
  const discussion = {
    ...head,
    // The outcome and what is left out come before the messages.
    resolution: d.resolution && {
      ...outcome(d, d.resolution, by, Number.POSITIVE_INFINITY),
      answer: number(d.resolution.answer),
    },
    count,
    ...(earlier ? { earlier } : {}),
    audience: sharedWith(d).length ? ("shared" as const) : d.audience,
    // Who could read it before, and until when.
    ...(ended.length
      ? {
          formerly: ended.map((s) => ({
            project: place(s.project),
            name: s.name,
            at: s.at,
            until: s.ended?.at,
          })),
        }
      : {}),
    messages: page.map((m) => ({
      id: m.id,
      number: m.number,
      link: messageLink(d.id, m.id),
      by: by(m.by),
      at: m.at,
      to: number(m.to),
      ...shown(m, !latest && m === page[0]),
      ...(m.answer ? { answer: true as const } : {}),
      ...(m.acknowledged.length ? { acknowledged: m.acknowledged.map(by) } : {}),
      ...delivered(view.delivery(d, m), place),
    })),
    nextFrom: next?.number ?? null,
    items: linkedWork(d).map((i) => ({
      ...itemKey(p, i.id),
      title: items.get(i.id)?.title ?? null,
      created: i.created,
    })),
    // The one that stands is given above, so only its start is here.
    resolutions: told.map((r) => {
      const max = r === d.resolution ? listText : 1500;
      return outcome(d, r, by, r === wanted ? Number.POSITIVE_INFINITY : max);
    }),
    earlierResolutions: d.resolutions.length - told.length,
  };
  return { discussion, given };
}
/**
 * A page of the entries written since a place, oldest first, each with the
 * discussion it is in. `log` holds one entry more than a page when there are more.
 */
export function changedDiscussions(
  p: Project,
  log: readonly { discussion: string; entry: DiscussionEntry }[],
  thread: (discussion: string) => Thread | undefined,
  reader: Reader,
  place: Place,
) {
  const page = log.slice(0, changePage);
  const read = new Map(
    [...new Set(page.map((l) => l.discussion))].flatMap((id) => {
      const t = thread(id);
      return t ? [[id, { t, d: t.d, by: writers(t, reader, place) }]] : [];
    }),
  );
  const changes = page.flatMap(({ discussion, entry: e }) => {
    const about = read.get(discussion);
    if (!about) return [];
    const { d, by } = about;
    const number = (id: string | undefined) => d.messages.find((m) => m.id === id)?.number ?? null;
    const what = () => {
      switch (e.type) {
        case "start":
          return { number: 1, kind: e.kind, to: e.to, ...onIssue(p, d), ...short(e.body) };
        case "reply":
          return {
            number: number(e.id),
            to: number(e.to),
            ...(e.answer ? { answer: true } : {}),
            ...short(e.body),
          };
        case "acknowledge":
          return { message: number(e.message) };
        case "resolve":
          return {
            ...short(e.text),
            rationale: clip(e.rationale, 1500),
            ...(e.rationale.length > 1500 ? { cut: true } : {}),
            answer: number(e.answer),
            // Not when what it replaces is not for this reader.
            replaces: d.resolutions.some((r) => r.id === e.replaces) ? e.replaces : null,
          };
        case "reopen":
          return { resolution: e.resolution, ...short(e.reason) };
        case "link":
        case "followUp":
          return { item: itemKey(p, e.item) };
        case "move":
          // Where it was put. It can stand elsewhere by now.
          return { on: e.item && itemKey(p, standsOn(p, e.item)?.id ?? e.item) };
        case "share":
        case "unshare": {
          const s = d.shares.find((x) => x.id === (e.type === "share" ? e.id : e.share));
          return s ? { with: { project: place(s.project), name: s.name } } : {};
        }
      }
    };
    const said = what();
    return [
      {
        discussion,
        subject: d.subject,
        type: e.type,
        id: e.id,
        revision: e.revision,
        at: e.at,
        by: by(e.by),
        ...said,
        // What is read as this is whole.
        ...("cut" in said && e.type !== "reopen" ? { link: messageLink(d.id, e.id) } : {}),
      },
    ];
  });
  // What was handed over with text, and how far each discussion was.
  const given = page.flatMap(({ discussion, entry: e }) => {
    const about = read.get(discussion);
    const told = e.type === "start" || e.type === "reply" || e.type === "resolve";
    if (!about || !told) return [];
    const entry = { discussion, entry: e.id, by: e.by, revision: about.d.revision };
    return [{ t: about.t, entry }];
  });
  return { changes, given, more: log.length > page.length, last: page.at(-1)?.entry.id };
}
/**
 * What a write leaves, without the discussion's revision or a cursor: someone
 * else may have written just before, and the writer has not read that. On an
 * issue it says which, and at the start who hears of it (B150).
 */
export function afterWrite(p: Project, t: Thread, entry: DiscussionEntry, place: Place) {
  const { d } = t;
  const spot = spotOf(p, d);
  const message = d.messages.find((m) => m.id === entry.id);
  return {
    discussion: d.id,
    ...(message
      ? {
          message: { id: message.id, number: message.number, link: messageLink(d.id, message.id) },
        }
      : {}),
    ...onIssue(p, d),
    ...(entry.type === "move" && !spot ? { on: null } : {}),
    // A question that begins with "@Owner" is the owner's, which the writer may not have said (B184).
    ...(entry.type === "start" && (spot || d.to?.kind === "Owner") ? { to: putTo(d, spot) } : {}),
    state: d.state,
    answered: d.answered,
    ...audience(t, place),
  };
}
/** So much of a message is shown with its issue, and so many of them (B150). */
export const talkText = 300;
const [talkOpen, talkLatest, askedText] = [5, 3, 120];
/** The questions that are still open in some topics, the first one asked first. */
export const openIn = (p: Project, threads: readonly Thread[]) =>
  threads
    .filter(({ d }) => d.kind !== "update" && d.state === "open" && !d.answered)
    .filter(({ d }) => !overWith(d, spotOf(p, d)))
    .sort((a, b) => a.d.at.localeCompare(b.d.at) || a.d.id.localeCompare(b.d.id));
/** The start of a message or an outcome on an issue, with the way to all of it. */
function line(t: Thread, m: Written, reader: Reader, place: Place, max: number) {
  return {
    discussion: t.d.id,
    link: messageLink(t.d.id, m.id),
    by: writer(t, reader, place)(m.by),
    at: m.at,
    ...startOf(m.body, max),
  };
}
type Written = { id: string; by: Voice; at: string; body: string };
const openLine = (p: Project, t: Thread, reader: Reader, place: Place, max: number) => {
  const [m] = t.d.messages;
  if (!m) return [];
  return [{ ...line(t, m, reader, place, max), to: putTo(t.d, spotOf(p, t.d)) }];
};
/**
 * What `inspect` says of the talk on an issue: the open questions, and the last that was written,
 * also how a topic ended. `shown` is what it gave whole. `stored` puts entries in the order in which
 * Hub stored them, since a clock can be set.
 */
export function talkOn(
  p: Project,
  threads: readonly Thread[],
  reader: Reader,
  place: Place,
  stored?: (entries: string[]) => string[],
) {
  const open = openIn(p, threads);
  const first = open.slice(0, talkOpen);
  const asked = new Set(first.map(({ d }) => d.id));
  type Line = Written & { revision: number; answer?: boolean; outcome?: true };
  const lasts = threads
    .flatMap((t) => {
      const r = t.d.resolution;
      const ended = r ? [{ ...r, body: r.text, answer: false, outcome: true as const }] : [];
      return [...t.d.messages, ...ended]
        .filter((m) => !asked.has(m.id))
        .sort((a: Line, b: Line) => a.revision - b.revision)
        .slice(-talkLatest)
        .map((m: Line) => ({ t, m }));
    })
    .sort((a, b) => a.m.at.localeCompare(b.m.at) || a.m.revision - b.m.revision);
  const order = stored?.(lasts.map(({ m }) => m.id));
  if (order) lasts.sort((a, b) => order.indexOf(a.m.id) - order.indexOf(b.m.id));
  const latest = lasts.slice(-talkLatest);
  const shown = [
    ...first.flatMap((t) => t.d.messages.slice(0, 1).map((m: Line) => ({ t, m }))),
    ...latest,
  ];
  return {
    talk: {
      count: threads.length,
      open: first.flatMap((t) => openLine(p, t, reader, place, talkText)),
      ...(open.length > first.length ? { moreOpen: open.length - first.length } : {}),
      latest: latest.map(({ t, m }) => ({
        ...line(t, m, reader, place, talkText),
        ...(m.answer ? { answer: true as const } : {}),
        ...(m.outcome ? { outcome: true as const } : {}),
      })),
    },
    shown: shown.filter(({ m }) => m.body.length <= talkText),
  };
}
/** The questions that nobody answered, for whoever finishes the work or closes it (B150). */
export function leftOpen(p: Project, threads: readonly Thread[], reader: Reader, place: Place) {
  const open = openIn(p, threads);
  if (!open.length) return {};
  const rows = open.slice(0, talkOpen).flatMap((t) => openLine(p, t, reader, place, askedText));
  return {
    openQuestions: rows,
    ...(open.length > rows.length ? { moreOpenQuestions: open.length - rows.length } : {}),
  };
}
