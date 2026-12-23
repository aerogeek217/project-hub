import type { Project } from "../contracts";
import type { PlanningEntry } from "../contracts/planning";
import type { Item, WorkEvent } from "../contracts/work";
import { itemKeys } from "./keys";
import { conversation, type Ended } from "./planning";
import type { Author } from "./requests";
import { facts } from "./rollup";
import { agentMade, waitsInTriage } from "./tiers";
import { originOf, trailOf } from "./trail";
import { workspace } from "./work";

/*
 * One kind of idea (H38, B65, ADR 0064): which entries in Later are ideas rather than plans, and
 * the one list of ideas, with those that belong to no project and those that are parked in one.
 */

/**
 * What an item can have on it and still be a plain idea. A field that isn't here, also one that
 * comes later, says that somebody means to do it.
 */
const harmless = new Set<string>([
  ...(["id", "revision", "creator", "origin"] as const),
  ...(["kind", "kindId", "title", "description"] as const),
  ...(["parent", "lane", "stage"] as const),
] satisfies (keyof Item)[]);
/** Whether a field holds nothing. An empty list of files does say something: it changes none. */
const empty = (key: string, value: unknown) =>
  value === undefined ||
  value === null ||
  (key !== "resources" && Array.isArray(value) && !value.length);
/** Whether nothing is on an item as one entry left it, and all that entry did was write it. */
const bare = ({ type, item }: Extract<WorkEvent, { item: Item }>) =>
  (type === "create" || type === "edit") &&
  item.stage === "To do" &&
  Object.entries(item).every(([key, value]) => harmless.has(key) || empty(key, value));
/**
 * The items in Later that never were anything but ideas, oldest first. Hub parks these when it
 * is updated, once, and everything else in Later counts as planned from then on. Parked work
 * counts nowhere and nobody works on it, so every entry an item has must be one of an idea: the
 * owner's own, with the item in Later and nothing on it. What was planned once, also by an
 * approved plan or an answered question, isn't an idea because that is over (SECURITY, "Ideas").
 *
 * `linked` has the items that a discussion names, which the project's history doesn't say.
 */
export function plainLater(p: Project, linked: ReadonlySet<string>): Item[] {
  const { items } = workspace(p);
  const made = agentMade(p);
  /** What says of an item or an area that it is work, whenever that was. */
  const planned = new Set(linked);
  /** What isn't an area of ideas, and what no idea is. An area can be in any lane. */
  const notArea = new Set<string>();
  const notIdea = new Set<string>();
  /** Where each has ever been. */
  const places = new Map<string, Set<string>>();
  for (const { work: w, actor } of p.history) {
    if (w?.type === "order") for (const id of w.ids) planned.add(id);
    // How closely the owner follows an area, and what it must do.
    if (w?.type === "level" && w.capability) planned.add(w.capability);
    if (w?.type === "requirement" && w.requirement.capability)
      planned.add(w.requirement.capability);
    if (!w || !("item" in w)) continue;
    const { id, kind, lane, parent, milestone, dependencies, retests, into, origin } = w.item;
    // Other work that waited for it, retested it, belonged to it or went into it.
    for (const other of [milestone, into?.id, ...dependencies, ...retests.map((r) => r.dependency)])
      if (other) planned.add(other);
    if (parent) {
      // An area holds work and ideas alike. Anything else that holds something is work.
      notIdea.add(parent);
      places.set(id, (places.get(id) ?? new Set()).add(parent));
    }
    if (!bare(w)) planned.add(id);
    if (kind !== "Epic") notArea.add(id);
    if (kind !== "Issue" || lane !== "Later" || origin === "report" || actor !== "Owner")
      notIdea.add(id);
  }
  // What is in an area that is itself a plan is part of that, however far down.
  const outside = new Set([...planned, ...notArea]);
  const placed = (id: string) =>
    [...(places.get(id) ?? [])].every((at) => items.has(at) && !outside.has(at));
  for (let had = -1; had < outside.size; ) {
    had = outside.size;
    for (const id of places.keys()) if (!placed(id)) outside.add(id);
  }
  return [...items.values()].filter(
    ({ id }) => !made.has(id) && !planned.has(id) && !notIdea.has(id) && placed(id),
  );
}

/** An idea in the list, wherever it is. */
export type IdeaRow = {
  id: string;
  title: string;
  /** When it was added. */
  at: string;
  /** Who added it. None when Hub didn't record that, as for an older idea with no project. */
  by?: Pick<Author, "actor" | "agent">;
} & (
  | { project: Project; item: Item; key?: string }
  /** `ended` is what became of it. */
  | { project?: undefined; ended?: Ended }
);
/** The one list of ideas, and what stands around it. */
export type IdeaList = {
  /** Those that are still ideas: with no project yet, or parked in one. The newest first. */
  ideas: IdeaRow[];
  /** Those with no project that ended: made a project, put in one, or dropped. The last to end first. */
  ended: (IdeaRow & { ended: Ended })[];
  /** How many more wait in triage, where they are answered. */
  waiting: number;
};
const newest = (a: IdeaRow, b: IdeaRow) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id);
/**
 * Every idea there is, once. One that was put in a project is there as the item it became, and
 * the original is with those that ended.
 */
export function ideaList(projects: readonly Project[], entries: PlanningEntry[]): IdeaList {
  const ideas: IdeaRow[] = [];
  const ended: IdeaList["ended"] = [];
  let waiting = 0;
  for (const { requestId: id, action, at, by } of entries) {
    if (action.type !== "idea") continue;
    const row = { id, title: action.title, at, ...(by ? { by } : {}) };
    const over = conversation(entries, id).ended;
    if (over) ended.push({ ...row, ended: over });
    else ideas.push(row);
  }
  for (const project of projects) {
    const keys = itemKeys(project);
    const { created } = facts(project);
    for (const item of workspace(project).items.values()) {
      if (waitsInTriage(item) && originOf(item) === "idea") waiting++;
      if (item.suggestion !== "parked") continue;
      const { id, title } = item;
      const trail = trailOf(project, id);
      const agent = trail?.by?.agent;
      const key = keys.get(id);
      ideas.push({
        id,
        title,
        at: created.get(id)?.at ?? trail?.at ?? "",
        by: trail?.by ? { actor: "Agent", ...(agent ? { agent } : {}) } : { actor: "Owner" },
        project,
        item,
        ...(key ? { key } : {}),
      });
    }
  }
  const last = (row: (typeof ended)[number]) => entries.indexOf(row.ended.entry);
  return { ideas: ideas.sort(newest), ended: ended.sort((a, b) => last(b) - last(a)), waiting };
}
