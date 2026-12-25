import type { Voice } from "../contracts/discussions";
import type { Notice } from "./discussionInbox";
import { type Discussion, isOver, type Message, movedBy, reopeningsIn } from "./discussions";
import { overWith, putTo, type Spot } from "./issueTalk";

/**
 * What one session hasn't heard yet of a topic on the issue that it writes about (B150, W28, ADR
 * 0079). It goes by what this session was told and by nothing else: another one of its name may have
 * read something that this one never saw, and it may have been away while something was written.
 * What the owner wrote is told whatever became of the topic. Pure.
 */
type Hearer = {
  /** Its name muted the topic, so of what others write it hears only what is put to it. */
  muted: boolean;
  /** Whether it wrote something itself. */
  wrote: (by: Voice) => boolean;
  /** Whether something is put to its name. */
  isMe: (to: Discussion["to"]) => boolean;
  /** How far the topic was when Hub gave it an entry, or undefined when it never did. */
  had: (x: { id: string; on?: string | null }) => { revision: number } | undefined;
  /** Whether Hub gave an entry to any session of its name. */
  known: (entry: string) => boolean;
};
type Written = { id: string; revision: number; by: Voice; at: string; on: string | null };
const isOwners = ({ by }: { by: Voice }) => by.kind === "Owner";
/**
 * `raw` is all in the topic that is for its name, whatever it was given. `unheard` is how many of its
 * messages it wasn't given yet, `over` whether the topic is, and `passed` whether it was over before it
 * was told anything of it.
 */
export function issueNews(d: Discussion, spot: Spot, raw: readonly Notice[], me: Hearer) {
  const over = isOver(d) || overWith(d, spot);
  const move = movedBy(d);
  // What a move brought there comes in one row. Of what doesn't fit only the owner's words follow.
  const brought = !!move && !!me.had(move);
  const unheard = (x: Written) => !me.wrote(x.by) && !me.had(x);
  // Closed talk between agents that it knows nothing of is no news, and only counted. What came
  // after something that it was told, or after the owner's words, is told.
  const all = [...d.messages, ...d.resolutions, ...reopeningsIn(d)];
  const follows = (x: Written) =>
    all.some((one) => one.revision < x.revision && (isOwners(one) || !unheard(one)));
  const isNew = (x: Written, toMe: boolean) =>
    unheard(x) &&
    (isOwners(x) ||
      ((spot.has(x.on) || !brought) && (!over || follows(x) || (toMe && !me.known(x.id)))));
  const found = (...kinds: Notice["kind"][]) => raw.find((n) => kinds.includes(n.kind));
  const plain = { discussion: d, message: null, resolution: null, to: null, mine: true };
  const out: Notice[] = [];

  const [opening] = d.messages;
  const last = d.resolutions.at(-1);
  const again = last?.ended?.how === "reopened" ? last.ended : undefined;
  const asks = found("question", "decision");
  const asksFirst = !!asks && !!opening && isNew(opening, true);
  if (asksFirst) out.push(asks);
  // Whoever was given the question or how it ended since it was asked again knows that it is.
  const since = (x?: Written) => (x && me.had(x)?.revision) ?? 0;
  for (const r of d.resolutions) {
    const { by, at, ended } = r;
    const standing = r === last && !ended;
    // How a question of its name's own ended, which another session may have asked.
    const toMe = !!found("outcome") && me.isMe(d.by);
    if (isNew(r, toMe) && (isOwners(r) || (standing && (!me.muted || toMe)))) {
      const event = `outcome@${r.id}`;
      out.push({ ...plain, event, kind: "outcome", state: "info", resolution: r, by, at });
    }
    // The question says why it is asked again.
    if (ended?.how !== "reopened" || (r === last && asksFirst)) continue;
    const waits = r === last ? asks : undefined;
    const mine = !!waits || !!found("reopened");
    const knew = Math.max(since(opening), since(r)) > ended.revision;
    if (isNew(ended, mine) && (isOwners(ended) || (r === last && !knew && (!me.muted || mine)))) {
      const { state, to } = waits ?? { state: "info" as const, to: null };
      const row = { ...plain, event: `reopened@${r.id}`, kind: "reopened", state, to } as const;
      out.push({ ...row, resolution: r, by: ended.by, at: ended.at });
    }
  }
  const named = new Map(
    raw.flatMap((n) => (n.message && n !== asks ? [[n.message.id, n] as const] : [])),
  );
  /** One that is only there for whoever works on the issue. */
  const plainly = (m: Message): Notice => {
    const { by, at } = m;
    const kind = m === opening && d.kind !== "update" ? d.kind : "message";
    const waits = kind !== "message" && !over && !d.answered;
    const state = waits ? "waiting" : "info";
    const to = waits ? putTo(d, spot) : null;
    return { ...plain, event: `${kind}@${m.id}`, kind, state, message: m, by, at, to };
  };
  for (const m of d.messages) {
    if (!isOwners(m)) {
      // An outcome ends what was said before it, but for the question that is asked again.
      const askedAgain = m === opening && again && !d.answered;
      if (last && last.revision > m.revision && !askedAgain) continue;
      // A question to somebody else is theirs. What is written below it isn't.
      if (m === opening && d.kind !== "update" && d.to && !me.isMe(d.to)) continue;
    }
    if (m === opening && asks) continue;
    const one = named.get(m.id) ?? (!me.muted || isOwners(m) ? plainly(m) : undefined);
    if (one && isNew(m, one.kind === "answer" || one.kind === "reply")) out.push(one);
  }
  const passed = over && !out.length && all.every(unheard);
  return { fresh: out, unheard: d.messages.filter(unheard).length, over, passed };
}
