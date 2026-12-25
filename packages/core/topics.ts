import type { Project } from "../contracts";
import type {
  DiscussionEntry,
  DiscussionResult,
  DiscussionsWaiting,
  Voice,
} from "../contracts/discussions";
import { daySaid } from "./dates";
import { namesIn } from "./discussionInbox";
import {
  type Discussion,
  fold,
  isOver,
  linkedTo,
  type Message,
  messageLinks,
  type Resolution,
  readDiscussion,
  reopeningsIn,
  type Share,
  seenFrom,
  sharedWith,
} from "./discussions";
import { isNews, putTo, type Spot, spotOf, standsOn } from "./issueTalk";
import { itemKeys } from "./keys";
import { agentName, personName } from "./requests";
import { perProject } from "./tiers";
import { toAgents, toOwner } from "./toOwner";
import { workspace } from "./work";

/*
 * What Messages shows (B135, W21): the discussions of every project as topics, the one last written
 * in first, and one of them as what was said and done in it, in order. What is written to the owner
 * stands apart from what agents say to each other (B148), by the rule in toOwner.ts. Pure.
 */

type Read = Extract<DiscussionResult, { ok: true }>;
type Kept = NonNullable<Read["kept"]>;
/** One topic as it was read: what is written in it, and what that comes to. */
export type Written = { entries: readonly DiscussionEntry[]; d: Discussion };
/** A project's own topics, with what Hub keeps beside them for the owner. */
export type Talk = {
  topics: ReadonlyMap<string, Written>;
  /** The messages and outcomes the owner has seen. Undefined in the demo, where nothing is new. */
  seen?: ReadonlySet<string>;
  muted: ReadonlySet<string>;
  kept?: Kept;
};
/**
 * What a read of a project gave. Nothing is ever taken out of a topic, so one that has as many
 * entries as before is the same, and is not worked out again.
 */
export function takeIn(had: Talk | undefined, { discussions, kept }: Read): Talk {
  const topics = new Map<string, Written>();
  for (const entries of discussions) {
    const id = entries[0]?.id ?? "";
    const before = had?.topics.get(id);
    const same = before?.entries.length === entries.length;
    topics.set(id, same ? before : { entries, d: readDiscussion(entries) });
  }
  return {
    topics,
    ...(kept
      ? {
          kept,
          seen: new Set(kept.receipts.filter((r) => r.reader === "owner").map((r) => r.entry)),
        }
      : {}),
    muted: new Set((kept?.watches ?? []).filter((w) => w.how === "mute").map((w) => w.discussion)),
  };
}

/**
 * Why a topic waits for the owner: it asks them, somebody named them, they were answered, or what
 * they asked was closed or reopened and they haven't read how.
 */
export type Waits = "asks" | "names" | "answers" | "closed";
const reasons: Record<string, Waits> = {
  question: "asks",
  decision: "asks",
  answer: "answers",
  mention: "names",
  outcome: "closed",
  reopened: "closed",
};
/** What weighs most when there are several. */
const weight: Record<Waits, number> = { asks: 3, answers: 2, names: 1, closed: 0 };
/** In the list. A closed one waits for nothing but to be read, which every row says that has news. */
export const waitsWords: Record<Exclude<Waits, "closed">, string> = {
  asks: "Waiting for your answer",
  answers: "Answered you",
  names: "Mentioned you",
};
export type Waiting = DiscussionsWaiting[number];
export const waitsFor = ({ event }: Pick<Waiting, "event">): Waits =>
  reasons[event.slice(0, event.indexOf("@"))] ?? "names";

/** A question to the owner in the messages on an issue. */
export type TalkAsk = { topic: string; item: string; who: string; text: string };
/** Those about some work, oldest first. One about an agent's own step is on the issue above it. */
export function talkAsks(
  p: Project,
  work: readonly string[],
  waiting: DiscussionsWaiting,
): TalkAsk[] {
  const on = new Set(work.map((id) => standsOn(p, id)?.id));
  return waiting.flatMap((w) =>
    w.projectId === p.id && w.item && on.has(w.item) && waitsFor(w) === "asks"
      ? [{ topic: w.discussion, item: w.item, who: w.who, text: w.line }]
      : [],
  );
}

const put = new WeakMap<Discussion, Map<string, Written>>();
/**
 * A topic as it stands on its issue now: a question that names nobody is put to whoever has the
 * issue, and so is a remark by an agent when the owner has it. It is the same one for as long as
 * that is so, and the topic itself when nothing differs.
 */
export function asPut(w: Written, spot: Spot | undefined): Written {
  const { d } = w;
  const [first] = d.messages;
  const has = spot?.hears.find(({ who }) => who.kind === "Owner");
  const told = spot && has && d.by.kind === "Agent" && !!first && isNews(first, spot, has);
  const to = d.kind !== "update" ? putTo(d, spot) : (d.to ?? (told ? has.who : null));
  if (to === d.to || !to) return w;
  const all = put.get(d) ?? new Map<string, Written>();
  put.set(d, all);
  const key = JSON.stringify(to);
  const had = all.get(key) ?? { entries: w.entries, d: { ...d, to } };
  all.set(key, had);
  return had;
}

/** A row of the list. */
export type Topic = Written & {
  id: string;
  /** What the row and the page call it: its title, or that of its issue where it has none. */
  title: string;
  /** Where it stands, when that is on an issue (B150). */
  on?: { spot: Spot; key: string };
  /**
   * It is among the topics of the page. One on an issue is only while something in it is new to the
   * owner that doesn't wait in the Inbox. Otherwise only a search or a link finds it here.
   */
  listed: boolean;
  /** The project it lives in. */
  project: Project;
  /** That one and those it is shared with, for the choice of projects. */
  projects: readonly string[];
  /** Who wrote last, and the start of it on one line. */
  who: string;
  line: string;
  at: number;
  /** Messages and outcomes the owner hasn't read. A muted topic has none. */
  fresh: number;
  /** How many of those are written to the owner. */
  toYou: number;
  /** The first of those, which the row quotes and the topic opens at. */
  first?: Line;
  /** The owner has a part in it: they wrote in it, or something in it is for them. */
  yours: boolean;
  waits?: keyof typeof waitsWords;
};
/** The start of something that was said, on one line. */
export type Line = { id: string; who: string; line: string };
const lineLimit = 200;
export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, lineLimit);
const mine = (v: Voice) => v.kind === "Owner";
/** A name in a topic, as the owner reads it. */
export const nameIn = ({ kind, name = "" }: { kind: string; name?: string }) =>
  kind === "Owner" ? "You" : kind === "Agent" ? agentName(name) : personName(name);

/** What follows from a topic alone, worked out once for each as it is. */
type About = {
  last: { by: Voice; at: number; text: string };
  projects: readonly string[];
  /** Who takes part, those that were there first first: who wrote, and who it was put to. */
  people: readonly { kind: "Owner" | "Agent" | "Human"; name: string; wrote: boolean }[];
  /** The agents among them, as they are compared. */
  agents: ReadonlySet<string>;
  /**
   * What agents said that the owner hasn't dealt with, with what each is called in the entries. What
   * they marked as seen, replied to, or closed the topic with, they have read. A reopening is a
   * small line, and read as well once something `after` it is. That also keeps those from before
   * Hub looked at them quiet.
   */
  others: readonly { id: string; by: Voice; text: string; after?: readonly string[] }[];
  /** How often the owner wrote in it, whatever it was. */
  own: number;
  /** The words it can be found by, once somebody looks. */
  words?: string;
};
const about = new WeakMap<Discussion, About>();
function aboutOf({ d, entries }: Written): About {
  const had = about.get(d);
  if (had) return had;
  const people = new Map<string, About["people"][number]>();
  const add = (
    { kind, name = "" }: { kind: "Owner" | "Agent" | "Human"; name?: string },
    wrote = true,
  ) => {
    const key = `${kind}/${fold(name)}`;
    // An agent's own spelling of its name is the one that shows.
    if (!people.get(key)?.wrote) people.set(key, { kind, name, wrote });
  };
  add(d.by);
  if (d.to) add(d.to, false);
  for (const { by } of [...d.messages, ...d.resolutions]) add(by);
  const dealt = new Set([
    ...d.messages.flatMap((m) => (mine(m.by) && m.to ? [m.to] : [])),
    ...d.messages.flatMap((m) => (m.acknowledged.some(mine) ? [m.id] : [])),
    ...d.resolutions.flatMap((r) => (mine(r.by) && r.answer ? [r.answer] : [])),
    ...d.resolutions.flatMap((r) => (r.ended && mine(r.ended.by) ? [r.id] : [])),
  ]);
  const said = [
    ...d.messages.map((m) => ({ ...m, text: m.body })),
    ...d.resolutions.map((r) => ({ ...r, text: r.text })),
    ...reopeningsIn(d).map((r) => ({ ...r, text: r.reason, reopened: true })),
  ].sort((a, b) => a.revision - b.revision);
  const after = (revision: number) => said.filter((x) => x.revision > revision);
  const last = said.at(-1);
  const value: About = {
    last: {
      by: last?.by ?? d.by,
      at: Date.parse(last?.at ?? d.at),
      text: oneLine(last?.text ?? ""),
    },
    projects: sharedWith(d).map((s) => s.project),
    people: [...people.values()],
    agents: new Set(
      [...people.values()].flatMap((p) => (p.kind === "Agent" ? [fold(p.name)] : [])),
    ),
    others: said
      .filter((x) => !mine(x.by) && !dealt.has(x.id))
      .flatMap(({ id, by, text, ...x }) => {
        if (!("reopened" in x)) return [{ id, by, text }];
        const later = after(x.revision);
        return later.some((y) => mine(y.by))
          ? []
          : [{ id, by, text, after: later.map((y) => y.id) }];
      }),
    own: entries.filter((e) => mine(e.by)).length,
  };
  about.set(d, value);
  return value;
}

const unreadIn = (others: About["others"], seen: ReadonlySet<string>) =>
  others.filter((x) => !seen.has(x.id) && !x.after?.some((id) => seen.has(id)));

/** Every topic of the projects that were read, the one last written in first. */
export function topicRows(
  read: readonly { project: Project; talk: Talk }[],
  waiting: readonly Waiting[] = [],
): Topic[] {
  const waits = new Map<string, Waits>();
  const inInbox = new Set(waiting.map((w) => w.message));
  for (const w of waiting) {
    const had = waits.get(w.discussion);
    const why = waitsFor(w);
    if (!had || weight[why] > weight[had]) waits.set(w.discussion, why);
  }
  return read
    .flatMap(({ project, talk: { topics, seen, muted } }) =>
      [...topics].map(([id, topic]): Topic => {
        const spot = spotOf(project, topic.d);
        const w = asPut(topic, spot);
        const { last, projects, others, own } = aboutOf(w);
        const { d, entries } = w;
        const why = waits.get(id);
        const unread = seen && !muted.has(id) ? unreadIn(others, seen) : [];
        const theirs = toOwner(d);
        // What an issue asks the owner is in the Inbox, and counts only there. The list of what
        // waits can be a moment behind, so an open question to them is left out by itself.
        const asks = d.kind !== "update" && d.to?.kind === "Owner" && !isOver(d);
        const fresh = spot
          ? unread.filter((x) => !inInbox.has(x.id) && !(asks && x.id === d.id))
          : unread;
        const toYou = fresh.filter((x) => theirs.has(x.id));
        const [first] = toYou;
        return {
          ...{ id, project, projects: [project.id, ...projects], who: nameIn(last.by) },
          title: spot && !d.named ? spot.item.title : d.subject,
          ...(spot ? { on: { spot, key: issuesIn(project).keys.get(spot.item.id) ?? "" } } : {}),
          listed: !spot || toYou.length > 0,
          ...{ d, entries, line: last.text, at: last.at },
          ...{ fresh: fresh.length, toYou: toYou.length },
          yours: own > 0 || theirs.size > 0 || d.to?.kind === "Owner",
          ...(first
            ? { first: { id: first.id, who: nameIn(first.by), line: oneLine(first.text) } }
            : {}),
          ...(why && why !== "closed" ? { waits: why } : {}),
        };
      }),
    )
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}
/**
 * What the menu says of all that the page lists: how much is written to the owner, and whether
 * agents wrote.
 */
export const newsIn = (rows: readonly Topic[]) => ({
  toYou: rows.reduce((sum, row) => sum + row.toYou, 0),
  others: rows.some((row) => row.listed && row.fresh > row.toYou),
});
/** The same rows with those on top that are in `first`, both parts in the order they were in. */
export const liftTopics = (rows: readonly Topic[], first: ReadonlySet<string>): Topic[] => [
  ...rows.filter((row) => first.has(row.id)),
  ...rows.filter((row) => !first.has(row.id)),
];

/** A topic with all that is written in it, and what the owner has read there. */
export function writtenIn(talks: ReadonlyMap<string, Talk>, id: string) {
  for (const { topics, seen } of talks.values()) {
    const written = topics.get(id);
    if (written) return { written, seen };
  }
  return undefined;
}
/** The topic of a project that has an entry in it, by their IDs. */
export const topicWith = (
  talks: ReadonlyMap<string, Talk> | undefined,
  project: string,
  entry: string | undefined,
) =>
  [...(talks?.get(project)?.topics.values() ?? [])].find(({ entries }) =>
    entries.some(({ id }) => id === entry),
  )?.d.id;
/** A topic as a project reads it: its own whole, and of another project's what is shared with it. */
export function topicIn(talks: ReadonlyMap<string, Talk>, project: string, id: string) {
  const own = talks.get(project)?.topics.get(id);
  if (own) return own.d;
  for (const { topics } of talks.values()) {
    const other = topics.get(id);
    if (other) return seenFrom(other.d, { project, name: null });
  }
  return undefined;
}
/** The topics some work of a project is linked to, those of other projects too (PH-12). */
export function topicsAbout(talks: ReadonlyMap<string, Talk>, project: string, item: string) {
  const all = [...talks].flatMap(([id, { topics }]) =>
    [...topics.values()].flatMap(({ d }) => {
      const read = id === project ? d : sharedWith(d).length ? topicIn(talks, project, d.id) : [];
      return read ?? [];
    }),
  );
  return linkedTo(all, item);
}

/** The agents that take part in any of the topics, by name, for the choice of one. */
export function agentsIn(rows: readonly Topic[]): string[] {
  const names = new Map<string, { name: string; wrote: boolean }>();
  for (const row of rows)
    for (const one of aboutOf(row).people)
      if (one.kind === "Agent" && !names.get(fold(one.name))?.wrote) names.set(fold(one.name), one);
  return [...names.values()].map((one) => one.name).sort((a, b) => a.localeCompare(b));
}
export type TopicShow = "" | "new" | "waits" | "open" | "closed";
/** Those the owner has a part in, or all of them. */
export type Whose = "you" | "all";
export type TopicFilter = { agent: string; show: TopicShow; words: string; whose?: Whose };
const names = (row: Written) => aboutOf(row).people.map(nameIn);
/**
 * The rows that match, in the order they are in. Every word has to be somewhere in a topic, or be
 * the key or the title of its issue. Words find what is on an issue too, which isn't listed without
 * them. A link to a message finds its topic whatever the filters say.
 */
export function findTopics(
  rows: readonly Topic[],
  { agent, show, words, whose = "all" }: TopicFilter,
): Topic[] {
  const [link] = messageLinks(words);
  if (link) {
    const row = rows.find((one) => one.id === link.discussion);
    return row?.d.messages.some((one) => one.id === link.message) ? [row] : [];
  }
  const holds = holding(words);
  const name = fold(agent);
  return rows.filter((row) => {
    const facts = aboutOf(row);
    const { d } = row;
    if (whose === "you" && !row.yours) return false;
    if (name && !facts.agents.has(name)) return false;
    if (show === "new" && !row.fresh) return false;
    if (show === "waits" && !row.waits) return false;
    if (show === "open" && d.state !== "open") return false;
    if (show === "closed" && d.state !== "resolved") return false;
    if (!holds) return row.listed;
    facts.words ??= fold(
      [
        ...[d.subject, ...names(row), ...d.messages.map((m) => m.body)],
        ...d.resolutions.flatMap((r) => [r.text, r.rationale, r.ended?.reason ?? ""]),
      ].join("\n"),
    );
    const { on } = row;
    return holds(on ? `${fold(`${on.key} ${on.spot.item.title}`)}\n${facts.words}` : facts.words);
  });
}
/** Whether a text has each of the words. Undefined without any. */
function holding(words: string) {
  const wanted = fold(words).split(/\s+/).filter(Boolean);
  return wanted.length ? (text: string) => wanted.every((w) => text.includes(w)) : undefined;
}
/**
 * What a found row shows and a topic opens at: the message a link names, or the first message that
 * has all the words, or else the answer that has them.
 */
export function hitIn({ d }: Written, words: string): Line | undefined {
  const [link] = messageLinks(words);
  const holds = holding(words);
  const has = (by: Voice, text: string) => !!holds?.(fold(`${nameIn(by)}\n${text}`));
  const m = d.messages.find((one) => (link ? one.id === link.message : has(one.by, one.body)));
  const r =
    link || m ? undefined : d.resolutions.find((r) => has(r.by, `${r.text}\n${r.rationale}`));
  const found = m ? { ...m, text: m.body } : r;
  if (!found) return undefined;
  return { id: found.id, who: nameIn(found.by), line: oneLine(found.text) };
}
/** How much the owner wrote in them, to tell what changed by their own hand. */
export const ownIn = (rows: readonly Topic[]) =>
  rows.reduce((sum, row) => sum + aboutOf(row).own, 0);

/** What was said and done in a topic, in the order it was. `id` is the entry's. */
export type Said = { id: string; revision: number; by: Voice; at: string } & (
  | {
      is: "message";
      message: Message;
      /** What it answers, unless that is the topic as a whole. */
      to?: Message;
      /** Other projects that read from here on, and nothing before it. */
      reads: readonly Share[];
    }
  | { is: "closed"; outcome: Resolution; changed: boolean; from?: Message }
  | { is: "reopened"; reason: string }
  | { is: "linked" | "made"; item: string; project: string | null }
  /** To an issue, or with none back among the topics about the project. */
  | { is: "moved"; item: string | null }
  | { is: "shared"; share: Share; from: "start" | "later" | "now" }
  | { is: "unshared"; share: Share }
);
export function saidIn({ d, entries }: Written): Said[] {
  const messages = new Map(d.messages.map((m) => [m.id, m]));
  const outcomes = new Map(d.resolutions.map((r) => [r.id, r]));
  const shares = new Map(d.shares.map((s) => [s.id, s]));
  let closed = false;
  return entries.flatMap((e): Said[] => {
    const { id, revision, by, at } = e;
    const mark = { id, revision, by, at };
    switch (e.type) {
      case "start":
      case "reply": {
        const message = messages.get(id);
        if (!message) return [];
        const to = message.to && message.to !== d.id ? messages.get(message.to) : undefined;
        const reads = sharedWith(d).filter((s) => s.since === revision && s.revision !== s.since);
        return [{ ...mark, is: "message", message, ...(to ? { to } : {}), reads }];
      }
      case "resolve": {
        const outcome = outcomes.get(id);
        if (!outcome) return [];
        const changed = closed;
        closed = true;
        const from = outcome.answer ? messages.get(outcome.answer) : undefined;
        return [{ ...mark, is: "closed", outcome, changed, ...(from ? { from } : {}) }];
      }
      case "reopen":
        closed = false;
        return [{ ...mark, is: "reopened", reason: e.reason }];
      case "link":
      case "followUp": {
        const is = e.type === "link" ? "linked" : "made";
        return [{ ...mark, is, item: e.item, project: e.project ?? null }];
      }
      case "move":
        return [{ ...mark, is: "moved", item: e.item }];
      case "share": {
        const share = shares.get(id);
        if (!share) return [];
        const from = share.since === 1 ? "start" : share.since === revision ? "now" : "later";
        return [{ ...mark, is: "shared", share, from }];
      }
      case "unshare": {
        const share = shares.get(e.share);
        return share ? [{ ...mark, is: "unshared", share }] : [];
      }
      default:
        // That somebody has seen a message stands with that message.
        return [];
    }
  });
}

/** What the owner hasn't read, oldest first. */
export const newIn = (w: Written, seen: ReadonlySet<string> | undefined): readonly string[] =>
  seen ? unreadIn(aboutOf(w).others, seen).map((x) => x.id) : [];
/** Where a topic opens: at the first that is new and to the owner, or else the first that is new. */
export function firstNew(w: Written, seen: ReadonlySet<string> | undefined) {
  const fresh = newIn(w, seen);
  const theirs = toOwner(w.d);
  return fresh.find((id) => theirs.has(id)) ?? fresh[0];
}

/** Agents among themselves, one message after the other, that show as one line (B148). */
export type Run = {
  /** What it goes by: the first message of it. */
  id: string;
  ids: readonly string[];
  /** Who wrote them, those that began first. */
  who: readonly string[];
};
/** Fewer than this are quicker read than opened. */
const shortest = 5;
/** So many at the end always show, since that is where a topic is now. */
const shownLast = 3;
/**
 * The long runs of messages between agents. Whatever the owner wrote and whatever is for them is in
 * none, nor is the opening message or anything that was done in between.
 */
export function runsIn(w: Written): Run[] {
  const theirs = toOwner(w.d);
  const last = new Set(w.d.messages.slice(-shownLast).map((m) => m.id));
  const runs: Message[][] = [];
  let run: Message[] = [];
  for (const one of saidIn(w)) {
    const folds =
      one.is === "message" &&
      !mine(one.by) &&
      !theirs.has(one.id) &&
      !last.has(one.id) &&
      // Where another project begins to read is a line of its own.
      !one.reads.length &&
      one.id !== w.d.id;
    if (folds) {
      if (!run.length) runs.push(run);
      run.push(one.message);
    } else run = [];
  }
  return runs
    .filter((all) => all.length >= shortest)
    .map((all) => ({
      id: all[0]?.id ?? "",
      ids: all.map((m) => m.id),
      who: [...new Set(all.map((m) => nameIn(m.by)))],
    }));
}
/** What stands over a line of a topic, and whether a message begins a group of its writer's. */
export type Place = { day?: string; fresh?: true; first?: true };
/**
 * Where a chat has its days, its one line over what is new, and the names (B148). A message goes on
 * from the one above when the same agent wrote both and both are for the same reader, so whom it's
 * for is always said where that changes. `folded` has the messages that don't show, but for the first
 * of each run, in whose place the line of the run stands.
 */
export function placesIn(
  { d }: Written,
  flow: readonly Said[],
  o: { fresh: ReadonlySet<string>; runs: readonly Run[]; folded: ReadonlySet<string>; now: number },
): ReadonlyMap<string, Place> {
  const [theirs, others] = [toOwner(d), toAgents(d)];
  const begins = new Map(o.runs.map((run) => [run.id, run]));
  const places = new Map<string, Place>();
  let day: string | undefined;
  /** Whether there was something to read above, and whether the last of it was new. */
  let read = false;
  let isNew = false;
  let above = "";
  for (const one of flow) {
    const run = begins.get(one.id);
    const folds = o.folded.has(one.id);
    if (folds && !run) continue;
    const place: Place = {};
    if (one.is === "message" || one.is === "closed" || one.is === "reopened") {
      // The line of a run says how many of it are new, and the first of them needn't be.
      const news = (folds ? (run?.ids ?? []) : [one.id]).some((id) => o.fresh.has(id));
      if (news && !isNew && read) place.fresh = true;
      if (!mine(one.by)) isNew = news;
      read = true;
    }
    const said = daySaid(one.at, o.now);
    if (said !== day) place.day = said;
    day = said;
    const line = !!run || (one.is === "message" && one.reads.length > 0);
    const by = one.by.kind === "Agent" ? [fold(one.by.name), one.by.project, one.by.grant] : "";
    const whom = [theirs.has(one.id), others.get(one.id)];
    const group = one.is === "message" && !folds ? JSON.stringify([by, whom]) : "";
    if (!group || line || place.day || place.fresh || group !== above) place.first = true;
    above = group;
    places.set(one.id, place);
  }
  return places;
}
/** The agents of a topic by a number each, those who wrote first first, to tell them apart by color. */
export function huesIn({ messages }: Discussion): (by: Voice) => number {
  const known: string[] = [];
  const key = (by: Voice) => (by.kind === "Agent" ? `${by.project ?? ""}/${fold(by.name)}` : "");
  for (const { by } of messages)
    if (by.kind === "Agent" && !known.includes(key(by))) known.push(key(by));
  return (by) => Math.max(known.indexOf(key(by)), 0) % hues;
}
const hues = 6;
/** "38 messages between Nav and App", or "6 messages from Nav". */
export function runWords({ ids, who }: Run) {
  const shown = who.length > named + 1 ? who.slice(0, named) : who;
  const left = who.length - shown.length;
  const names = list([...shown, ...(left ? [`${left} others`] : [])]);
  return `${ids.length} messages ${who.length > 1 ? "between" : "from"} ${names}`;
}

const list = (parts: readonly string[]) =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
/** Who takes part: everyone who wrote, and whom it was put to. */
export const peopleIn = (w: Written) =>
  aboutOf(w).people.map((p) => ({ name: nameIn(p), wrote: p.wrote }));
/** That many are named. The rest are counted, so that it has room on one line. */
const named = 3;
/** "Builder, Planner and you", or "App, Systems, Nav and 27 others". */
export function peopleWords(w: Written) {
  const { people } = aboutOf(w);
  const others = people.filter((p) => p.kind !== "Owner").map(nameIn);
  if (!others.length) return "Only you so far";
  const shown = others.length > named + 1 ? others.slice(0, named) : others;
  const left = others.length - shown.length;
  const you = people.some((p) => p.kind === "Owner");
  return list([...shown, ...(left ? [`${left} others`] : []), ...(you ? ["you"] : [])]);
}
/** What a topic waits for, or that it is closed. News waits for nothing. */
export function standsWords(d: Discussion) {
  if (d.state === "none") return "";
  if (d.state === "resolved") return "Closed";
  const decides = d.kind === "decision";
  if (d.answered) return decides ? "Answered, but not decided yet" : "Answered, but still open";
  if (!d.to && decides) return "Nobody has decided yet";
  // Somebody may have answered without saying that it settles anything.
  if (!d.to) return d.messages.length > 1 ? "Still open" : "Nobody has answered yet";
  if (mine(d.to as Voice)) return `Waiting for your ${decides ? "decision" : "answer"}`;
  return `Waiting for ${nameIn(d.to)} to ${decides ? "decide" : "answer"}`;
}

/** What a topic needs of its project: the issues by ID with their keys, and who works there. */
export const issuesIn = perProject((p) => {
  const { items } = workspace(p);
  return { items, keys: itemKeys(p), names: namesIn([], items.values()) };
});
/** The other projects that write in a project's topics, since those are shared with them. */
export const guestsOf = (talk: Talk) =>
  new Set([...talk.topics.values()].flatMap((w) => [...aboutOf(w).projects]));
/** The names Hub knows in a project, which a message there can mean. */
export function namesFor(p: Project, talk: Talk): Set<string> {
  const known = new Set(issuesIn(p).names);
  for (const w of talk.topics.values())
    for (const { kind, name } of aboutOf(w).people) if (kind === "Agent") known.add(name);
  return known;
}
