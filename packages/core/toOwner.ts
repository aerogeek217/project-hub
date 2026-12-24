import type { Voice } from "../contracts/discussions";
import { mentions, namesIn } from "./discussionInbox";
import { type Discussion, fold, type Message } from "./discussions";

/**
 * What in a discussion is written to the owner, and what agents say to each other (B148, ADR 0074).
 * The menu, the list, the topic and the Inbox all go by this one rule. A later entry never changes
 * what it says of an earlier one, so nothing changes its mark or its place while the owner reads.
 */

const isOwner = (v: { kind: string } | null | undefined) => v?.kind === "Owner";
const calledOwner = fold("Owner");
type Words = { id?: string; revision: number; by: Voice; message?: Message };
/** Everything with words in it, in the order it was written. Why it was reopened has no ID here. */
const wordsIn = (d: Discussion): Words[] =>
  [
    ...d.messages.map((m) => ({ id: m.id, revision: m.revision, by: m.by, message: m })),
    ...d.resolutions.map(({ id, revision, by }) => ({ id, revision, by })),
    ...d.resolutions.flatMap(({ ended }) => (ended?.how === "reopened" ? [ended] : [])),
  ].sort((a, b) => a.revision - b.revision);
const known = new WeakMap<Discussion, ReadonlySet<string>>();
/**
 * The messages and outcomes by agents that are for the owner:
 * - one that is put to them, or has `@Owner` in it;
 * - a reply to a message of theirs;
 * - an answer or an outcome, where they asked or were asked;
 * - the message right after their own words, when it doesn't say that it answers another one.
 *
 * A reply to the opening message is the same in Hub as one that names none. So in a topic the owner
 * started that alone says nothing, and what agents go on to say to each other there isn't theirs.
 */
export function toOwner(d: Discussion): ReadonlySet<string> {
  const had = known.get(d);
  if (had) return had;
  const names = [...namesIn([d])];
  const found = new Set<string>();
  const own = new Set(d.messages.filter((m) => isOwner(m.by) && m.id !== d.id).map((m) => m.id));
  /** Whether they asked, or were asked by now. */
  let part = isOwner(d.by) || isOwner(d.to);
  let last: Voice | undefined;
  for (const { id, by, message: m } of wordsIn(d)) {
    if (!isOwner(by) && id) {
      const called = !!m && mentions(m.body, names).has(calledOwner);
      const theirs = m
        ? called ||
          (id === d.id && isOwner(d.to)) ||
          own.has(m.to ?? "") ||
          (m.answer && part) ||
          (isOwner(last) && (!m.to || m.to === d.id))
        : part;
      if (theirs) found.add(id);
      part ||= called;
    }
    last = by;
  }
  known.set(d, found);
  return found;
}
