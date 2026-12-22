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
import { brief, clip } from "./index";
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
/** The text in one page of messages. A single message is always given whole. */
const pageText = 24_000;
/** Earlier outcomes in one reply. The standing one is given whole besides. */
const outcomes = 5;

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
          ...((v.project ?? null) !== project ? { project: place(v.project ?? home) } : {}),
          ...(v.grant === reader.grant ? { you: true as const } : {}),
        };
}
type Named = ReturnType<typeof writers>;
const short = (text: string) => {
  const { note, ...cut } = brief(text);
  return { body: note, ...cut };
};
const itemKey = (p: Project, id: string) => ({
  id,
  key: formatKey(p.key, itemNumbers(p).get(id), id),
});
/** An outcome in a list: its text is cut like a note. */
function outcome(r: Resolution, named: Named, max = 1500) {
  const cut = [r.text, r.rationale].some((t) => t.length > max);
  return {
    id: r.id,
    by: named(r.by),
    at: r.at,
    text: clip(r.text, max),
    rationale: clip(r.rationale, max),
    ...(cut ? { cut: true as const } : {}),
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
 * sharing with, and the number of the first message it gives.
 */
function audience({ d, home }: Thread, place: Place) {
  const open = sharedWith(d);
  if (!open.length) return {};
  const first = (since: number) => d.messages.find((m) => m.revision >= since)?.number ?? null;
  return {
    shared: {
      ...(d.guest ? { from: place(home) } : {}),
      with: open.map((s) => ({
        project: place(s.project),
        name: s.name,
        ...(d.guest ? {} : { id: s.id, first: first(s.since) }),
      })),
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
    items: d.items.map((i) => itemKey(p, i.id)),
    resolution: d.resolution && outcome(d.resolution, named),
    ...audience(t, place),
  };
}
const isTo = (d: Discussion, name: string) =>
  !!d.to && fold(d.to.kind === "Owner" ? "owner" : d.to.name) === fold(name);
/** Open, unanswered, and for this reader to answer: put to its name, or to nobody in particular. */
function waitsFor(d: Discussion, reader: Reader) {
  if (d.state !== "open" || d.answered) return false;
  if (d.by.kind === "Agent" && d.by.grant === reader.grant) return false;
  return !d.to || (d.to.kind === "Agent" && isTo(d, reader.name));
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
      (!item || d.items.some((i) => i.id === item)) &&
      (!to || isTo(d, to)) &&
      (!waiting || waitsFor(d, reader)),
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
/**
 * One thing in a discussion that waits on someone, or news for the reader
 * (PH-15). `delivery` is told of what waits on another agent, and `given` is when
 * the reader's name first got this.
 */
export function noticeRow(
  p: Project,
  n: Notice,
  t: Thread,
  reader: Reader,
  place: Place,
  more: { delivery?: DeliveryState | undefined; given: string | null },
) {
  const { discussion: d, message: m, resolution: r } = n;
  const by = writers(t, reader, place);
  const parent = m && m.number > 1 ? d.messages.find((x) => x.id === m.to) : undefined;
  const ended = d.resolutions.at(-1)?.ended;
  const again = ended?.how === "reopened" ? ended : null;
  const first = d.messages.some((x) => x.id === d.id) ? d.id : (d.messages[0]?.id ?? d.id);
  const link = m?.id ?? (n.kind === "outcome" ? r?.answer : null) ?? first;
  return {
    event: n.event,
    kind: n.kind,
    state: n.state,
    discussion: d.id,
    subject: d.subject,
    link: messageLink(d.id, link),
    ...(m ? { message: { id: m.id, number: m.number } } : {}),
    by: by(n.by),
    at: n.at,
    to: n.to,
    ...(m ? short(m.body) : n.kind === "outcome" && r ? short(r.text) : {}),
    ...(n.kind === "outcome" && r ? { rationale: clip(r.rationale, around) } : {}),
    ...(parent ? { replyTo: { number: parent.number, body: clip(parent.body, around) } } : {}),
    // Why it asks again.
    ...(again && (n.kind === "reopened" || m?.id === d.id)
      ? { reopened: { by: by(again.by), at: again.at, reason: clip(again.reason ?? "", 1500) } }
      : {}),
    ...(d.items.length ? { items: d.items.map((i) => itemKey(p, i.id)) } : {}),
    ...(more.delivery ? { delivery: more.delivery } : {}),
    ...audience(t, place),
    given: more.given,
  };
}
/** The discussion and the message a query names, by ID or by a message link. */
export function named(id: string) {
  const [link] = messageLinks(id);
  return link ?? { discussion: id, message: undefined };
}
/** One discussion, with a page of its messages whole. Undefined when it has no such message. */
export function wholeDiscussion(
  p: Project,
  t: Thread,
  from: number | string | undefined,
  reader: Reader,
  view: ReaderView,
  place: Place,
) {
  const { d } = t;
  const by = writers(t, reader, place);
  // Numbers are the discussion's, so a guest's first message may not be 1.
  const first = d.messages.findIndex((m) =>
    typeof from === "string" ? m.id === from : m.number >= (from ?? 1),
  );
  // Shared from now on, and nothing has been written since.
  if (first < 0 && (d.messages.length || from !== undefined)) return undefined;
  const number = (id: string | null) => d.messages.find((m) => m.id === id)?.number ?? null;
  const page: Message[] = [];
  let length = 0;
  for (const m of d.messages.slice(Math.max(first, 0)).slice(0, messagePage)) {
    length += m.body.length;
    if (page.length && length > pageText) break;
    page.push(m);
  }
  const next = d.messages[Math.max(first, 0) + page.length];
  const ended = d.shares.filter((s) => s.ended).slice(-outcomes);
  const { items } = workspace(p);
  const told = d.resolutions.slice(-outcomes);
  const given = [...page, ...told].map((m) => ({
    discussion: d.id,
    entry: m.id,
    by: m.by,
    revision: d.revision,
  }));
  const discussion = {
    ...row(p, t, by, view, place),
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
      body: m.body,
      ...(m.answer ? { answer: true as const } : {}),
      ...(m.acknowledged.length ? { acknowledged: m.acknowledged.map(by) } : {}),
      ...delivered(view.delivery(d, m), place),
    })),
    nextFrom: next?.number ?? null,
    items: d.items.map((i) => ({
      ...itemKey(p, i.id),
      title: items.get(i.id)?.title ?? null,
      created: i.created,
    })),
    resolution: d.resolution && {
      ...outcome(d.resolution, by, Number.POSITIVE_INFINITY),
      answer: number(d.resolution.answer),
    },
    resolutions: told.map((r) => outcome(r, by)),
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
          return { number: 1, kind: e.kind, to: e.to, ...short(e.body) };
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
            answer: number(e.answer),
            // Not when what it replaces is not for this reader.
            replaces: d.resolutions.some((r) => r.id === e.replaces) ? e.replaces : null,
          };
        case "reopen":
          return { resolution: e.resolution, ...short(e.reason) };
        case "link":
        case "followUp":
          return { item: itemKey(p, e.item) };
        case "share":
        case "unshare": {
          const s = d.shares.find((x) => x.id === (e.type === "share" ? e.id : e.share));
          return s ? { with: { project: place(s.project), name: s.name } } : {};
        }
      }
    };
    return [
      {
        discussion,
        subject: d.subject,
        type: e.type,
        id: e.id,
        revision: e.revision,
        at: e.at,
        by: by(e.by),
        ...what(),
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
 * else may have written just before, and the writer has not read that.
 */
export function afterWrite(t: Thread, entry: DiscussionEntry, place: Place) {
  const { d } = t;
  const message = d.messages.find((m) => m.id === entry.id);
  return {
    discussion: d.id,
    ...(message
      ? {
          message: { id: message.id, number: message.number, link: messageLink(d.id, message.id) },
        }
      : {}),
    state: d.state,
    answered: d.answered,
    ...audience(t, place),
  };
}
