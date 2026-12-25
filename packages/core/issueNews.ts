import type { Voice } from "../contracts/discussions";
import type { Notice } from "./discussionInbox";
import { type Discussion, isOver, type Message } from "./discussions";
import { overWith, putTo, type Spot } from "./issueTalk";

/**
 * What one session hasn't heard yet of a topic on the issue that it writes about (B150, W28, ADR
 * 0079). It goes by the session and not by its name, since another one that has the same name may
 * have read something this one never saw. Pure.
 */
type Hearer = {
  /** Whether its name has the issue. It hears everything there then, and else only what is for it. */
  holds: boolean;
  /** Its name muted the topic, so it hears only what is put to it. */
  muted: boolean;
  /** Since when it works on this. What was settled before that is over. */
  since: string;
  /** Whether it wrote something itself. */
  wrote: (by: Voice) => boolean;
  /** Whether something is put to its name. */
  isMe: (to: Discussion["to"]) => boolean;
  /** How far the topic was when Hub gave it an entry, or undefined when it never did. */
  had: (entry: string) => { revision: number } | undefined;
  /** Whether Hub gave an entry to any session of its name. */
  known: (entry: string) => boolean;
};
/** `raw` is all in the topic that is for its name, whatever it was given. */
export function issueNews(d: Discussion, spot: Spot, raw: readonly Notice[], me: Hearer): Notice[] {
  const { moved } = d;
  const over = isOver(d) || overWith(d, spot);
  // What a move brought there is told once, in one row, however much of it there is.
  const told =
    !!moved &&
    [...d.messages, ...d.resolutions].some((x) => (me.had(x.id)?.revision ?? 0) >= moved.revision);
  type Written = { id: string; by: Voice; at: string; on: string | null };
  const isNew = (x: Written, toMe = false) => {
    if (me.wrote(x.by) || me.had(x.id)) return false;
    if (!over) return spot.has(x.on) || !told;
    return (x.at >= me.since && spot.has(x.on)) || (toMe && !me.known(x.id));
  };
  const all = me.holds && !me.muted;
  const found = (...kinds: Notice["kind"][]) => raw.find((n) => kinds.includes(n.kind));
  const plain = { discussion: d, message: null, resolution: null, to: null, mine: true };
  const out: Notice[] = [];

  const [opening] = d.messages;
  const last = d.resolutions.at(-1);
  const again = last?.ended?.how === "reopened" ? last.ended : undefined;
  const asks = found("question", "decision");
  // Whoever was given the question or how it ended since then was told of that with it.
  const since = (x?: { id: string }) => (x && me.had(x.id)?.revision) ?? 0;
  const begins = !!again && isNew(again) && Math.max(since(opening), since(last)) < again.revision;
  if (asks) {
    if ((opening && isNew(opening)) || begins) out.push(asks);
  } else if (last && again && begins) {
    const { by, at } = again;
    const event = `reopened@${last.id}`;
    const row = { ...plain, event, kind: "reopened", state: "info", resolution: last, by, at };
    const one = found("reopened") ?? (all && (row as Notice));
    if (one) out.push(one);
  } else if (last && !last.ended && isNew(last)) {
    const { by, at } = last;
    const event = `outcome@${last.id}`;
    const row = { ...plain, event, kind: "outcome", state: "info", resolution: last, by, at };
    const one = found("outcome") ?? (all && (row as Notice));
    if (one) out.push(one);
  }
  const named = new Map(
    raw.flatMap((n) => (n.message && n !== asks ? [[n.message.id, n] as const] : [])),
  );
  /** One that is only there for whoever has the issue. */
  const plainly = (m: Message): Notice => {
    const { by, at } = m;
    const kind = m === opening && d.kind !== "update" ? d.kind : "message";
    const waits = kind !== "message" && !over && !d.answered;
    const state = waits ? "waiting" : "info";
    const to = waits ? putTo(d, spot) : null;
    return { ...plain, event: `${kind}@${m.id}`, kind, state, message: m, by, at, to };
  };
  for (const m of d.messages) {
    // An outcome ends what was said before it, but for the question that is asked again.
    const askedAgain = m === opening && again && !d.answered;
    if (last && last.revision > m.revision && !askedAgain) continue;
    // A question to somebody else is theirs. What is written below it isn't.
    if (m === opening && d.kind !== "update" && (asks || (d.to && !me.isMe(d.to)))) continue;
    const one = named.get(m.id) ?? (all ? plainly(m) : undefined);
    if (one && isNew(m, one.kind === "answer" || one.kind === "reply")) out.push(one);
  }
  return out;
}
