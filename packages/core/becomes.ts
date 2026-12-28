import type { Project } from "../contracts";
import type { Item, WorkInput } from "../contracts/work";
import { fieldsOf } from "./control";
import { keptOn } from "./oldIdeas";
import { isIdea, type LaneHere, linksTo } from "./picture";
import { quoted } from "./requests";
import { requirementKey } from "./requirements";
import type { Sends } from "./sends";
import { takenIn } from "./tiers";
import { backAsIdea, ownerTriage, type TriageCall } from "./triage";
import {
  answerEntry,
  changedWords,
  droppedWords,
  inBacklog,
  nameOf,
  readOfEntry,
  titleShown,
} from "./triagePage";
import { eventOf } from "./undo";
import { undoFailed } from "./undoNews";
import { workspace } from "./work";

/*
 * What the owner makes of an idea, and where they put an epic (H38, B132): the writes, what is
 * said once they are saved, and how each is taken back. An item stays the same one, with its key
 * and its history. Each of these is a write the owner could already make somewhere else.
 */

/**
 * What can become of an idea in a project, or of a report that waits. `epic` can be another issue
 * where an agent suggested one, and `priority` is there when it isn't the one it has.
 */
export type Becomes =
  | { to: "epic"; lane: LaneHere }
  | { to: "issue"; epic: string | null; priority?: string }
  | { to: "merge"; into: string }
  | { to: "idea" }
  | { to: "drop" };
/** `event` is the answer it was, for taking that back (B166). */
export type Made =
  | { ok: true; project: Project; text: string; event?: number | undefined }
  /** `unsure` where nobody could say whether it was saved, so the same is worth another try. */
  | { ok: false; project: Project; text: string; unsure?: true };

const itemsOf = (p: Project) => workspace(p).items;
const itemOf = (p: Project, id: string) => itemsOf(p).get(id);
/** The answer that makes that of an entry, the same from the panel, the Inbox and the board (B153). */
export function callOf(p: Project, id: string, to: Becomes): TriageCall {
  if (to.to === "epic") return { outcome: "accept", kind: "Epic", lane: to.lane };
  if (to.to === "merge") return { outcome: "merge", into: to.into };
  if (to.to !== "issue") return { outcome: to.to === "idea" ? "park" : "drop" };
  const item = itemOf(p, id);
  const priority = to.priority === undefined ? {} : { priority: to.priority };
  const small = item?.kind === "Issue" || item?.kind === "Subtask";
  if (small && item.parent === to.epic) return { outcome: "accept", ...priority };
  // Named as an issue it is one, also when it was a part of another, and it leaves what it was under.
  const part = small && !!to.epic && itemOf(p, to.epic)?.kind !== "Epic";
  return {
    outcome: "accept",
    ...(part ? {} : { kind: "Issue" as const }),
    ...(to.epic ? { under: to.epic } : {}),
    ...priority,
  };
}
/** Why an idea can't become that, or undefined. Asked before it is dropped on something. */
export function becomesWrong(p: Project, id: string, to: Becomes, now: Date) {
  const { items } = workspace(p);
  const item = items.get(id);
  if (!item || !isIdea(item)) return changedWords;
  return ownerTriage(p, item, callOf(p, id, to), items, now)?.why;
}
function madeText(p: Project, id: string, to: Becomes, laneName: (lane: string) => string) {
  const name = nameOf(p, id);
  if (to.to === "epic") return `You made ${name} an epic under ${laneName(to.lane)}.`;
  if (to.to === "idea") return `You kept ${name} for later.`;
  if (to.to === "merge") return `You merged ${name} into ${nameOf(p, to.into)}.`;
  if (to.to === "drop") return droppedWords(name);
  const epic = to.epic && itemOf(p, to.epic);
  if (epic) return `You added ${name} to ${quoted(epic.title, titleShown)}.`;
  const item = itemOf(p, id);
  return item && inBacklog(p, item) ? `You added ${name} to the backlog.` : `You planned ${name}.`;
}
/**
 * An issue in an epic with exactly one requirement is linked to that as well (picture.ts, rule 4),
 * in a write of its own after the answer that put it there. `text` goes behind what is said of that.
 */
export async function countToward(
  sends: Sends,
  project: Project,
  id: string,
): Promise<{ project: Project; text?: string }> {
  const { parent, cites } = itemOf(project, id) ?? {};
  const epic = parent && itemOf(project, parent)?.kind === "Epic";
  const view = epic ? linksTo(project, parent) : undefined;
  const ask = view?.record.id;
  if (!view || !ask || cites?.includes(ask)) return { project };
  const key = requirementKey(project, view);
  const sent = await sends.send(
    (p) =>
      itemOf(p, id)?.cites?.includes(ask)
        ? undefined
        : { action: { type: "cite", id, add: [ask] } },
    (p) => itemOf(p, id)?.parent === parent,
  );
  return sent.ok
    ? { project: sent.project, text: `It's now linked to ${key}.` }
    : { project: sent.project, text: `It isn't linked to ${key} yet: ${sent.text}` };
}
/** Keeps what is an idea already (B153). It changes nothing but when it was last touched. */
async function keepOn(sends: Sends, id: string, read: string): Promise<Made> {
  const sent = await sends.send(
    () => ({ action: { type: "triage", id, outcome: "park" } }),
    (p) => readOfEntry(p, id) === read,
  );
  if (sent.ok) {
    const { project, part } = sent;
    return { ok: true, project, text: keptOn(nameOf(project, id)), event: eventOf(project, part) };
  }
  const same = readOfEntry(sent.project, id) === read;
  return { ok: false, project: sent.project, text: same ? sent.text : changedWords };
}
/**
 * Says what becomes of an idea, for the one the owner read: `seen` has it as that was, where the page
 * is from before an agent's last write.
 */
export async function become(
  sends: Sends,
  project: Project,
  id: string,
  to: Becomes,
  laneName: (lane: string) => string,
  seen = project,
): Promise<Made> {
  const read = readOfEntry(seen, id);
  if (!isIdea(itemOf(project, id)) || readOfEntry(project, id) !== read)
    return { ok: false, project, text: changedWords };
  if (to.to === "idea" && itemOf(project, id)?.suggestion === "parked")
    return keepOn(sends, id, read);
  const part = crypto.randomUUID();
  const one = sends.asOne(part);
  const still = (p: Project) => readOfEntry(p, id) === read;
  const sent = await answerEntry(one, project, id, callOf(project, id, to), still);
  if (!sent.ok) return { ok: false, project: sent.project, text: sent.text };
  const counts: Awaited<ReturnType<typeof countToward>> =
    to.to === "issue" ? await countToward(one, sent.project, id) : { project: sent.project };
  const said = [
    madeText(sent.project, id, to, laneName),
    sent.stuck,
    sent.link?.words,
    counts.text,
  ];
  return {
    ok: true,
    project: counts.project,
    text: said.filter(Boolean).join(" "),
    event: eventOf(counts.project, part),
  };
}
/**
 * Why planned work can't be an idea again, or undefined. It is for what nobody has started, so that
 * nothing is left half done where nobody works on it.
 */
export function toIdeaWrong(p: Project, id: string, now: Date) {
  const { items } = workspace(p);
  const item = items.get(id);
  if (!item || !takenIn(item)) return changedWords;
  return ownerTriage(p, item, ideaCall(p, item), items, now)?.why;
}
/** What was an idea before is that again, where it was. Anything else is kept for later. */
const ideaCall = (p: Project, item: Item): TriageCall => ({
  outcome: backAsIdea(p, item) ? "back" : "park",
});
/** Makes an idea of planned work nobody has started, for the version the owner had before them. */
export async function toIdea(
  sends: Sends,
  project: Project,
  id: string,
  seen = project,
): Promise<Made> {
  const wrong = toIdeaWrong(project, id, new Date());
  const item = itemOf(project, id);
  const had = itemOf(seen, id);
  if (wrong || !item || had?.revision !== item.revision)
    return { ok: false, project, text: wrong ?? changedWords };
  const still = (p: Project) => itemOf(p, id)?.revision === item.revision;
  const sent = await answerEntry(sends, project, id, ideaCall(project, item), still);
  if (!sent.ok) return { ok: false, project: sent.project, text: sent.text };
  const text = [`You made ${nameOf(sent.project, id)} an idea.`, sent.stuck]
    .filter(Boolean)
    .join(" ");
  return { ok: true, project: sent.project, text, event: sent.event };
}
/**
 * Puts an epic in another lane. Everything in it stays as it is. One that was moved since the owner
 * read it goes where they say, with a word on where it had gone.
 */
export async function moveTo(
  sends: Sends,
  project: Project,
  id: string,
  lane: string,
  laneName: (lane: string) => string,
  {
    from,
    seen = project,
  }: {
    /** The lane it has to be in still, for taking back a move and no later one. */
    from?: string;
    /** What the owner had read, which can be from before it was moved to where it is. */
    seen?: Project;
  } = {},
): Promise<Made & { was?: string; rest?: string }> {
  const epic = (p: Project) => {
    const item = itemOf(p, id);
    return item?.kind === "Epic" && takenIn(item) ? item : undefined;
  };
  /** Where it stood when this was written, which can be another place than the owner read. */
  let was: string | undefined;
  const stands = (p: Project) => {
    const item = epic(p);
    return !!item && (from === undefined || item.lane === from || item.lane === lane);
  };
  if (!epic(project)) return { ok: false, project, text: changedWords };
  if (!stands(project))
    return {
      ok: false,
      project,
      text: `${nameOf(project, id)} has moved again since, so Hub left it there.`,
    };
  const sent = await sends.send((p): { action: WorkInput } | undefined => {
    const item = epic(p);
    if (!item || item.lane === lane) return undefined;
    was = item.lane;
    return { action: { type: "edit", id, fields: { ...fieldsOf(item), lane } } };
  }, stands);
  if (!sent.ok) {
    const again = from !== undefined && stands(sent.project) ? { rest: lane } : {};
    const no = from === undefined ? { text: sent.text } : undoFailed(sent);
    return { ok: false, project: sent.project, ...no, ...again };
  }
  const name = nameOf(sent.project, id);
  const had = from ?? itemOf(seen, id)?.lane;
  const text =
    was === undefined && had !== lane
      ? `${name} is already under ${laneName(lane)}.`
      : `${from === undefined ? `Moved ${name} to` : `Undone. ${name} is back under`} ${laneName(lane)}.${
          was === undefined || was === had
            ? ""
            : ` It had been moved to ${laneName(was)} in the meantime.`
        }`;
  return { ok: true, project: sent.project, text, ...(was === undefined ? {} : { was }) };
}

/** The requirement an issue is linked to with that, said before the owner puts it there. */
export function linkWords(p: Project, epic: string) {
  const view = linksTo(p, epic);
  return view && `It'll also be linked to ${requirementKey(p, view)}.`;
}
