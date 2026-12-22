import {
  type DiscussionAction,
  type DiscussionEntry,
  type DiscussionKind,
  discussionLimits,
  type Voice,
} from "../contracts/discussions";
import { Conflict } from "./index";

/** The rules of a project's discussions (PH-12, ADR 0052). */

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
  | "full";
export class DiscussionError extends Error {
  constructor(public reason: Refusal) {
    super(reason);
  }
}
type Opening = Extract<DiscussionEntry, { type: "start" }>;
type Mark = { by: Voice; at: string };
export type Message = Mark & {
  id: string;
  /** Its place, from 1 for the opening message. It never changes. */
  number: number;
  body: string;
  /** The message it replies to, or null for the opening one. */
  to: string | null;
  answer: boolean;
  acknowledged: Voice[];
};
export type Resolution = Mark & {
  id: string;
  text: string;
  rationale: string;
  answer: string | null;
  /** How it stopped standing: reopened, with the reason, or replaced by a later one. */
  ended: (Mark & { how: "reopened" | "replaced"; reason: string | null }) | null;
};
export type Discussion = Mark &
  Pick<Opening, "kind" | "subject" | "to" | "audience"> & {
    id: string;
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
    /** Items linked to it, and those created from it. */
    items: (Mark & { id: string; created: boolean })[];
  };
/** The same participant: the owner, or an agent on the same grant in any session. */
function same(a: Voice, b: Voice) {
  return a.kind === "Agent" && b.kind === "Agent" ? a.grant === b.grant : a.kind === b.kind;
}
/** Names and search text compare without regard to case or Unicode form. */
const fold = (text: string) => text.normalize("NFC").toLowerCase();

/** A discussion as its entries leave it, in the order they were written. */
export function readDiscussion(entries: readonly DiscussionEntry[]): Discussion {
  const [first, ...rest] = entries;
  if (first?.type !== "start") throw new Conflict("unknown");
  const { id, by, at } = first;
  const opening = { id, number: 1, by, at, body: first.body, to: null };
  const d: Discussion = {
    id,
    by,
    at,
    kind: first.kind,
    subject: first.subject,
    to: first.to,
    audience: first.audience,
    revision: first.revision,
    last: at,
    state: first.kind === "update" ? "none" : "open",
    answered: false,
    messages: [{ ...opening, answer: false, acknowledged: [] }],
    resolution: null,
    resolutions: [],
    items: [],
  };
  for (const e of rest) {
    const mark = { by: e.by, at: e.at };
    d.revision = e.revision;
    d.last = e.at;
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
        });
        if (e.answer) d.answered = true;
        break;
      case "acknowledge":
        d.messages.find((m) => m.id === e.message)?.acknowledged.push(e.by);
        break;
      case "resolve": {
        if (d.resolution) d.resolution.ended = { ...mark, how: "replaced", reason: null };
        const { text, rationale, answer = null } = e;
        d.resolution = { ...mark, id: e.id, text, rationale, answer, ended: null };
        d.resolutions.push(d.resolution);
        d.state = "resolved";
        break;
      }
      case "reopen":
        if (d.resolution) d.resolution.ended = { ...mark, how: "reopened", reason: e.reason };
        d.resolution = null;
        d.state = "open";
        d.answered = false;
        break;
      case "link":
      case "followUp":
        d.items.push({ ...mark, id: e.item, created: e.type === "followUp" });
        break;
    }
  }
  return d;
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
 * The entry an action writes, or why it is refused. `id` is the request's, `by`
 * comes from the connection, and `items` are the project's.
 */
export function nextEntry(
  entries: readonly DiscussionEntry[],
  a: DiscussionAction,
  write: { id: string; at: Date; by: Voice; items: ReadonlySet<string> },
): DiscussionEntry {
  const { id, by } = write;
  const entry = { id, revision: entries.length + 1, at: write.at.toISOString(), by };
  if (entries.some((e) => e.id === id)) throw new Conflict("replayed");
  if (a.type === "start") {
    if (entries.length) throw new DiscussionError("invalid");
    return { ...entry, ...a };
  }
  const d = readDiscussion(entries);
  const asks = d.kind !== "update";
  switch (a.type) {
    case "reply": {
      const to = a.to ?? d.id;
      if (!d.messages.some((m) => m.id === to)) throw new DiscussionError("invalid");
      if (a.answer && !asks) throw new DiscussionError("invalid");
      if (d.messages.length >= discussionLimits.messages) throw new DiscussionError("full");
      return { ...entry, ...a, to };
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
      authorize(d, by);
      if (a.answer && !d.messages.some((m) => m.id === a.answer && m.id !== d.id))
        throw new DiscussionError("invalid");
      if (d.resolution && a.replaces !== d.resolution.id) throw new DiscussionError("resolved");
      if (!d.resolution && a.replaces) throw new DiscussionError("invalid");
      if (seen !== d.revision) throw new DiscussionError("changed");
      if (d.resolutions.length >= discussionLimits.resolutions) throw new DiscussionError("full");
      return { ...entry, ...outcome };
    }
    case "reopen":
      if (!d.resolutions.some((r) => r.id === a.resolution)) throw new DiscussionError("invalid");
      if (d.resolution?.id !== a.resolution) throw new DiscussionError("changed");
      authorize(d, by);
      return { ...entry, ...a };
    case "link":
      if (!write.items.has(a.item) || d.items.some((i) => i.id === a.item))
        throw new DiscussionError("invalid");
      if (d.items.length >= discussionLimits.items) throw new DiscussionError("full");
      return { ...entry, ...a };
    case "followUp":
      if (d.items.length >= discussionLimits.items) throw new DiscussionError("full");
      return { ...entry, type: "followUp", item: id };
  }
}
/**
 * Discussions that match, the last written to first. Every word of `text` has to
 * occur somewhere in one. `message` is the first message that holds them all.
 */
export function findDiscussions(
  discussions: readonly Discussion[],
  filter: { text?: string; show?: "open" | "resolved"; kind?: DiscussionKind },
) {
  const words = fold(filter.text ?? "")
    .split(/\s+/)
    .filter(Boolean);
  const holds = (...texts: string[]) => {
    const text = fold(texts.join("\n"));
    return words.every((w) => text.includes(w));
  };
  const name = (v: Voice) => (v.kind === "Owner" ? v.kind : v.name);
  return discussions
    .filter((d) => !filter.show || d.state === filter.show)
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
