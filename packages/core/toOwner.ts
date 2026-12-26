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
const asksOut = (all: readonly string[]) =>
  all.some(
    (one, i) =>
      asks(one) && (i === all.length - 1 || (/\S[?？]/.test(one) && /\S+\s+\S+\s+\S/.test(one))),
  );
type Calls = { begins: RegExp; ends: RegExp };
const callsBy = new Map<string, Calls>();
/** How a sentence calls one of these names: at its start, or after a comma at its end. */
function callsOf(names: readonly string[]) {
  const known = [...new Set(names.map(fold))].sort((a, b) => b.length - a.length);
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
/** Whom a text calls, with the names folded, as it stands without code and quoted lines. */
interface Heard {
  /** It is put to the owner, or mentions them anywhere. */
  owner: boolean;
  /** Whom of the agents it is put to. What asks the owner about an agent asks only the owner. */
  agents: ReadonlySet<string>;
  /** An agent that Hub doesn't know here and that it is put to. */
  stranger?: string;
  /** It begins with an agent's name. */
  begins: boolean;
  asks: boolean;
}
const nobody: Heard = { owner: false, agents: new Set(), begins: false, asks: false };
/** What was heard last, by the names known then. A topic is read anew each time someone writes. */
const heardBy = new Map<string, Map<string, Heard>>();
let kept = 0;
/**
 * A sentence is put to whom it begins with, or ends with after a comma. Without the `@` that counts
 * in a question only, in which a name with an `@` counts anywhere. "As @Nav measured" calls nobody.
 */
function hear(text: string, here: ReadonlySet<string>): Heard {
  if (!/[@?？]/.test(text)) return nobody;
  const names = [...here];
  const key = names.join("\n");
  const had = heardBy.get(key)?.get(text);
  if (had) return had;
  const own = ownWords(text);
  const sentences = sentencesOf(own);
  const { begins, ends } = callsOf(names);
  const [put, asked] = [new Set<string>(), new Set<string>()];
  let first = false;
  sentences.forEach((one, i) => {
    const sentence = fold(one);
    const question = asks(sentence);
    let rest = sentence;
    for (let at = begins.exec(rest); at?.[2]; at = begins.exec(rest)) {
      if (!at[1] && !(question && (put.size || /[,:]/.test(at[3] ?? "")))) break;
      put.add(at[2]);
      rest = rest.slice(at[0].length);
    }
    const last = ends.exec(sentence);
    if (last?.[2] && (last[1] || question)) put.add(last[2]);
    if (question) for (const name of mentions(sentence, names)) asked.add(name);
    if (!i) first = [...put, ...asked].some((name) => name !== calledOwner);
  });
  const owner = put.has(calledOwner) || mentions(own, names).has(calledOwner);
  const agents = new Set(owner ? put : [...put, ...asked]);
  agents.delete(calledOwner);
  const name = stranger.exec(own)?.[1];
  const called = name && fold(name);
  const strange =
    called &&
    called !== calledOwner &&
    !everyone.has(called) &&
    !names.some((one) => fold(one).startsWith(called));
  const heard = {
    owner,
    agents,
    begins: first || !!strange,
    asks: asksOut(sentences),
    ...(strange ? { stranger: name } : {}),
  };
  if (++kept > 5_000) {
    heardBy.clear();
    kept = 0;
  }
  const texts = heardBy.get(key) ?? new Map<string, Heard>();
  heardBy.set(key, texts.set(text, heard));
  return heard;
}
/** The owner's name and nothing longer, as "@Owner's plan", "@owner/case" and "@Owner-Tools" are. */
const itsOwner = String.raw`owner(?![\p{L}\p{N}_/]|-[\p{L}\p{N}_]|['’]\p{L})`;
/** Bold or italic, as agents write names. */
const putFirst = new RegExp(String.raw`^[\s*_]*@${itsOwner}[*_]*\s*([,:;!–—-])?`, "iu");
const callsOther = new RegExp(String.raw`@(?!${itsOwner})[\p{L}\p{N}]`, "iu");
const endsAsked = /[?？][\s"')\]*_!]*$/;
/**
 * Whether a text asks the owner, so that it is a question for them although `to` was left out (B184):
 * "@Owner, brass or steel?" It begins with their name, and asks right there or after "@Owner,". When
 * a later question in it calls an agent, it is that one's. What this leaves out still names the
 * owner, so it waits in the Inbox to be read. That is why it rather leaves out too much: a question
 * for the owner keeps the issue from being finished. `names` are the agents known there.
 */
export function asksOwner(text: string, names: Iterable<string>) {
  const own = ownWords(text);
  const put = putFirst.exec(own);
  if (!put) return false;
  const others = [...names].map(fold).filter((name) => name !== calledOwner);
  const start = fold(own).replace(/^[\s*_]+/, "");
  // "@Owner Tools, yours?" calls the agent with that name.
  if (others.some((name) => name.startsWith(`${calledOwner} `) && start.startsWith(`@${name}`)))
    return false;
  const [first = "", ...later] = sentencesOf(own.slice(put[0].length));
  const asked = (one: string) => endsAsked.test(one);
  const { begins, ends } = callsOf(others);
  const calls = (one: string) =>
    callsOther.test(one) || (others.length > 0 && (begins.test(fold(one)) || ends.test(fold(one))));
  if (later.some((one) => asked(one) && calls(one))) return false;
  // "@Owner chose brass. Where are the screws?" only speaks of them.
  return asked(first) || (!!put[1] && later.some(asked));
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
function asksAll(d: Discussion, { body, to, answer }: Message, here: ReadonlySet<string>) {
  if (answer || (to && to !== d.id)) return false;
  const heard = hear(body, here);
  return heard.asks && !heard.owner && !heard.agents.size && !heard.stranger;
}
/** Whether a message puts something to an agent, by its name or as an answer to what it wrote. */
function asksAgent(d: Discussion, { body, to }: Message, name: string, here: ReadonlySet<string>) {
  const heard = hear(body, here);
  if (heard.agents.has(fold(name))) return true;
  if (!heard.asks || !to || to === d.id) return false;
  const by = d.messages.find((m) => m.id === to)?.by;
  return by?.kind === "Agent" && fold(by.name) === fold(name);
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
    const { owner: called, begins } = hear(text, here);
    const asked =
      before &&
      (asksAgent(d, before, by.name, here) || (!found.has(before.id) && asksAll(d, before, here)));
    const answers =
      since && !since.has(readerKey(by)) && (!m?.to || m.to === d.id) && !begins && !asked;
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
    const { agents: called, stranger: first } = hear(m.body, here);
    const named = [...here].filter((name) => called.has(fold(name)));
    if (first) named.unshift(first);
    if (opens && d.to?.kind === "Agent" && !called.has(fold(d.to.name))) named.unshift(d.to.name);
    const all = opens ? d.kind !== "update" && !d.to : asksAll(d, m, here);
    if (named.length || (all && !theirs.has(m.id))) found.set(m.id, named);
  }
  others.set(d, found);
  return found;
}
