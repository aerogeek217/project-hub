import type { Project } from "../contracts";
import { helperLimit } from "../contracts/requests";
import type { RequirementEvent } from "../contracts/requirements";
import type { Item, ReviewLevel, WorkEvent } from "../contracts/work";
import type { SessionEvent } from "../contracts/workSession";
import { adviceGiven, adviceIn, advices } from "./advice";
import { workerName } from "./agentsPage";
import { dayOf, moment, zoneOf } from "./dates";
import { startOf } from "./notes";
import { entriesOf, quoted, whoDid } from "./requests";
import { requirements } from "./requirements";
import { sortedByHub } from "./tiers";
import { putAwayBy, putsAway, tookBack } from "./undo";
import { outcomeWords } from "./wakeUps";

/**
 * What the owner reads of the history of some work or of a project: a sentence for each entry that
 * says who did what, as "Coordinator closed this without your review" (W21, B64). Pure.
 */

type Entry = Project["history"][number];
export type ItemEntry = Entry & { work: Extract<WorkEvent, { item: unknown }> };
export const ofItem = (entry: Entry): entry is ItemEntry => !!entry.work && "item" in entry.work;
export { whoDid };
/** An entry with what it did, also when the owner took that back since (B166). */
export const asWritten = (entry: Entry): Entry =>
  entry.undone ? { ...entry, work: entry.undone.work } : entry;
/**
 * What was done on some work, oldest first, also what the owner took back since, and that they did.
 * `back` is an entry that says that, also of the answer that the work came from.
 */
export const entriesOn = (p: Project, id: string): (ItemEntry | { back: Entry })[] =>
  p.history.flatMap((one): (ItemEntry | { back: Entry })[] => {
    const entry = asWritten(one);
    if (ofItem(entry)) return entry.work.item.id === id && !putsAway(p, one) ? [entry] : [];
    const back = tookBack(p, entry);
    return back && (back.ids.includes(id) || putAwayBy(p, entry, id)) ? [{ back: entry }] : [];
  });

/** What became of a report or an idea, or what an agent suggests for it (B64). */
function sorted(entry: ItemEntry, it: string, name: (id: string) => string): string {
  const { item, triage } = entry.work;
  if (sortedByHub(entry)) return `kept ${it} as an idea during an update`;
  const { outcome, into, under, advice, left } = triage ?? {};
  if (into?.type === "requirement") return `turned ${it} into a requirement`;
  const to = into ? ` into ${name(into.id)}` : under ? ` under ${name(under)}` : "";
  const as = outcome === "accept" && item.kind === "Epic" ? " as an epic" : "";
  if (advice) {
    const what =
      outcome &&
      {
        accept: `adding ${it} to the plan${to}`,
        merge: `merging ${it}${to}`,
        park: `keeping ${it} for later`,
        drop: `not doing ${it}`,
        back: `deciding on ${it} again`,
      }[outcome];
    if (left) return `left ${it} to you${what ? ` and suggests ${what.replace(it, "it")}` : ""}`;
    return what ? `suggests ${what}` : `isn't sure what to do with ${it}`;
  }
  if (!outcome) return `decided on ${it}`;
  return {
    accept: `added ${it} to the plan${as}${to}`,
    merge: `merged ${it}${to}`,
    park: `kept ${it} for later`,
    drop: `marked ${it} as won't do`,
    back: item.suggestion === "parked" ? `made ${it} an idea again` : `moved ${it} back to New`,
  }[outcome];
}

/** What someone asked or answered on some work (B60, B69). */
function asked({ work, actor }: ItemEntry, it: string) {
  if (work.type === "ask") {
    if (work.raise?.kind === "review") return `asked for a review of ${it}`;
    return work.raise?.decide?.plan ? `sent you a plan for ${it}` : `asked you about ${it}`;
  }
  const [said] = work.resolve ?? [];
  const { outcome, choice, decision } = said ?? {};
  if (outcome === "approved")
    return actor === "Owner"
      ? `approved ${it}`
      : `reviewed ${it} and ${adviceIn(startOf(work.note)) ? "advised against approving it" : "said it looks good"}`;
  // An agent that leaves what it did itself to the owner gives no verdict on it (B63).
  if (outcome === "ended") return `left the review of ${it} to you`;
  if (outcome === "dismissed") return `dismissed the question about ${it}`;
  // The answer to every other question comes with a Decision document (ADR 0050).
  if (outcome === "answered" && !decision && choice !== undefined)
    return `${choice === 0 ? "approved" : "sent back"} the plan for ${it}`;
  return `answered the question about ${it}`;
}

/** Characters of what some work waits for, in a sentence about it (B182). */
const waitMost = 120;
/** The words after the name, with `it` for the work. */
function did(entry: ItemEntry, it: string, name: (id: string) => string): string {
  const { work, actor } = entry;
  const { item } = work;
  if (work.unchecked)
    return work.type === "answer"
      ? `reviewed ${it} and closed it without your review`
      : `closed ${it} without your review`;
  switch (work.type) {
    case "create":
      if (item.origin === "idea") return `suggested ${it}`;
      return `${item.origin ? "reported" : "added"} ${it}`;
    case "accept":
      return `added ${it} to the plan`;
    case "dismiss":
      return `marked ${it} as won't do`;
    case "edit":
      return `changed ${it}`;
    case "claim":
      return `started on ${it}`;
    case "progress":
      return item.wait
        ? `kept ${it} while waiting for ${quoted(item.wait.for, waitMost)}`
        : `reported on ${it}`;
    case "review":
      return `finished ${it}, and it's ready for review`;
    case "handoff":
      return `assigned ${it} to ${item.worker ? workerName(item.worker) : "someone else"}`;
    // The one who works on it, or the owner who takes it from them: it is free either way.
    case "release":
      return item.wait
        ? `set ${it} aside until ${quoted(item.wait.for, waitMost)} is over`
        : `made ${it} free again`;
    case "endWait": {
      const over = item.wait?.kind === "wake" ? item.wait.over : undefined;
      if (!over) return `ended an agent's wait on ${it}`;
      const ended = outcomeWords(over);
      return ended ? `said that the wait on ${it} ${ended}` : `said that ${it} can continue`;
    }
    case "return":
      return `sent ${it} back`;
    case "close": {
      const passed = work.resolve?.some(({ outcome }) => outcome !== "ended");
      return actor === "Owner" && passed ? `approved ${it}` : `closed ${it}`;
    }
    case "comment":
      return `commented on ${it}`;
    case "hold":
      return `put ${it} on hold`;
    case "unhold":
      return `took ${it} off hold`;
    case "unreserve":
      return `released the files reserved for ${it}`;
    case "attach":
      return `attached a file to ${it}`;
    case "ask":
    case "answer":
      return asked(entry, it);
    case "ownerCheck":
      return item.ownerCheck
        ? `want to review ${it} yourself`
        : `no longer need to review ${it} yourself`;
    case "keep":
      return `kept a picture from ${it}`;
    case "retest":
      return `changed the version to review for ${it}`;
    case "writes":
      return `updated the affected files for ${it}`;
    case "assign":
      return item.assignment
        ? `assigned ${it} in a work session`
        : `took ${it} out of ${actor === "Owner" ? "the" : "its"} work session`;
    case "cite":
      return `changed the requirements linked to ${it}`;
    case "triage":
      return sorted(entry, it, name);
  }
}

/** Who advised against approving the work that an entry closed. */
function wentAgainst(p: Project, { work: { type, item }, revision }: ItemEntry) {
  if (item.stage !== "Done" || (type !== "close" && type !== "edit" && type !== "answer"))
    return [];
  const all = advices(p, item.id, revision - 1);
  if (!all.length) return all;
  // Whatever is written on it later is no new approval.
  const before = entriesOf(p, item.id).filter((one) => one.revision < revision);
  return before.at(-1)?.work.item.stage === "Done" ? [] : all;
}

/**
 * The sentence for an entry about some work, without the full stop, and the names in it, for
 * `Named`. `it` is what the work is called there, and `name` gives the name of other work. With `p`
 * it also says that work was approved though someone advised against that (PH-80).
 */
export function entrySaid(
  entry: ItemEntry,
  name: (id: string) => string,
  it = "this",
  p?: Project,
) {
  const who = whoDid(entry);
  const { type, doneBy, item } = entry.work;
  const helper = doneBy
    ? `. ${who} says ${quoted(doneBy, helperLimit)} ${type === "triage" ? "reported it" : "did the work"}`
    : "";
  const to = type === "handoff" && item.worker ? [workerName(item.worker)] : [];
  const against = p ? wentAgainst(p, entry) : [];
  // From a list or the board only the status changes, and that alone wouldn't say what it did.
  const does = type === "edit" && against.length ? `marked ${it} as done` : did(entry, it, name);
  return {
    text: `${who} ${does}${adviceGiven(against)}${helper}`,
    names: [who, ...to, ...against.map(({ by }) => by)],
  };
}

const acts = {
  start: "started a work session",
  pause: "paused the work session",
  resume: "resumed the work session",
  extend: "extended the work session",
  finish: "finished the work session",
} as const;
/** The end in the session's own zone, as the owner set it (PH-2). */
function sessionDid({ act, session }: SessionEvent) {
  if (act !== "start" && act !== "extend") return acts[act];
  const timeZone = zoneOf(session.timeZone);
  return `${acts[act]} until ${moment(session.end, { timeZone })} (${timeZone})`;
}
/** What was done to a requirement (B62). */
function requirementDid({ act, requirement: r }: RequirementEvent) {
  const it = quoted(r.title);
  const words = {
    write: `wrote the requirement ${it}`,
    propose: `suggested ${r.pending ? "a change to " : ""}the requirement ${it}`,
    settle: `decided on the requirement ${it}`,
    verify: `reviewed the requirement ${it}, and it's met`,
    fail: `reviewed the requirement ${it}, and it isn't met`,
  }[act];
  const away = { deferred: "kept for later", dropped: "dropped" } as const;
  return r.state === "deferred" || r.state === "dropped"
    ? `${words}. It's ${away[r.state]}`
    : words;
}
/** What the owner did by choosing a level (B63). */
export const chose: Record<ReviewLevel, string> = {
  "hands-on": "decided to approve everything",
  checkpoints: "decided to approve finished work",
  delegated: "let an agent approve finished work",
};
/** How much the owner checks, for the project or an epic, which goes by its title now (B63). */
function levelDid(
  { level, capability }: Extract<WorkEvent, { type: "level" }>,
  title: (id: string) => string,
) {
  const epic = capability && title(capability);
  if (level) return `${chose[level]}${epic ? ` in ${epic}` : ""}`;
  return epic
    ? `decided to treat ${epic} like the rest of the project again`
    : "decided to treat this project like your others again";
}
/** The names in the sentence of an entry that stand outside quotation marks, for `Named`. */
export function namesIn(entry: Entry): string[] {
  const { type, item } = ofItem(entry) ? entry.work : {};
  const to = type === "handoff" ? item?.worker : type === "assign" ? item?.assignee : undefined;
  return [whoDid(entry), ...(to ? [workerName(to)] : [])];
}
/**
 * The sentence for any entry about work, where the page is about the whole project. With `p` it
 * also says what the owner took back.
 */
export function workSaid(one: Entry, items: ReadonlyMap<string, Item>, p?: Project) {
  const entry = asWritten(one);
  const { work } = entry;
  if (!work) return undefined;
  const who = whoDid(entry);
  const title = (id: string, none = "another issue") => {
    const one = items.get(id);
    return one ? quoted(one.title) : none;
  };
  if (p && putsAway(p, one)) {
    const named = ofItem(entry) ? entry.work.item : work.type === "requirement" && work.requirement;
    return `${who} removed ${named ? quoted(named.title) : "something"} along with the answer it came from`;
  }
  if (ofItem(entry)) {
    const { item, type } = entry.work;
    const { text } = entrySaid(entry, title, quoted(item.title), p);
    if (type !== "assign" || !item.assignment) return text;
    const to = item.assignee ? workerName(item.assignee) : "anyone";
    return `${text}, to ${to} for ${item.assignment.minutes} minutes`;
  }
  switch (work.type) {
    case "document":
      return `${who} saved ${quoted(work.document.title)} in Docs`;
    case "snooze":
      return `${who} snoozed this project until ${dayOf(`${work.date}T00:00:00`)}`;
    case "order":
      return `${who} changed the order of the backlog`;
    case "scope":
      return work.required
        ? `${who} required agents to list an issue's affected files before starting`
        : `${who} let agents start without listing an issue's affected files`;
    case "session":
      return `${who} ${sessionDid(work)}`;
    case "requirement":
      return `${who} ${requirementDid(work)}`;
    case "level":
      return `${who} ${levelDid(work, (id) => title(id, "an epic"))}`;
    case "undo": {
      const { ids: [id = ""] = [], words } = (p && tookBack(p, entry)) ?? {};
      const what = items.get(id)?.title ?? (p && requirements(p).get(id)?.record.title);
      return `${who} undid this: ${who === "You" ? "you" : "they"} ${words?.(quoted(what ?? "")) ?? "decided something"}`;
    }
  }
}
