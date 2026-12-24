import type { Project } from "../contracts";
import type { Item, WorkInput } from "../contracts/work";
import { fieldsOf } from "./control";
import { isIdea, type LaneHere, linksTo } from "./picture";
import { quoted } from "./requests";
import { requirementKey, requirements } from "./requirements";
import type { Sends } from "./sends";
import { takenIn, waitsInTriage } from "./tiers";
import { trailOf } from "./trail";
import { answered, ownerTriage, type TriageCall } from "./triage";
import {
  answerEntry,
  backEntry,
  changedWords,
  nameOf,
  newerWords,
  readOfEntry,
  titleShown,
} from "./triagePage";
import { workspace } from "./work";

/*
 * What the owner makes of an idea, and where they put an epic (H38, B132): the writes, what is
 * said once they are saved, and how each is taken back. An item stays the same one, with its key
 * and its history. Each of these is a write the owner could already make somewhere else.
 */

/** What can become of an idea in a project. */
export type Becomes =
  | { to: "epic"; lane: LaneHere }
  | { to: "issue"; epic: string | null }
  | { to: "idea" }
  | { to: "drop" };
/** What was there before, for taking back this answer and no later one. */
export type Before = {
  id: string;
  answer: number | undefined;
  /** The requirement it was linked to with this answer. */
  linked?: string;
  /** It is an idea again, and only the link is left to take off. */
  back?: true;
};
export type Made =
  | { ok: true; project: Project; text: string; before?: Before }
  | { ok: false; project: Project; text: string };

const itemsOf = (p: Project) => workspace(p).items;
const itemOf = (p: Project, id: string) => itemsOf(p).get(id);
const callOf = (to: Becomes): TriageCall => {
  if (to.to === "epic") return { outcome: "accept", kind: "Epic", lane: to.lane };
  // Named as an issue it is one, also when it was a part of another, and it leaves what it was under.
  if (to.to === "issue")
    return { outcome: "accept", kind: "Issue", ...(to.epic ? { under: to.epic } : {}) };
  return { outcome: to.to === "idea" ? "park" : "drop" };
};
/** Why an idea can't become that, or undefined. Asked before it is dropped on something. */
export function becomesWrong(p: Project, id: string, to: Becomes, now: Date) {
  const { items } = workspace(p);
  const item = items.get(id);
  if (!item || !isIdea(item)) return changedWords;
  return ownerTriage(p, item, callOf(to), items, now)?.why;
}
/** The lane an idea is planned in as an issue, which can be the one it had before. */
export const planned = (p: Project, item: Item) => answered(p, item, { outcome: "accept" }).lane;
function madeText(p: Project, id: string, to: Becomes, laneName: (lane: string) => string) {
  const name = nameOf(p, id);
  if (to.to === "epic") return `${name} is now an epic under ${laneName(to.lane)}.`;
  if (to.to === "idea") return `Kept ${name} as an idea.`;
  if (to.to === "drop") return `Dropped ${name}. You'll find it in All work.`;
  const epic = to.epic && itemOf(p, to.epic);
  return epic
    ? `${name} is now an issue in ${quoted(epic.title, titleShown)}.`
    : `${name} is now an issue.`;
}
/**
 * Says what becomes of an idea, for the one the owner read: `seen` has it as that was, where the page
 * is from before an agent's last write. An issue in an epic with exactly one requirement is linked
 * to that as well (picture.ts, rule 4), in a write of its own.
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
  const sent = await answerEntry(
    sends,
    project,
    id,
    callOf(to),
    (p) => readOfEntry(p, id) === read,
  );
  if (!sent.ok) return { ok: false, project: sent.project, text: sent.text };
  const before: Before = { id, answer: sent.answer };
  const said = [madeText(sent.project, id, to, laneName), sent.stuck].filter(Boolean).join(" ");
  const view = to.to === "issue" && to.epic ? linksTo(sent.project, to.epic) : undefined;
  const ask = view?.record.id;
  if (!view || !ask || itemOf(sent.project, id)?.cites?.includes(ask))
    return { ok: true, project: sent.project, text: said, before };
  const key = requirementKey(sent.project, view);
  const parent = itemOf(sent.project, id)?.parent;
  const linked = await sends.send(
    (p) =>
      itemOf(p, id)?.cites?.includes(ask)
        ? undefined
        : { action: { type: "cite", id, add: [ask] } },
    (p) => itemOf(p, id)?.parent === parent,
  );
  return linked.ok
    ? {
        ok: true,
        project: linked.project,
        text: `${said} It counts toward ${key}.`,
        before: { ...before, linked: ask },
      }
    : {
        ok: true,
        project: linked.project,
        text: `${said} It isn't linked to ${key} yet: ${linked.text}`,
        before,
      };
}
/**
 * Takes back what became of an idea, in one write, so that it is what it was where it was. The link
 * to a requirement comes off last, so nothing is lost while the idea can't be put back. `rest` is
 * what is still to take back when a write didn't get through, for pressing Undo again.
 */
export async function unbecome(
  sends: Sends,
  project: Project,
  before: Before,
): Promise<Made & { rest?: Before }> {
  const { id, linked } = before;
  const answerOn = (p: Project) => trailOf(p, id)?.answer?.revision;
  let now = project;
  let stuck: string | undefined;
  if (!before.back) {
    const sent = await backEntry(sends, project, id, before.answer);
    now = sent.project;
    if (!sent.ok) {
      const item = itemOf(now, id);
      const why = item && ownerTriage(now, item, { outcome: "back" }, itemsOf(now), new Date());
      const later = !!item && !sent.changed && why?.reason !== "invalid";
      return { ok: false, project: now, text: sent.text, ...(later ? { rest: before } : {}) };
    }
    stuck = sent.stuck;
  } else if (answerOn(now) !== before.answer || !isIdea(itemOf(now, id)))
    return { ok: false, project: now, text: newerWords(nameOf(now, id)) };
  const item = itemOf(now, id);
  const again = `${nameOf(now, id)} is ${item && waitsInTriage(item) ? "waiting for you again" : "an idea again"}.`;
  const view = linked === undefined ? undefined : requirements(now).get(linked);
  if (!linked || !item?.cites?.includes(linked))
    return { ok: true, project: now, text: [again, stuck].filter(Boolean).join(" ") };
  const key = view ? requirementKey(now, view) : "the requirement";
  const answer = answerOn(now);
  const same = (p: Project) => answerOn(p) === answer && isIdea(itemOf(p, id));
  const sent = await sends.send(
    (p) =>
      itemOf(p, id)?.cites?.includes(linked)
        ? { action: { type: "cite", id, remove: [linked] } }
        : undefined,
    same,
  );
  now = sent.project;
  if (sent.ok) {
    const text = before.back
      ? `${nameOf(now, id)} isn't linked to ${key} any more.`
      : [again, stuck].filter(Boolean).join(" ");
    return { ok: true, project: now, text };
  }
  if (!same(now)) return { ok: false, project: now, text: newerWords(nameOf(now, id)) };
  const still = before.back
    ? `${nameOf(now, id)} is still linked to ${key}: ${sent.text}`
    : [again, `It's still linked to ${key}: ${sent.text}`, stuck].filter(Boolean).join(" ");
  return { ok: false, project: now, text: still, rest: { id, answer, linked, back: true } };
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
      text: `${nameOf(project, id)} was moved since, so it stays there.`,
    };
  const sent = await sends.send((p): { action: WorkInput } | undefined => {
    const item = epic(p);
    if (!item || item.lane === lane) return undefined;
    was = item.lane;
    return { action: { type: "edit", id, fields: { ...fieldsOf(item), lane } } };
  }, stands);
  if (!sent.ok) {
    const again = from !== undefined && stands(sent.project) ? { rest: lane } : {};
    return { ok: false, project: sent.project, text: sent.text, ...again };
  }
  const name = nameOf(sent.project, id);
  const had = from ?? itemOf(seen, id)?.lane;
  const text =
    was === undefined && had !== lane
      ? `${name} is under ${laneName(lane)} already.`
      : `Moved ${name} ${from === undefined ? "" : "back "}to ${laneName(lane)}.${
          was === undefined || was === had
            ? ""
            : ` It had been moved to ${laneName(was)} since you read it.`
        }`;
  return { ok: true, project: sent.project, text, ...(was === undefined ? {} : { was }) };
}

/** The requirement an issue is linked to with that, said before the owner puts it there. */
export function linkWords(p: Project, epic: string) {
  const view = linksTo(p, epic);
  return view && `It counts toward ${requirementKey(p, view)} then.`;
}
