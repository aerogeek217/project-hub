import type { Project } from "../contracts";
import type { DiscussionsWaiting } from "../contracts/discussions";
import { type Definition, display, type Preferences } from "../contracts/preferences";
import type { Item } from "../contracts/work";
import type { Made } from "./becomes";
import { fieldsOf, refusalText } from "./control";
import { counted } from "./focus";
import {
  type Change,
  type ChangeContext,
  type Changed,
  changeMany,
  fitsOf,
  kindsOf,
  type Left,
  type Many,
  undoMany,
  undoWords,
  whyNot,
} from "./issueChanges";
import { reopenAsks } from "./issuesBoard";
import { namesOf } from "./names";
import { askedOf, issuesOf, unplannedOf } from "./picture";
import { stageFields } from "./preferences";
import { listed, quoted } from "./requests";
import { requirementKey } from "./requirements";
import { facts } from "./rollup";
import type { Sends } from "./sends";
import { type Look, type Unseen, unseenWords, unsettled, unsettledSteps } from "./settle";
import { takenIn } from "./tiers";
import { nameOf, titleShown } from "./triagePage";

/*
 * How the owner closes an epic and opens it again (W21, B152). Only they do, and only like this: an
 * epic is Done when they say so, however many of its issues are. Before it is, they say what becomes
 * of the issues that are still open. Pure.
 */

/** What becomes of the issues that are still open. */
export type LeftTo = { to: "epic"; epic: string } | { to: "none" } | { to: "drop" };
export const leftChange = (to: LeftTo): Change =>
  to.to === "drop" ? { to: "drop" } : { to: "epic", epic: to.to === "epic" ? to.epic : null };
export type Closing = {
  /**
   * What is open in it: its issues in the order they were made, then other epics and milestones,
   * which take along what is in them.
   */
  open: Item[];
  /** What has to be settled before it can be closed, with why: the epic itself, those, or a step. */
  first: Left[];
  /** Those a requirement keeps in it, wherever they are put. */
  stay: Item[];
  /** How many nobody has planned, which stay as they are. */
  unplanned: number;
  /** Its requirements that aren't met, by key. Closing it says nothing about them. */
  unmet: string[];
};
const epicAt = (p: Project, id: string) => {
  const item = facts(p).items.get(id);
  return item?.kind === "Epic" && takenIn(item) ? item : undefined;
};
/** What closing an epic would come to now. */
export function closingOf(p: Project, id: string, now: number, talk?: DiscussionsWaiting): Closing {
  const epic = epicAt(p, id);
  const { items, children } = facts(p);
  const inside = (children.get(id) ?? []).filter(
    (i) => !counted(i) && takenIn(i) && i.stage !== "Done",
  );
  /** Whether it is in one of those, however deep. */
  const goesAlong = ({ parent }: Item) => {
    const seen = new Set<string>();
    for (let at = parent; at && at !== id && !seen.has(at); at = items.get(at)?.parent ?? null) {
      if (inside.some((one) => one.id === at)) return true;
      seen.add(at);
    }
    return false;
  };
  const all = issuesOf(p, id).filter((i) => !goesAlong(i));
  const issues = all.filter((i) => i.stage !== "Done");
  const open = [...issues, ...inside];
  const first = [
    ...[...(epic ? [epic] : []), ...inside].flatMap((item) => unsettled(p, item, now, talk) ?? []),
    // One that is done can still have a step in it that isn't.
    ...all.flatMap((item) => [
      ...(item.stage === "Done" ? [] : [unsettled(p, item, now, talk) ?? []].flat()),
      ...unsettledSteps(p, item, now, talk),
    ]),
  ];
  const out: Change = { to: "epic", epic: null };
  const stay = open.filter(
    (item) => !first.some((one) => one.id === item.id) && whyNot(p, item, out, { now, talk }),
  );
  const unmet = askedOf(p, id).filter(({ status }) => status !== "verified");
  return {
    ...{ open, first, stay, unplanned: unplannedOf(p, id).length },
    unmet: unmet.map((view) => requirementKey(p, view)),
  };
}
/** Which of the open ones a choice can't be made for, with why. */
export function cantLeave(
  p: Project,
  { open, stay }: Closing,
  to: LeftTo,
  now: number,
  talk?: DiscussionsWaiting,
): Left[] {
  const change = leftChange(to);
  // Left without an epic, one that a requirement keeps here just stays.
  const rows = to.to === "none" ? open.filter((item) => !stay.includes(item)) : open;
  const ids = rows.map((item) => item.id);
  return fitsOf(p, ids, change, { now, talk }).left;
}

/** What was done to close one, for Undo. */
export type Closed = { from: string; changed: Changed[] };
const statusOf = (item: Item) => item.stageId ?? item.stage;
type Prefs = Pick<Preferences, "stages" | "priorities" | "lanes">;
type Context = ChangeContext & {
  prefs: Prefs;
  /** Reads what waits in messages again, since a question there changes no project (B150). */
  look?: () => Promise<Look>;
};
/** The status that stands for one of Hub's own, by the owner's word for it. */
const stageOf = (stages: readonly Definition[], is: Item["stage"]) =>
  stages.find(({ id }) => id === is) ?? stages.find(({ semantic }) => semantic === is);
const titled = (item: Item) => quoted(item.title, titleShown);

/**
 * Closes an epic, after what is still open in it went where the owner said. `seen` are the open ones
 * they were shown: with any other the epic stays open, and so it does when one of them can't go. Hub
 * looks for a question before any of them goes, and the write that closes it looks once more.
 */
export async function closeEpic(
  sends: Sends,
  project: Project,
  id: string,
  to: LeftTo | undefined,
  seen: readonly string[],
  context: Context,
  step?: (done: number) => void,
): Promise<Made & { closed?: Closed; at?: string; held?: Unseen }> {
  const { now, prefs, look, anyway } = context;
  const epic = epicAt(project, id);
  /** What waits in messages, as it was read last. */
  let talk = context.talk;
  /** What has already gone where the owner said, which stays with what is said after it. */
  let went: Many | undefined;
  const no = (p: Project, text: string, at = closingOf(p, id, now, talk).first[0]?.id) => ({
    ...{ ok: false as const, project: p, text: went?.ok ? `${went.text} ${text}` : text },
    ...(went?.changed.length ? { closed: { from: "", changed: went.changed } } : {}),
    ...(at ? { at } : {}),
  });
  if (!epic) return no(project, "This isn't an epic any more, so nothing was closed.");
  const done = stageOf(prefs.stages, "Done");
  if (epic.stage === "Done" || !done)
    return { ok: true, project, text: `${titled(epic)} is closed already.` };
  /** What keeps it open that the owner hasn't seen or has to settle. */
  const wrong = (p: Project, left: boolean) => {
    const { open, first, stay } = closingOf(p, id, now, talk);
    if (first.length) return `${whyOpen(p, first)}, so ${titled(epic)} stays open.`;
    const others = left ? open.filter((item) => !stay.includes(item)) : open;
    const added = others.filter((item) => left || !seen.includes(item.id));
    if (!added.length) return undefined;
    const names = listed(added.slice(0, 3).map((item) => nameOf(p, item.id)));
    return `${names} ${added.length === 1 ? "is" : "are"} open in ${titled(epic)} by now, so that stays open. Have a look first.`;
  };
  /** Nobody could say whether a question waits, so nothing goes on. */
  const unseen = (p: Project, held: Unseen) => ({
    ...no(p, unseenWords(p, held, titled(epic), !!went?.changed.length)),
    held,
  });
  const found = look ? await look() : undefined;
  if (Array.isArray(found)) talk = found;
  // What the window knows of counts as well when that failed.
  const before = wrong(project, false);
  if (before) return no(project, before);
  if (typeof found === "string" && !(found === "unreadable" && anyway))
    return unseen(project, found);
  const { open, stay } = closingOf(project, id, now, talk);
  const go = to?.to === "none" ? open.filter((item) => !stay.includes(item)) : open;
  let p = project;
  if (go.length) {
    if (!to) return no(project, `${titled(epic)} still has open issues, so it stays open.`);
    const ids = go.map((item) => item.id);
    went = await changeMany(sends, project, ids, leftChange(to), context, step);
    p = went.project;
    const [stop] = went.left;
    if (stop) return no(p, `${went.text} ${titled(epic)} stays open.`, stop.at ?? stop.id);
  }
  let from = statusOf(epic);
  let late: string | undefined;
  const sent = await sends.send(
    (now) => {
      const item = epicAt(now, id);
      late = wrong(now, true);
      if (!item || item.stage === "Done" || late) return undefined;
      from = statusOf(item);
      const fields = { ...fieldsOf(item), ...stageFields(prefs as Preferences, done.id) };
      return { action: { type: "edit", id, fields } };
    },
    (now) => !!epicAt(now, id) && !wrong(now, true),
    anyway,
  );
  p = sent.project;
  if (late) return no(p, late);
  if (!sent.ok) {
    const { held } = sent;
    if (held?.held === "asked") talk = held.talk;
    else if (held) return unseen(p, held.held);
    const why = (sent.reason && refusalText(p, id, sent.reason, namesOf(prefs))) || sent.text;
    return no(p, wrong(p, true) ?? `${titled(epic)} stays open: ${why}`);
  }
  const text = [
    closedWords(p, epic, to, go),
    ...(went?.after.slice(0, 1) ?? []),
    ...(went ? undoWords(p, went.fixed, true) : []),
  ].join(" ");
  return { ok: true, project: p, text, closed: { from, changed: went?.changed ?? [] } };
}
/** "SY-4 is with Builder and SY-6 waits for your check" */
function whyOpen(p: Project, first: readonly Left[]) {
  const more = first.length - 3;
  return listed([
    ...first.slice(0, 3).map(({ id, why }) => `${nameOf(p, id)} ${why}`),
    ...(more > 0 ? [`${more} more ${more === 1 ? "isn't" : "aren't"} settled`] : []),
  ]);
}
function closedWords(p: Project, epic: Item, to: LeftTo | undefined, gone: readonly Item[]) {
  const closed = `Closed ${titled(epic)}.`;
  const [one] = gone;
  if (!to || !one) return closed;
  const kinds = kindsOf(
    p,
    gone.map((item) => item.id),
  );
  const what = gone.length === 1 ? nameOf(p, one.id) : `The ${gone.length} open ${kinds}`;
  const are = gone.length === 1 ? "is" : "are";
  if (to.to === "drop") return `${closed} ${what} won't be done.`;
  const other = to.to === "epic" && epicAt(p, to.epic);
  return `${closed} ${what} ${are} ${other ? `in ${titled(other)}` : "without an epic"} now.`;
}
/** Opens it again as it was, and puts back what left it. `rest` is what Undo has still to do. */
export async function undoClose(
  sends: Sends,
  project: Project,
  id: string,
  { from, changed }: Closed,
  context: Context,
): Promise<Made & { rest?: Closed }> {
  const { prefs } = context;
  let p = project;
  const said: string[] = [];
  if (from) {
    const closed = (now: Project) => epicAt(now, id)?.stage === "Done";
    if (!closed(p)) return { ok: false, project: p, text: "It has been opened again already." };
    const sent = await sends.send((now) => {
      const item = epicAt(now, id);
      if (item?.stage !== "Done") return undefined;
      const fields = { ...fieldsOf(item), ...stageFields(prefs as Preferences, from) };
      return { action: { type: "edit", id, fields } };
    }, closed);
    p = sent.project;
    if (!sent.ok) return { ok: false, project: p, text: sent.text, rest: { from, changed } };
    said.push(`${nameOf(p, id)} is open again.`);
  }
  if (!changed.length) return { ok: true, project: p, text: said.join(" ") };
  const back = await undoMany(sends, p, changed, context);
  return {
    ...{ ok: back.ok, project: back.project, text: [...said, back.text].join(" ") },
    ...(back.rest ? { rest: { from: "", changed: back.rest } } : {}),
  };
}

/** Opens a closed epic again, under the lane the owner picks or else where it was. */
export async function reopenEpic(
  sends: Sends,
  project: Project,
  id: string,
  lane: string | undefined,
  { prefs }: Pick<Context, "prefs">,
  sure?: string,
): Promise<Made & { asks?: string; was?: { lane: string; stage: string } }> {
  const stands = (p: Project) =>
    epicAt(p, id)?.stage === "Done" && (reopenAsks(p, id) ?? sure) === sure;
  const refused = (p: Project, text: string) => {
    const asks = reopenAsks(p, id);
    if (epicAt(p, id)?.stage !== "Done")
      return { ok: false as const, project: p, text: "It has been opened again already." };
    return {
      ...{ ok: false as const, project: p, text: asks && asks !== sure ? asks : text },
      ...(asks && asks !== sure ? { asks } : {}),
    };
  };
  if (!stands(project)) return refused(project, "");
  const open = stageOf(prefs.stages, "To do");
  let was: { lane: string; stage: string } | undefined;
  const sent = await sends.send((p) => {
    const item = epicAt(p, id);
    if (!item || !open || !stands(p)) return undefined;
    was = { lane: item.lane, stage: statusOf(item) };
    const fields = {
      ...fieldsOf(item),
      ...stageFields(prefs as Preferences, open.id),
      ...(lane ? { lane } : {}),
    };
    return { action: { type: "edit", id, fields } };
  }, stands);
  if (!sent.ok || !was) return refused(sent.project, sent.ok ? "" : sent.text);
  const under = display([...prefs.lanes], epicAt(sent.project, id)?.lane ?? "");
  const text = `${nameOf(sent.project, id)} is open again, under ${under}.`;
  // Closed again it would be the owner's own close, so with their yes there is nothing to take back.
  return { ok: true, project: sent.project, text, ...(sure ? {} : { was }) };
}
/** Takes that back, for one that stands as it was opened. */
export async function undoReopen(
  sends: Sends,
  project: Project,
  id: string,
  lane: string | undefined,
  was: { lane: string; stage: string },
  { prefs }: Pick<Context, "prefs">,
): Promise<Made> {
  const stands = (p: Project) => {
    const item = epicAt(p, id);
    return item?.stage === "To do" && (lane === undefined || item.lane === lane);
  };
  const newer = (p: Project): Made => ({
    ...{ ok: false, project: p },
    text: `${nameOf(p, id)} has changed since, so it stays as it is.`,
  });
  if (!stands(project)) return newer(project);
  const sent = await sends.send((p) => {
    const item = epicAt(p, id);
    if (!item || !stands(p)) return undefined;
    const back = { ...stageFields(prefs as Preferences, was.stage), lane: was.lane };
    return { action: { type: "edit", id, fields: { ...fieldsOf(item), ...back } } };
  }, stands);
  if (!sent.ok)
    return stands(sent.project) ? { ...newer(sent.project), text: sent.text } : newer(sent.project);
  return { ok: true, project: sent.project, text: `${nameOf(sent.project, id)} is closed again.` };
}
