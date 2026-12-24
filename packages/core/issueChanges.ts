import type { Project } from "../contracts";
import { display, type Preferences } from "../contracts/preferences";
import type { Item, Participant, WorkInput } from "../contracts/work";
import { fieldsOf, refusalText } from "./control";
import { awaitingDecision } from "./focus";
import { claimed, givenTo, holderOf, owner, personId } from "./issuePanel";
import { moveIssue, waitsForCheck } from "./issuesBoard";
import { whoWords } from "./issuesPage";
import { askFor, epicIn } from "./picture";
import { isPlan } from "./plans";
import { isCheck, listed, openOn, quoted } from "./requests";
import { requirementKey, requirements } from "./requirements";
import { facts } from "./rollup";
import type { Sends, Sent } from "./sends";
import { takenIn, waitsInTriage } from "./tiers";
import { ownerTriage, stranded } from "./triage";
import { answerEntry, backEntry, nameOf, readOfEntry, titleShown } from "./triagePage";

/*
 * What the owner changes about an issue right in its row, for one or for several at once (W21,
 * B152): what fits which issue, why it doesn't, the writes, and one Undo for all of it. Each is a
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
  prefs: Pick<Preferences, "stages" | "priorities">;
};

/** Who works on it now, but for the owner. While they do, what it says is theirs. */
export function heldBy(item: Item, now: number) {
  if (!claimed(item, now)) return undefined;
  const who = holderOf(item);
  return who && personId(who) === personId(owner) ? undefined : (who?.name ?? "somebody");
}
/** What it waits for the owner or for a check with, as the end of a sentence about it. */
export function asksWords(p: Project, item: Item): string | undefined {
  if (awaitingDecision(item)) return "waits for your answer";
  const open = openOn(p, item);
  if (open.some(isPlan)) return "has a plan for you to read";
  if (open.some(({ kind }) => kind === "decide")) return "waits for your answer";
  if (!waitsForCheck(p, item)) return undefined;
  const check = open.find(isCheck);
  return check?.for ? "waits for a check" : "waits for your check";
}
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
/**
 * Why something can't be changed like this, as the end of a sentence that starts with its key, such
 * as "is with Builder". Undefined when it can. What is so already can always.
 */
export function whyNot(
  p: Project,
  item: Item,
  change: Change,
  { now }: Pick<ChangeContext, "now">,
): string | undefined {
  const { to } = change;
  // One that counts here for its requirement isn't out of the epic by having no epic of its own.
  const kept = to === "epic" && change.epic === null && item.parent === null && keptIn(p, item);
  if (kept) return kept;
  if (isThere(item, change, now)) return undefined;
  if (item.suggestion === "dismissed") return "won't be done";
  const who = heldBy(item, now);
  if (who && to !== "hold" && to !== "unhold") return `is with ${who}`;
  const unplanned = waitsInTriage(item)
    ? "isn't sorted yet"
    : parked(item)
      ? "is kept for later"
      : undefined;
  if (item.stage === "Done" && takenIn(item)) return "is done";
  const asks = asksWords(p, item);
  switch (to) {
    case "priority":
      return unplanned;
    case "status":
    case "who":
      return unplanned ?? asks;
    case "hold":
      return unplanned ?? asks ?? (item.hold ? "is on hold already" : undefined);
    case "unhold":
      return item.heldFor ? "waits for your answer" : undefined;
    case "epic":
      return notToEpic(p, item, change.epic);
    case "park":
      return asks ?? notParked(p, item, now);
    case "drop":
      if (!takenIn(item)) return asks;
      return asks ?? (item.stage === "To do" ? undefined : started(item));
  }
}
const started = (item: Item) =>
  item.stage === "Review" ? "is in review" : "has been started already";
function notParked(p: Project, item: Item, now: number) {
  const { items } = facts(p);
  if (!ownerTriage(p, item, { outcome: "park" }, items, new Date(now))) return undefined;
  if (item.kind !== "Issue" && item.kind !== "Subtask") return "isn't a single issue";
  return item.stage === "To do" ? "has something started in it" : started(item);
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
export function fitsOf(
  p: Project,
  ids: readonly string[],
  change: Change,
  context: Pick<ChangeContext, "now">,
) {
  const { items } = facts(p);
  const fits: string[] = [];
  const left: Left[] = [];
  for (const id of ids) {
    const item = items.get(id);
    const why = item ? whyNot(p, item, change, context) : "isn't in Hub any more";
    if (why) left.push({ id, why });
    else fits.push(id);
  }
  return { fits, left };
}
export type Left = { id: string; why: string };
/** How many of those that weren't changed are named. */
const leftShown = 3;
/** "SY-4 is with Builder, SY-6 waits for your check." */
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

/** What was changed, for taking back this and no later change of somebody else's. */
export type Changed = { id: string; change: Change; was: Item; answer?: number | undefined };
type One =
  | { ok: true; project: Project; changed?: Changed; after?: string }
  | {
      ok: false;
      project: Project;
      why: string;
      /** Hub doesn't get anything saved now, so there is no use in going on. */
      stop?: true;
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
const refused = (sent: Extract<Sent, { ok: false }>, id: string): One => ({
  ok: false,
  project: sent.project,
  why: endWords((sent.reason && refusalText(sent.project, id, sent.reason)) || sent.text),
  ...(sent.reason === "storage" ? { stop: true as const } : {}),
});
/** What Hub says of a refusal is a sentence of its own, so it stands after a colon. */
const endWords = (text: string) => `wasn't changed: ${text.replace(/\.$/, "")}`;

async function changeOne(
  sends: Sends,
  project: Project,
  id: string,
  change: Change,
  { now, prefs }: ChangeContext,
): Promise<One> {
  const item = itemIn(project, id);
  const no = (p: Project): string | undefined => {
    const is = itemIn(p, id);
    return is ? whyNot(p, is, change, { now }) : "isn't in Hub any more";
  };
  const why = no(project);
  if (!item || why) return { ok: false, project, why: why ?? "isn't in Hub any more" };
  if (isThere(item, change, now)) return { ok: true, project };
  if (change.to === "status") {
    const to = prefs.stages.find((one) => one.id === change.id);
    if (!to) return { ok: false, project, why: "wasn't changed: that status is gone" };
    const moved = await moveIssue(sends, project, id, to, prefs, { from: statusOf(item) });
    const { ok, project: then } = moved;
    if (ok)
      return { ok, project: then, ...(moved.undo ? { changed: { id, change, was: item } } : {}) };
    return { ok, project: then, why: no(then) ?? endWords(moved.text) };
  }
  // What nobody had planned is answered as in the Inbox, and goes back there with Undo.
  if (!takenIn(item) && (change.to === "park" || change.to === "drop")) {
    const read = readOfEntry(project, id);
    const still = (p: Project) => readOfEntry(p, id) === read;
    const sent = await answerEntry(sends, project, id, { outcome: change.to }, still);
    if (!sent.ok) return { ok: false, project: sent.project, why: endWords(sent.text) };
    const changed = { id, change, was: item, answer: sent.answer };
    return { ok: true, project: sent.project, changed };
  }
  const waits = change.to === "drop" ? stranded(item, facts(project).items) : [];
  let was = item;
  let stays: string | undefined;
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
  if (stays) return { ok: false, project: sent.project, why: stays };
  if (!sent.ok) {
    const then = no(sent.project);
    return then ? { ok: false, project: sent.project, why: then } : refused(sent, id);
  }
  const p = sent.project;
  const after = waits.length
    ? `${listed(waits.map((one) => nameOf(p, one.id)))} ${waits.length === 1 ? "waits" : "wait"} for ${nameOf(p, id)}, and can't go on now.`
    : undefined;
  return { ok: true, project: p, changed: { id, change, was }, ...(after ? { after } : {}) };
}

/** What was done, about one of them by its key or about several by how many. */
function didWords(p: Project, change: Change, ids: readonly string[], of: number, names: Names) {
  const [one] = ids;
  const all = ids.length === of;
  const what =
    ids.length === 1 && of === 1 && one
      ? nameOf(p, one)
      : all
        ? `${of} issues`
        : `${ids.length} of ${of} issues`;
  const is = ids.length === 1 ? "is" : "are";
  switch (change.to) {
    case "status":
      return `Moved ${what} to ${display([...names.stages], change.id)}.`;
    case "priority":
      return change.id === undefined
        ? `${what} ${is === "is" ? "has" : "have"} the priority of the project now.`
        : `Set the priority of ${what} to ${display([...names.priorities], change.id)}.`;
    case "who":
      return change.who
        ? `Gave ${what} to ${whoWords(change.who) === "You" ? "you" : change.who.name}.`
        : `${what} ${is} with nobody now.`;
    case "epic": {
      const epic = change.epic && itemIn(p, change.epic);
      return epic
        ? `Moved ${what} to ${quoted(epic.title, titleShown)}.`
        : `Took ${what} out of the epic.`;
    }
    case "hold":
      return `Put ${what} on hold.`;
    case "unhold":
      return `Took ${what} off hold.`;
    case "park":
      return `Kept ${what} for later.`;
    case "drop":
      return `${what} won't be done.`;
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
  /** Those that weren't, with why, which stay ticked. */
  left: Left[];
  /** Hub stopped before it was through, and these stay as they were. */
  rest: string[];
};
/**
 * Makes one change to one issue after another. One that it doesn't fit, or that is refused, stays as
 * it is and is named. When nothing gets saved any more it stops, and says where.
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
  let rest: string[] = [];
  for (const [at, id] of ids.entries()) {
    const one = await changeOne(sends, p, id, change, context);
    p = one.project;
    if (one.ok) {
      done.push(id);
      if (one.changed) changed.push(one.changed);
      if (one.after) after.push(one.after);
    } else {
      left.push({ id, why: one.why });
      if (one.stop) {
        rest = ids.slice(at + 1);
        break;
      }
    }
    step(at + 1);
  }
  const text = [
    ...(done.length ? [didWords(p, change, done, ids.length, context.prefs)] : []),
    ...(left.length ? [leftWords(p, left)] : []),
    ...(rest.length ? [stoppedWords(p, rest)] : []),
    ...after.slice(0, 1),
  ].join(" ");
  return { project: p, ok: !left.length, text, changed, left, rest };
}
const stoppedWords = (p: Project, rest: readonly string[]) =>
  `Hub stopped there, so ${rest.length === 1 ? nameOf(p, rest[0] ?? "") : `the ${rest.length} after it`} ${rest.length === 1 ? "stays" : "stay"} as before.`;

/** Whether it still is as the change left it, so that taking it back undoes nobody else's. */
function stillSo(p: Project, { id, change, was, answer }: Changed, now: number) {
  const item = itemIn(p, id);
  if (!item) return false;
  if (answer !== undefined) return true;
  if (change.to === "hold") return item.hold === change.reason && !item.heldFor;
  if (change.to === "unhold") return !item.hold && item.stage !== "Done" && !!was.hold;
  if (change.to === "drop") return item.suggestion === "dismissed" && !item.into;
  return isThere(item, change, now);
}
type Undone =
  { ok: true; project: Project } | { ok: false; project: Project; why: string; stop?: true };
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
    why: itemIn(p, id) ? "has changed since, so it stays as it is" : "isn't in Hub any more",
  });
  if (!stillSo(project, changed, now)) return newer(project);
  if (change.to === "status") {
    const to = prefs.stages.find((one) => one.id === statusOf(was));
    if (!to) return newer(project);
    const options = { from: change.id, back: true };
    const { ok, project: then, text } = await moveIssue(sends, project, id, to, prefs, options);
    return ok ? { ok, project: then } : { ok, project: then, why: endWords(text) };
  }
  if (changed.answer !== undefined) {
    const { ok, project: then, text } = await backEntry(sends, project, id, changed.answer);
    return ok ? { ok, project: then } : { ok, project: then, why: endWords(text) };
  }
  const back = (item: Item): WorkInput | undefined => {
    if (change.to === "hold") return { type: "unhold", id };
    if (change.to === "unhold")
      return was.hold ? { type: "hold", id, reason: was.hold } : undefined;
    if (change.to === "park" || change.to === "drop") return { type: "accept", id };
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
    const why = (reason && refusalText(then, id, reason)) || text;
    const stop = reason === "storage" ? { stop: true as const } : {};
    return { ok: false, project: then, why: endWords(why), ...stop };
  };
  if (gone || !sent.ok) return fail(sent);
  // Planned again it stands under Next, so one that stood elsewhere goes there in a second write.
  const now2 = itemIn(sent.project, id);
  if (change.to !== "park" || now2?.lane === was.lane) return { ok: true, project: sent.project };
  const lane = await sends.send(
    (p) => {
      const item = itemIn(p, id);
      if (!item || item.lane === was.lane) return undefined;
      return { action: { type: "edit", id, fields: { ...fieldsOf(item), lane: was.lane } } };
    },
    (p) => itemIn(p, id)?.suggestion === "accepted",
  );
  return { ok: true, project: lane.project };
}
/** Takes back what was changed, the last one first. What somebody has changed since stays. */
export async function undoMany(
  sends: Sends,
  project: Project,
  changed: readonly Changed[],
  context: ChangeContext,
): Promise<{ ok: boolean; project: Project; text: string; rest?: Changed[] }> {
  let p = project;
  const left: Left[] = [];
  const back: string[] = [];
  let rest: Changed[] = [];
  const last = [...changed].reverse();
  for (const [at, one] of last.entries()) {
    const undone = await undoOne(sends, p, one, context);
    p = undone.project;
    if (undone.ok) back.push(one.id);
    else {
      left.push({ id: one.id, why: undone.why });
      if (undone.stop) {
        rest = last.slice(at).reverse();
        break;
      }
    }
  }
  const [only] = back;
  const what = back.length === 1 && only ? nameOf(p, only) : `${back.length} issues`;
  const text = [
    ...(back.length ? [`${what} ${back.length === 1 ? "is" : "are"} as before.`] : []),
    ...(left.length ? [leftWords(p, left)] : []),
  ].join(" ");
  return { ok: !left.length, project: p, text, ...(rest.length ? { rest } : {}) };
}
