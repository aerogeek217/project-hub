import type { Project } from "../contracts";
import type { Item, WorkInput } from "../contracts/work";
import { fieldsOf } from "./control";
import { type LaneHere, linksTo } from "./picture";
import { quoted } from "./requests";
import { requirementKey } from "./requirements";
import type { Sends } from "./sends";
import { takenIn, waitsInTriage } from "./tiers";
import { originOf, trailOf } from "./trail";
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
  /** It waited for the owner, a coordinator or nobody. Else it was an idea that was kept. */
  waited: boolean;
  lane: string;
  parent: string | null;
  /** The requirement it was linked to with this answer. */
  linked?: string;
};
export type Made =
  | { ok: true; project: Project; text: string; before?: Before }
  | { ok: false; project: Project; text: string };

const itemOf = (p: Project, id: string) => workspace(p).items.get(id);
/** Whether something is still an idea, or waits to be one. */
export const isIdea = (item: Item | undefined) =>
  !!item && (waitsInTriage(item) || item.suggestion === "parked");
/** Whether it is drawn as an idea: one that waits, and everything that is kept, reports too. */
export const drawnAsIdea = (item: Item) =>
  isIdea(item) && (!waitsInTriage(item) || originOf(item) === "idea");
const callOf = (to: Becomes): TriageCall => {
  if (to.to === "epic") return { outcome: "accept", kind: "Epic", lane: to.lane };
  if (to.to === "issue") return { outcome: "accept", ...(to.epic ? { under: to.epic } : {}) };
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
 * Says what becomes of an idea, for the one the owner read. An issue in an epic with exactly one
 * requirement is linked to that as well (picture.ts, rule 4), in a write of its own.
 */
export async function become(
  sends: Sends,
  project: Project,
  id: string,
  to: Becomes,
  laneName: (lane: string) => string,
): Promise<Made> {
  const had = itemOf(project, id);
  if (!had || !isIdea(had)) return { ok: false, project, text: changedWords };
  const read = readOfEntry(project, id);
  const sent = await answerEntry(
    sends,
    project,
    id,
    callOf(to),
    (p) => readOfEntry(p, id) === read,
  );
  if (!sent.ok) return { ok: false, project: sent.project, text: sent.text };
  const before: Before = {
    id,
    answer: sent.answer,
    waited: waitsInTriage(had),
    lane: had.lane,
    parent: had.parent,
  };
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
/** Takes back what became of an idea, so that it is what it was where it was. */
export async function unbecome(sends: Sends, project: Project, before: Before): Promise<Made> {
  const { id, answer, waited, lane, parent, linked } = before;
  const last = (p: Project) => trailOf(p, id)?.answer?.revision === answer;
  const item = itemOf(project, id);
  if (!item) return { ok: false, project, text: changedWords };
  if (!last(project)) return { ok: false, project, text: newerWords(nameOf(project, id)) };
  /** An issue is made an idea again as any planned work is, which leaves it where it is. */
  const parks = !waited && takenIn(item) && item.kind !== "Epic";
  const call = { outcome: parks ? "park" : "back" } as const;
  // Asked before anything is written, so that no half of it is taken back.
  const wrong = ownerTriage(project, item, call, workspace(project).items, new Date())?.why;
  if (wrong) return { ok: false, project, text: wrong };
  let now = project;
  if (linked && item.cites?.includes(linked)) {
    const sent = await sends.send(
      (p) =>
        itemOf(p, id)?.cites?.includes(linked)
          ? { action: { type: "cite", id, remove: [linked] } }
          : undefined,
      last,
    );
    if (!sent.ok) return sent;
    now = sent.project;
  }
  const sent = parks
    ? await answerEntry(sends, now, id, call, last)
    : await backEntry(sends, now, id, answer);
  if (!sent.ok) return { ok: false, project: sent.project, text: sent.text };
  now = sent.project;
  // One that was kept once and then dropped goes back to triage first.
  const again = itemOf(now, id);
  if (!waited && again && waitsInTriage(again)) {
    const kept = await answerEntry(sends, now, id, { outcome: "park" });
    if (!kept.ok) return { ok: false, project: kept.project, text: kept.text };
    now = kept.project;
  }
  const there = itemOf(now, id);
  if (there && !waited && (there.lane !== lane || there.parent !== parent)) {
    const put = await sends.send(
      (p) => {
        const one = itemOf(p, id);
        return one && { action: { type: "edit", id, fields: { ...fieldsOf(one), lane, parent } } };
      },
      (p) => isIdea(itemOf(p, id)),
    );
    if (!put.ok) return put;
    now = put.project;
  }
  const name = nameOf(now, id);
  return {
    ok: true,
    project: now,
    text: `${name} is ${waited ? "back in triage" : "an idea again"}.`,
  };
}

/** Puts an epic in another lane. Everything in it stays as it is. */
export async function moveTo(
  sends: Sends,
  project: Project,
  id: string,
  lane: string,
  laneName: (lane: string) => string,
  /** The lane it has to be in still, for taking back a move and no later one. */
  from?: string,
): Promise<Made & { was?: string }> {
  const epic = (p: Project) => {
    const item = itemOf(p, id);
    return item?.kind === "Epic" && takenIn(item) ? item : undefined;
  };
  const was = epic(project)?.lane;
  const stands = (p: Project) => {
    const item = epic(p);
    return !!item && (from === undefined || item.lane === from || item.lane === lane);
  };
  if (was === undefined) return { ok: false, project, text: changedWords };
  if (!stands(project))
    return {
      ok: false,
      project,
      text: `${nameOf(project, id)} was moved since, so it stays there.`,
    };
  const sent = await sends.send((p): { action: WorkInput } | undefined => {
    const item = epic(p);
    if (!item || item.lane === lane) return undefined;
    return { action: { type: "edit", id, fields: { ...fieldsOf(item), lane } } };
  }, stands);
  if (!sent.ok) return { ok: false, project: sent.project, text: sent.text };
  const name = nameOf(sent.project, id);
  const text = `Moved ${name} ${from === undefined ? "" : "back "}to ${laneName(lane)}.`;
  return { ok: true, project: sent.project, text, was };
}

/** The requirement an issue is linked to with that, said before the owner puts it there. */
export function linkWords(p: Project, epic: string) {
  const view = linksTo(p, epic);
  return view && `It counts toward ${requirementKey(p, view)} then.`;
}
