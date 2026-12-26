import type { Voice } from "../contracts/discussions";
import type { Item } from "../contracts/work";
import {
  type Discussion,
  fold,
  isOver,
  type Message,
  movedBy,
  type Resolution,
  sharedWith,
} from "./discussions";
import { isNews, overWith, putTo, type Spot } from "./issueTalk";

/**
 * What in a project's discussions is for one reader (PH-15, ADR 0059): what
 * waits on them, and news of what they take part in. Worked out from the entries
 * when it is read. Only what was given out, dealt with, followed and muted is kept.
 */

/**
 * The owner, or an agent by its name and the grant it reads with. `project` is
 * where it reads from when the discussion is shared with that project (PH-14).
 * With a `session` only what that one wrote is its own, and another one of its name
 * is someone else (B180).
 */
export type Reader =
  | { kind: "Owner" }
  | {
      kind: "Agent";
      name: string;
      grant?: string;
      session?: string | undefined;
      project?: string | null;
    };
/** An entry that Hub gave to a reader: when, and how far the discussion was then. */
export type Receipt = { entry: string; reader: string; revision: number; at: string };
export type Watch = { discussion: string; how: "follow" | "mute"; from: number };
/** What an agent's name has dealt with, by the event's name, and from which other project. */
export type Dealt = { event: string; agent: string; at: string; project?: string | undefined };

type Kind =
  /** Put to someone, or to anyone, and not answered. */
  | "question"
  | "decision"
  /** A message that names the reader. */
  | "mention"
  /** A reply given as the answer to the reader's question, for the reader to settle. */
  | "answer"
  /**
   * News: another reply to the reader, an outcome, a reopening, a message in a followed discussion.
   * An outcome or a reopening of what the owner asked waits until they have read it.
   */
  | "reply"
  | "outcome"
  | "reopened"
  | "message"
  /** News: it is shared with the reader's project. */
  | "shared";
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
  /**
   * Who it waits on, or null for anyone and for news. A question on an issue that names nobody
   * waits on whoever has the issue (B150).
   */
  to: Discussion["to"];
  /** Whether it is for the reader. A question to someone else is there for a coordinator. */
  mine: boolean;
};

type Named = { kind: string; name?: string; project?: string | null | undefined };
/**
 * How a reader is kept: the owner, or an agent's name without regard to case. An
 * agent of that name in another project is someone else.
 */
export const readerKey = (r: Named) =>
  r.kind === "Owner" ? "owner" : `agent${r.project ? `:${r.project}` : ""}/${fold(r.name ?? "")}`;
/** The name in an agent's key, whatever its project. */
const nameIn = (key: string) => key.slice(key.indexOf("/") + 1);
/** A text for a pattern that takes it as it is. */
export const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A block of code, code in a line, and a quoted line. */
const shownOnly = [
  /^[ \t]*(`{3,}|~{3,})[^`\n]*\n[\s\S]*?(?:^[ \t]*\1.*$|$(?![\s\S]))/gm,
  /(?<!`)(`+)(?!`)[^`]+\1(?!`)/g,
  /^[ \t]*>.*$/gm,
];
/** What a text says in its own words, without the code and the quoted lines that it only shows. */
export const ownWords = (text: string) =>
  shownOnly.reduce((left, shown) => left.replace(shown, " "), text);
/**
 * Who a text mentions: `@` and a name, up to where the name ends. Of two names that fit in one place
 * the longer one is meant. `names` are those Hub knows. In code or a quoted line it calls nobody.
 */
export function mentions(text: string, names: Iterable<string>) {
  const found = new Set<string>();
  if (!text.includes("@")) return found;
  const known = [...new Set([...names].map(fold))].sort((a, b) => b.length - a.length);
  if (!known.length) return found;
  const word = "[\\p{L}\\p{N}_]";
  const any = known.map(literal).join("|");
  const at = new RegExp(`(?<!${word})@(${any})(?!${word}|-${word})`, "gu");
  for (const [, name] of fold(ownWords(text)).matchAll(at)) if (name) found.add(name);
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

/**
 * Everything in one discussion that is for a reader, oldest first. `receipts` are the reader's, and
 * `spot` is where it stands when that is an issue. Whoever has the issue, or works on a step of it,
 * hears what is written there since then, also when it names nobody (B150).
 */
function noticesIn(
  d: Discussion,
  reader: Reader,
  names: Iterable<string>,
  kept: {
    receipts: readonly Receipt[];
    dealt: readonly Dealt[];
    watch?: Watch | undefined;
    spot?: Spot | undefined;
  },
): Notice[] {
  const { spot } = kept;
  const askedOf = putTo(d, spot);
  const me = readerKey(reader);
  // Written through this grant, in any of its sessions and projects, or by the owner.
  const wrote = (v: Voice) =>
    v.kind === "Owner" || reader.kind === "Owner"
      ? v.kind === reader.kind
      : v.grant === reader.grant &&
        (reader.session === undefined || !v.session || v.session === reader.session);
  const isMe = (v: Voice | null) => !!v && (readerKey(v) === me || wrote(v));
  // Whoever a question is put to is known by name only, in each project that has it.
  const isTo = (to: Discussion["to"]) => !!to && readerKey(to) === readerKey(meAs(reader));
  const known = [...names, reader.kind === "Owner" ? ownerName : reader.name];
  const myName = fold(reader.kind === "Owner" ? ownerName : reader.name);
  // The owner marks messages as seen instead. An agent may be called Owner.
  const dealt = new Set(
    reader.kind === "Owner" ? [] : kept.dealt.filter((k) => dealtBy(k) === me).map((k) => k.event),
  );
  const given = new Map(kept.receipts.map((r) => [r.entry, r.revision]));
  const muted = kept.watch?.how === "mute";
  const followed = kept.watch?.how === "follow" ? kept.watch.from : Number.POSITIVE_INFINITY;
  /** The last message the reader's name wrote here, or its session, which knows only its own. */
  const wroteHere = reader.kind === "Agent" && reader.session !== undefined ? wrote : isMe;
  const wroteLast = Math.max(
    0,
    ...d.messages.filter((m) => wroteHere(m.by)).map((m) => m.revision),
  );
  /** The reader has written since Hub gave it this, so it knew. */
  const knew = (entry: string) => (given.get(entry) ?? Number.POSITIVE_INFINITY) < wroteLast;
  // Not there when it was shared from a later message on.
  const opening = d.messages.find((m) => m.id === d.id);
  const asked = isMe(d.by);
  const [holds] = (spot?.hears.filter(({ who }) => isTo(who)) ?? []).sort((a, b) =>
    a.since.localeCompare(b.since),
  );
  // A topic that is moved there tells them once, with what they were never given, and nobody else.
  const moved = movedBy(d);
  const came =
    !!holds &&
    reader.kind === "Agent" &&
    !!moved &&
    moved.at >= holds.since &&
    !isOver(d) &&
    !given.has(moved.id);
  /** It was written on the issue since the reader has something to do there. */
  const hears = (x: { at: string; on: string | null }) =>
    !!spot && !!holds && isNews(x, spot, holds);
  const isTold = (m: Message) =>
    hears(m) ||
    (came && !spot?.has(m.on) && !given.has(m.id)) ||
    (!!spot && m === opening && m.on !== null && isTo(d.to));
  const tookPart = isTo(askedOf) || wroteLast > 0 || kept.watch?.how === "follow";
  const out: Notice[] = [];
  const add = (kind: Kind, entry: string, more: Partial<Notice> & Pick<Notice, "by" | "at">) => {
    const event = `${kind}@${entry}`;
    if (dealt.has(event)) return;
    const row = { message: null, resolution: null, to: null, mine: true, ...more };
    out.push({ event, kind, state: "info", discussion: d, ...row });
  };
  const seen = (m: Message) =>
    m.acknowledged.some(isMe) || d.messages.some((x) => x.to === m.id && isMe(x.by));

  const news: { kind: "answer" | "reply" | "message"; m: Message }[] = [];
  let questioned = false;
  let listed = false;
  if (d.kind !== "update" && d.state === "open" && !d.answered && !overWith(d, spot)) {
    const forMe = isTo(askedOf);
    // To a namesake is still to this name. To anyone, it is not for whoever asked.
    const mine = forMe ? !wrote(d.by) : !askedOf && !asked && reader.kind !== "Owner";
    const others = !!askedOf && !forMe && !asked && reader.kind !== "Owner";
    // What was put to the owner stays until it is answered or settled, also when seen.
    const acknowledged =
      round(d) === d.id && reader.kind !== "Owner" && !!opening?.acknowledged.some(isMe);
    if ((mine || others) && !acknowledged && (forMe || !muted)) {
      questioned = mine;
      listed = true;
      const { by, at } = d;
      const more = { by, at, to: askedOf, mine };
      add(d.kind, round(d), { state: "waiting", message: opening ?? null, ...more });
    }
  }
  for (const m of d.messages) {
    if (wrote(m.by)) continue;
    // An outcome ends what was said before it. What the owner said is told all the same, once.
    const ended = d.resolutions.some((r) => r.revision > m.revision);
    if (ended && (m.by.kind !== "Owner" || given.has(m.id))) continue;
    const { by, at } = m;
    const about = { message: m, by, at };
    const parent = d.messages.find((x) => x.id === m.to);
    if (mentions(m.body, known).has(myName)) {
      // The opening of a question is that question, until it is answered.
      if (seen(m) || (m === opening && (questioned || (d.answered && !ended)))) continue;
      const waits = { state: "waiting", to: meAs(reader) } as const;
      add("mention", m.id, { ...about, ...(ended ? {} : waits) });
    } else if (muted || isMe(m.by)) {
      // Nothing more here for the reader.
    } else if (m === opening && !(d.kind === "update" && isTold(m))) {
      // A question is told as that while it waits. The owner's is news once it's over.
      const theirs = m.by.kind === "Owner" && !listed && !given.has(m.id);
      if (theirs && (m.revision > followed || isTold(m) || isTo(d.to)))
        news.push({ kind: "message", m });
    } else if (m.answer && asked) {
      // On an issue the answer ends it, so there it is only news (B150).
      if (spot || ended) news.push({ kind: "answer", m });
      else if (!seen(m)) add("answer", m.id, { ...about, state: "waiting", to: meAs(reader) });
    } else if (asked || isMe(parent?.by ?? null)) news.push({ kind: "reply", m });
    else if (m.revision > followed || isTold(m)) news.push({ kind: "message", m });
  }
  // A row in an agent's feed can stand for older news too, and names one of them (B148). So once it
  // has said that it dealt with that one, this goes for what came before it as well. Only having
  // written since says nothing of what it was never given.
  const over = ({ kind, m }: (typeof news)[number]) =>
    dealt.has(`${kind}@${m.id}`) || m.acknowledged.some(isMe);
  const past = reader.kind === "Agent" ? (news.filter(over).at(-1)?.m.revision ?? 0) : 0;
  for (const { kind, m } of news)
    if (m.revision > past && !knew(m.id) && !seen(m))
      add(kind, m.id, { message: m, by: m.by, at: m.at });
  const last = d.resolutions.at(-1);
  // How the owner settled it earlier is told too, also when it was asked again or settled anew.
  if (!muted && reader.kind === "Agent")
    for (const r of d.resolutions)
      if (r.ended && r.by.kind === "Owner" && !given.has(r.id) && (tookPart || hears(r)))
        add("outcome", r.id, { resolution: r, by: r.by, at: r.at });
  if (last && !muted && (tookPart || hears(last.ended ?? last))) {
    const { ended } = last;
    /** What came of a question of the owner's waits for them to read it, and only that (B148). */
    const toRead = (read: boolean) =>
      reader.kind === "Owner" && asked && !read ? ("waiting" as const) : ("info" as const);
    if (!ended) {
      const state = toRead(given.has(last.id));
      if (!isMe(last.by) && !knew(last.id))
        add("outcome", last.id, { resolution: last, by: last.by, at: last.at, state });
    } else if (!questioned && !isMe(ended.by) && wroteLast < ended.revision) {
      // An answer to it that they pressed away says enough. On an issue an answer doesn't wait for
      // that, and whatever else came says nothing of whether they read this.
      const answers = spot ? [] : d.messages.filter((m) => m.answer && m.revision > ended.revision);
      const state = toRead(
        [ended, ...answers].some((one) => given.has(one.id)) ||
          out.some((n) => n.state === "waiting"),
      );
      add("reopened", last.id, { resolution: last, by: ended.by, at: ended.at, state });
    }
  }
  // Said until Hub has given the reader something of it, or the reader writes.
  const project = reader.kind === "Agent" && reader.project;
  const invited = project
    ? sharedWith(d)
        .filter((s) => s.project === project && (!s.name || fold(s.name) === fold(reader.name)))
        .at(-1)
    : undefined;
  if (invited && !muted && !questioned && wroteLast < invited.revision) {
    const read = [...d.messages, ...d.resolutions].some(({ id }) => given.has(id));
    if (!read) add("shared", invited.id, { by: invited.by, at: invited.at });
  }
  return out;
}
const meAs = (r: Reader): NonNullable<Discussion["to"]> =>
  r.kind === "Owner" ? { kind: r.kind } : { kind: r.kind, name: r.name };
const dealtBy = (k: Dealt) => readerKey({ kind: "Agent", name: k.agent, project: k.project });
/** What waits on the reader, then news, then what waits on others. Oldest first in each. */
const rank = (n: Notice) => (!n.mine ? 2 : n.state === "waiting" ? 0 : 1);
export const inOrder = (a: Notice, b: Notice) =>
  rank(a) - rank(b) ||
  a.at.localeCompare(b.at) ||
  a.kind.localeCompare(b.kind) ||
  a.discussion.id.localeCompare(b.discussion.id) ||
  turn(a) - turn(b) ||
  a.event.localeCompare(b.event);
/** Its place in the discussion, since two can be written at the same moment. */
const turn = (n: Notice) => n.message?.revision ?? n.resolution?.revision ?? 0;

/**
 * What is for a reader in all of a project's discussions: first what waits on
 * the reader, then news, then what waits on others. Oldest first in each.
 * `spot` says on which issue one stands.
 */
export function notices(
  discussions: readonly Discussion[],
  reader: Reader,
  names: Iterable<string>,
  kept: {
    receipts: readonly Receipt[];
    dealt: readonly (Dealt & { id: string })[];
    watches: readonly Watch[];
    spot?: ((d: Discussion) => Spot | undefined) | undefined;
  },
) {
  const known = [...names];
  const me = readerKey(reader);
  const mine = kept.receipts.filter((r) => r.reader === me);
  const dealt = new Map<string, Dealt[]>();
  for (const k of kept.dealt) dealt.set(k.id, [...(dealt.get(k.id) ?? []), k]);
  const watch = new Map(kept.watches.map((w) => [w.discussion, w]));
  return discussions
    .flatMap((d) =>
      noticesIn(d, reader, known, {
        receipts: mine,
        dealt: dealt.get(d.id) ?? [],
        watch: watch.get(d.id),
        spot: kept.spot?.(d),
      }),
    )
    .sort(inOrder);
}
/** Messages Hub has not given to a reader yet, leaving out what the reader's name wrote. */
export function unread(d: Discussion, reader: Reader, given: ReadonlySet<string>) {
  const me = readerKey(reader);
  return d.messages.filter((m) => readerKey(m.by) !== me && !given.has(m.id)).length;
}

export type DeliveryState = "acknowledged" | "delivered" | "queued" | "unavailable";
export type MessageDelivery = {
  /** `project` when it is for an agent of another project that the discussion is shared with. */
  to: { kind: "Owner" } | { kind: "Agent"; name: string; project?: string };
  state: DeliveryState;
  at?: string;
};
/**
 * How far a message got with each one it is for: whoever it was put to, whoever
 * it replies to, whoever it mentions, and on an issue whoever hears of it. `reach` says whether an open grant has
 * the name now, in the discussion's own project (null) or in one it is shared
 * with. That something was given out says nothing about who is there.
 */
export function deliveries(
  d: Discussion,
  m: Message,
  names: Iterable<string>,
  kept: { receipts: readonly Receipt[]; dealt: readonly Dealt[] },
  reach: (name: string, project: string | null) => boolean,
  spot?: Spot | undefined,
): MessageDelivery[] {
  const known = [...names];
  type Target = { to: MessageDelivery["to"]; is: (key: string) => boolean; open: () => boolean };
  const targets: Target[] = [];
  /** Whether that agent can read it now, from that project. */
  const reads = (name: string, project: string | null) =>
    (project === null ||
      sharedWith(d).some(
        (s) => s.project === project && (s.name === null || fold(s.name) === fold(name)),
      )) &&
    reach(name, project);
  const add = (to: MessageDelivery["to"], is: Target["is"], open: Target["open"]) => {
    if (!is(readerKey(m.by)) && !targets.some((t) => is(readerKey(t.to))))
      targets.push({ to, is, open });
  };
  const owner = () =>
    add(
      { kind: "Owner" },
      (key) => key === "owner",
      () => true,
    );
  /** One who wrote in it, who is in one project. */
  const parent = d.messages.find((x) => x.id === m.to)?.by;
  if (parent?.kind === "Owner") owner();
  else if (parent) {
    const { name, project } = parent;
    const key = readerKey(parent);
    const to = { kind: parent.kind, name, ...(project ? { project } : {}) };
    add(
      to,
      (k) => k === key,
      () => reads(name, project ?? null),
    );
  }
  /** One who is only named, and may be in any project that has it. */
  const called = (name: string) => {
    const projects = [null, ...sharedWith(d).map((s) => s.project)];
    add(
      { kind: "Agent", name },
      (key) => key !== "owner" && nameIn(key) === fold(name),
      () => projects.some((project) => reads(name, project)),
    );
  };
  const put = (to: Discussion["to"]) => {
    if (to?.kind === "Owner") owner();
    if (to?.kind === "Agent") called(to.name);
  };
  if (m.id === d.id) put(putTo(d, spot));
  // A question that names someone else is theirs, and not whose issue it is.
  if (spot && (m.id !== d.id || d.kind === "update"))
    for (const one of spot.hears) if (isNews(m, spot, one)) put(one.who);
  for (const name of mentions(m.body, known))
    if (name === fold(ownerName)) owner();
    else called(known.find((k) => fold(k) === name) ?? name);
  return targets.map(({ to, is, open }) => {
    const by = (v: Voice) => is(readerKey(v));
    const kinds = ["mention", "answer", "reply", "message", "question", "decision"];
    const events = new Set(kinds.map((kind) => `${kind}@${m.id}`));
    const done = kept.dealt.find((k) => events.has(k.event) && is(dealtBy(k)));
    const seen = m.acknowledged.some(by) || d.messages.some((x) => x.to === m.id && by(x.by));
    if (done || seen) return { to, state: "acknowledged", ...(done ? { at: done.at } : {}) };
    const given = kept.receipts.find((r) => r.entry === m.id && is(r.reader));
    if (given) return { to, state: "delivered", at: given.at };
    return { to, state: open() ? "queued" : "unavailable" };
  });
}
