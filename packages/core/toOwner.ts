import type { Voice } from "../contracts/discussions";
import { mentions, ownWords, readerKey } from "./discussionInbox";
import { type Discussion, fold, type Message, reopeningsIn } from "./discussions";

/**
 * What in a discussion is written to the owner, and what agents say to each other (B148, ADR 0074).
 * The menu, the list, the topic and the Inbox all go by this one rule. A later entry never changes
 * what it says of an earlier one, so nothing changes its mark or its place while the owner reads.
 */

const isOwner = (v: { kind: string } | null | undefined) => v?.kind === "Owner";
const ownerName = "Owner";
const calledOwner = fold(ownerName);
/** An agent that is called, such as "@Nav", also one Hub doesn't know. A package, "@a/b", isn't one. */
const agent = String.raw`@(?!owner(?![\p{L}\p{N}_-]))([\p{L}\p{N}][\p{L}\p{N}_-]*)(?![\p{L}\p{N}_/-])`;
/** The one a text begins with, which it's put to. */
const calls = new RegExp(String.raw`^\s*${agent}`, "iu");
const names = new RegExp(String.raw`(?<![\p{L}\p{N}_/.@-])${agent}`, "iu");
type Words = { id: string; revision: number; by: Voice; text: string; message?: Message };
/** Everything with words in it, in the order it was written. */
const wordsIn = (d: Discussion): Words[] =>
  [
    ...d.messages.map((m) => ({ ...m, text: m.body, message: m })),
    ...d.resolutions.map((r) => ({ ...r, text: `${r.text}\n${r.rationale}` })),
    ...reopeningsIn(d).map((r) => ({ ...r, text: r.reason })),
  ].sort((a, b) => a.revision - b.revision);
const asks = (text: string) => /\?(?=["')\]]*(?:\s|$))/.test(text);
/** A question that names no agent and answers no other message. */
function asksAll(d: Discussion, { body, to, answer }: Message) {
  const text = ownWords(body);
  return !answer && (!to || to === d.id) && asks(text) && !names.test(text);
}
/** Whether a message puts something to an agent: it begins with its name, or asks it something. */
function asksAgent(d: Discussion, { body, to }: Message, name: string, here: Iterable<string>) {
  const text = ownWords(body);
  const named = mentions(text, here).has(fold(name));
  const first = calls.exec(text)?.[1];
  if (named && first && fold(name).startsWith(fold(first))) return true;
  const by = d.messages.find((m) => m.id === to && m.id !== d.id)?.by;
  return asks(text) && (named || (by?.kind === "Agent" && fold(by.name) === fold(name)));
}
const known = new WeakMap<Discussion, ReadonlySet<string>>();
/**
 * What agents wrote that is for the owner:
 * - a message that is put to them, or has `@Owner` in it;
 * - a reply to a message of theirs;
 * - an answer, where they asked or were asked;
 * - an outcome or a reopening, where they asked, were asked or wrote, or that has `@Owner` in it;
 * - the first message of each agent since they last wrote. In a group whoever answers has answered
 *   them. It isn't theirs when it says that it answers another message, begins with an agent's name,
 *   or comes right after another agent asked that agent or anyone something.
 *
 * A reply to the opening message is the same in Hub as one that names none. So in a topic the owner
 * started that alone says nothing, and what agents go on to say to each other there isn't theirs.
 */
export function toOwner(d: Discussion): ReadonlySet<string> {
  const had = known.get(d);
  if (had) return had;
  /** Those Hub knew here by then, so that who writes later changes nothing. */
  const here = new Set([ownerName, ...(d.to?.kind === "Agent" ? [d.to.name] : [])]);
  const found = new Set<string>();
  const own = new Set(d.messages.filter((m) => isOwner(m.by) && m.id !== d.id).map((m) => m.id));
  /** Whether they asked, or were asked by now, and whether they wrote. */
  let part = isOwner(d.by) || isOwner(d.to);
  let wrote = false;
  /** Who has written since they last did. */
  let since: Set<string> | undefined;
  /** What was written just before, when that is a message by an agent. */
  let before: Message | undefined;
  for (const { id, by, text, message: m } of wordsIn(d)) {
    if (by.kind !== "Agent") {
      wrote = true;
      since = new Set();
      before = undefined;
      continue;
    }
    here.add(by.name);
    const called = mentions(text, here).has(calledOwner);
    const asked =
      before &&
      (asksAgent(d, before, by.name, here) || (!found.has(before.id) && asksAll(d, before)));
    const answers =
      since &&
      !since.has(readerKey(by)) &&
      (!m?.to || m.to === d.id) &&
      !calls.test(ownWords(text)) &&
      !asked;
    const theirs = m
      ? called ||
        (id === d.id && isOwner(d.to)) ||
        own.has(m.to ?? "") ||
        (m.answer && part) ||
        answers
      : called || part || wrote;
    if (theirs) found.add(id);
    part ||= called;
    since?.add(readerKey(by));
    before = m;
  }
  known.set(d, found);
  return found;
}

const others = new WeakMap<Discussion, ReadonlyMap<string, readonly string[]>>();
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
  const here = new Set([ownerName, ...(d.to?.kind === "Agent" ? [d.to.name] : [])]);
  const found = new Map<string, readonly string[]>();
  for (const { by, message: m } of wordsIn(d)) {
    if (by.kind === "Agent") here.add(by.name);
    if (!m || isOwner(by)) continue;
    const opens = m.id === d.id;
    if (!(part || opens)) continue;
    const called = mentions(m.body, here);
    const named = [...here].filter((name) => name !== ownerName && called.has(fold(name)));
    const has = (name: string) => named.some((one) => fold(one).startsWith(fold(name)));
    // One who has written nothing here yet is only known by how the message begins.
    const first = calls.exec(ownWords(m.body))?.[1];
    if (first && !has(first)) named.unshift(first);
    if (opens && d.to?.kind === "Agent" && !has(d.to.name)) named.unshift(d.to.name);
    const all = opens ? d.kind !== "update" && !d.to : asksAll(d, m);
    if (named.length || (all && !theirs.has(m.id))) found.set(m.id, named);
  }
  others.set(d, found);
  return found;
}
