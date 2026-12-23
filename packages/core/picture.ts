import type { Project } from "../contracts";
import type { PlanningEntry } from "../contracts/planning";
import { type Definition, display } from "../contracts/preferences";
import type { Item } from "../contracts/work";
import { type LeftOut, leftOutWords } from "./choice";
import { bucket, counted } from "./focus";
import { fromAgent, ideaList } from "./ideas";
import { amount, type MovingRow, type NeedRow } from "./now";
import { listed } from "./requests";
import { criterionMet } from "./requirementPage";
import { type RequirementView, requirementKey, requirements } from "./requirements";
import { facts } from "./rollup";
import { perProject, takenIn } from "./tiers";
import { byAgent, trailOf } from "./trail";
import { type EntryRow, type TriageRow, waitsForOwner } from "./triagePage";
import { workspace } from "./work";

/*
 * The big picture of a project (W21, W23, B132): its epics in Now, Next and Later, its ideas, and
 * the issues that belong to no epic. Pure. What the owner does with them is in becomes.ts.
 *
 * Requirements and epics. A requirement is drawn as an epic (ADR 0066) and stays a record of its
 * own, so these rules say which card it stands on:
 *
 * 1. Every planned epic is one card, also one that is part of another epic. A card shows until its
 *    epic is Done, nothing in it is open and every requirement on it is met.
 * 2. A requirement the owner accepted stands on the card of the epic it belongs to. One is told
 *    with its criteria, as "Requirement, 2 of 4 met". Several share the card, since they share the
 *    epic's lane and move together, and are told as "3 requirements, 1 met". None is ever met
 *    because its issues are done: only the owner's check says that.
 * 3. An issue counts once: in the nearest planned epic above it, or else in the epic of the first
 *    requirement it is linked to. What it is linked to besides changes nothing.
 * 4. An issue that is put in an epic from here is linked to the requirement when the epic has
 *    exactly one. With several, nobody can say which one it is for, so it isn't linked.
 * 5. A requirement with no planned epic has no lane, so it is in no column. It is listed below
 *    them, until the owner gives it an epic.
 */

/** The lanes an epic can always go to. */
export const lanesHere = ["Now", "Next", "Later"] as const;
export type LaneHere = (typeof lanesHere)[number];
export const isLaneHere = (lane: string): lane is LaneHere =>
  (lanesHere as readonly string[]).includes(lane);

/** What an item goes by on the page, since a card can be of any project. */
export const pictureId = (p: Pick<Project, "id">, id: string) => `${p.id}:${id}`;

type Shape = {
  /** Planned epics, the oldest first. */
  epics: Item[];
  /** The owner's issues by the epic they count in. */
  issues: ReadonlyMap<string, Item[]>;
  /** Those that are open and count in none. */
  loose: Item[];
  /** Accepted requirements by the epic they stand on. */
  asked: ReadonlyMap<string, RequirementView[]>;
  /** Those that stand on none. */
  without: RequirementView[];
  /** The epic something counts in, itself included. */
  epicOf: (id: string) => string | undefined;
};
const add = <T>(to: Map<string, T[]>, key: string, value: T) => {
  const had = to.get(key);
  if (had) had.push(value);
  else to.set(key, [value]);
};
const shape = perProject((p): Shape => {
  const { items, agent } = facts(p);
  const epics = [...items.values()].filter((i) => i.kind === "Epic" && takenIn(i));
  const planned = new Set(epics.map(({ id }) => id));
  const asked = new Map<string, RequirementView[]>();
  const without: RequirementView[] = [];
  /** The epic a requirement stands on. */
  const at = new Map<string, string>();
  for (const view of requirements(p).values()) {
    if (view.record.state !== "accepted") continue;
    const epic = view.record.capability;
    if (epic && planned.has(epic)) {
      add(asked, epic, view);
      at.set(view.record.id, epic);
    } else without.push(view);
  }
  const epicOf = (id: string) => {
    const chain = new Set<Item>();
    for (let one = items.get(id); one && !chain.has(one); ) {
      if (planned.has(one.id)) return one.id;
      chain.add(one);
      one = one.parent ? items.get(one.parent) : undefined;
    }
    for (const { cites = [] } of chain)
      for (const cited of cites) {
        const epic = at.get(cited);
        if (epic) return epic;
      }
    return undefined;
  };
  const issues = new Map<string, Item[]>();
  const loose: Item[] = [];
  for (const item of items.values()) {
    if (!counted(item) || !takenIn(item) || agent.has(item.id)) continue;
    const above = item.parent ? items.get(item.parent) : undefined;
    // What is part of planned work is told with that.
    if (above && counted(above) && takenIn(above)) continue;
    const epic = epicOf(item.id);
    if (epic) add(issues, epic, item);
    else if (item.stage !== "Done") loose.push(item);
  }
  return { epics, issues, loose, asked, without, epicOf };
});

/** The accepted requirements that stand on an epic's card. */
export const askedOf = (p: Project, epic: string): RequirementView[] =>
  shape(p).asked.get(epic) ?? [];
/** The one an issue is linked to when it is put in this epic. Undefined with none or several. */
export function linksTo(p: Project, epic: string): RequirementView | undefined {
  const views = askedOf(p, epic);
  return views.length === 1 ? views[0] : undefined;
}
const isMet = (view: RequirementView) => view.status === "verified";
/** How far the requirements of an epic are, by the owner's own checks. */
export function metWords(views: readonly RequirementView[]) {
  const [one, ...more] = views;
  if (!one) return undefined;
  if (more.length) return `${views.length} requirements, ${views.filter(isMet).length} met`;
  const { criteria } = one.record;
  if (!criteria.length) return `Requirement, ${isMet(one) ? "met" : "not met yet"}`;
  const met = criteria.filter(({ n }) => criterionMet(one, n)).length;
  return `Requirement, ${met} of ${criteria.length} met`;
}

type By = Project["history"][number]["actor"];
/**
 * Who brought an item to where it is now on this page: its lane, and whether it is an idea,
 * planned or done. What the owner does shows at once, and what an agent does waits while they read.
 */
const placedBy = perProject((p): ReadonlyMap<string, By> => {
  const said = new Map<string, string>();
  const by = new Map<string, By>();
  for (const { work, actor } of p.history) {
    if (!work || !("item" in work)) continue;
    const { id, kind, lane, suggestion, stage } = work.item;
    const now = JSON.stringify([kind, lane, suggestion, stage === "Done"]);
    if (said.get(id) === now) continue;
    said.set(id, now);
    by.set(id, actor);
  }
  return by;
});

/** Something with a place on the page. */
export type Placed = {
  id: string;
  column: string;
  /** The owner put it there. */
  own: boolean;
  /** What an agent did with it while the owner was reading. It only moves once they leave. */
  note?: string;
};
export type Card = Placed & {
  project: Project;
  item: Item;
  key?: string;
  title: string;
  /** The epic it is part of, by key or title. */
  part?: string;
  /** Its issues, those that are open first. */
  issues: Item[];
  done: number;
  /** How far its requirements are. */
  met?: string;
  /** How many things in it wait for the owner. */
  waits: number;
  /** Who works on something in it now, each once. */
  agents: string[];
};
export type IdeaCard = Placed & {
  /** The item in its project, or the entry in the journal of one with no project. */
  of: string;
  project?: Project;
  item?: Item;
  key?: string;
  title: string;
  at: string;
  /** "you", or the name of the agent. None when nobody knows. */
  from?: string;
  /** It waits for the owner to say what becomes of it. */
  waits?: true;
  /** What keeps an agent's idea from the owner's list. */
  theirs?: "sorting" | "nobody" | "kept";
};
export type Column = { id: string; name: string; cards: Card[] };
export type LooseRow = { id: string; project: Project; item: Item; key?: string; title: string };
export type AskedRow = {
  id: string;
  project: Project;
  view: RequirementView;
  key: string;
  title: string;
  met: string;
};
export type Picture = {
  /** The cards of the columns, by project and the oldest first in each. */
  cards: Card[];
  /** Epics that are done, with nothing left in them. */
  over: Card[];
  /** The owner's ideas and those that were passed on to them, first the ones that wait. */
  ideas: IdeaCard[];
  /** The other ideas of agents. */
  theirs: IdeaCard[];
  loose: LooseRow[];
  without: AskedRow[];
};
export type PictureInput = {
  projects: readonly Project[];
  /** The journal of ideas that belong to no project. Undefined when those are left out. */
  entries?: PlanningEntry[] | undefined;
  needs: readonly NeedRow[];
  triage: readonly TriageRow[];
  moves: readonly MovingRow[];
  lanes: readonly Definition[];
};
const openFirst = (rows: readonly Item[]) => [
  ...rows.filter((i) => i.stage !== "Done"),
  ...rows.filter((i) => i.stage === "Done"),
];
const byTitle = (a: Project, b: Project) =>
  a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

/** What waits for the owner, by the card it counts on. */
function waiting({ projects, needs, triage }: PictureInput) {
  const of = new Map(projects.map((p) => [p.id, p]));
  const on = new Map<string, number>();
  const count = (p: Project | undefined, item: string | undefined, ask?: string, n = 1) => {
    if (!p) return;
    const epic =
      (item && shape(p).epicOf(item)) || (ask && requirements(p).get(ask)?.record.capability);
    if (!epic) return;
    const id = pictureId(p, epic);
    on.set(id, (on.get(id) ?? 0) + n);
  };
  // Of what waits in triage the rows are asked themselves, since the Inbox gathers many in one.
  for (const row of needs)
    if (row.kind !== "triage")
      count(
        row.projectId ? of.get(row.projectId) : undefined,
        row.itemId,
        row.requirement ?? row.part,
        amount([row]),
      );
  for (const row of triage) {
    if (!waitsForOwner(row)) continue;
    const p = of.get(row.project.id);
    if (row.kind === "entry") count(p, row.item.id);
    else count(p, undefined, row.view.record.id);
  }
  return on;
}
/** Who works in each card now. What stands still for any reason is on the Agents page. */
function working({ projects, moves }: PictureInput) {
  const of = new Map(projects.map((p) => [p.id, p]));
  const on = new Map<string, Set<string>>();
  for (const { project, item, agent, state } of moves) {
    const p = of.get(project.id);
    if (!p || (state !== "working" && state !== "quiet")) continue;
    const epic = shape(p).epicOf(item.id);
    if (!epic) continue;
    const id = pictureId(p, epic);
    on.set(id, (on.get(id) ?? new Set()).add(agent ?? "An agent"));
  }
  return on;
}

export function pictureOf(input: PictureInput): Picture {
  const projects = [...input.projects].sort(byTitle);
  const waits = waiting(input);
  const busy = working(input);
  const known = new Set(input.lanes.map(({ id }) => id));
  const cards: Card[] = [];
  const over: Card[] = [];
  const loose: LooseRow[] = [];
  const without: AskedRow[] = [];
  for (const project of projects) {
    const { keys } = facts(project);
    const drawn = shape(project);
    const placed = placedBy(project);
    const keyed = (id: string) => {
      const key = keys.get(id);
      return key ? { key } : {};
    };
    for (const item of drawn.epics) {
      const id = pictureId(project, item.id);
      const issues = openFirst(drawn.issues.get(item.id) ?? []);
      const views = drawn.asked.get(item.id) ?? [];
      const above = item.parent ? drawn.epicOf(item.parent) : undefined;
      const part = above && (keys.get(above) ?? workspace(project).items.get(above)?.title);
      const met = metWords(views);
      const done = issues.filter((i) => i.stage === "Done").length;
      const card: Card = {
        id,
        column: isLaneHere(item.lane) || known.has(item.lane) ? item.lane : "Later",
        own: placed.get(item.id) !== "Agent",
        project,
        item,
        ...keyed(item.id),
        title: item.title,
        ...(part ? { part } : {}),
        issues,
        done,
        ...(met ? { met } : {}),
        waits: waits.get(id) ?? 0,
        agents: [...(busy.get(id) ?? [])],
      };
      const ended = item.stage === "Done" && done === issues.length && views.every(isMet);
      (ended ? over : cards).push(card);
    }
    for (const item of drawn.loose)
      loose.push({
        id: pictureId(project, item.id),
        project,
        item,
        ...keyed(item.id),
        title: item.title,
      });
    for (const view of drawn.without)
      without.push({
        id: pictureId(project, view.record.id),
        project,
        view,
        key: requirementKey(project, view),
        title: view.record.title,
        met: metWords([view]) ?? "",
      });
  }
  return { cards, over, ...ideasIn(input, projects), loose, without };
}

/** The one place ideas have. */
const among = "ideas";
const newest = (a: IdeaCard, b: IdeaCard) =>
  Number(!!b.waits) - Number(!!a.waits) || b.at.localeCompare(a.at) || a.id.localeCompare(b.id);
function ideasIn({ entries, triage }: PictureInput, projects: readonly Project[]) {
  const here = new Set(projects.map(({ id }) => id));
  const all: IdeaCard[] = triage
    .filter((row): row is EntryRow => row.kind === "entry" && row.origin === "idea")
    .filter(({ project }) => here.has(project.id))
    .map(({ project, item, key, title, since, mine, who, waits }) => ({
      id: pictureId(project, item.id),
      of: item.id,
      column: among,
      own: placedBy(project).get(item.id) !== "Agent",
      project,
      item,
      ...(key ? { key } : {}),
      title,
      at: since,
      from: mine ? "you" : (who ?? "an agent"),
      ...(waits === "owner"
        ? { waits: true as const }
        : { theirs: waits === "nobody" ? ("nobody" as const) : ("sorting" as const) }),
    }));
  for (const row of ideaList(projects, entries ?? []).ideas) {
    const { id, title, at, by, project } = row;
    const agent = by?.actor === "Agent";
    const from = agent ? (by.agent ?? "an agent") : by?.actor === "Owner" ? "you" : undefined;
    const base = { of: id, column: among, title, at, ...(from ? { from } : {}) };
    if (!project) {
      const theirs = fromAgent(row);
      all.push({ id, ...base, own: !theirs, ...(theirs ? { theirs: "nobody" as const } : {}) });
      continue;
    }
    const answer = trailOf(project, id)?.answer;
    // An agent's idea that an agent kept was never put to the owner.
    const kept = agent && !!answer && byAgent(answer.by);
    all.push({
      id: pictureId(project, id),
      ...base,
      own: placedBy(project).get(id) !== "Agent",
      project,
      item: row.item,
      ...(row.key ? { key: row.key } : {}),
      ...(kept ? { theirs: "kept" as const } : {}),
    });
  }
  all.sort(newest);
  return { ideas: all.filter((i) => !i.theirs), theirs: all.filter((i) => i.theirs) };
}

/** What the owner has just done, while Hub saves it. By the item's `pictureId`. */
export type Doing =
  { to: "epic"; lane: string } | { to: "issue"; epic: string | null } | { to: "away" };
/** The page as it is once that is saved, so that nothing waits for it. What is saved already stays as it is. */
export function ahead(had: Picture, doing: ReadonlyMap<string, Doing>): Picture {
  if (!doing.size) return had;
  let { cards } = had;
  for (const [id, what] of doing) {
    const idea = [...had.ideas, ...had.theirs].find((i) => i.id === id);
    const { project, item, key } = idea ?? {};
    if (what.to === "epic") {
      const { lane } = what;
      cards = cards.map((card) => (card.id === id ? { ...card, column: lane, own: true } : card));
      if (!project || !item || cards.some((card) => card.id === id)) continue;
      const card: Card = {
        id,
        column: lane,
        own: true,
        project,
        item,
        ...(key ? { key } : {}),
        title: item.title,
        issues: [],
        done: 0,
        waits: 0,
        agents: [],
      };
      const next = cards.findIndex((one) => byTitle(one.project, project) > 0);
      const at = next < 0 ? cards.length : next;
      cards = [...cards.slice(0, at), card, ...cards.slice(at)];
    } else if (what.to === "issue" && project && item && what.epic) {
      const epic = pictureId(project, what.epic);
      cards = cards.map((card) =>
        card.id === epic && !card.issues.some((i) => i.id === item.id)
          ? { ...card, issues: openFirst([...card.issues, item]) }
          : card,
      );
    }
  }
  const stays = ({ id }: IdeaCard) => !doing.has(id);
  return { ...had, cards, ideas: had.ideas.filter(stays), theirs: had.theirs.filter(stays) };
}

/**
 * The rows with nothing moved under the owner's hand. `had` is what they are looking at, and
 * undefined once they aren't. Until then a row stays where they saw it, also when an agent moved
 * it or took it out, and says so. What is new goes to the end, and what the owner did themselves
 * goes where it belongs. `left` says what became of a row that is gone, or nothing when it goes.
 */
export function keepPlace<T extends Placed>(
  rows: readonly T[],
  had: readonly T[] | undefined,
  words: { moved: (row: T) => string; left: (row: T) => string | undefined },
): T[] {
  if (!had) return [...rows];
  const now = new Map(rows.map((row) => [row.id, row]));
  const kept = had.flatMap((row): T[] => {
    const next = now.get(row.id);
    if (!next) {
      const note = words.left(row);
      return note ? [{ ...row, note }] : [];
    }
    if (next.column === row.column) return [next];
    return next.own ? [] : [{ ...next, column: row.column, note: words.moved(next) }];
  });
  const there = new Set(kept.map(({ id }) => id));
  rows.forEach((row, i) => {
    if (there.has(row.id)) return;
    const after = new Set(rows.slice(i + 1).map(({ id }) => id));
    const at = row.own
      ? kept.findIndex((one) => one.column === row.column && after.has(one.id))
      : -1;
    kept.splice(at < 0 ? kept.length : at, 0, row);
  });
  return kept;
}
/** What an agent did with something that is gone from where the owner saw it. Undefined when they did it. */
export function leftWords(row: { project?: Project; item?: Item }, projects: readonly Project[]) {
  const p = projects.find(({ id }) => id === row.project?.id);
  const item = p && row.item && workspace(p).items.get(row.item.id);
  if (!p || !item || placedBy(p).get(item.id) !== "Agent") return undefined;
  if (item.suggestion === "dismissed")
    return item.into ? "An agent merged this" : "An agent dropped this";
  if (item.stage === "Done") return "An agent finished this";
  return takenIn(item) ? "An agent planned this" : undefined;
}
export const movedWords = (lane: string) => `An agent moved this to ${lane}`;

/** The columns with their cards. One of the owner's own lanes shows only while an epic is in it. */
export function columnsOf(cards: readonly Card[], lanes: readonly Definition[]): Column[] {
  const used = new Set(cards.map(({ column }) => column));
  const own = lanes.filter(({ id }) => !isLaneHere(id) && used.has(id)).map(({ id }) => id);
  return [...lanesHere, ...own].map((id) => ({
    id,
    name: display([...lanes], id),
    cards: cards.filter(({ column }) => column === id),
  }));
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
/** "3 epics, 3 ideas", for what shows now. */
export const sizeWords = ({ cards, ideas }: Pick<Picture, "cards" | "ideas">) =>
  `${many(cards.length, "epic")}, ${many(ideas.length, "idea")}`;
export const issuesWords = (n: number) => many(n, "issue");
export const doneWords = ({ done, issues }: Pick<Card, "done" | "issues">) =>
  `${done} of ${issues.length} done`;
export const waitsForYou = (n: number) =>
  n ? `${n} ${n === 1 ? "waits" : "wait"} for you` : undefined;
/** Two are named, and of more than that the first. */
export function worksWords(agents: readonly string[]) {
  const [first, ...more] = agents;
  if (!first) return undefined;
  const who = more.length > 1 ? [first, `${more.length} more`] : [...agents];
  return `${listed(who)} ${more.length ? "work" : "works"} on it`;
}
export const looseWords = (n: number) => `${many(n, "issue belongs", "issues belong")} to no epic`;
export const withoutWords = (n: number) =>
  `${many(n, "requirement has", "requirements have")} no epic yet`;
export const overWords = (n: number) => `${many(n, "epic is", "epics are")} done`;

/** Why an agent's ideas aren't with the owner's: for some of them, and for one. */
const apart = {
  sorting: ["a coordinator still sorts", "a coordinator still sorts it"],
  nobody: ["nobody has sorted", "nobody has sorted it"],
  kept: ["a coordinator kept for later", "a coordinator kept it for later"],
} as const;
/** The line that shows the ideas of agents: how many, and why they aren't with the owner's. */
export function theirsWords(rows: readonly IdeaCard[]) {
  const parts = (["sorting", "nobody", "kept"] as const).flatMap((why) => {
    const n = rows.filter(({ theirs }) => theirs === why).length;
    return n ? [{ n, words: apart[why][0] }] : [];
  });
  const [one, ...more] = parts;
  if (!one) return undefined;
  const all = `Show ${rows.length} from agents`;
  if (!more.length) return `${all} that ${one.words}`;
  return `${all}: ${listed(parts.map(({ n, words }) => `${n} ${words}`))}`;
}
/** Where an idea is, and whom it came from, for the line below its title. */
export function ideaWords({ key, project, from, theirs }: IdeaCard) {
  const why = theirs ? `, ${apart[theirs][1]}` : "";
  return {
    at: project ? (key ?? project.title) : "No project yet",
    from: from ? `from ${from}${why}` : "",
  };
}

/** How much of the owner's work in a project is planned for Later. */
export const plannedLater = perProject((p) => {
  const { items, agent } = facts(p);
  return [...items.values()].filter(
    (i) => counted(i) && !agent.has(i.id) && i.lane === "Later" && bucket(i) === "planned",
  ).length;
});

/** The first line of the brief that says something, without the marks of a heading or a list. */
export function goalOf({ brief }: Pick<Project, "brief">) {
  const line = brief.split(/\r?\n/).find((one) => /[\p{L}\p{N}]/u.test(one));
  return line?.replace(/^[\s#>*-]+/, "").trim();
}

/** What the choice of projects leaves out here, and how much of that needs the owner. */
export function leftOutHere({ cards, ideas }: Pick<Picture, "cards" | "ideas">, left: LeftOut) {
  const words = leftOutWords(left);
  const wait = [...cards, ...ideas].filter(({ waits }) => waits).length;
  if (!words || !wait) return words;
  if (left.others + left.none === 1) return `${words}, and it waits for you`;
  return `${words}, and ${wait} of them ${wait === 1 ? "waits" : "wait"} for you`;
}
