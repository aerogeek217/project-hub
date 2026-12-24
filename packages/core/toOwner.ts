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
/** What a text begins with when it's put to an agent, such as "@Nav". A package, "@a/b", isn't one. */
const calls = /^\s*@(?!owner(?![\p{L}\p{N}_-]))([\p{L}\p{N}][\p{L}\p{N}_-]*)(?![\p{L}\p{N}_/-])/iu;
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
 * - the message right after their own words, unless it says that it answers another one or begins
 *   with an agent's name.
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
          (isOwner(last) && (!m.to || m.to === d.id) && !calls.test(m.body))
        : part;
      if (theirs) found.add(id);
      part ||= called;
    }
    last = by;
  }
  known.set(d, found);
  return found;
}

const others = new WeakMap<Discussion, ReadonlyMap<string, readonly string[]>>();
/** A question that names nobody and answers no other message. */
const asksAll = (d: Discussion, { body, to, answer }: Message) =>
  !answer && (!to || to === d.id) && /\?(?=["')\]]*(?:\s|$))/.test(body);
/**
 * Which agents a message by an agent is for, by name, or none for a question to whoever knows. It is
 * there for the messages that the owner could take for theirs: the first one of a discussion, and all
 * of them once they have a part in it. One can be for them as well.
 */
export function toAgents(d: Discussion): ReadonlyMap<string, readonly string[]> {
  const had = others.get(d);
  if (had) return had;
  const theirs = toOwner(d);
  const part = theirs.size > 0 || d.messages.some((m) => isOwner(m.by));
  const names = [...namesIn([d])].filter((name) => fold(name) !== calledOwner);
  const found = new Map<string, readonly string[]>();
  for (const m of d.messages) {
    const opens = m.id === d.id;
    if (isOwner(m.by) || !(part || opens)) continue;
    const called = mentions(m.body, names);
    const named = names.filter((name) => called.has(fold(name)));
    const has = (name: string) => named.some((one) => fold(one).startsWith(fold(name)));
    // One who has written nothing here yet is only known by how the message begins.
    const first = calls.exec(m.body)?.[1];
    if (first && !has(first)) named.unshift(first);
    if (opens && d.to?.kind === "Agent" && !has(d.to.name)) named.unshift(d.to.name);
    const all = opens ? d.kind !== "update" && !d.to : asksAll(d, m);
    if (named.length || (all && !theirs.has(m.id))) found.set(m.id, named);
  }
  others.set(d, found);
  return found;
}
