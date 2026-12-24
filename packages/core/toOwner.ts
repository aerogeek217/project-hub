import type { Voice } from "../contracts/discussions";
import { literal, mentions, ownWords, readerKey } from "./discussionInbox";
import { type Discussion, fold, type Message, reopeningsIn } from "./discussions";

/**
 * What in a discussion is written to the owner, and what agents say to each other (B148, ADR 0074).
 * The menu, the list, the topic and the Inbox all go by this one rule. A later entry never changes
 * what it says of an earlier one, so nothing changes its mark or its place while the owner reads.
 */

const isOwner = (v: { kind: string } | null | undefined) => v?.kind === "Owner";
const ownerName = "Owner";
const calledOwner = fold(ownerName);
/** Ways to call whoever reads it. */
const everyone = new Set([
  "all",
  "anybody",
  "anyone",
  "channel",
  "everybody",
  "everyone",
  "here",
  "team",
]);
/** An agent that Hub doesn't know here, which a text begins with and is put to: "@Nav, is it CAN?" */
const stranger = /^\s*@([\p{L}\p{N}][\p{L}\p{N}_-]*)(?![\p{L}\p{N}_/-])(?=\s*[,:]|[^\n.!]*[?？])/iu;
const sentencesOf = (text: string) => text.split(/(?<=[.!?？。…]["')\]]*)\s+|\n+/u).filter(Boolean);
const asks = (sentence: string) => /[?？]["')\]]*$/.test(sentence.trimEnd());
/** Whether a text asks something. "Why?" on the way to its own answer doesn't, nor does "a ? b : c". */
const asksOut = (text: string) => {
  const all = sentencesOf(text);
  return all.some(
    (one, i) =>
      asks(one) && (i === all.length - 1 || (/\S[?？]/.test(one) && /\S+\s+\S+\s+\S/.test(one))),
  );
};
type Calls = { begins: RegExp; ends: RegExp };
const callsBy = new Map<string, Calls>();
/** How a sentence calls one of these names: at its start, or after a comma at its end. */
function callsOf(names: Iterable<string>) {
  const known = [...new Set([...names].map(fold))].sort((a, b) => b.length - a.length);
  const key = known.join("\n");
  const had = callsBy.get(key);
  if (had) return had;
  const any = known.map(literal).join("|");
  const over = String.raw`(?![\p{L}\p{N}_]|-[\p{L}\p{N}_]|['’]\p{L})`;
  const made = {
    begins: new RegExp(String.raw`^\s*(@?)(${any})${over}\s*([,:&]|and\b|or\b)?\s*`, "u"),
    ends: new RegExp(String.raw`,\s*(@?)(${any})\s*[?？!.…]*["')\]]*$`, "u"),
  };
  if (callsBy.size > 200) callsBy.clear();
  callsBy.set(key, made);
  return made;
}
/**
 * Whom a text is put to, among `names`, as they are folded: a sentence begins with the name or ends
 * with it after a comma. Without the `@` that counts in a question only. With `inQuestions` so does
 * a name with an `@` anywhere in one. "As @Nav measured" puts nothing to Nav.
 */
function putTo(text: string, names: Iterable<string>, inQuestions: boolean) {
  const all = [...names];
  const found = new Set<string>();
  const { begins, ends } = callsOf(all);
  for (const sentence of sentencesOf(fold(ownWords(text)))) {
    const asked = asks(sentence);
    let rest = sentence;
    for (let at = begins.exec(rest); at?.[2]; at = begins.exec(rest)) {
      if (!at[1] && !(asked && (found.size || /[,:]/.test(at[3] ?? "")))) break;
      found.add(at[2]);
      rest = rest.slice(at[0].length);
    }
    const last = ends.exec(sentence);
    if (last?.[2] && (last[1] || asked)) found.add(last[2]);
    if (asked && inQuestions) for (const name of mentions(sentence, all)) found.add(name);
  }
  return found;
}
/** Whether a text is put to the owner, or mentions them anywhere. */
const callsOwner = (text: string, here: Iterable<string>) =>
  mentions(text, here).has(calledOwner) || putTo(text, here, true).has(calledOwner);
/** Whom of the agents a text is put to. What asks the owner about an agent asks only the owner. */
function agentsCalled(text: string, here: Iterable<string>) {
  const found = putTo(text, here, !callsOwner(text, here));
  found.delete(calledOwner);
  return found;
}
/** The name of an agent Hub doesn't know here that a text is put to. */
function strangerIn(text: string, here: Iterable<string>) {
  const name = stranger.exec(ownWords(text))?.[1];
  if (!name || everyone.has(fold(name)) || fold(name) === calledOwner) return undefined;
  return [...here].some((one) => fold(one).startsWith(fold(name))) ? undefined : name;
}
type Words = { id: string; revision: number; by: Voice; text: string; message?: Message };
/** Everything with words in it, in the order it was written. */
const wordsIn = (d: Discussion): Words[] =>
  [
    ...d.messages.map((m) => ({ ...m, text: m.body, message: m })),
    ...d.resolutions.map((r) => ({ ...r, text: `${r.text}\n${r.rationale}` })),
    ...reopeningsIn(d).map((r) => ({ ...r, text: r.reason })),
  ].sort((a, b) => a.revision - b.revision);
/** A question that calls nobody and answers no other message. */
function asksAll(d: Discussion, { body, to, answer }: Message, here: Iterable<string>) {
  if (answer || (to && to !== d.id) || !asksOut(ownWords(body))) return false;
  return !callsOwner(body, here) && !agentsCalled(body, here).size && !strangerIn(body, here);
}
/** Whether a message puts something to an agent, by its name or as an answer to what it wrote. */
function asksAgent(d: Discussion, { body, to }: Message, name: string, here: Iterable<string>) {
  if (agentsCalled(body, here).has(fold(name))) return true;
  const by = d.messages.find((m) => m.id === to && m.id !== d.id)?.by;
  return by?.kind === "Agent" && fold(by.name) === fold(name) && asksOut(ownWords(body));
}
/** Whether a text begins with the name of an agent, which it is written to. */
const beginsWithAgent = (text: string, here: Iterable<string>) => {
  const [first = ""] = sentencesOf(ownWords(text));
  return agentsCalled(first, here).size > 0 || strangerIn(text, here) !== undefined;
};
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
    const called = callsOwner(text, here);
    const asked =
      before &&
      (asksAgent(d, before, by.name, here) || (!found.has(before.id) && asksAll(d, before, here)));
    const answers =
      since &&
      !since.has(readerKey(by)) &&
      (!m?.to || m.to === d.id) &&
      !beginsWithAgent(text, here) &&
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
    const called = agentsCalled(m.body, here);
    const named = [...here].filter((name) => called.has(fold(name)));
    // One who has written nothing here yet is only known by how the message begins.
    const first = strangerIn(m.body, here);
    if (first) named.unshift(first);
    if (opens && d.to?.kind === "Agent" && !called.has(fold(d.to.name))) named.unshift(d.to.name);
    const all = opens ? d.kind !== "update" && !d.to : asksAll(d, m, here);
    if (named.length || (all && !theirs.has(m.id))) found.set(m.id, named);
  }
  others.set(d, found);
  return found;
}
