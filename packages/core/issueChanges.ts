import type { Project } from "../contracts";
import type { DiscussionsWaiting } from "../contracts/discussions";
import { display, type Preferences } from "../contracts/preferences";
import type { Item, Participant, WorkInput } from "../contracts/work";
import { fieldsOf, refusalText } from "./control";
import { counted } from "./focus";
import { claimed, givenTo, holderOf, personId } from "./issuePanel";
import { moveIssue, waitAsks } from "./issuesBoard";
import { whoWords } from "./issuesPage";
import { namesOf, type Names as OwnNames } from "./names";
import { askFor, epicIn } from "./picture";
import { listed, quoted } from "./requests";
import { requirementKey, requirements } from "./requirements";
import { facts } from "./rollup";
import type { Sends, Sent } from "./sends";
import {
  asksFirst,
  heldBy,
  notYet,
  stepWhy,
  type Unseen,
  unseenWords,
  unsettledSteps,
} from "./settle";
import { takenIn, waitsInTriage } from "./tiers";
import { ownerTriage, stranded } from "./triage";
import { answerEntry, nameOf, ofAll, readOfEntry, titleShown } from "./triagePage";
import { eventOf } from "./undo";
import { undoUnsure } from "./undoNews";

/*
 * What the owner changes about an issue right in its row, for one or for several at once (W21,
 * B152): what fits which issue, why it doesn't, the writes, and one Undo for all of it. What is done,
 * kept for later or put away is an answer, which goes back as every other does (undoDesk.ts). Each is a
 * write the owner could already make in the panel, by the same rules. None of them answers a
 * question, a check or a plan, and none adds what isn't sorted. Pure.
 */

export type Change =
  | { to: "status"; id: string }
  /** None is that of the project. */
  | { to: "priority"; id: string | undefined }
  | { to: "who"; who: Participant | null }
  | { to: "epic"; epic: string | null }
  | { to: "hold"; reason: string }
  | { to: "unhold" }
  /** Kept for later, as an idea. */
  | { to: "park" }
  | { to: "drop" };
export type ChangeContext = {
  now: number;
  /** What waits for the owner in messages, as the window has it. */
  talk?: DiscussionsWaiting | undefined;
  /** They go on where the messages of the project can't be read (B150). */
  anyway?: boolean | undefined;
  /**
   * The waits they agreed to lose, as `waitAsks` put each of them to them (B182). One that an agent
   * began since isn't among them.
   */
  lost?: ReadonlyMap<string, string> | undefined;
  prefs: Pick<Preferences, "stages" | "priorities"> & Partial<Pick<Preferences, "review">>;
};
/** What it takes to say whether a change fits. Without the statuses only Hub's own are known. */
export type Fitting = Pick<ChangeContext, "now" | "talk"> & {
  prefs?: Pick<Preferences, "stages"> | undefined;
};

const statusOf = (item: Item) => item.stageId ?? item.stage;
const parked = (item: Item) => item.suggestion === "parked";
/** Whether it is so already, so that there is nothing to save. */
export function isThere(item: Item, change: Change, now: number): boolean {
  switch (change.to) {
    case "status":
      return takenIn(item) && statusOf(item) === change.id;
    case "priority":
      return item.priority === change.id;
    case "who": {
      const has = holderOf(item);
      if (!has || !change.who) return !has && !change.who;
      return personId(has) === personId(change.who) && !(item.worker && claimed(item, now));
    }
    case "epic":
      return item.parent === change.epic;
    case "hold":
      return false;
    case "unhold":
      return !item.hold;
    case "park":
      return parked(item);
    case "drop":
      return item.suggestion === "dismissed";
  }
}
/** What Hub's own status one of the owner's stands for. */
export const semanticOf = (id: string, { prefs }: Pick<Fitting, "prefs">) =>
  (prefs?.stages.find((one) => one.id === id)?.semantic ?? id) as Item["stage"];
/**
 * Why something can't be changed like this, as the end of a sentence that starts with its key, such
 * as "is with Builder". Undefined when it can. What is so already can always.
 */
export const whyNot = (p: Project, item: Item, change: Change, context: Fitting) =>
  stopsAt(p, item, change, context)?.why;
/** The same with the step in it that has to be settled first, where it is one of those. */
function stopsAt(p: Project, item: Item, change: Change, context: Fitting): Stop | undefined {
  const own = ownStop(p, item, change, context);
  return typeof own === "string" ? { why: own } : own;
}
type Stop = Omit<Left, "id">;
function ownStop(
  p: Project,
  item: Item,
  change: Change,
  context: Fitting,
): string | Stop | undefined {
  const { to } = change;
  const { now, talk } = context;
  // One that counts here for its requirement isn't out of the epic by having no epic of its own.
  const kept = to === "epic" && change.epic === null && item.parent === null && keptIn(p, item);
  if (kept) return kept;
  if (isThere(item, change, now)) return undefined;
  if (item.suggestion === "dismissed") return "won't be done";
  const who = heldBy(item, now);
  if (who && to !== "hold" && to !== "unhold") return `is with ${who}`;
  const unplanned = waitsInTriage(item) ? "is new" : parked(item) ? "is kept for later" : undefined;
  if (item.stage === "Done" && takenIn(item)) return "is done";
  const asks = asksFirst(p, item, undefined)?.why;
  /**
   * What is under it goes on when it is done or put away, so that comes first. A question in the
   * messages is only in the way of what finishes it (B150).
   */
  const step = (talk?: DiscussionsWaiting): Stop | undefined => {
    const [first] = unsettledSteps(p, item, now, talk);
    return first && { why: stepWhy(p, first), at: first.id };
  };
  switch (to) {
    case "priority":
      return unplanned;
    case "status": {
      const is = semanticOf(change.id, context);
      return (
        unplanned ??
        asksFirst(p, item, is, talk)?.why ??
        notYet(p, item, is) ??
        (is === "Done" ? step(talk) : undefined)
      );
    }
    case "who":
      return unplanned ?? asks;
    case "hold":
      return unplanned ?? asks ?? (item.hold ? "is on hold already" : undefined);
    case "unhold":
      return item.heldFor ? "is waiting for your answer" : undefined;
    case "epic":
      return notToEpic(p, item, change.epic);
    case "park":
      return asks ?? step() ?? notParked(p, item, now);
    case "drop":
      if (takenIn(item) && item.stage !== "To do") return asks ?? started(item);
      return asks ?? holdsOpen(p, item) ?? step();
  }
}
/** Another epic or a milestone, which isn't put away over what is open in it. */
function holdsOpen(p: Project, item: Item) {
  if (item.kind !== "Epic" && item.kind !== "Milestone") return undefined;
  const n = openIn(p, item);
  return n ? `has ${n === 1 ? "an open issue" : `${n} open issues`} in it` : undefined;
}
/** How many issues are open in one of those, also in another one that is part of it. */
export function openIn(p: Project, item: Item) {
  const { children } = facts(p);
  const seen = new Set<string>();
  const count = (id: string): number => {
    let n = 0;
    for (const one of children.get(id) ?? []) {
      if (seen.has(one.id)) continue;
      seen.add(one.id);
      if (!counted(one)) n += count(one.id);
      else if (takenIn(one) && one.stage !== "Done") n++;
    }
    return n;
  };
  return count(item.id);
}
const started = (item: Item) =>
  item.stage === "Review" ? "is in review" : "has been started already";
function notParked(p: Project, item: Item, now: number) {
  const { items } = facts(p);
  if (!ownerTriage(p, item, { outcome: "park" }, items, new Date(now))) return undefined;
  if (item.kind !== "Issue" && item.kind !== "Subtask") return "isn't a single issue";
  return item.stage === "To do" ? "has a child issue that's already started" : started(item);
}
function notToEpic(p: Project, item: Item, epic: string | null) {
  const above = item.parent ? facts(p).items.get(item.parent) : undefined;
  if ((above && above.kind !== "Epic") || item.kind === "Subtask")
    return above ? `is part of ${nameOf(p, above.id)}` : "isn't a single issue";
  return epic === null ? keptIn(p, item) : undefined;
}
/** The requirement that keeps it in its epic, whatever it is under. */
function keptIn(p: Project, item: Item) {
  const stays = askFor(p, item.id);
  if (!stays || stays.epic !== epicIn(p, item.id)) return undefined;
  const view = requirements(p).get(stays.ask);
  return `counts toward ${view ? requirementKey(p, view) : "a requirement"} in this epic`;
}
/** The same reason as a sentence of its own, for one that is before the owner. */
export const itWords = (why: string) =>
  `${why.startsWith("is ") ? `It's ${why.slice(3)}` : `It ${why}`}.`;

/** What of the ticked ones a change fits, and why it doesn't the others. */
export function fitsOf(p: Project, ids: readonly string[], change: Change, context: Fitting) {
  const { items } = facts(p);
  const fits: string[] = [];
  const left: Left[] = [];
  for (const id of ids) {
    const item = items.get(id);
    const stop = item ? stopsAt(p, item, change, context) : gone;
    if (stop) left.push({ id, ...stop });
    else fits.push(id);
  }
  return { fits, left };
}
const gone: Stop = { why: "is no longer in Hub" };
/** One that stays as it is, and why. `at` is the step in it that has to be settled first. */
export type Left = { id: string; why: string; at?: string };
/** How many of those that weren't changed are named. */
const leftShown = 3;
/** "SY-4 is with Builder, SY-6 is waiting for your review." */
export function leftWords(p: Project, left: readonly Left[]) {
  if (!left.length) return "";
  const by = new Map<string, string[]>();
  for (const { id, why } of left.slice(0, leftShown))
    by.set(why, [...(by.get(why) ?? []), nameOf(p, id)]);
  const parts = [...by].map(([why, names]) => `${listed(names)} ${several(why, names.length)}`);
  const more = left.length - leftShown;
  const rest = more > 0 ? `, and ${more} more ${more === 1 ? "wasn't" : "weren't"} changed` : "";
  return `${parts.join(", ")}${rest}.`;
}
/** The end of the sentence for more than one: "is with Builder" and "are with Builder". */
const plurals: [RegExp, string][] = [
  [/^is /, "are "],
  [/^isn't a single issue/, "aren't single issues"],
  [/^isn't /, "aren't "],
  [/^has /, "have "],
  [/^waits /, "wait "],
  [/^counts /, "count "],
];
function several(why: string, n: number) {
  if (n === 1) return why;
  const [from, to] = plurals.find(([one]) => one.test(why)) ?? [];
  return from ? why.replace(from, to ?? "") : why;
}

/** What was changed, for taking back this and no later change of someone else's. */
export type Changed = { id: string; change: Change; was: Item };
type One =
  | {
      ok: true;
      project: Project;
      changed?: Changed;
      /** The answer it was: what is done, kept for later or put away goes back as that (B166). */
      event?: number | undefined;
      after?: string;
    }
  | {
      ok: false;
      project: Project;
      why: string;
      at?: string;
      /** Hub doesn't get anything saved now, so there is no use in going on. */
      stop?: true;
      /** Nobody could say whether a question waits on it, nor on any other (B150). */
      held?: Unseen;
    };
const itemIn = (p: Project, id: string) => facts(p).items.get(id);
/** The fields a change writes. */
function fieldsFor(item: Item, change: Change, now: number) {
  if (change.to === "priority") return { priority: change.id };
  if (change.to === "who") return givenTo(item, change.who, now);
  return change.to === "epic" ? { parent: change.epic } : undefined;
}
function writeOf(item: Item, change: Change, now: number): WorkInput | undefined {
  const { id } = item;
  const fields = fieldsFor(item, change, now);
  if (fields) return { type: "edit", id, fields: { ...fieldsOf(item), ...fields } };
  if (change.to === "hold") return { type: "hold", id, reason: change.reason };
  if (change.to === "unhold") return { type: "unhold", id };
  if (change.to === "park") return { type: "triage", id, outcome: "park" };
  return change.to === "drop" ? { type: "dismiss", id } : undefined;
}
const refused = (sent: Extract<Sent, { ok: false }>, id: string, names: OwnNames): One => ({
  ok: false,
  project: sent.project,
  why: endWords((sent.reason && refusalText(sent.project, id, sent.reason, names)) || sent.text),
  ...(sent.reason === "storage" ? { stop: true as const } : {}),
});
/** What Hub says of a refusal is a sentence of its own, so it stands after a colon. */
const endWords = (text: string) => `wasn't changed: ${text.replace(/\.$/, "")}`;

async function changeOne(
  sends: Sends,
  project: Project,
  id: string,
  change: Change,
  context: ChangeContext,
): Promise<One> {
  const { now, prefs, talk, anyway, lost } = context;
  const item = itemIn(project, id);
  const no = (p: Project): Stop | undefined => {
    const is = itemIn(p, id);
    return is ? stopsAt(p, is, change, context) : gone;
  };
  const stop = no(project);
  if (!item || stop) return { ok: false, project, ...(stop ?? gone) };
  if (isThere(item, change, now)) return { ok: true, project };
  if (change.to === "status") {
    const to = prefs.stages.find((one) => one.id === change.id);
    if (!to) return { ok: false, project, why: "wasn't changed: that status no longer exists" };
    const asks = waitAsks(project, [id], to.semantic as Item["stage"], now);
    const sure = lost?.get(id) === asks ? asks : undefined;
    const moved = await moveIssue(sends, project, id, to, prefs, {
      ...{ from: statusOf(item), now, talk, anyway, sure },
    });
    const { ok, project: then, held, at } = moved;
    if (!ok) {
      // A question that came while the others were saved is known only from the look at this one.
      const stop = no(then) ?? { why: moved.why ?? endWords(moved.text), ...(at ? { at } : {}) };
      return { ok, project: then, ...stop, ...(held ? { held } : {}) };
    }
    return {
      ...{ ok, project: then },
      ...(moved.undo ? { changed: { id, change, was: item } } : {}),
      ...(moved.event === undefined ? {} : { event: moved.event }),
    };
  }
  // What nobody had planned is answered as in the Inbox, and goes back there with Undo.
  if (!takenIn(item) && (change.to === "park" || change.to === "drop")) {
    const read = readOfEntry(project, id);
    const still = (p: Project) => readOfEntry(p, id) === read;
    const sent = await answerEntry(sends, project, id, { outcome: change.to }, still);
    if (!sent.ok) return { ok: false, project: sent.project, why: endWords(sent.text) };
    return { ok: true, project: sent.project, event: sent.event };
  }
  const waits = change.to === "drop" ? stranded(item, facts(project).items) : [];
  let was = item;
  let stays: Stop | undefined;
  const sent = await sends.send(
    (p) => {
      const is = itemIn(p, id);
      stays = no(p);
      if (!is || stays || isThere(is, change, now)) return undefined;
      was = is;
      const action = writeOf(is, change, now);
      return action && { action };
    },
    (p) => !no(p),
  );
  if (stays) return { ok: false, project: sent.project, ...stays };
  if (!sent.ok) {
    const then = no(sent.project);
    return then ? { ok: false, project: sent.project, ...then } : refused(sent, id, namesOf(prefs));
  }
  const p = sent.project;
  const after = waits.length
    ? `${listed(waits.map((one) => nameOf(p, one.id)))} ${waits.length === 1 ? "is" : "are"} blocked by ${nameOf(p, id)} and can't continue now.`
    : undefined;
  return {
    ...{ ok: true, project: p },
    ...(change.to === "drop" || change.to === "park"
      ? { event: eventOf(p, sent.part) }
      : { changed: { id, change, was } }),
    ...(after ? { after } : {}),
  };
}

/** What several are: issues, unless there are epics or milestones among them. */
export function kindsOf(p: Project, ids: readonly string[]) {
  const has = new Set(ids.map((id) => itemIn(p, id)?.kind));
  const only = [
    ...(has.has("Issue") || has.has("Subtask") ? ["issues"] : []),
    ...(has.has("Epic") ? ["epics"] : []),
    ...(has.has("Milestone") ? ["milestones"] : []),
  ];
  return only.length ? listed(only) : "issues";
}
/** What was done, about one of them by its key or about several by how many. */
function didWords(p: Project, change: Change, ids: readonly string[], of: number, names: Names) {
  const [one] = ids;
  const all = ids.length === of;
  const kinds = kindsOf(p, ids);
  const what =
    ids.length === 1 && of === 1 && one
      ? nameOf(p, one)
      : all
        ? `${of} ${kinds}`
        : `${ids.length} of ${of} ${kinds}`;
  const is = ids.length === 1 ? "is" : "are";
  switch (change.to) {
    case "status":
      return names.stages.find(({ id }) => id === change.id)?.semantic === "Done"
        ? `You closed ${what}.`
        : `Moved ${what} to ${display([...names.stages], change.id)}.`;
    case "priority":
      return change.id === undefined
        ? `${what} now ${is === "is" ? "has" : "have"} the project's priority.`
        : `Set the priority of ${what} to ${display([...names.priorities], change.id)}.`;
    case "who":
      return change.who
        ? `Assigned ${what} to ${whoWords(change.who) === "You" ? "you" : change.who.name}.`
        : `${what} ${is} now unassigned.`;
    case "epic": {
      const epic = change.epic && itemIn(p, change.epic);
      return epic
        ? `Moved ${what} to ${quoted(epic.title, titleShown)}.`
        : `Removed ${what} from the epic.`;
    }
    case "hold":
      return `Put ${what} on hold.`;
    case "unhold":
      return `Took ${what} off hold.`;
    case "park":
      return `You kept ${what} for later.`;
    case "drop":
      return `You decided not to do ${what}.`;
  }
}
type Names = Pick<Preferences, "stages" | "priorities">;
export type Many = {
  project: Project;
  /** All of them were changed that it fitted. */
  ok: boolean;
  text: string;
  /** What was changed, for Undo, the first one first. */
  changed: Changed[];
  /** The answers there were, one for each that is done, kept for later or put away (B166). */
  events: number[];
  /** Those that weren't, with why, which stay ticked. */
  left: Left[];
  /** Hub stopped before it was through, and these stay as they were. */
  rest: string[];
  /** What it did to others, a sentence each. */
  after: string[];
  /** Why it stopped before `rest`, where nobody could say whether a question waits. */
  held?: Unseen;
};
/**
 * Makes one change to one issue after another. One that it doesn't fit, or that is refused, stays as
 * it is and is named. When nothing gets saved any more it stops, and says where. So it does when
 * nobody can say whether a question waits, since that is so for all of them.
 */
export async function changeMany(
  sends: Sends,
  project: Project,
  ids: readonly string[],
  change: Change,
  context: ChangeContext,
  step: (done: number) => void = () => {},
): Promise<Many> {
  let p = project;
  const done: string[] = [];
  const changed: Changed[] = [];
  const left: Left[] = [];
  const after: string[] = [];
  const events: number[] = [];
  /** Those that Undo doesn't put back as they were. */
  const stay: string[] = [];
  let rest: string[] = [];
  let unseen: { held: Unseen; ids: readonly string[] } | undefined;
  for (const [at, id] of ids.entries()) {
    const item = itemIn(p, id);
    const one = await changeOne(sends, p, id, change, context);
    p = one.project;
    if (!one.ok && one.held) {
      unseen = { held: one.held, ids: ids.slice(at) };
      break;
    }
    if (one.ok) {
      done.push(id);
      if (one.changed) changed.push(one.changed);
      else if (one.event !== undefined) events.push(one.event);
      else if (item && !isThere(item, change, context.now)) stay.push(id);
      if (one.after) after.push(one.after);
    } else {
      left.push({ id, why: one.why, ...(one.at ? { at: one.at } : {}) });
      if (one.stop) {
        rest = ids.slice(at + 1);
        break;
      }
    }
    step(at + 1);
  }
  const said = done.length + left.length > 0;
  const others = unseen?.ids ?? [];
  const what =
    others.length === 1 && others[0]
      ? nameOf(p, others[0])
      : said
        ? `the other ${others.length}`
        : "them";
  const text = [
    ...(done.length ? [didWords(p, change, done, ids.length, context.prefs)] : []),
    ...(left.length ? [leftWords(p, left)] : []),
    ...(unseen ? [unseenWords(p, unseen.held, what, done.length > 0)] : []),
    ...(rest.length ? [stoppedWords(p, rest)] : []),
    ...after.slice(0, 1),
    ...(stay.length && changed.length
      ? [
          `Undo leaves ${listed(stay.map((id) => nameOf(p, id)))} as ${stay.length === 1 ? "it is" : "they are"}.`,
        ]
      : []),
  ].join(" ");
  rest.push(...others);
  return {
    ...{ project: p, ok: !left.length && !others.length, text, changed, events, left, rest, after },
    ...(unseen ? { held: unseen.held } : {}),
  };
}
const stoppedWords = (p: Project, rest: readonly string[]) =>
  `Hub stopped there, so ${rest.length === 1 ? nameOf(p, rest[0] ?? "") : `the other ${rest.length}`} ${rest.length === 1 ? "wasn't" : "weren't"} changed.`;

/** Whether it still is as the change left it, so that taking it back undoes nobody else's. */
function stillSo(p: Project, { id, change, was }: Changed, now: number) {
  const item = itemIn(p, id);
  if (!item) return false;
  if (change.to === "hold") return item.hold === change.reason && !item.heldFor;
  if (change.to === "unhold") return !item.hold && item.stage !== "Done" && !!was.hold;
  return isThere(item, change, now);
}
type Undone =
  | { ok: true; project: Project }
  | { ok: false; project: Project; why: string; stop?: true; unsure?: boolean };
async function undoOne(
  sends: Sends,
  project: Project,
  changed: Changed,
  { now, prefs }: ChangeContext,
): Promise<Undone> {
  const { id, change, was } = changed;
  const newer = (p: Project): Undone => ({
    ok: false,
    project: p,
    why: itemIn(p, id) ? "has changed since, so that can't be undone" : "is no longer in Hub",
  });
  if (!stillSo(project, changed, now)) return newer(project);
  if (change.to === "status") {
    const to = prefs.stages.find((one) => one.id === statusOf(was));
    if (!to) return newer(project);
    const options = { from: change.id, back: true };
    const moved = await moveIssue(sends, project, id, to, prefs, options);
    const { ok, project: then, text } = moved;
    if (ok) return { ok, project: then };
    const unsure = moved.unsure ? { unsure: true, stop: true as const } : {};
    return { ok, project: then, why: moved.why ?? endWords(text), ...unsure };
  }
  const back = (item: Item): WorkInput | undefined => {
    if (change.to === "hold") return { type: "unhold", id };
    if (change.to === "unhold")
      return was.hold ? { type: "hold", id, reason: was.hold } : undefined;
    const keys = Object.keys(fieldsFor(was, change, now) ?? {}) as (keyof Item)[];
    const had = Object.fromEntries(keys.map((key) => [key, was[key]]));
    return { type: "edit", id, fields: { ...fieldsOf(item), ...had } };
  };
  let gone = false;
  const same = (p: Project) => stillSo(p, changed, now);
  const sent = await sends.send((p) => {
    const item = itemIn(p, id);
    gone = !same(p);
    const action = item && !gone ? back(item) : undefined;
    return action && { action };
  }, same);
  const fail = (one: Sent): Undone => {
    if (one.ok || !same(one.project)) return newer(one.project);
    const { project: then, reason, text } = one;
    const why = (reason && refusalText(then, id, reason, namesOf(prefs))) || text;
    const unsure = one.unsure !== undefined;
    const stop = unsure || reason === "storage" ? { stop: true as const } : {};
    return { ok: false, project: then, why: endWords(why), ...stop, unsure };
  };
  if (gone || !sent.ok) return fail(sent);
  return { ok: true, project: sent.project };
}
/** Where things are again that went back together: "Both are back in To do". */
function backWords(
  p: Project,
  back: readonly string[],
  changed: readonly Changed[],
  { stages }: Names,
) {
  const [id = ""] = back;
  const one = changed.length === 1;
  const item = itemIn(p, id);
  const single = back.length === 1;
  const at = back.map((one) => itemIn(p, one)).map((now) => now && statusOf(now));
  const where =
    item && changed[0]?.change.to === "status" && at.every((one) => one === at[0])
      ? `back in ${display([...stages], statusOf(item))}`
      : `as ${single ? "it was" : "they were"} before`;
  return `${one ? nameOf(p, id) : ofAll(back.length, changed.length)} ${single ? "is" : "are"} ${where}`;
}
/** Takes back what was changed, the last one first. What someone has changed since stays. */
export async function undoMany(
  sends: Sends,
  project: Project,
  changed: readonly Changed[],
  context: ChangeContext,
): Promise<{ ok: boolean; project: Project; text: string; rest?: Changed[] }> {
  let p = project;
  const left: Left[] = [];
  const back: string[] = [];
  const { prefs } = context;
  let rest: Changed[] = [];
  let unsure = false;
  const last = [...changed].reverse();
  for (const [at, one] of last.entries()) {
    const undone = await undoOne(sends, p, one, context);
    p = undone.project;
    if (undone.ok) back.push(one.id);
    else {
      unsure = !!undone.unsure;
      if (!unsure) left.push({ id: one.id, why: undone.why });
      if (undone.stop) {
        rest = last.slice(at).reverse();
        break;
      }
    }
  }
  const text = [
    ...(back.length ? [`Undone. ${backWords(p, back, changed, prefs)}.`] : []),
    ...(left.length ? [leftWords(p, left)] : []),
    ...(unsure ? [undoUnsure] : []),
  ].join(" ");
  return { ok: !left.length && !unsure, project: p, text, ...(rest.length ? { rest } : {}) };
}
