import type { Voice } from "../contracts/discussions";
import type { Item } from "../contracts/work";
import { type Discussion, fold, type Message, type Resolution } from "./discussions";

/**
 * What in a project's discussions is for one reader (PH-15, ADR 0059): what
 * waits on them, and news of what they take part in. Worked out from the entries
 * when it is read. Only what was given out, dealt with, followed and muted is kept.
 */

/** The owner, or an agent by its name and the grant it reads with. */
export type Reader = { kind: "Owner" } | { kind: "Agent"; name: string; grant?: string };
/** An entry that Hub gave to a reader: when, and how far the discussion was then. */
export type Receipt = { entry: string; reader: string; revision: number; at: string };
export type Watch = { discussion: string; how: "follow" | "mute"; from: number };
/** What the reader's name has dealt with, by the event's name. */
export type Dealt = { event: string; agent: string; at: string };

type Kind =
  /** Put to someone, or to anyone, and not answered. */
  | "question"
  | "decision"
  /** A message that names the reader. */
  | "mention"
  /** A reply given as the answer to the reader's question, for the reader to settle. */
  | "answer"
  /** News: another reply to the reader, an outcome, a reopening, a message in a followed discussion. */
  | "reply"
  | "outcome"
  | "reopened"
  | "message";
export type Notice = {
  /** Its name. It stays the same, and what asks again has another. */
  event: string;
  kind: Kind;
  state: "waiting" | "info";
  discussion: Discussion;
  /** The message it is about; for an outcome or a reopening, see `resolution`. */
  message: Message | null;
  resolution: Resolution | null;
  by: Voice;
  at: string;
  /** Who it waits on, or null for anyone and for news. */
  to: Discussion["to"];
  /** Whether it is for the reader. A question to someone else is there for a coordinator. */
  mine: boolean;
};

/** How a reader is kept: the owner, or an agent's name without regard to case. */
export const readerKey = (r: { kind: string; name?: string }) =>
  r.kind === "Owner" ? "owner" : `agent/${fold(r.name ?? "")}`;
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * Who a text mentions: `@` and a name, up to where the name ends. Of two names
 * that fit in one place the longer one is meant. `names` are those Hub knows.
 */
export function mentions(text: string, names: Iterable<string>) {
  const found = new Set<string>();
  if (!text.includes("@")) return found;
  const known = [...new Set([...names].map(fold))].sort((a, b) => b.length - a.length);
  if (!known.length) return found;
  const word = "[\\p{L}\\p{N}_]";
  const any = known.map(literal).join("|");
  const at = new RegExp(`(?<!${word})@(${any})(?!${word}|-${word})`, "gu");
  for (const [, name] of fold(text).matchAll(at)) if (name) found.add(name);
  return found;
}
/** The owner's name in a mention. */
const ownerName = "Owner";
/** The names a mention can mean: the owner's, and the agents Hub knows here. */
export function namesIn(discussions: readonly Discussion[], items: Iterable<Item> = []) {
  const names = new Set([ownerName]);
  const add = (v: { kind: string; name?: string } | null | undefined) => {
    if (v?.kind === "Agent" && v.name) names.add(v.name);
  };
  for (const d of discussions) {
    add(d.to);
    for (const m of d.messages) add(m.by);
    for (const r of d.resolutions) add(r.by);
  }
  for (const { assignee, worker, reviewer } of items)
    for (const who of [assignee, worker, reviewer]) add(who);
  return names;
}
/**
 * The entry a question stands on: its opening, or the outcome that was last
 * reopened. A question that is reopened asks again, under another name.
 */
function round(d: Discussion) {
  return d.resolutions.filter((r) => r.ended?.how === "reopened").at(-1)?.id ?? d.id;
}

/** Everything in one discussion that is for a reader, oldest first. `receipts` are the reader's. */
function noticesIn(
  d: Discussion,
  reader: Reader,
  names: Iterable<string>,
  kept: { receipts: readonly Receipt[]; dealt: readonly Dealt[]; watch?: Watch | undefined },
): Notice[] {
  const me = readerKey(reader);
  const isMe = (v: { kind: string; name?: string } | null) => !!v && readerKey(v) === me;
  // Written through this grant, in any of its sessions, or by the owner.
  const wrote = (v: Voice) =>
    isMe(v) && (v.kind === "Owner" || reader.kind === "Owner" || v.grant === reader.grant);
  const known = [...names, reader.kind === "Owner" ? ownerName : reader.name];
  const myName = fold(reader.kind === "Owner" ? ownerName : reader.name);
  // The owner marks messages as seen instead. An agent may be called Owner.
  const dealt = new Set(
    reader.kind === "Owner"
      ? []
      : kept.dealt.filter((k) => fold(k.agent) === myName).map((k) => k.event),
  );
  const given = new Map(kept.receipts.map((r) => [r.entry, r.revision]));
  const muted = kept.watch?.how === "mute";
  const followed = kept.watch?.how === "follow" ? kept.watch.from : Number.POSITIVE_INFINITY;
  /** The last message the reader's name wrote here. */
  const wroteLast = Math.max(0, ...d.messages.filter((m) => isMe(m.by)).map((m) => m.revision));
  /** The reader has written since Hub gave it this, so it knew. */
  const knew = (entry: string) => (given.get(entry) ?? Number.POSITIVE_INFINITY) < wroteLast;
  const [opening] = d.messages;
  const asked = isMe(d.by);
  const tookPart = isMe(d.to) || wroteLast > 0 || kept.watch?.how === "follow";
  const out: Notice[] = [];
  const add = (kind: Kind, entry: string, more: Partial<Notice> & Pick<Notice, "by" | "at">) => {
    const event = `${kind}@${entry}`;
    if (dealt.has(event)) return;
    const row = { message: null, resolution: null, to: null, mine: true, ...more };
    out.push({ event, kind, state: "info", discussion: d, ...row });
  };
  const seen = (m: Message) =>
    m.acknowledged.some(isMe) || d.messages.some((x) => x.to === m.id && isMe(x.by));

  let questioned = false;
  if (d.kind !== "update" && d.state === "open" && !d.answered && opening) {
    const forMe = isMe(d.to);
    // To a namesake is still to this name. To anyone, it is not for whoever asked.
    const mine = forMe ? !wrote(d.by) : !d.to && !asked && reader.kind !== "Owner";
    const others = !!d.to && !forMe && !asked && reader.kind !== "Owner";
    // What was put to the owner stays until it is answered or settled, also when seen.
    const acknowledged =
      round(d) === d.id && reader.kind !== "Owner" && opening.acknowledged.some(isMe);
    if ((mine || others) && !acknowledged && (forMe || !muted)) {
      questioned = mine;
      const { by, at } = opening;
      add(d.kind, round(d), { state: "waiting", message: opening, by, at, to: d.to, mine });
    }
  }
  for (const m of d.messages) {
    if (wrote(m.by) || seen(m)) continue;
    // An outcome ends what was said before it.
    if (d.resolutions.some((r) => r.revision > m.revision)) continue;
    const { by, at } = m;
    const about = { message: m, by, at };
    const parent = d.messages.find((x) => x.id === m.to);
    if (mentions(m.body, known).has(myName)) {
      // The opening of a question is that question, until it is answered.
      if (m !== opening || (!questioned && !d.answered))
        add("mention", m.id, { ...about, state: "waiting", to: meAs(reader) });
    } else if (muted || isMe(m.by) || m === opening) {
      // Nothing more here for the reader.
    } else if (m.answer && asked)
      add("answer", m.id, { ...about, state: "waiting", to: meAs(reader) });
    else if (knew(m.id)) {
      // The reader has gone on from here.
    } else if (asked || isMe(parent?.by ?? null)) add("reply", m.id, about);
    else if (m.revision > followed) add("message", m.id, about);
  }
  const last = d.resolutions.at(-1);
  if (last && !muted && tookPart) {
    const { ended } = last;
    if (!ended) {
      if (!isMe(last.by) && !knew(last.id))
        add("outcome", last.id, { resolution: last, by: last.by, at: last.at });
    } else if (!questioned && !isMe(ended.by) && wroteLast < ended.revision)
      add("reopened", last.id, { resolution: last, by: ended.by, at: ended.at });
  }
  return out;
}
const meAs = (r: Reader): Discussion["to"] =>
  r.kind === "Owner" ? { kind: r.kind } : { kind: r.kind, name: r.name };

/**
 * What is for a reader in all of a project's discussions: first what waits on
 * the reader, then news, then what waits on others. Oldest first in each.
 */
export function notices(
  discussions: readonly Discussion[],
  reader: Reader,
  names: Iterable<string>,
  kept: {
    receipts: readonly Receipt[];
    dealt: readonly (Dealt & { id: string })[];
    watches: readonly Watch[];
  },
) {
  const known = [...names];
  const me = readerKey(reader);
  const mine = kept.receipts.filter((r) => r.reader === me);
  const dealt = new Map<string, Dealt[]>();
  for (const k of kept.dealt) dealt.set(k.id, [...(dealt.get(k.id) ?? []), k]);
  const watch = new Map(kept.watches.map((w) => [w.discussion, w]));
  const rank = (n: Notice) => (!n.mine ? 2 : n.state === "waiting" ? 0 : 1);
  return discussions
    .flatMap((d) =>
      noticesIn(d, reader, known, {
        receipts: mine,
        dealt: dealt.get(d.id) ?? [],
        watch: watch.get(d.id),
      }),
    )
    .sort(
      (a, b) => rank(a) - rank(b) || a.at.localeCompare(b.at) || a.event.localeCompare(b.event),
    );
}
/** Messages Hub has not given to a reader yet, leaving out what the reader's name wrote. */
export function unread(d: Discussion, reader: Reader, given: ReadonlySet<string>) {
  const me = readerKey(reader);
  return d.messages.filter((m) => readerKey(m.by) !== me && !given.has(m.id)).length;
}

export type DeliveryState = "acknowledged" | "delivered" | "queued" | "unavailable";
export type MessageDelivery = {
  to: { kind: "Owner" } | { kind: "Agent"; name: string };
  state: DeliveryState;
  at?: string;
};
/**
 * How far a message got with each one it is for: whoever it was put to, whoever
 * it replies to and whoever it mentions. `reach` says whether an open grant has
 * the name now. That something was given out says nothing about who is there.
 */
export function deliveries(
  d: Discussion,
  m: Message,
  names: Iterable<string>,
  kept: { receipts: readonly Receipt[]; dealt: readonly Dealt[] },
  reach: (name: string) => boolean,
): MessageDelivery[] {
  const known = [...names];
  const targets = new Map<string, MessageDelivery["to"]>();
  const add = (v: { kind: string; name?: string } | null | undefined) => {
    if (!v || readerKey(v) === readerKey(m.by)) return;
    if (v.kind === "Owner") targets.set(readerKey(v), { kind: "Owner" });
    else if (v.kind === "Agent" && v.name && !targets.has(readerKey(v)))
      targets.set(readerKey(v), { kind: "Agent", name: v.name });
  };
  if (m.id === d.id) add(d.to);
  add(d.messages.find((x) => x.id === m.to)?.by);
  for (const name of mentions(m.body, known))
    add(
      name === fold(ownerName)
        ? { kind: "Owner" }
        : { kind: "Agent", name: known.find((k) => fold(k) === name) ?? name },
    );
  return [...targets].map(([key, to]) => {
    const is = (v: Voice) => readerKey(v) === key;
    const kinds = ["mention", "answer", "reply", "message", "question", "decision"];
    const events = new Set(kinds.map((kind) => `${kind}@${m.id}`));
    const done = kept.dealt.find(
      (k) => to.kind === "Agent" && events.has(k.event) && fold(k.agent) === fold(to.name),
    );
    const seen = m.acknowledged.some(is) || d.messages.some((x) => x.to === m.id && is(x.by));
    if (done || seen) return { to, state: "acknowledged", ...(done ? { at: done.at } : {}) };
    const given = kept.receipts.find((r) => r.entry === m.id && r.reader === key);
    if (given) return { to, state: "delivered", at: given.at };
    return { to, state: to.kind === "Owner" || reach(to.name) ? "queued" : "unavailable" };
  });
}
