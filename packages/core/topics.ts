import type { Project } from "../contracts";
import type {
  DiscussionEntry,
  DiscussionResult,
  DiscussionsWaiting,
  Voice,
} from "../contracts/discussions";
import { namesIn } from "./discussionInbox";
import {
  type Discussion,
  fold,
  linkedTo,
  type Message,
  messageLinks,
  type Resolution,
  readDiscussion,
  type Share,
  seenFrom,
  sharedWith,
} from "./discussions";
import { itemKeys } from "./keys";
import { agentName, personName } from "./requests";
import { perProject } from "./tiers";
import { workspace } from "./work";

/*
 * What Messages shows (B135, W21): the discussions of every project as topics, the one last written
 * in first, and one of them as what was said and done in it, in order. Pure.
 */

type Read = Extract<DiscussionResult, { ok: true }>;
type Kept = NonNullable<Read["kept"]>;
/** One topic as it was read: what is written in it, and what that comes to. */
type Written = { entries: readonly DiscussionEntry[]; d: Discussion };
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

/** Why a topic waits for the owner: it asks them, somebody named them, or they were answered. */
export type Waits = "asks" | "names" | "answers";
const reasons: Record<string, Waits> = {
  question: "asks",
  decision: "asks",
  answer: "answers",
  mention: "names",
};
/** What weighs most when there are several. */
const weight: Record<Waits, number> = { asks: 2, answers: 1, names: 0 };
export const waitsWords: Record<Waits, string> = {
  asks: "Waiting for your answer",
  answers: "Answered you",
  names: "Mentioned you",
};
export type Waiting = DiscussionsWaiting[number];
export const waitsFor = ({ event }: Pick<Waiting, "event">): Waits =>
  reasons[event.slice(0, event.indexOf("@"))] ?? "names";

/** A row of the list. */
export type Topic = Written & {
  id: string;
  /** The project it lives in. */
  project: Project;
  /** That one and those it is shared with, for the choice of projects. */
  projects: readonly string[];
  /** Who wrote last, and the start of it on one line. */
  who: string;
  line: string;
  at: number;
  /** Messages and outcomes that are new to the owner. A muted topic has none. */
  fresh: number;
  waits?: Waits;
  /** Somebody replied to the owner's own words, which waits for nothing and is new to them. */
  replied?: true;
};
const lineLimit = 200;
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
  /** What others said, with what each is called in the entries. */
  others: readonly { id: string; revision: number }[];
  /** The messages among those that reply to the owner's own words. */
  toOwner: ReadonlySet<string>;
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
  const said = [
    ...d.messages.map((m) => ({ ...m, text: m.body })),
    ...d.resolutions.map((r) => ({ ...r, text: r.text })),
  ].sort((a, b) => a.revision - b.revision);
  const last = said.at(-1);
  const own = new Set(d.messages.flatMap((m) => (mine(m.by) ? [m.id] : [])));
  const value: About = {
    last: {
      by: last?.by ?? d.by,
      at: Date.parse(last?.at ?? d.at),
      text: (last?.text ?? "").replace(/\s+/g, " ").trim().slice(0, lineLimit),
    },
    projects: sharedWith(d).map((s) => s.project),
    people: [...people.values()],
    agents: new Set(
      [...people.values()].flatMap((p) => (p.kind === "Agent" ? [fold(p.name)] : [])),
    ),
    others: said.filter((x) => !mine(x.by)).map(({ id, revision }) => ({ id, revision })),
    toOwner: new Set(d.messages.flatMap((m) => (!mine(m.by) && own.has(m.to ?? "") ? [m.id] : []))),
    own: entries.filter((e) => mine(e.by)).length,
  };
  about.set(d, value);
  return value;
}

/** Every topic of the projects that were read, the one last written in first. */
export function topicRows(
  read: readonly { project: Project; talk: Talk }[],
  waiting: readonly Waiting[] = [],
): Topic[] {
  const waits = new Map<string, Waits>();
  for (const w of waiting) {
    const had = waits.get(w.discussion);
    const why = waitsFor(w);
    if (!had || weight[why] > weight[had]) waits.set(w.discussion, why);
  }
  return read
    .flatMap(({ project, talk: { topics, seen, muted } }) =>
      [...topics].map(([id, w]): Topic => {
        const { last, projects, others, toOwner } = aboutOf(w);
        const why = waits.get(id);
        const fresh = seen && !muted.has(id) ? others.filter((x) => !seen.has(x.id)) : [];
        return {
          ...{ id, project, projects: [project.id, ...projects], who: nameIn(last.by) },
          ...{ d: w.d, entries: w.entries, line: last.text, at: last.at },
          fresh: fresh.length,
          ...(why ? { waits: why } : fresh.some((x) => toOwner.has(x.id)) ? { replied: true } : {}),
        };
      }),
    )
    .sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}
/** How much is new to the owner in all of them, for the note in the menu. */
export const freshTopics = (rows: readonly Topic[]) =>
  rows.reduce((sum, row) => sum + row.fresh, 0);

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
export type TopicFilter = { agent: string; show: TopicShow; words: string };
const names = (row: Written) => aboutOf(row).people.map(nameIn);
/**
 * The rows that match, in the order they are in. Every word has to be somewhere in a topic. A link
 * to a message finds its topic whatever the filters say.
 */
export function findTopics(rows: readonly Topic[], { agent, show, words }: TopicFilter): Topic[] {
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
    if (name && !facts.agents.has(name)) return false;
    if (show === "new" && !row.fresh) return false;
    if (show === "waits" && !row.waits) return false;
    if (show === "open" && d.state !== "open") return false;
    if (show === "closed" && d.state !== "resolved") return false;
    if (!holds) return true;
    facts.words ??= fold(
      [
        ...[d.subject, ...names(row), ...d.messages.map((m) => m.body)],
        ...d.resolutions.flatMap((r) => [r.text, r.rationale, r.ended?.reason ?? ""]),
      ].join("\n"),
    );
    return holds(facts.words);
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
export function hitIn({ d }: Written, words: string) {
  const [link] = messageLinks(words);
  const holds = holding(words);
  const has = (by: Voice, text: string) => !!holds?.(fold(`${nameIn(by)}\n${text}`));
  const m = d.messages.find((one) => (link ? one.id === link.message : has(one.by, one.body)));
  const r =
    link || m ? undefined : d.resolutions.find((r) => has(r.by, `${r.text}\n${r.rationale}`));
  const found = m ? { ...m, text: m.body } : r;
  if (!found) return undefined;
  const line = found.text.replace(/\s+/g, " ").trim().slice(0, lineLimit);
  return { id: found.id, who: nameIn(found.by), line };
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

/** The first message or outcome that is new to the owner. */
export const firstNew = (w: Written, seen: ReadonlySet<string> | undefined) =>
  seen && aboutOf(w).others.find((x) => !seen.has(x.id))?.id;
/** Those that are new to the owner, oldest first. */
export const newIn = (w: Written, seen: ReadonlySet<string> | undefined): readonly string[] =>
  seen ? aboutOf(w).others.flatMap((x) => (seen.has(x.id) ? [] : [x.id])) : [];
/**
 * How far the owner has read, when that is further than Hub knows: up to the last message before
 * one they haven't had in sight. Hub keeps it as one place in the topic, so what they jumped to
 * further on stays new until they have read what is before it.
 */
export function readTo(
  w: Written,
  seen: ReadonlySet<string> | undefined,
  sight: ReadonlySet<string>,
): number | undefined {
  if (!seen) return undefined;
  let to: number | undefined;
  for (const { id, revision } of aboutOf(w).others) {
    if (seen.has(id)) continue;
    if (!sight.has(id)) break;
    to = revision;
  }
  return to;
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
