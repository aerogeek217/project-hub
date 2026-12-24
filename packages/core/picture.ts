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
import { perProject, takenIn, waitsInTriage } from "./tiers";
import { byAgent, originOf, trailOf } from "./trail";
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
 *    epic is Done, nothing in it is open, a part of an issue or another epic included, and every
 *    requirement on it is met.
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
  /** The epics that something of the owner's is open in, at any depth. */
  open: ReadonlySet<string>;
  /** The epic something counts in, itself included. */
  epicOf: (id: string) => string | undefined;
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
  const open = new Set<string>();
  for (const item of items.values()) {
    if (item.stage === "Done" || !takenIn(item) || agent.has(item.id)) continue;
    let at = item.kind === "Epic" ? item.parent : item.id;
    for (let on = at && epicOf(at); on && !open.has(on); on = at && epicOf(at)) {
      open.add(on);
      at = items.get(on)?.parent ?? null;
    }
  }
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
  return { epics, issues, loose, asked, without, open, epicOf, topOf };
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
  return `${met} of ${criteria.length} ${criteria.length === 1 ? "criterion" : "criteria"} met`;
}

/** Whether something is still an idea, or waits to be one. */
export const isIdea = (item: Item | undefined) =>
  !!item && (waitsInTriage(item) || item.suggestion === "parked");
/** Whether it is drawn as an idea: one that waits, and everything that is kept, reports too. */
export const drawnAsIdea = (item: Item) =>
  isIdea(item) && (!waitsInTriage(item) || originOf(item) === "idea");

export type Card = {
  id: string;
  /** The lane it stands in. */
  column: string;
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
export type Column = { id: string; name: string; cards: Card[] };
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

/**
 * What waits for the owner, by what it counts on: an idea for itself, since it has a card of its
 * own, and else the epic, the issue or the requirement.
 */
function waiting({ projects, needs, triage }: PictureInput) {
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
      const ended = item.stage === "Done" && !drawn.open.has(item.id) && views.every(isMet);
      (ended ? over : cards).push(card);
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
  return { cards, over, ...ideasIn(input, projects, waits), loose, without };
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
/** The ideas of these projects and those of none, for the column that has them (ideasColumn.ts). */
export function ideasOf(input: Pick<PictureInput, "projects" | "entries" | "needs" | "triage">) {
  const from = { ...input, moves: [], lanes: [] };
  return ideasIn(from, input.projects, waiting(from));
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
      cards = cards.map((card) => (card.id === id ? { ...card, column: lane } : card));
      if (!project || !item || cards.some((card) => card.id === id)) continue;
      const card: Card = {
        id,
        column: lane,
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
export const sizeWords = ({ cards, ideas }: { cards: number; ideas: number }) =>
  `${many(cards, "epic")}, ${many(ideas, "idea")}`;
export const issuesWords = (n: number) => many(n, "issue");
export const doneWords = ({ done, issues }: Pick<Card, "done" | "issues">) =>
  `${done} of ${issues.length} done`;
export const waitsForYou = (n: number) => (n ? `${n} waiting for you` : undefined);
/** Two are named, and of more than that the first. */
export function worksWords(agents: readonly string[]) {
  const [first, ...more] = agents;
  if (!first) return undefined;
  const who = more.length > 1 ? [first, `${more.length} more`] : [...agents];
  return `${listed(who)} ${more.length ? "are" : "is"} working on this`;
}
export const looseWords = (n: number) =>
  `${many(n, "issue doesn't", "issues don't")} belong to an epic`;
export const withoutWords = (n: number) =>
  `${many(n, "requirement doesn't", "requirements don't")} have an epic yet`;
export const overWords = (n: number) => `${many(n, "epic is", "epics are")} done`;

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
export function leftOutHere({ cards, ideas, loose, without }: Omit<Picture, "over" | "theirs">) {
  const rows = [...cards, ...ideas, ...loose, ...without];
  const none = ideas.filter(({ project }) => !project).length;
  const left: LeftOut = { others: rows.length - none, none };
  const words = leftOutWords(left);
  const wait = rows.filter(({ waits }) => waits).length;
  if (!words || !wait) return words;
  if (left.others + left.none === 1) return `${words}, and it's waiting for you`;
  return `${words}, and ${wait} of them ${wait === 1 ? "is" : "are"} waiting for you`;
}
