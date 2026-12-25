import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { dayOf } from "./dates";
import { cursorAt } from "./feed";
import { formatKey, itemNumbers } from "./keys";
import { isPlan } from "./plans";
import { isSpot, listed, quoted, requests } from "./requests";
import { requirementKey, requirements } from "./requirements";
import type { Sent } from "./sends";
import {
  answerWords,
  askedWords,
  asOf,
  awayAt,
  entriesSince,
  lastAnswerOn,
  putAway,
  putAwayBy,
  tookBack,
} from "./undo";
import { revisit, workspace } from "./work";

/*
 * What agents hear of an answer that the owner took back (B166, ADR 0082): what it was and what
 * holds now, in a sentence. It gives nobody a right and names work by its key alone, so any grant
 * may read it. The owner reads how things stand in the same words. Pure.
 */

type Entry = Project["history"][number];
const keyOf = (p: Project, id: string) => {
  const need = requirements(p).get(id);
  return need ? requirementKey(p, need) : formatKey(p.key, itemNumbers(p).get(id), id);
};
/** The same for the owner, who reads titles. */
const nameOf = (p: Project, id: string) =>
  requirements(p).has(id) || itemNumbers(p).has(id)
    ? keyOf(p, id)
    : quoted(workspace(p).items.get(id)?.title ?? "this", 60);
/**
 * Who reads it: whose answer it is that something waits for, what they call a status, and whether
 * an entry in triage waits for them. For the owner that is one that is in the Inbox.
 */
type Reader = { whose: string; status: (item: Item) => string; sorts?: (item: Item) => boolean };
const agents: Reader = { whose: "their", status: ({ stage }) => stage };
/** How something stands now, as what follows its name, and the same of several of them. */
type Stands = {
  one: string;
  many: string;
  /** What it is that waits, where that isn't the thing itself: "the plan for". */
  the?: string;
  /** What the owner knows that by, such as the question in its own words. */
  name?: string;
};
const both = (
  one: string,
  many = one.replace(/^is /, "are ").replace(/^waits /, "wait "),
): Stands => ({ one, many });
export const asBefore = both("is as it was before", "are as they were before");
/** How something stands now that the answer about it is gone. */
function standsNow(p: Project, id: string, { whose, status, sorts }: Reader): Stands {
  const owner = whose === "your";
  const answer = both(`waits for ${whose} answer again`);
  const checks = (on: string) => {
    const [check] = [...requests(p).values()].filter(
      (r) => r.on === on && !r.resolution && !isSpot(r) && r.kind !== "decide",
    );
    if (!check) return undefined;
    const by = check.for;
    const who = !by ? whose : by.kind === "Agent" ? `${by.name}'s` : "a coordinator's";
    return both(`waits for ${who} check again`);
  };
  const need = requirements(p).get(id);
  if (need) {
    const { pending, state } = need.record;
    if (pending) return { ...answer, the: "the change to" };
    if (state === "proposed") return answer;
    if (putAway(p).has(id)) return both("is put away again", "are put away again");
    if (state === "dropped") return both("is dropped again");
    if (state === "deferred") return both("is kept for later again");
    const [check] = need.work.flatMap((on) => checks(on) ?? []);
    return check ?? both("stands as it did before", "stand as they did before");
  }
  const item = workspace(p).items.get(id);
  if (!item) return asBefore;
  const asked = [...requests(p).values()].find(
    (r) => r.on === id && !r.resolution && r.kind === "decide",
  );
  if (asked)
    return {
      ...{ ...answer, the: isPlan(asked) ? "the plan for" : "the question about" },
      ...(owner && !isPlan(asked) ? { name: askedWords(asked, "") } : {}),
    };
  const check = checks(id);
  if (check) return check;
  if (owner && [...requests(p).values()].some((r) => r.on === id && !r.resolution && isSpot(r)))
    return both("is worth a look again", "are worth a look again");
  if (item.suggestion === "open") {
    if (!owner) return both("is in triage again");
    return sorts?.(item) === false
      ? both("isn't sorted yet, as before", "aren't sorted yet, as before")
      : both("is waiting for you again");
  }
  if (item.suggestion === "parked")
    return owner ? both("is an idea again", "are ideas again") : both("is kept for later again");
  if (putAway(p).has(id)) return both("is put away again", "are put away again");
  if (item.suggestion === "dismissed") return both("is marked as won't do again");
  if (item.hold) return both("is on hold again");
  if (item.kind === "Epic" && item.stage !== "Done") return both("is open again");
  return both(`is back in ${status(item)}`);
}
/** The same as a sentence without its full stop, about something called `it`. */
function holds(p: Project, id: string, it: string, reader: Reader): string {
  const { one, the } = standsNow(p, id, reader);
  if (the) return it === "it" ? `the ${the.split(" ")[1]} ${one}` : `${the} ${it} ${one}`;
  return it === "it" ? `it ${one}`.replace(/^it is /, "it's ") : `${it} ${one}`;
}
/** Until when a project is put off, as the end of a sentence about it. */
const offUntil = (p: Pick<Project, "revisitDate">) =>
  p.revisitDate ? `off until ${dayOf(`${p.revisitDate}T00:00:00`)}` : "on";
/** Three things by name, and how many more there are. */
const most = 3;
/** What an `undo` entry took back, as the start of a sentence for an agent. */
function took(p: Project, entry: Entry) {
  const back = tookBack(p, entry);
  if (!back) return undefined;
  const [id, ...rest] = back.ids;
  const what = id === undefined ? "it" : keyOf(p, id);
  const start = back.wrote
    ? `The owner took back what they wrote about ${what}`
    : `The owner took back that they ${back.words(what)}`;
  const others = rest.map((one) => keyOf(p, one));
  const more = others.length - most;
  const named = others.slice(0, most).join(", ") + (more > 0 ? ` and ${more} more` : "");
  return { id, start, back, end: named ? ` What that did to ${named} is gone too.` : "" };
}
/**
 * What an `undo` entry took back and how that left it, for an agent. It is about that moment, so
 * the event says the same whatever happened since.
 */
export function undoSays(p: Project, entry: Entry) {
  const said = took(p, entry);
  if (!said) return undefined;
  const { id, start, back, end } = said;
  if (back.wrote) return `${start}.`;
  if (id === undefined) return `${start}, so it's ${offUntil(entry.after)} again.`;
  const left = putAwayBy(p, entry, id)
    ? "it's put away"
    : awayAt(p, id, entry.revision)
      ? "it's put away again"
      : holds(asOf(p, entry.revision, id), id, "it", agents);
  return `${start}, so ${left}.${end}`;
}
/** How something is now, for whoever reads of an answer that isn't the last thing that happened to it. */
function isNow(p: Project, id: string) {
  const item = workspace(p).items.get(id);
  if (!item) return "It has changed since, so read it again.";
  const { suggestion, hold, stage } = item;
  if (suggestion === "open") return "It has changed since, and is in triage now.";
  if (suggestion === "parked") return "It has changed since, and is kept for later now.";
  if (suggestion === "dismissed")
    return `It has changed since, and is ${putAway(p).has(id) ? "put away" : "marked as won't do"} now.`;
  return `It has changed since, and is ${hold ? "on hold" : `in ${stage}`} now.`;
}
/**
 * The same for a session that could have read the answer, and hears of it now. The owner can have
 * answered again since, or somebody went on, and then that is what counts.
 */
export function undoHeard(p: Project, entry: Entry) {
  const said = took(p, entry);
  if (!said) return undefined;
  const { id, start, back, end } = said;
  if (id === undefined && p.revisitDate !== entry.after.revisitDate)
    return `${start}. It's ${offUntil(p)} now.`;
  if (id === undefined || back.wrote || !entriesSince(p, id, entry.revision).length)
    return undoSays(p, entry);
  const last = lastAnswerOn(p, id)?.answer;
  const next = last && last.event > entry.revision && answerWords(p, last, "it", true);
  if (!next) return `${start}. ${isNow(p, id)}${end}`;
  const same = next === back.words("it") ? " again" : "";
  return `${start}, then ${next}${same}. What they said last counts.${end}`;
}
/** What the owner calls a status, and whether what is in triage waits in their Inbox. */
export type OwnersView = Pick<Reader, "status" | "sorts">;
/** The day a project was put off to has come, so the Inbox asks the owner about it. */
const isDue = (p: Project) => revisit([p], new Date()).length > 0;
const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
/** How the thing that an `undo` entry gave back stands now, for the owner. Undefined for a comment. */
function givenBack(p: Project, entry: Entry, view: OwnersView) {
  const { ids: [id] = [], wrote } = tookBack(p, entry) ?? {};
  if (id === undefined)
    return isDue(p)
      ? both("is waiting for you again")
      : both(`is ${offUntil(p)} again`, "are as they were before");
  if (wrote) return undefined;
  if (putAwayBy(p, entry, id)) return both("is put away");
  return standsNow(p, id, { whose: "your", ...view });
}
/** The same for the owner, who has just done it: "Undone.", and how things stand now. */
export function undoneText(p: Project, entry: Entry, view: OwnersView) {
  const { ids: [id, ...rest] = [], wrote } = tookBack(p, entry) ?? {};
  const stands = givenBack(p, entry, view);
  if (id === undefined || !stands)
    return wrote && id !== undefined
      ? `Undone. The comment on ${nameOf(p, id)} is gone again.`
      : `Undone. ${quoted(p.title)} ${stands?.one}.`;
  const number = itemNumbers(p);
  rest.sort((a, b) => (number.get(a) ?? 0) - (number.get(b) ?? 0));
  const names = rest.slice(0, most).map((one) => nameOf(p, one));
  if (rest.length > most) names.push(`${rest.length - most} more`);
  return `Undone. ${capital(whatWaits(stands, nameOf(p, id)))} ${stands.one}.${
    names.length ? ` ${listed(names)} ${rest.length > 1 ? "are" : "is"} as before too.` : ""
  }`;
}
/** The same where nothing was written yet, so these stand as they did all along. */
export function undoneNow(p: Project, ids: readonly string[], view: OwnersView) {
  const [first, ...rest] = ids.map((id) => ({
    ...{ id, name: nameOf(p, id) },
    stands: standsNow(p, id, { whose: "your", ...view }),
  }));
  if (!first) return "Undone.";
  const { stands, name } = first;
  if (rest.length && rest.every((one) => one.stands.many === stands.many))
    return `Undone. ${listed([name, ...rest.map((one) => one.name)])} ${stands.many}.`;
  return `Undone. ${capital(whatWaits(stands, name))} ${stands.one}.`;
}
/** What it is that waits, by the name the owner knows: "the plan for PS-4". */
const whatWaits = ({ the, name }: Stands, thing: string) =>
  name ?? (the ? `${the} ${thing}` : thing);
/** What is said when nobody could tell whether Undo got through. */
export const undoUnsure = "Hub couldn't confirm that your Undo was saved.";
/** Why something wasn't put back as it was. Then it names the Undo, not what it wrote for it. */
export const undoFailed = ({ unsure, text }: Extract<Sent, { ok: false }>) =>
  unsure === undefined ? { text } : { text: undoUnsure, unsure: true as const };
/** The same to say of several at once: "is back in To do", or "are back in To do". */
export type HowMany = { one: string; many: string };
export const undoneMany = (p: Project, entry: Entry, view: OwnersView): HowMany =>
  givenBack(p, entry, view) ?? asBefore;
/** An answer that was taken back, for a session that hears of it: the event that says so, and what of it. */
export type Heard = { revision: number; says: string };
/** How many of them one reply tells of. */
const told = 10;
/** The last ones that somebody hears of, oldest first. `far` ends the search. */
function undosFor(
  p: Project,
  far: (entry: Entry) => boolean,
  hears: (entry: Entry, first: number) => boolean,
): Heard[] {
  const out: Heard[] = [];
  for (let i = p.history.length - 1; i >= 0 && out.length < told; i--) {
    const entry = p.history[i] as Entry;
    if (far(entry)) break;
    if (entry.work?.type !== "undo") continue;
    const { answer, takes } = entry.work;
    const says = hears(entry, Math.min(answer, ...takes)) && undoHeard(p, entry);
    if (says) out.unshift({ revision: entry.revision, says });
  }
  return out;
}
/**
 * What the owner took back that somebody can have read, who last read the project at `seen`: it was
 * there then, and is gone since.
 */
export const undoneSince = (p: Project, seen: number) =>
  undosFor(
    p,
    (entry) => entry.revision <= seen,
    (_entry, first) => first <= seen,
  );

/** That one session of an access was told of an answer that was taken back. */
export type SaidBack = { project: string; event: string; session: string; at: number };
/** What the sessions of one access were told, which outlasts Hub for an access that does (ADR 0082). */
export interface HeardBack {
  /** When the owner gave the access, in milliseconds. */
  since: number;
  said(): readonly SaidBack[];
  keep(all: SaidBack[]): void;
}
/** How long after an undo Hub still tells a session of it that it hasn't heard from since it started. */
const tellFor = 7 * 24 * 60 * 60_000;
/** Those that matter still, and no more than fit in a small file. */
export const saidLately = (all: readonly SaidBack[], now: number) =>
  all.filter(({ at }) => now - at < tellFor).slice(-500);
/**
 * What a session hears that Hub hasn't heard from since it was started. Nobody knows what it has
 * read, so it goes by the undo: one of the last days, since the access was given, that nobody with
 * this access was told of, or only another session while this one was at work here already.
 */
export function undoneLately(p: Project, session: string, heard: HeardBack, now: number): Heard[] {
  const from = Math.max(heard.since, now - tellFor);
  const said = heard.said().filter(({ project }) => project === p.id);
  const here = session ? p.history.find((e) => e.session === session)?.revision : undefined;
  return undosFor(
    p,
    ({ at }) => Date.parse(at) < from,
    ({ revision }) => {
      const event = cursorAt(p, revision);
      return !said.some((one) => one.event === event) || (here ?? revision) < revision;
    },
  );
}
