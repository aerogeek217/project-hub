import { type Project, project } from "../contracts";
import type { PlanningEntry } from "../contracts/planning";
import type { Item, WorkEvent } from "../contracts/work";
import { details } from "./index";
import { itemKeys, itemNumbers, namesIn, prefixesOf } from "./keys";
import { anyStandard } from "./levels";
import { conversation, type Ended } from "./planning";
import type { Author } from "./requests";
import { facts } from "./rollup";
import { agentMade, waitsInTriage } from "./tiers";
import { originOf, trailOf } from "./trail";
import { answered, decides, recorded } from "./triage";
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
/**
 * Whether nothing is on an item as one entry left it, and all that entry did was write it. An
 * area can be in any stage, also one of the owner's own: they add ideas to it in every stage.
 */
const bare = ({ type, item }: Extract<WorkEvent, { item: Item }>) =>
  (type === "create" || type === "edit") &&
  (item.kind === "Epic" || item.stage === "To do") &&
  Object.entries(item).every(
    ([key, value]) =>
      harmless.has(key) || (key === "stageId" && item.kind === "Epic") || empty(key, value),
  );
/** Every text in something, at any depth, and so every ID. */
export function* texts(value: unknown): Generator<string> {
  if (typeof value === "string") yield value;
  else if (value && typeof value === "object")
    for (const one of Object.values(value)) yield* texts(one);
}
/** The same for an entry, without the item it is about and where that is. */
function named(work: WorkEvent) {
  if (!("item" in work)) return texts(work);
  const { item, ...more } = work;
  const { id: _id, parent: _parent, ...rest } = item;
  return texts([more, rest]);
}
/**
 * The items in Later that never were anything but ideas, oldest first. Hub parks these when it
 * is updated, once, and everything else in Later counts as planned from then on. Parked work
 * counts nowhere and nobody works on it, so every entry an item has must be one of an idea: the
 * owner's own, with the item in Later and nothing on it. What was planned once, also by an
 * approved plan or an answered question, isn't an idea because that is over (SECURITY, "Ideas").
 *
 * `linked` has the items that something outside the project's history is tied to, such as a
 * discussion, and `mentioned` those that a text out there names.
 */
export function plainLater(
  p: Project,
  linked: ReadonlySet<string>,
  mentioned: ReadonlySet<string> = new Set(),
): Item[] {
  const { items } = workspace(p);
  const made = agentMade(p);
  /** What says of an item or an area that it is work, whenever that was. */
  const planned = new Set(linked);
  /** What a text names is work itself. Naming an area in passing says nothing of what is in it. */
  const spoken = new Set(mentioned);
  /** What isn't an area of ideas, and what no idea is. An area can be in any lane and stage. */
  const notArea = new Set<string>();
  const notIdea = new Set<string>();
  /** Where each has ever been, and the stage its last entry left it in. */
  const places = new Map<string, Set<string>>();
  const stages = new Map<string, string>();
  const prefixes = new Set(prefixesOf(p));
  const numbers = new Map([...itemNumbers(p)].map(([id, n]) => [n, id]));
  /** What is named, by ID or by key. An item's own text naming itself says nothing. */
  const read = (text: string, own?: string) => {
    for (const name of namesIn(text)) {
      const key = typeof name === "string" ? undefined : name;
      const id = key ? prefixes.has(key.prefix) && numbers.get(key.number) : name;
      if (typeof id === "string" && id !== own && items.has(id))
        (!key && text.length === id.length ? planned : spoken).add(id);
    }
  };
  /** What the project says of itself is in every entry again, so each text of that is read once. */
  const told = new Set<string>();
  for (const { work: w, actor, at: _at, before: _before, ...facts } of p.history) {
    for (const text of texts(facts))
      if (!told.has(text)) {
        told.add(text);
        read(text);
      }
    if (!w) continue;
    // Whatever names it needs it for something: the owner's order, work that waits for it or went
    // into it, the check that asked for it, a requirement made from it, an area's level or areas,
    // or somebody who writes that it comes next.
    for (const text of named(w)) read(text, "item" in w ? w.item.id : undefined);
    if (!("item" in w)) continue;
    const { id, kind, lane, parent, origin } = w.item;
    if (parent) {
      // An area holds work and ideas alike. Anything else that holds something is work.
      notIdea.add(parent);
      places.set(id, (places.get(id) ?? new Set()).add(parent));
    }
    if (!bare(w)) planned.add(id);
    // An agent that changes the stage of an area takes it up as a whole.
    const stage = w.item.stageId ?? w.item.stage;
    if (actor !== "Owner" && stage !== (stages.get(id) ?? "To do")) planned.add(id);
    stages.set(id, stage);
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
    ({ id }) =>
      !made.has(id) && !planned.has(id) && !spoken.has(id) && !notIdea.has(id) && placed(id),
  );
}
/**
 * A project as Hub leaves it when it is updated to schema 36: what `plainLater` finds is parked,
 * each with an entry that says Hub did it. Nothing else changes, and without any of those it is
 * the same project. Whoever calls this sees to it that it happens once.
 */
export function sortLater(
  p: Project,
  linked: ReadonlySet<string>,
  now: Date,
  mentioned?: ReadonlySet<string>,
): Project {
  const ideas = plainLater(p, linked, mentioned);
  if (!ideas.length) return p;
  const facts = details(p);
  const call = { outcome: "park" } as const;
  const entries = ideas.map((idea, i) => {
    const revision = p.revision + 1 + i;
    const item = { ...answered(p, idea, call), revision };
    const work = { type: "triage", item, triage: recorded(call) };
    return {
      actor: "Migration",
      at: now.toISOString(),
      before: facts,
      after: facts,
      work,
      revision,
    };
  });
  return project.parse({
    ...p,
    revision: p.revision + entries.length,
    history: [...p.history, ...entries],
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
  /** How many more wait in triage for the owner, as every count of theirs has it. */
  waiting: number;
  /** How many more agents suggested that nobody has put to the owner yet (B129). */
  unsorted: number;
};
/**
 * Whether an agent wrote an idea that belongs to no project, so that a page can fold those apart
 * from the owner's own. Of an older one nobody knows who wrote it, and it isn't folded (B129).
 */
export const fromAgent = ({ project, by }: IdeaRow) => !project && by?.actor === "Agent";
/** What such a fold is called, or undefined when it holds nothing. */
export const fromAgentsWords = (n: number) =>
  n ? `${n} ${n === 1 ? "idea" : "ideas"} from agents` : undefined;
const newest = (a: IdeaRow, b: IdeaRow) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id);
/**
 * Every idea there is, once. One that was put in a project is there as the item it became, and
 * the original is with those that ended.
 */
export function ideaList(projects: readonly Project[], entries: PlanningEntry[]): IdeaList {
  const ideas: IdeaRow[] = [];
  const ended: IdeaList["ended"] = [];
  let waiting = 0;
  let unsorted = 0;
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
    const { items } = workspace(project);
    for (const item of items.values()) {
      if (waitsInTriage(item) && originOf(item) === "idea") {
        // Whose an idea is depends on neither the level nor who is there.
        if (decides(project, item, items, anyStandard, undefined) === "owner") waiting++;
        else unsorted++;
      }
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
  return {
    ideas: ideas.sort(newest),
    ended: ended.sort((a, b) => last(b) - last(a)),
    waiting,
    unsorted,
  };
}
