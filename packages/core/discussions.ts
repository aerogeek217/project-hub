import type { Project } from "../contracts";
import {
  type DiscussionAction,
  type DiscussionCommand,
  type DiscussionEntry,
  type DiscussionKind,
  discussionLimits,
  type Voice,
} from "../contracts/discussions";
import { drawsNothing } from "../contracts/requests";
import { author, Conflict, clip } from "./index";
import type { Judged } from "./levels";
import { plainWords } from "./plainWords";
import { agentTasks, ownerOf } from "./tiers";
import { applyWork, workspace } from "./work";

/**
 * The rules of a project's discussions (PH-12, ADR 0052). One can be about a single issue, and
 * then it stands there (B150, ADR 0079).
 */

type Refusal =
  /** Not something this discussion can take, or an ID it does not hold. */
  | "invalid"
  /** The owner was asked, or has decided: only the owner settles or reopens it. */
  | "owner"
  /** Only the owner, whoever asked and whoever was asked settle or reopen it. */
  | "party"
  /** Something was written since the caller read it. */
  | "changed"
  /** It is resolved. A new resolution has to name the one it replaces. */
  | "resolved"
  | "full"
  /** Others can read it now, and the writer did not say so. */
  | "audience"
  /** A choice for the owner is asked for in another way, wherever it is about an issue. */
  | "decide"
  /** Only the owner, whoever started it or an agent with full access moves it. */
  | "mover"
  /** The owner put it on its issue, so no agent takes it off. */
  | "placed"
  /** Agents have moved it as often as they can. */
  | "moves";
export class DiscussionError extends Error {
  constructor(public reason: Refusal) {
    super(reason);
  }
}
/** What is stored isn't a topic Hub can read, which another look doesn't change (B150). */
export class Unreadable extends Error {
  constructor(cause: unknown) {
    super("Stored messages can't be read", { cause });
  }
}
/** Why a write was refused, in plain words. */
export const discussionWords: Record<Refusal, string> = {
  invalid: "That doesn't fit this discussion as it is now. Read it again, then retry.",
  owner:
    "This was put to the owner, or the owner decided it, so only the owner settles or reopens it.",
  party: "Only the owner, whoever asked and whoever was asked can settle or reopen this.",
  changed: "Someone has written since you read it. Read the new messages first.",
  resolved:
    "This is already resolved. Reopen it, or give in replaces the ID of the outcome that yours replaces.",
  full: "This discussion is full. Start a new one and link the same work.",
  audience:
    "This discussion is shared with another project, which will read what you write. Look at who can read it, then send it with audience: shared.",
  decide:
    "On an issue you can write a remark or ask a question. If the owner has to choose something there, use decide.",
  mover:
    "Only the owner, whoever started this topic or an agent with full access can move it to an issue or back.",
  placed:
    "The owner chose the issue this topic is on, so only they can move it. If you think it belongs elsewhere, say so in a reply.",
  moves: `Agents have moved this topic ${discussionLimits.moves} times, which is as often as they can. Leave it where it is. The owner can still move it.`,
};
type Opening = Extract<DiscussionEntry, { type: "start" }>;
type Mark = { by: Voice; at: string };
export type Message = Mark & {
  id: string;
  /** Its place, from 1 for the opening message. It never changes. */
  number: number;
  /** The discussion's revision that wrote it. */
  revision: number;
  body: string;
  /** The message it replies to, or null for the opening one. */
  to: string | null;
  answer: boolean;
  acknowledged: Voice[];
  /** The work that its topic was about by then, which it may have been moved from since (B150). */
  on: string | null;
};
export type Resolution = Mark & {
  id: string;
  revision: number;
  text: string;
  rationale: string;
  answer: string | null;
  /** As for a message. */
  on: string | null;
  /**
   * How it stopped standing: reopened, with the reason, or replaced by a later one. `id` is the
   * entry that did it.
   */
  ended:
    | (Mark & {
        id: string;
        revision: number;
        how: "reopened" | "replaced";
        reason: string | null;
        /** As for a message. */
        on: string | null;
      })
    | null;
};
/** An issue that a topic was put on, or none, by its start or by a move (B150). */
export type Place = Mark & { id: string; revision: number; about: string | null };
/** Another project that may read and answer it, all of it or one agent there (PH-14). */
export type Share = Mark & {
  id: string;
  revision: number;
  project: string;
  name: string | null;
  /** It gives everything from this revision on. */
  since: number;
  ended: (Mark & { revision: number; how: "stopped" | "replaced" }) | null;
};
export type Discussion = Mark &
  Pick<Opening, "kind" | "to" | "audience"> & {
    id: string;
    /** The one it was given, or else the first line of its first message. */
    subject: string;
    /** Whether it was given one. */
    named: boolean;
    /** The issue it stands on, as it was started or last moved, or null for none (B150). */
    about: string | null;
    /**
     * Where it stood, from its start on, and the entry that put it there. The last one is `about`. A
     * guest is told of none.
     */
    places: Place[];
    revision: number;
    /** When it was last written to. */
    last: string;
    /** `none` for an update, which asks for nothing. */
    state: "open" | "resolved" | "none";
    /** A reply was given as the answer since it was started or last reopened. */
    answered: boolean;
    messages: Message[];
    /** The one that stands. */
    resolution: Resolution | null;
    /** Every one, oldest first. */
    resolutions: Resolution[];
    /**
     * Items linked to it, the one it stands on and those created from it. `project` is null for the
     * discussion's own.
     */
    items: (Mark & { id: string; created: boolean; project: string | null })[];
    shares: Share[];
    /** The project it is read from, when it is shared with that one, and how much came before. */
    guest: { project: string; hidden: number } | null;
  };
/**
 * Where a reader sits: null for the discussion's own project, or the project it is
 * shared with. `name` is the agent's, or null for the owner (PH-14, ADR 0060).
 */
export type Seat = { project: string | null; name: string | null };
/** The same participant: the owner, or an agent on the same grant in any session. */
function same(a: Voice, b: Voice) {
  return a.kind === "Agent" && b.kind === "Agent" ? a.grant === b.grant : a.kind === b.kind;
}
/** Names and search text compare without regard to case or Unicode form. */
export const fold = (text: string) => text.normalize("NFC").toLowerCase();

/** So much of a first line is a name. */
const lineLimit = 100;
/** The marks of a heading, a list or a quote, which say nothing by themselves. */
const marks = /^\s*(?:(?:#{1,6}|[-*>])\s+)+/;
/** What stands for the subject of a topic that has none: the first line that says something. */
export function firstLine(body: string) {
  const plain = body.split(/[\r\n\u2028\u2029]+/).map((one) => plainWords(one.replace(marks, "")));
  const line = plain.find((one) => !drawsNothing(one)) ?? body;
  const said = line.replace(/\s+/g, " ").trim();
  return said.length > lineLimit ? `${clip(said, lineLimit - 1).trimEnd()}…` : said;
}
/** The same for who can't read that message, so that the line says nothing of it (B150). */
export const untitled = "Shared with your project";
/** Who wrote something, as project history names them. */
export function voiceName(v: Voice) {
  return v.kind === "Owner"
    ? author({ actor: "Owner" })
    : author({ ...v, actor: v.kind, agent: v.name });
}
/** The same, with the project of an agent that wrote from another one (PH-14). */
export function whoFrom(
  v: Voice,
  title: (project: string) => string | undefined,
  name = voiceName,
) {
  const project = v.kind === "Agent" && v.project;
  return `${name(v)}${project ? ` from ${title(project) ?? "another project"}` : ""}`;
}
/**
 * A message as text to paste. It names IDs that never change, so it finds the
 * message after a restart, in the search field or in another message. It opens
 * nothing outside Hub.
 */
export const messageLink = (discussion: string, message: string) =>
  `hub:discussion/${discussion}/${message}`;
const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
/** The message links in a text, in order. */
export function messageLinks(text: string) {
  return [...text.matchAll(new RegExp(`hub:discussion/(${uuid})/(${uuid})`, "gi"))].map((m) => ({
    text: m[0],
    at: m.index,
    discussion: String(m[1]).toLowerCase(),
    message: String(m[2]).toLowerCase(),
  }));
}
/** A discussion as its entries leave it, in the order they were written. */
export function readDiscussion(entries: readonly DiscussionEntry[]): Discussion {
  const [first, ...rest] = entries;
  if (first?.type !== "start") throw new Conflict("unknown");
  const { id, by, at } = first;
  const { revision } = first;
  const opening = { id, number: 1, revision, by, at, body: first.body, to: null };
  const about = first.item ?? null;
  const d: Discussion = {
    id,
    by,
    at,
    kind: first.kind,
    subject: first.subject ?? firstLine(first.body),
    named: first.subject !== undefined,
    about,
    places: [{ id, by, at, revision, about }],
    to: first.to,
    audience: first.audience,
    revision,
    last: at,
    state: first.kind === "update" ? "none" : "open",
    answered: false,
    messages: [{ ...opening, answer: false, acknowledged: [], on: about }],
    resolution: null,
    resolutions: [],
    items: [],
    shares: [],
    guest: null,
  };
  for (const e of rest) {
    const mark = { by: e.by, at: e.at, revision: e.revision };
    d.revision = e.revision;
    // Moving it says nothing in it, so it doesn't come up again.
    if (e.type !== "move") d.last = e.at;
    switch (e.type) {
      case "reply":
        d.messages.push({
          ...mark,
          id: e.id,
          number: d.messages.length + 1,
          body: e.body,
          to: e.to,
          answer: e.answer ?? false,
          acknowledged: [],
          on: d.about,
        });
        // What was put to the owner is answered by the owner, whoever else replies.
        if (e.answer && (d.to?.kind !== "Owner" || e.by.kind === "Owner")) d.answered = true;
        break;
      case "acknowledge":
        d.messages.find((m) => m.id === e.message)?.acknowledged.push(e.by);
        break;
      case "resolve": {
        const on = d.about;
        if (d.resolution)
          d.resolution.ended = { ...mark, id: e.id, how: "replaced", reason: null, on };
        const { text, rationale, answer = null } = e;
        d.resolution = { ...mark, id: e.id, text, rationale, answer, on, ended: null };
        d.resolutions.push(d.resolution);
        d.state = "resolved";
        break;
      }
      case "reopen":
        if (d.resolution)
          d.resolution.ended = {
            ...{ ...mark, id: e.id, how: "reopened", reason: e.reason },
            on: d.about,
          };
        d.resolution = null;
        d.state = "open";
        d.answered = false;
        break;
      case "link":
      case "followUp":
        d.items.push({
          by: e.by,
          at: e.at,
          id: e.item,
          created: e.type === "followUp",
          project: e.project ?? null,
        });
        break;
      case "move":
        d.about = e.item;
        d.places.push({ ...mark, id: e.id, about: e.item });
        break;
      case "share": {
        const { project, name } = e.guest;
        // Sharing again with the same ones sets anew what they can read.
        for (const s of d.shares)
          if (!s.ended && s.project === project && fold(s.name ?? "") === fold(name ?? ""))
            s.ended = { ...mark, how: "replaced" };
        const since = d.messages.find((m) => m.id === e.from)?.revision ?? e.revision;
        d.shares.push({ ...mark, id: e.id, project, name, since, ended: null });
        break;
      }
      case "unshare": {
        const share = d.shares.find((s) => s.id === e.share);
        if (share) share.ended = { ...mark, how: "stopped" };
        break;
      }
    }
  }
  // Where it stands is work it is about, so whoever looks for that finds it.
  if (d.about && !d.items.some((i) => i.id === d.about && !i.project)) {
    const put = d.places.at(-1) ?? d;
    d.items.push({ by: put.by, at: put.at, id: d.about, created: false, project: null });
  }
  return d;
}
/** The move that put a topic where it is, or undefined when it began there. */
export const movedBy = (d: Pick<Discussion, "places">) =>
  d.places.length > 1 ? d.places.at(-1) : undefined;
/**
 * Whether a question is over. On an issue its answer ends it, and nobody has to resolve it (B150).
 * Elsewhere whoever asked settles it.
 */
export const isOver = (d: Discussion) =>
  d.state === "resolved" || (d.state === "open" && d.answered && d.about !== null);
/** Each time it was reopened, in order: the entry that did it, and why. */
export const reopeningsIn = (d: Discussion) =>
  d.resolutions.flatMap(({ ended }) =>
    ended?.how === "reopened" ? [{ ...ended, reason: ended.reason ?? "" }] : [],
  );
/** The projects and agents it is shared with now. */
export const sharedWith = (d: Discussion) => d.shares.filter((s) => !s.ended);
/**
 * A discussion as it may be read from a seat, or null when it may not be. This is
 * the one place that decides it, for the app, the tools and every write (PH-14).
 * A guest gets what was written from the message the sharing names, and no word of
 * what came before. Numbers stay as they are. Each project sees its own items only.
 */
export function seenFrom(d: Discussion, { project, name }: Seat): Discussion | null {
  const open = sharedWith(d).filter(
    (s) =>
      s.project === project && (s.name === null || name === null || fold(s.name) === fold(name)),
  );
  if (project !== null && !open.length) return null;
  const since = project === null ? 1 : Math.min(...open.map((s) => s.since));
  const shown = (x: { revision: number }) => x.revision >= since;
  const messages = d.messages.filter(shown);
  const ids = new Set(messages.map((m) => m.id));
  const here = (id: string | null) => (id !== null && ids.has(id) ? id : null);
  // The issue is its own project's, and so is what a guest wasn't given (B150).
  const on = (x: { on: string | null }) => ({ on: project === null ? x.on : null });
  const outcome = (r: Resolution) => ({
    ...{ ...r, answer: here(r.answer), ...on(r) },
    ended: r.ended && { ...r.ended, ...on(r.ended) },
  });
  return {
    ...d,
    ...(project === null ? {} : { about: null, places: [] }),
    subject: d.named || ids.has(d.id) ? d.subject : untitled,
    messages: messages.map((m) => ({ ...m, to: here(m.to), ...on(m) })),
    resolution: d.resolution && shown(d.resolution) ? outcome(d.resolution) : null,
    resolutions: d.resolutions.filter(shown).map(outcome),
    items: d.items.filter((i) => i.project === project),
    shares: d.shares.filter((s) => !s.ended || shown(s.ended)),
    guest: project === null ? null : { project, hidden: d.messages.length - messages.length },
  };
}
/**
 * Whether a seat can read an entry, or could before a sharing ended. Only then may
 * it know the entry's ID, and go on from there (PH-14).
 */
export function onceShown(d: Discussion, e: DiscussionEntry, seat: Seat) {
  const now = seenFrom(d, seat);
  if (now && entryShown(now, e)) return true;
  return d.shares.some((share) => {
    if (!share.ended || e.revision >= share.ended.revision) return false;
    const shares = d.shares.map((s) => (s === share ? { ...s, ended: null } : s));
    const then = seenFrom({ ...d, shares }, seat);
    return !!then && entryShown(then, e);
  });
}
/** Whether an entry is part of a discussion as `seenFrom` gave it. */
export function entryShown(d: Discussion, e: DiscussionEntry) {
  switch (e.type) {
    case "start":
    case "reply":
      return d.messages.some((m) => m.id === e.id);
    case "acknowledge":
      return d.messages.some((m) => m.id === e.message);
    case "resolve":
      return d.resolutions.some((r) => r.id === e.id);
    case "reopen":
      return d.resolutions.some((r) => r.id === e.resolution);
    case "link":
    case "followUp":
      return d.items.some((i) => i.id === e.item);
    case "move":
      return !d.guest;
    case "share":
    case "unshare":
      return d.shares.some((s) => s.id === (e.type === "share" ? e.id : e.share));
  }
}
/**
 * Refuses a caller who may not settle or reopen a discussion. What was put to
 * the owner, or decided by the owner, is the owner's alone. Otherwise it is for
 * whoever asked, by grant, or whoever was asked, by the name the asker gave.
 */
function authorize(d: Discussion, by: Voice) {
  if (by.kind === "Owner") return;
  if (d.to?.kind === "Owner" || d.resolution?.by.kind === "Owner")
    throw new DiscussionError("owner");
  const asked = d.to?.kind === "Agent" && fold(d.to.name) === fold(by.name);
  if (!asked && !same(d.by, by)) throw new DiscussionError("party");
}
/**
 * Whether the rules let whoever wrote this entry settle a topic, open it again or move it, after the
 * entries before it. A server that was taken over can say that an agent did (B106). What takes the
 * project or the names of all agents to know isn't judged here.
 */
export function canBe(before: readonly DiscussionEntry[], entry: DiscussionEntry): boolean {
  const { type, by } = entry;
  if (type !== "resolve" && type !== "reopen" && type !== "move") return true;
  let d: Discussion;
  try {
    d = readDiscussion(before);
  } catch {
    // Nobody settles or moves what isn't there, or what nobody can read.
    return false;
  }
  if (type === "move")
    return by.kind === "Owner" || !d.about || d.places.at(-1)?.by.kind !== "Owner";
  const stands = d.resolution?.id;
  if (type === "resolve" ? entry.replaces !== stands : entry.resolution !== stands) return false;
  if (d.kind === "update") return false;
  try {
    authorize(d, by);
    return true;
  } catch (error) {
    if (error instanceof DiscussionError) return false;
    throw error;
  }
}
/**
 * The entry an action writes, or why it is refused. `id` is the request's, `by`
 * comes from the connection, and `items` are those of the project it is written
 * from. `guest` is that project when the discussion is shared with it, `full` is an
 * agent's full access, and `others` says which projects it can be shared with. `waits` says whether
 * it waits for the owner, or would on other work, also when it names nobody (B150). `asksOwner` says
 * whether a text asks the owner, whom an agent may have left out of `to` (B184).
 */
export function nextEntry(
  entries: readonly DiscussionEntry[],
  a: DiscussionAction,
  write: {
    id: string;
    at: Date;
    by: Voice;
    items: ReadonlySet<string>;
    guest?: string | null;
    full?: boolean;
    others?: (project: string) => boolean;
    waits?: (d: Discussion, about?: string | null) => boolean;
    asksOwner?: ((text: string) => boolean) | undefined;
  },
): DiscussionEntry {
  const { id, guest = null } = write;
  const by = write.by.kind === "Agent" && guest ? { ...write.by, project: guest } : write.by;
  const entry = { id, revision: entries.length + 1, at: write.at.toISOString(), by };
  if (entries.some((e) => e.id === id)) throw new Conflict("replayed");
  if (a.type === "start") {
    const { type, item, subject, body, to = null, audience = "project" } = a;
    const asksOwner =
      by.kind === "Agent" && a.kind !== "update" && !to && !!write.asksOwner?.(body);
    // An agent that left out what kind it is and asks the owner means a question (B184).
    const kind = a.kind ?? (asksOwner ? "question" : "update");
    if (entries.length || (item && !write.items.has(item))) throw new DiscussionError("invalid");
    if (item && kind === "decision") throw new DiscussionError("decide");
    const said = { ...(subject === undefined ? {} : { subject }), ...(item ? { item } : {}) };
    return {
      ...entry,
      type,
      kind,
      body,
      to: asksOwner ? { kind: "Owner" } : to,
      audience,
      ...said,
    };
  }
  const whole = readDiscussion(entries);
  // A write can name only what its writer can read.
  const d = seenFrom(whole, { project: guest, name: by.kind === "Agent" ? by.name : null });
  if (!d) throw new Conflict("unknown");
  const asks = d.kind !== "update";
  /** The owner's by whoever has the issue, which is worked out and isn't in the entries. */
  const owners = () => by.kind !== "Owner" && !whole.to && !!write.waits?.(whole);
  // Whoever wrote this for one project should not find it read in another (PH-14).
  if ((a.type === "reply" || a.type === "reopen") && a.audience !== "shared")
    if (sharedWith(d).length) throw new DiscussionError("audience");
  switch (a.type) {
    case "reply": {
      const { audience: _, seen, ...said } = a;
      if (a.to && !d.messages.some((m) => m.id === a.to)) throw new DiscussionError("invalid");
      if (a.answer && !asks) throw new DiscussionError("invalid");
      if (whole.messages.length >= discussionLimits.messages) throw new DiscussionError("full");
      // The owner answers what was on their screen, and says what that was (B141).
      if (by.kind === "Owner" && a.answer && !seen) throw new DiscussionError("invalid");
      const news = by.kind === "Owner" && seen ? wroteSince(d, seen) : undefined;
      if (news?.messages.length || news?.outcome) throw new DiscussionError("changed");
      // What an agent says to a question of the owner's is a reply, and doesn't end it.
      if (said.answer && owners()) delete said.answer;
      return { ...entry, ...said, to: a.to ?? d.id };
    }
    case "acknowledge": {
      const message = d.messages.find((m) => m.id === a.message);
      if (!message || [message.by, ...message.acknowledged].some((v) => same(v, by)))
        throw new DiscussionError("invalid");
      return { ...entry, ...a };
    }
    case "resolve": {
      const { seen, ...outcome } = a;
      if (!asks) throw new DiscussionError("invalid");
      // An outcome that was not shared: say that there is one, and not whose it is.
      if (whole.resolution && !d.resolution) throw new DiscussionError("resolved");
      authorize(whole, by);
      if (owners()) throw new DiscussionError("owner");
      if (a.answer && !d.messages.some((m) => m.id === a.answer && m.id !== d.id))
        throw new DiscussionError("invalid");
      const standing = whole.resolution;
      if (standing && a.replaces !== standing.id) throw new DiscussionError("resolved");
      if (!standing && a.replaces) throw new DiscussionError("invalid");
      if (wroteAfter(entries, seen)) throw new DiscussionError("changed");
      if (whole.resolutions.length >= discussionLimits.resolutions)
        throw new DiscussionError("full");
      return { ...entry, ...outcome };
    }
    case "reopen": {
      const { audience: _, ...said } = a;
      if (!d.resolutions.some((r) => r.id === a.resolution)) throw new DiscussionError("invalid");
      if (d.resolution?.id !== a.resolution) throw new DiscussionError("changed");
      authorize(whole, by);
      // It could not be resolved again, by anyone.
      if (whole.resolutions.length >= discussionLimits.resolutions)
        throw new DiscussionError("full");
      return { ...entry, ...said };
    }
    case "link":
      if (!write.items.has(a.item) || d.items.some((i) => i.id === a.item))
        throw new DiscussionError("invalid");
      // Each project has room for its own, which are all it can see.
      if (d.items.length >= discussionLimits.items) throw new DiscussionError("full");
      return { ...entry, ...a, ...(guest ? { project: guest } : {}) };
    case "followUp":
      if (d.items.length >= discussionLimits.items) throw new DiscussionError("full");
      return { ...entry, type: "followUp", item: id, ...(guest ? { project: guest } : {}) };
    case "move":
      if (guest || a.item === d.about || (a.item && !write.items.has(a.item)))
        throw new DiscussionError("invalid");
      if (by.kind !== "Owner" && !write.full && !same(d.by, by)) throw new DiscussionError("mover");
      if (by.kind !== "Owner" && d.about && d.places.at(-1)?.by.kind === "Owner")
        throw new DiscussionError("placed");
      if (owners() && !write.waits?.(whole, a.item)) throw new DiscussionError("owner");
      if (by.kind !== "Owner" && movesIn(entries) >= discussionLimits.moves)
        throw new DiscussionError("moves");
      return { ...entry, ...a };
    case "share": {
      const { seen, ...shared } = a;
      // Only its own project shares it. A guest cannot pass it on.
      if (guest || !write.others?.(a.guest.project)) throw new DiscussionError("invalid");
      if (a.from && !d.messages.some((m) => m.id === a.from)) throw new DiscussionError("invalid");
      if (d.shares.length >= discussionLimits.shares) throw new DiscussionError("full");
      // What was written meanwhile would be shared too. From now on, none of it is.
      if (a.from && wroteAfter(entries, seen)) throw new DiscussionError("changed");
      return { ...entry, ...shared };
    }
    case "unshare":
      if (guest || !sharedWith(d).some((s) => s.id === a.share))
        throw new DiscussionError("invalid");
      return { ...entry, ...a };
  }
}
/** How often agents moved it. */
const movesIn = (entries: readonly DiscussionEntry[]) =>
  entries.filter((e) => e.type === "move" && e.by.kind !== "Owner").length;
/** Whether anything but a move came after a revision, or that is none it ever had (B150). */
const wroteAfter = (entries: readonly DiscussionEntry[], seen: number | undefined) =>
  seen === undefined ||
  seen > entries.length ||
  entries.some((e) => e.revision > seen && e.type !== "move");
/** What others than the owner have written since a revision, which the owner reads first (B141). */
export function wroteSince(d: Discussion, revision: number) {
  const theirs = (x: { revision: number; by: Voice }) =>
    x.revision > revision && x.by.kind !== "Owner";
  return {
    messages: d.messages.filter(theirs),
    outcome: d.resolutions.some((r) => theirs(r) || (r.ended && theirs(r.ended))),
  };
}
/**
 * What a command writes: its entry and, for a follow-up, the project with the
 * item it creates. That item follows the ordinary rules for new work. From an
 * agent it is a suggestion for the owner's triage, as its findings are (B59).
 * The caller stores both or neither. What is about an agent's own step is on the
 * owner's work above it, as a question for the owner is (B150).
 */
export function applyDiscussion(
  p: Project,
  entries: readonly DiscussionEntry[],
  cmd: DiscussionCommand,
  write: {
    client: string;
    by: Voice;
    now: Date;
    /** Whether the discussion is another project's, which shares it with this one. */
    guest?: boolean;
    /** Whether an agent that writes has full access. */
    full?: boolean;
    known?: (project: string) => boolean;
    /** Whether a question waits for the owner on its issue, or would on other work (B150). */
    waits: (d: Discussion, about?: string | null) => boolean;
    /** Whether a text by an agent asks the owner, by the names that are known there (B184). */
    asksOwner?: (text: string) => boolean;
    /** How a follow-up's item is judged, as for any write (B63). */
    judged: Judged;
  },
): { entry: DiscussionEntry; project?: Project } {
  const { requestId, projectId, item, action: asked } = cmd;
  const { client, by, now } = write;
  const { items } = workspace(p);
  const step =
    asked.type === "start" || asked.type === "move" ? items.get(asked.item ?? "") : undefined;
  const said = step ? { ...asked, item: ownerOf(step, items, agentTasks(p)).id } : asked;
  const entry = nextEntry(entries, said, {
    id: requestId,
    at: now,
    by,
    items: new Set(items.keys()),
    guest: write.guest ? p.id : null,
    ...(write.full ? { full: true } : {}),
    waits: write.waits,
    asksOwner: write.asksOwner,
    others: (project) => project !== p.id && !!write.known?.(project),
  });
  if (!item) return { entry };
  const { expectedRevision, fields } = item;
  const creator = by.kind === "Agent" ? { kind: by.kind, name: by.name } : undefined;
  const action = {
    type: "create" as const,
    fields,
    // An agent's says that something needs doing, so it is a report (B64).
    ...(creator ? { creator, suggest: true as const, origin: "report" as const } : {}),
  };
  const work = { requestId, projectId, expectedRevision, action };
  return { entry, project: applyWork(p, work, client, now, creator?.name, write.judged) };
}
/** Discussions an item is linked to, or was created from, the last written to first. */
export function linkedTo(discussions: readonly Discussion[], item: string) {
  return discussions
    .filter((d) => d.items.some((i) => i.id === item))
    .sort((a, b) => b.last.localeCompare(a.last));
}
/**
 * Discussions that match, the last written to first. Every word of `text` has to
 * occur somewhere in one. `message` is the first message that holds them all.
 * A message link finds its message, whatever the filters say.
 */
export function findDiscussions(
  discussions: readonly Discussion[],
  filter: { text?: string; show?: "open" | "resolved"; kind?: DiscussionKind },
) {
  const [link] = messageLinks(filter.text ?? "");
  if (link)
    return discussions
      .filter((d) => d.id === link.discussion && d.messages.some((m) => m.id === link.message))
      .map((discussion): { discussion: Discussion; message: string | null } => ({
        discussion,
        message: link.message,
      }));
  const words = fold(filter.text ?? "")
    .split(/\s+/)
    .filter(Boolean);
  const holds = (...texts: string[]) => {
    const text = fold(texts.join("\n"));
    return words.every((w) => text.includes(w));
  };
  const name = (v: Voice) => (v.kind === "Owner" ? v.kind : v.name);
  return discussions
    .filter(
      (d) => !filter.show || (d.state !== "none" && isOver(d) === (filter.show === "resolved")),
    )
    .filter((d) => !filter.kind || d.kind === filter.kind)
    .filter((d) =>
      holds(
        d.subject,
        ...d.messages.flatMap((m) => [m.body, name(m.by)]),
        ...d.resolutions.flatMap((r) => [r.text, r.rationale, name(r.by), r.ended?.reason ?? ""]),
      ),
    )
    .sort((a, b) => b.last.localeCompare(a.last) || a.id.localeCompare(b.id))
    .map((discussion) => ({
      discussion,
      message: words.length
        ? (discussion.messages.find((m) => holds(m.body, name(m.by)))?.id ?? null)
        : null,
    }));
}
