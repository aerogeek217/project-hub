import { event, extended, type Project } from "../contracts";
import { type DiscussionEntry, discussionEntry } from "../contracts/discussions";
import { type Copied, message, type Newer, type Reached } from "../contracts/sync";
import { type AsSent, isStrange, Known } from "./byKey";
import { canBe } from "./discussions";
import { withKey } from "./index";
import { type Entry, same } from "./light";
import { haveText, isAt, writtenText } from "./synced";
import { type ChainsAt, distrusted, type Trusted } from "./trust";

/*
 * What comes in from outside, before anything of it counts (B106, ADR 0098). The server checks what
 * a computer sends and a computer what the server gives, each entry and message in the same way.
 *
 * A computer checks more. It believes the server nothing: each entry has to be signed by one of the
 * owner's computers, or be one that a key can write, and all of it has to follow what is here. Where
 * that isn't so nothing is taken, the project stops, and the owner decides.
 */

/** A text isn't what Hub writes. What it says is for whoever sent it. */
export class Unsound extends Error {}

/** Bytes of one entry or message, and how deep it's nested. What Hub writes has less than ten levels. */
export const soundMost = { bytes: 1_000_000, deep: 40 } as const;
/** Whether something is nested deeper than that. A host can't pass on what is some thousand levels deep. */
export const nested = (value: unknown, most: number): boolean =>
  typeof value === "object" &&
  value !== null &&
  (most === 0 || Object.values(value).some((one) => nested(one, most - 1)));
const bytes = new TextEncoder();
const tooLong = (text: string) =>
  text.length > soundMost.bytes ||
  (text.length * 3 > soundMost.bytes && bytes.encode(text).length > soundMost.bytes);
/** What a text says, or undefined where it isn't JSON. */
export const jsonIn = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
/**
 * Whether everything in `raw` is in what the contract made of it. That may add what was left out, and
 * leaves out spaces around a text, as it does when a catalog reads the same entry.
 */
const keeps = (raw: unknown, read: unknown): boolean =>
  raw !== null && typeof raw === "object" && !Array.isArray(raw)
    ? Object.entries(raw).every(([key, value]) =>
        keeps(value, (read as Record<string, unknown> | undefined)?.[key]),
      )
    : Array.isArray(raw)
      ? Array.isArray(read) && raw.length === read.length && raw.every((v, i) => keeps(v, read[i]))
      : typeof raw === "string" && typeof read === "string"
        ? raw.trim() === read.trim()
        : same(raw, read);
/** An entry of a history that comes at that number, or why it can't be one. */
export function entryFrom(text: string, revision: number): Entry {
  const no = (why: string) => new Unsound(`Entry ${revision} ${why}`);
  if (tooLong(text)) throw no("is too large.");
  const raw = jsonIn(text);
  if (raw === undefined) throw no("isn't JSON.");
  if (nested(raw, soundMost.deep)) throw no("is nested too deep.");
  // A field that is there twice would hide the first one from every check below.
  if (JSON.stringify(raw) !== text) throw no("isn't written as Hub writes it.");
  const { success, data: entry } = event.safeParse(raw);
  if (!success || !keeps(raw, entry)) throw no("isn't of a kind that is known here.");
  if (entry.revision !== revision) throw no("isn't the next one.");
  // Those belong to a computer (ADR 0092), and what was taken back is worked out by whoever reads.
  if (entry.location || entry.launch) throw no("says where something is on a computer.");
  if (entry.work && "note" in entry.work && typeof entry.work.note === "object")
    throw no("has only the start of its note.");
  if (entry.undone) throw no("has what is only worked out as it is read.");
  if (entry.work?.type === "undo" && entry.work.takes.some((one) => one >= revision))
    throw no("takes back what comes after it.");
  return entry;
}
/** Whether each of these begins with the project's fields as the one before it left them. */
export function follows(last: Entry["after"] | undefined, added: readonly Entry[]): boolean {
  let had: unknown = last;
  return added.every(({ before, after }) => {
    const fits = same(before, had);
    had = after;
    return fits;
  });
}
/** A message, and the topic that it's in. */
export type Said = { topic: string; entry: DiscussionEntry };
/** A message as a line of its list, and the other way round. The chain is made of these texts. */
export const textOf = (topic: string, record: unknown) => JSON.stringify([topic, record]);
export function messageFrom(text: string, n: number): Said {
  const no = (why: string) => new Unsound(`Message ${n} ${why}`);
  const raw = tooLong(text) ? undefined : jsonIn(text);
  if (nested(raw, soundMost.deep) || JSON.stringify(raw) !== text)
    throw no("is too large, or isn't written as Hub writes it.");
  const { data } = message.safeParse(raw);
  const { data: entry } = discussionEntry.safeParse(data?.[1]);
  if (!data || !entry) throw no("isn't of a kind that is known here.");
  // A topic that is shared stays on its computer, so nothing here is from or for another project.
  if (entry.type === "share" || entry.type === "unshare" || ("project" in entry && entry.project))
    throw no("is about another project.");
  if (entry.by.kind === "Agent" && entry.by.project) throw no("is from another project.");
  return { topic: data[0], entry };
}

/** Why a computer takes nothing of what the server gave. */
export type Doubt =
  /** It can't be read, or doesn't fit together. */
  | "unsound"
  /** What was here before isn't what the server has, or a signature isn't over what is there. */
  | "changed"
  /** It's from a computer that nobody the owner trusts has let in. */
  | "unknown"
  /** It's from a computer that was removed, and later than what still counts of it. */
  | "removed"
  /** It doesn't go as far as something that a computer that counts has seen. */
  | "behind"
  /** A newer Hub wrote it. */
  | "newer"
  /** It says that it's from a key, and no key can do that. */
  | "strange";
export class Doubtful extends Error {
  constructor(
    readonly doubt: Doubt,
    /** From which entry or message on, and the key of the computer in question. */
    readonly about: { revision?: number; said?: number; key?: string } = {},
    cause?: unknown,
  ) {
    super(`What the server gave is ${doubt}`, { cause });
  }
}

/** Whether a message is from no key, which always writes as an agent with that key, by the rules. */
const isStrangeSaid = ({ entry }: Said, before: readonly DiscussionEntry[]) =>
  entry.by.kind !== "Agent" || !withKey(entry.by.grant) || !canBe(before, entry);

/** A project as it is after these entries. What belongs to this computer stays. */
export function after(
  id: string,
  had: Project | undefined,
  added: readonly Entry[],
): Project | undefined {
  const last = added.at(-1);
  if (!last) return had;
  const { locations = [], cloudWork } = had ?? {};
  const here = { locations, ...(cloudWork ? { cloudWork } : {}) };
  const next = { ...last.after, ...here, id, revision: last.revision };
  return extended(had?.history ?? [], next, [...added]);
}
export type Arrived = { entries: Entry[]; messages: Said[] };
/** What a computer needs for it: the hash of a chain, a check of a signature, and whose count. */
export type Judges = {
  chained(chain: string, text: string): string;
  signed(key: string, text: string, signature: string): boolean;
  trusted: ReadonlyMap<string, Trusted>;
  /** The newest kind of entry that this Hub knows. */
  format: number;
  /** The latest that anything can have been written, by the clock here. */
  latest: number;
};
/** What this computer has of a project already. */
export type Here = {
  id: string;
  /** The server that it's joined to. */
  address: string;
  had: Project | undefined;
  /** A part of it as it went to others, since that's what they changed. */
  asSent?: AsSent | undefined;
  /** What was said in one of its topics so far. */
  topic?: ((id: string) => readonly DiscussionEntry[]) | undefined;
  /** How far it is, and the chains at any point up to there. */
  from: Reached;
  chainsAt: ChainsAt;
  /** The copy that it was read from. Another one was sent anew since. */
  copied?: Copied | undefined;
};
/** What the server gave of it: everything from there on. */
export type Got = Pick<Newer, "copy" | "at" | "entries" | "messages" | "written">;
type Place = readonly [number, number];
const isUpTo = ([revision, said]: Place, to: Reached) => revision <= to.revision && said <= to.said;

/** What the server gave of a project, once all of it was checked. Whatever is wrong throws `Doubtful`. */
export function arriving(here: Here, got: Got, judges: Judges): Arrived {
  const { id, from, had } = here;
  const { at: to, copy } = got;
  const { chained, signed, trusted } = judges;
  // A newer Hub may write what this one takes for no entry at all.
  const newer = got.written.find((one) => one.format > judges.format);
  if (newer) throw new Doubtful("newer", { revision: newer.from[0] + 1, key: newer.key });
  let [entries, messages]: [Entry[], Said[]] = [[], []];
  try {
    entries = got.entries.map((text, i) => entryFrom(text, from.revision + i + 1));
    messages = got.messages.map((text, i) => messageFrom(text, from.said + i + 1));
  } catch (cause) {
    if (cause instanceof Unsound) throw new Doubtful("unsound", {}, cause);
    throw cause;
  }
  const linked = (first: string, texts: readonly string[]) => {
    const all = [first];
    for (const text of texts) all.push(chained(all.at(-1) ?? "", text));
    return all;
  };
  const [chains, saidChains] = [
    linked(from.chain, got.entries),
    linked(from.saidChain, got.messages),
  ];
  /** The chains at a point in what is here or came, or nothing for one that is further. */
  const chainsAt: ChainsAt = ({ revision, said }) => {
    const before = here.chainsAt({
      ...{ revision: Math.min(revision, from.revision), said: Math.min(said, from.said) },
    });
    const chain = revision < from.revision ? before?.chain : chains[revision - from.revision];
    const saidChain = said < from.said ? before?.saidChain : saidChains[said - from.said];
    return chain === undefined || saidChain === undefined ? undefined : { chain, saidChain };
  };
  const reachedAt = ([revision, said]: Place): Reached | undefined => {
    const there = chainsAt({ revision, said });
    return there && { revision, said, ...there };
  };
  const end = reachedAt([to.revision, to.said]);
  if (!end || !isAt(end, to) || chains.length - 1 !== to.revision - from.revision)
    throw new Doubtful("changed", { revision: from.revision + 1 });
  if (saidChains.length - 1 !== to.said - from.said)
    throw new Doubtful("changed", { said: from.said + 1 });

  if (!same(copy, here.copied)) {
    // One of the owner's computers sent this copy, and it was the same as this one is up to there.
    const there = reachedAt([copy.to.revision, copy.to.said]);
    const about = { key: copy.key };
    if (copy.of.address !== here.address) throw new Doubtful("changed", about);
    // It comes after the one that was here, or somebody shows one from before that.
    const { n = 0 } = here.copied?.of ?? {};
    if (copy.of.n <= n) throw new Doubtful(copy.of.n < n ? "behind" : "changed", about);
    if (!there) throw new Doubtful("behind", about);
    if (!isAt(there, copy.to) || !signed(copy.key, haveText(copy.of, id, copy.to), copy.signature))
      throw new Doubtful("changed", about);
    const no = distrusted(trusted, id, copy, chainsAt);
    if (no) throw new Doubtful(no, about);
  }

  /** Up to where the ones before go. What a computer wrote at once is never inside of another. */
  let at: Place = [from.revision, from.said];
  const ofKeys: { entries: Set<number>; said: Set<number> } = {
    entries: new Set(got.entries.map((_, i) => from.revision + i + 1)),
    said: new Set(got.messages.map((_, i) => from.said + i + 1)),
  };
  for (const [n, one] of got.written.entries()) {
    const [start, stop] = [reachedAt(one.from), reachedAt(one.to)];
    const about = { revision: one.from[0] + 1, said: one.from[1] + 1, key: one.key };
    // What is here can end inside of the first one, as after a backup that was made in the middle of
    // it. Its hash is over all of it, so it says as much of the part that is here.
    const before = n === 0 && one.from[0] <= at[0] && one.from[1] <= at[1];
    const inOrder = before || (one.from[0] >= at[0] && one.from[1] >= at[1]);
    if (!start || !stop || !inOrder || stop.revision < start.revision || stop.said < start.said)
      throw new Doubtful("changed", about);
    if (before && (stop.revision < at[0] || stop.said < at[1]))
      throw new Doubtful("changed", about);
    // What was signed for an earlier copy is in this one only as far as it was sent with it.
    if (one.of && !isUpTo(one.to, copy.to)) throw new Doubtful("changed", about);
    const no = distrusted(trusted, id, { key: one.key, to: stop }, chainsAt);
    if (no) throw new Doubtful(no, about);
    if (
      !signed(one.key, writtenText(one.of ?? copy.of, id, start, stop, one.format), one.signature)
    )
      throw new Doubtful("changed", about);
    const first = Math.max(start.revision, from.revision);
    const wrote = entries.slice(first - from.revision, stop.revision - from.revision);
    // A project that never synced can have been changed in ways that no entry says.
    const last = entries[first - from.revision - 1] ?? had?.history.at(-1);
    if (first > 0 && !follows(last?.after, wrote)) throw new Doubtful("unsound", about);
    at = one.to;
    for (let n = start.revision + 1; n <= stop.revision; n++) ofKeys.entries.delete(n);
    for (let n = start.said + 1; n <= stop.said; n++) ofKeys.said.delete(n);
  }
  // What a computer took back counts as never written, so what comes after is judged by the rest.
  let known = new Known(had, here.asSent, judges.latest);
  let took = false;
  if (ofKeys.entries.size)
    for (const [i, entry] of entries.entries()) {
      const { revision, work } = entry;
      if (ofKeys.entries.has(revision)) {
        if (took)
          known = new Known(after(id, had, entries.slice(0, i)), here.asSent, judges.latest);
        took = false;
        if (isStrange(entry, known)) throw new Doubtful("strange", { revision });
      }
      known.add(entry);
      took ||= work?.type === "undo";
    }
  if (ofKeys.said.size) {
    const topics = new Map<string, DiscussionEntry[]>();
    for (const [i, one] of messages.entries()) {
      const said = from.said + i + 1;
      const topic = topics.get(one.topic) ?? [...(here.topic?.(one.topic) ?? [])];
      topics.set(one.topic, topic);
      if (ofKeys.said.has(said) && isStrangeSaid(one, topic))
        throw new Doubtful("strange", { said });
      topic.push(one.entry);
    }
  }
  return { entries, messages };
}
