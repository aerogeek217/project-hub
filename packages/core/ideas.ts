import type { Project } from "../contracts";
import type { PlanningEntry } from "../contracts/planning";
import type { Item } from "../contracts/work";
import { itemKeys } from "./keys";
import { conversation, type Ended } from "./planning";
import { type Author, openOn } from "./requests";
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
const harmless = new Set<keyof Item>([
  ...(["id", "revision", "creator", "origin"] as const),
  ...(["kind", "kindId", "title", "description", "priority"] as const),
  ...(["parent", "lane", "stage"] as const),
]);
/** Whether a field holds nothing. An empty list of files does say something: it changes none. */
const empty = (key: string, value: unknown) =>
  value === undefined ||
  value === null ||
  (key !== "resources" && Array.isArray(value) && !value.length);
/**
 * The items in Later that nothing says are planned, oldest first. Hub parks these when it is
 * updated, and everything else in Later counts as planned from then on. Parked work counts
 * nowhere and nobody works on it, so what isn't sure to be an idea stays out (SECURITY, "Ideas").
 */
export function plainLater(p: Project): Item[] {
  const { items } = workspace(p);
  const made = agentMade(p);
  /** What anybody ever claimed or took out of To do. */
  const begun = new Set<string>();
  for (const { work: w } of p.history)
    if (w && "item" in w && (w.type === "claim" || w.item.lease || w.item.stage !== "To do"))
      begun.add(w.item.id);
  /** What other work is under, belongs to, waits for, retests or was merged into. */
  const needed = new Set<string>();
  for (const { parent, milestone, dependencies, retests, into } of items.values())
    for (const id of [
      parent,
      milestone,
      into?.id,
      ...dependencies,
      ...retests.map((r) => r.dependency),
    ])
      if (id) needed.add(id);
  return [...items.values()].filter((item) => {
    const { id, parent, origin } = item;
    const place = parent ? items.get(parent) : undefined;
    return (
      item.kind === "Issue" &&
      item.lane === "Later" &&
      !made.has(id) &&
      origin !== "report" &&
      (!parent || place?.kind === "Epic") &&
      !begun.has(id) &&
      !needed.has(id) &&
      !openOn(p, id).length &&
      Object.entries(item).every(
        ([key, value]) => harmless.has(key as keyof Item) || empty(key, value),
      )
    );
  });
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
