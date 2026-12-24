import type { Project } from "../contracts";
import type { PlanningEntry } from "../contracts/planning";
import { type Definition, display } from "../contracts/preferences";
import type { Item } from "../contracts/work";
import { type LeftOut, leftOutWords } from "./choice";
import { clean } from "./docs";
import { bucket, counted } from "./focus";
import { fromAgent, ideaList } from "./ideas";
import { amount, type MovingRow, type NeedRow } from "./now";
import { listed } from "./requests";
import { criterionMet } from "./requirementPage";
import { type RequirementView, requirementKey, requirements } from "./requirements";
import { facts } from "./rollup";
import { lastTouched, perProject, takenIn, waitsInTriage } from "./tiers";
import { byAgent, originOf, trailOf } from "./trail";
import { type EntryRow, type TriageRow, waitsForOwner } from "./triagePage";
import { workspace } from "./work";

/*
 * The epics of a project (W21, W23, B132, B152): in Now, Next, Later and Done, with its ideas and the
 * issues that belong to no epic. Pure. What the owner does with ideas is in becomes.ts, and how an
 * epic is closed in epicPage.ts.
 *
 * Requirements and epics. A requirement is drawn as an epic (ADR 0066) and stays a record of its
 * own, so these rules say which card it stands on:
 *
 * 1. Every planned epic is one card, also one that is part of another epic. It stands in the lane
 *    the owner gave it, or in Done once it was closed, whatever is still open in it. Nothing else
 *    moves it, and a status of Doing or Review, which it can have in the store, is no column.
 * 2. A requirement the owner accepted stands on the epic it belongs to, whose page says how far it
 *    is: "2 of 4 criteria met", or for several "3 requirements, 1 met". None is ever met because its
 *    issues are done: only the owner's check says that.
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

/**
 * The column of the epics that are done. The owner names their own lanes, which can be called
 * "Done" as well, so Hub's column goes by this, which no lane can have as its ID.
 */
export const doneHere = ":done";
/** Where an epic stands, and what the store says of its status only when that is Done. */
export const whenOf = (item: Item, lanes: readonly Definition[]) =>
  item.stage === "Done"
    ? doneHere
    : isLaneHere(item.lane) || lanes.some(({ id }) => id === item.lane)
      ? item.lane
      : "Later";
/** What that is called: "Now", or "Done" in the owner's word for it. */
export const whenName = (
  when: string,
  { lanes, stages }: { lanes: readonly Definition[]; stages: readonly Definition[] },
) => (when === doneHere ? display([...stages], "Done") : display([...lanes], when));

/** What an item goes by on the page, since a card can be of any project. */
export const pictureId = (p: Pick<Project, "id">, id: string) => `${p.id}:${id}`;

type Shape = {
  /** Planned epics, the oldest first. */
  epics: Item[];
  /** The owner's issues by the epic they count in. */
  issues: ReadonlyMap<string, Item[]>;
  /** What is in an epic and nobody has planned yet: it isn't sorted, or it is kept for later. */
  unplanned: ReadonlyMap<string, Item[]>;
  /** Those that are open and count in none. */
  loose: Item[];
  /** Accepted requirements by the epic they stand on. */
  asked: ReadonlyMap<string, RequirementView[]>;
  /** Those that stand on none. */
  without: RequirementView[];
  /** The epic something counts in, itself included. */
  epicOf: (id: string) => string | undefined;
  /** The requirement that puts something in an epic when it is under none, and that epic. */
  askOf: (id: string) => { epic: string; ask: string } | undefined;
  /** What it is told with where it counts in none: the topmost of those above, and itself. */
  topOf: (id: string) => string;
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
  const askedIn = (chain: Iterable<Item>) => {
    for (const { cites = [] } of chain)
      for (const ask of cites) {
        const epic = at.get(ask);
        if (epic) return { epic, ask };
      }
    return undefined;
  };
  const epicOf = (id: string) => {
    const chain = new Set<Item>();
    for (let one = items.get(id); one && !chain.has(one); ) {
      if (planned.has(one.id)) return one.id;
      chain.add(one);
      one = one.parent ? items.get(one.parent) : undefined;
    }
    return askedIn(chain)?.epic;
  };
  const askOf = (id: string) => {
    const item = items.get(id);
    return item && askedIn([item]);
  };
  const topOf = (id: string) => {
    const seen = new Set<string>();
    let at = id;
    for (let up = items.get(id)?.parent; up && !seen.has(up); up = items.get(up)?.parent) {
      const above = items.get(up);
      if (!above || !counted(above) || !takenIn(above)) break;
      seen.add(up);
      at = up;
    }
    return at;
  };
  const issues = new Map<string, Item[]>();
  const unplanned = new Map<string, Item[]>();
  const loose: Item[] = [];
  for (const item of items.values()) {
    if (!counted(item) || agent.has(item.id)) continue;
    if (isIdea(item)) {
      const epic = epicOf(item.id);
      if (epic) add(unplanned, epic, item);
    }
    if (!takenIn(item)) continue;
    const above = item.parent ? items.get(item.parent) : undefined;
    // What is part of planned work is told with that.
    if (above && counted(above) && takenIn(above)) continue;
    const epic = epicOf(item.id);
    if (epic) add(issues, epic, item);
    else if (item.stage !== "Done") loose.push(item);
  }
  return { epics, issues, unplanned, loose, asked, without, epicOf, askOf, topOf };
});

/** Every planned epic of a project, the oldest first. */
export const epicsOf = (p: Project): readonly Item[] => shape(p).epics;
/** The issues that count in an epic. Its card and its page go by these alone, so both say the same. */
export const issuesOf = (p: Project, epic: string): readonly Item[] =>
  shape(p).issues.get(epic) ?? [];
/** What is in it as well and nobody has planned. */
export const unplannedOf = (p: Project, epic: string): readonly Item[] =>
  shape(p).unplanned.get(epic) ?? [];
/** The epic an issue counts in, which is the nearest one above it or else that of its requirement. */
export const epicIn = (p: Project, id: string) => shape(p).epicOf(id);
/** The same for an epic that is part of another one, which isn't in itself. */
export function epicAbove(p: Project, id: string) {
  const { items } = facts(p);
  const at = epicIn(p, id);
  if (at !== id) return at;
  const above = items.get(id)?.parent;
  return above ? epicIn(p, above) : undefined;
}
/** Whether something is in an epic, also in one that is part of it. */
export function isInEpic(p: Project, id: string, epic: string) {
  const seen = new Set<string>();
  for (let at = epicAbove(p, id); at && !seen.has(at); at = epicAbove(p, at)) {
    if (at === epic) return true;
    seen.add(at);
  }
  return false;
}
/** The requirement that keeps an issue in an epic it was taken out of, and that epic. */
export const askFor = (p: Project, id: string) => shape(p).askOf(id);
/** The accepted requirements that stand on an epic. */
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
  return `${met} of ${criteria.length} ${criteria.length === 1 ? "criterion" : "criteria"} met`;
}

/** Whether something is still an idea, or waits to be one. */
export const isIdea = (item: Item | undefined) =>
  !!item && (waitsInTriage(item) || item.suggestion === "parked");
/** Whether it is drawn as an idea: one that waits, and everything that is kept, reports too. */
export const drawnAsIdea = (item: Item) =>
  isIdea(item) && (!waitsInTriage(item) || originOf(item) === "idea");

/** How an epic is going, which its card and its page say in the same words. */
export type Going = {
  done: number;
  total: number;
  /** How much of it nobody has planned yet, which isn't in the count. */
  unplanned: number;
  /** How many things in it wait for the owner. */
  waits: number;
  /** Who works on something in it now, each once. */
  agents: string[];
};
export type Card = Going & {
  id: string;
  /** The lane it stands in, or `doneHere`. */
  column: string;
  project: Project;
  item: Item;
  key?: string;
  title: string;
  /** Agents have started on it, although the owner planned it for later than now. */
  starts?: true;
  /** When it was closed, for one that is done. */
  closed?: number;
};
export type IdeaCard = {
  id: string;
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
export type Column = {
  id: string;
  /** What it is, since a lane of the owner's own can have any name. */
  is: "lane" | "done";
  name: string;
  cards: Card[];
};
export type LooseRow = {
  id: string;
  project: Project;
  item: Item;
  key?: string;
  title: string;
  /** How many things in it wait for the owner. */
  waits: number;
};
export type AskedRow = {
  id: string;
  project: Project;
  view: RequirementView;
  key: string;
  title: string;
  met: string;
  waits: number;
};
export type Picture = {
  /** The cards of the columns, by project and the oldest first in each. */
  cards: Card[];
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
const byTitle = (a: Project, b: Project) =>
  a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

/**
 * What waits for the owner, by what it counts on: an idea for itself, since it has a card of its
 * own, and else the epic, the issue or the requirement.
 */
export function waiting({
  projects,
  needs,
  triage,
}: Pick<PictureInput, "projects" | "needs" | "triage">): ReadonlyMap<string, number> {
  const of = new Map(projects.map((p) => [p.id, p]));
  const on = new Map<string, number>();
  const count = (p: Project | undefined, item: string | undefined, ask?: string, n = 1) => {
    if (!p) return;
    const { epicOf, topOf } = shape(p);
    const it = item ? workspace(p).items.get(item) : undefined;
    const at =
      it && drawnAsIdea(it)
        ? it.id
        : ((it && epicOf(it.id)) ??
          (ask ? (requirements(p).get(ask)?.record.capability ?? ask) : it && topOf(it.id)));
    if (!at) return;
    const id = pictureId(p, at);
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
/** Who works in each epic now. What stands still for any reason is on the Agents page. */
export function working({
  projects,
  moves,
}: Pick<PictureInput, "projects" | "moves">): ReadonlyMap<string, ReadonlySet<string>> {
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

/** How one epic is going. `waits` and `busy` are of every project at once. */
export function goingOf(
  p: Project,
  epic: string,
  waits: ReturnType<typeof waiting>,
  busy: ReturnType<typeof working>,
): Going {
  const issues = issuesOf(p, epic);
  const id = pictureId(p, epic);
  return {
    done: issues.filter((i) => i.stage === "Done").length,
    total: issues.length,
    unplanned: unplannedOf(p, epic).length,
    waits: waits.get(id) ?? 0,
    agents: [...(busy.get(id) ?? [])],
  };
}

export function pictureOf(input: PictureInput): Picture {
  const projects = [...input.projects].sort(byTitle);
  const waits = waiting(input);
  const busy = working(input);
  const cards: Card[] = [];
  const loose: LooseRow[] = [];
  const without: AskedRow[] = [];
  for (const project of projects) {
    const { keys, closed } = facts(project);
    const drawn = shape(project);
    const keyed = (id: string) => {
      const key = keys.get(id);
      return key ? { key } : {};
    };
    for (const item of drawn.epics) {
      const going = goingOf(project, item.id, waits, busy);
      const column = whenOf(item, input.lanes);
      const at = column === doneHere && (closed.get(item.id)?.at ?? lastTouched(project, item));
      cards.push({
        ...going,
        id: pictureId(project, item.id),
        column,
        project,
        item,
        ...keyed(item.id),
        title: item.title,
        ...(going.agents.length && column !== "Now" && column !== doneHere
          ? { starts: true as const }
          : {}),
        ...(at ? { closed: Date.parse(at) } : {}),
      });
    }
    for (const item of drawn.loose)
      loose.push({
        id: pictureId(project, item.id),
        project,
        item,
        ...keyed(item.id),
        title: item.title,
        waits: waits.get(pictureId(project, item.id)) ?? 0,
      });
    for (const view of drawn.without)
      without.push({
        id: pictureId(project, view.record.id),
        project,
        view,
        key: requirementKey(project, view),
        title: view.record.title,
        met: metWords([view]) ?? "",
        waits: waits.get(pictureId(project, view.record.id)) ?? 0,
      });
  }
  return { cards, ...ideasIn(input, projects, waits), loose, without };
}

const newest = (a: IdeaCard, b: IdeaCard) =>
  Number(!!b.waits) - Number(!!a.waits) || b.at.localeCompare(a.at) || a.id.localeCompare(b.id);
function ideasIn(
  { entries, triage }: PictureInput,
  projects: readonly Project[],
  waiting: ReadonlyMap<string, number>,
) {
  const here = new Set(projects.map(({ id }) => id));
  const all: IdeaCard[] = triage
    .filter((row): row is EntryRow => row.kind === "entry" && row.origin === "idea")
    .filter(({ project }) => here.has(project.id))
    .map(({ project, item, key, title, since, mine, who, waits }) => ({
      id: pictureId(project, item.id),
      of: item.id,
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
    const base = { of: id, title, at, ...(from ? { from } : {}) };
    if (!project) {
      const theirs = fromAgent(row);
      all.push({ id, ...base, ...(theirs ? { theirs: "nobody" as const } : {}) });
      continue;
    }
    const answer = trailOf(project, id)?.answer;
    // An agent's idea that an agent kept was never put to the owner.
    const kept = agent && !!answer && byAgent(answer.by);
    // A question about it is for the owner, whoever kept it.
    const asks = waiting.has(pictureId(project, id));
    all.push({
      id: pictureId(project, id),
      ...base,
      project,
      item: row.item,
      ...(row.key ? { key: row.key } : {}),
      ...(asks ? { waits: true as const } : kept ? { theirs: "kept" as const } : {}),
    });
  }
  all.sort(newest);
  return { ideas: all.filter((i) => !i.theirs), theirs: all.filter((i) => i.theirs) };
}

/** What the owner has just done, while Hub saves it. By the item's `pictureId`. */
export type Doing =
  | { to: "epic"; lane: string }
  | { to: "issue"; epic: string | null }
  | { to: "away" }
  /** An epic that is closed. */
  | { to: "done" };
/** The page as it is once that is saved, so that nothing waits for it. What is saved already stays as it is. */
export function ahead(had: Picture, doing: ReadonlyMap<string, Doing>): Picture {
  if (!doing.size) return had;
  let { cards } = had;
  for (const [id, what] of doing) {
    const idea = [...had.ideas, ...had.theirs].find((i) => i.id === id);
    const { project, item, key } = idea ?? {};
    if (what.to === "done")
      cards = cards.map((card) => {
        if (card.id !== id || card.column === doneHere) return card;
        const { starts: _starts, ...rest } = card;
        return { ...rest, column: doneHere, closed: Number.POSITIVE_INFINITY };
      });
    else if (what.to === "epic") {
      const { lane } = what;
      cards = cards.map((card) => {
        if (card.id !== id || card.column === lane) return card;
        const { starts, closed: _closed, ...rest } = card;
        return { ...rest, column: lane, ...(starts && lane !== "Now" ? { starts } : {}) };
      });
      if (!project || !item || cards.some((card) => card.id === id)) continue;
      const card: Card = {
        id,
        column: lane,
        project,
        item,
        ...(key ? { key } : {}),
        title: item.title,
        ...{ done: 0, total: 0, unplanned: 0, waits: 0, agents: [] },
      };
      const next = cards.findIndex((one) => byTitle(one.project, project) > 0);
      const at = next < 0 ? cards.length : next;
      cards = [...cards.slice(0, at), card, ...cards.slice(at)];
    } else if (what.to === "issue" && project && item && what.epic) {
      const epic = pictureId(project, what.epic);
      const known = issuesOf(project, what.epic).some((i) => i.id === item.id);
      cards = cards.map((card) =>
        card.id === epic && !known ? { ...card, total: card.total + 1 } : card,
      );
    }
  }
  const stays = ({ id }: IdeaCard) => !doing.has(id);
  return { ...had, cards, ideas: had.ideas.filter(stays), theirs: had.theirs.filter(stays) };
}

/** How long something that is done stays in sight, here and on the board. */
export const doneDays = 7;
/**
 * The columns with their cards. One of the owner's own lanes shows only while an epic is in it, and
 * Done comes last, with what was closed last first.
 */
export function columnsOf(cards: readonly Card[], names: Parameters<typeof whenName>[1]): Column[] {
  const used = new Set(cards.map(({ column }) => column));
  const own = names.lanes.filter(({ id }) => !isLaneHere(id) && used.has(id)).map(({ id }) => id);
  const lane = (id: string): Column => ({
    ...{ id, is: "lane", name: whenName(id, names) },
    cards: cards.filter(({ column }) => column === id),
  });
  const done = cards.filter(({ column }) => column === doneHere);
  return [
    ...[...lanesHere, ...own].map(lane),
    {
      ...{ id: doneHere, is: "done", name: whenName(doneHere, names) },
      cards: done.sort((a, b) => (b.closed ?? 0) - (a.closed ?? 0)),
    },
  ];
}
/** How many of the cards in Done were closed lately. The others show when the owner asks. */
export const recentOf = (cards: readonly { closed?: number }[], now: number) =>
  cards.filter(({ closed = 0 }) => closed >= now - doneDays * 86_400_000).length;
export const olderEpics = (n: number) => `${n} older`;

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
export const waitsForYou = (n: number) => (n ? `${n} waiting for you` : undefined);
/** Two are named, and of more than that the first. */
function whoAll(agents: readonly string[]) {
  const [first, ...more] = agents;
  if (!first) return undefined;
  const who = more.length > 1 ? [first, `${more.length} more`] : [...agents];
  return { names: listed(who), one: !more.length };
}
/** "Builder is working", after how much is done. */
export function worksWords(agents: readonly string[]) {
  const who = whoAll(agents);
  return who && `${who.names} ${who.one ? "is" : "are"} working`;
}
/** The same for an epic that the owner has planned for later than now. */
export function startedWords(agents: readonly string[]) {
  const who = whoAll(agents);
  return who && `${who.names} ${who.one ? "has" : "have"} started on this`;
}
/** "3 of 9 done". An epic with nothing planned in it says that instead, and a closed one needs none. */
export function doneWords({ done, total, unplanned }: Going, over = false) {
  if (total) return `${done} of ${total} done`;
  return over ? "No issues" : unplanned ? "Nothing planned yet" : "No issues yet";
}
export const looseWords = (n: number) =>
  `${many(n, "issue doesn't", "issues don't")} belong to an epic`;
export const withoutWords = (n: number) =>
  `${many(n, "requirement doesn't", "requirements don't")} have an epic yet`;

/** Why an agent's ideas aren't with the owner's: for some of them, and for one. */
const apart = {
  sorting: ["your coordinator hasn't sorted yet", "your coordinator hasn't sorted it yet"],
  nobody: ["nobody has sorted yet", "nobody has sorted it yet"],
  kept: ["your coordinator kept for later", "your coordinator kept it for later"],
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

/** What stands before the text of a line in Markdown: a heading, a quote, a list or a box to tick. */
const lineMarks = /^(?:\s*(?:#{1,6}(?=\s)|>|[-*+](?=\s)|\d{1,9}[.)](?=\s)|\[[ xX]\](?=\s)))+/;
/** A picture and a tag are no text, and neither is a comment, which can go over several lines. */
const noText = /!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])|<\/?[a-zA-Z][^>]*>/g;
const comment = /<!--.*?(?:-->|$)/gs;
/** The `_` around a word, and not the one in it. */
const underlined = /(?<![\p{L}\p{N}_])_{1,3}(?=\S)|(?<=\S)_{1,3}(?![\p{L}\p{N}_])/gu;
const goalLength = 300;
/** The first line of the brief that says something, as plain words. */
export function goalOf({ brief }: Pick<Project, "brief">) {
  for (const line of brief.replace(comment, "").split(/\r?\n/)) {
    if (/^\s*(?:```|~~~)/.test(line)) continue;
    const text = line
      .slice(0, 4 * goalLength)
      .replace(noText, " ")
      .replace(lineMarks, "");
    const goal = clean(text.replace(/\s#+\s*$/, "").replace(underlined, ""), goalLength);
    if (/[\p{L}\p{N}]/u.test(goal)) return goal;
  }
  return undefined;
}

/** What the choice of projects leaves out of the page, and how much of that needs the owner. */
export function leftOutHere({ cards, ideas, loose, without }: Omit<Picture, "theirs">) {
  const open = cards.filter(({ column }) => column !== doneHere);
  const rows = [...open, ...ideas, ...loose, ...without];
  const none = ideas.filter(({ project }) => !project).length;
  const left: LeftOut = { others: rows.length - none, none };
  const words = leftOutWords(left);
  const wait = rows.filter(({ waits }) => waits).length;
  if (!words || !wait) return words;
  if (left.others + left.none === 1) return `${words}, and it's waiting for you`;
  return `${words}, and ${wait} of them ${wait === 1 ? "is" : "are"} waiting for you`;
}
