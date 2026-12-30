import type { Project } from "../contracts";
import { type Definition, display } from "../contracts/preferences";
import type { Item, Participant } from "../contracts/work";
import { hasNow, idleWords, putBack, quietWords, stepLeft, workedLast } from "./assignments";
import { type Choice, chosenOnly, type LeftOut } from "./choice";
import { awaitingDecision, inAgentReview, onHold, returnedWords, waiting } from "./focus";
import { isBug, owner, personId } from "./issuePanel";
import { itemNumbers, parseKey } from "./keys";
import { knownKeys } from "./keyText";
import { rankBy } from "./next";
import {
  doneHere,
  drawnAsIdea,
  epicAbove,
  epicsOf,
  isInEpic,
  lanesHere,
  pictureId,
  whenName,
  whenOf,
} from "./picture";
import { listed, quoted } from "./requests";
import { facts } from "./rollup";
import { asking } from "./settle";
import { lastTouched, ownerOf, perProject } from "./tiers";
import { awayWords } from "./triagePage";
import { ownName } from "./typeName";
import { putAway } from "./undo";
import { type WaitsNow, waitNote } from "./wakePage";
import { reviewNote } from "./whatNext";
import { blockedBy } from "./work";

/*
 * The issues of every project (W21, B133): what the filters let through, for the list and the
 * board, and the list itself. The board is in issuesBoard.ts and the backlog in backlog.ts. Pure.
 */

/** What the owner narrows the issues down to. */
export type Filters = {
  /** One of `typeIds`, or a kind of the owner's by its ID. */
  type: string;
  /**
   * One of `statusIds`, or a status by its ID, or for epics a lane. The board has a column for each
   * status instead.
   */
  status: string;
  /** `anyone`, `nobody`, or a person or an agent as `personId` has them. */
  who: string;
  /** `any`, `none`, or an epic by its project and its ID, as rows are known. It holds for the backlog too. */
  epic: string;
  words: string;
};
export const noFilters: Filters = {
  ...{ type: "work", status: "open", who: "anyone", epic: "any" },
  words: "",
};
export const typeIds = ["work", "bug", "idea", "all"] as const;
export const statusIds = ["open", "any", "triage", "blocked", "held", "overdue"] as const;

export type SortBy = "key" | "title" | "status" | "priority" | "who" | "changed";
export type Sort = { by: SortBy; down: boolean };
/** What was changed last comes first, and so does what matters most. */
export const firstSort: Sort = { by: "changed", down: true };
export const sortOn = (had: Sort, by: SortBy): Sort =>
  had.by === by ? { by, down: !had.down } : { by, down: by === "changed" };

export type IssueRow = {
  /** Its project and its own ID, since a row can be of any project. */
  id: string;
  project: Project;
  item: Item;
  key: string;
  number: number;
  sign: "task" | "bug" | "idea" | "epic" | "milestone" | "subtask";
  kind: string;
  stage: string;
  /** What stands in place of a status while nobody has planned it, or once it was put away. */
  away?: string;
  /** Neither done nor put away. */
  open: boolean;
  /** An answer had made it that the owner took back, so it's in no list (B166). */
  gone?: true;
  /** The owner's issue that an agent's own one belongs to. */
  under?: string;
  /** The epic it is in. */
  epic?: { id: string; title: string };
  /**
   * Who has it or works on something of their own for it, or who did it last once it was sent off.
   * Nobody has what was put back while it was in work (B182).
   */
  /** Someone works on something of their own for it, such as an agent on a step. */
  onStep?: true;
  who?: Participant;
  priority: string;
  changed: string;
  /** When it was closed, while it is. */
  closed?: number;
  /** The words the owner looks for are in its description, and not all in its number and title. */
  inText?: true;
};

const signOf = (item: Item): IssueRow["sign"] => {
  if (drawnAsIdea(item) || (item.suggestion === "dismissed" && item.origin === "idea"))
    return "idea";
  if (isBug(item)) return "bug";
  if (item.kind === "Epic") return "epic";
  if (item.kind === "Milestone") return "milestone";
  return item.kind === "Subtask" ? "subtask" : "task";
};
/** Every item of a project as a row, by its ID. */
export const issueRows = perProject((p): ReadonlyMap<string, IssueRow> => {
  const { items, keys, agent, closed } = facts(p);
  const numbers = itemNumbers(p);
  const rows = new Map<string, IssueRow>();
  for (const item of items.values()) {
    const done = item.stage === "Done";
    const close = done ? closed.get(item.id)?.at : undefined;
    const sent = done || item.stage === "Review";
    const who = hasNow(p, item) ?? (sent ? workedLast(p, item) : undefined);
    const away = awayWords(item);
    const epic = items.get(epicAbove(p, item.id) ?? "");
    rows.set(item.id, {
      id: pictureId(p, item.id),
      project: p,
      item,
      key: keys.get(item.id) ?? item.id,
      number: numbers.get(item.id) ?? 0,
      sign: signOf(item),
      kind: item.kindId ?? item.kind,
      stage: item.stageId ?? item.stage,
      ...(away ? { away } : {}),
      open: !done && item.suggestion !== "dismissed",
      ...(putAway(p).has(item.id) ? { gone: true as const } : {}),
      ...(agent.has(item.id) ? { under: ownerOf(item, items, agent).id } : {}),
      ...(epic ? { epic: { id: epic.id, title: epic.title } } : {}),
      ...(who ? { who } : {}),
      priority: item.priority ?? p.priority,
      changed: lastTouched(p, item) ?? "",
      ...(close ? { closed: Date.parse(close) } : {}),
    });
  }
  // Nobody has it, but an agent works on something of its own for it: then it is theirs.
  const steps = [...rows.values()].filter((row) => row.under && row.item.stage === "Doing");
  for (const { under = "", who, item } of steps.sort((a, b) => (a.changed < b.changed ? 1 : -1))) {
    const above = rows.get(under);
    if (!above?.open || !who || stepLeft(above.project, item, above.item)) continue;
    above.onStep = true;
    above.who ??= who;
  }
  return rows;
});

const isOwner = (who: Participant | undefined) => !!who && personId(who) === personId(owner);
/** What someone is called in a row. */
export const whoWords = (who: Participant | undefined) =>
  !who ? "Unassigned" : isOwner(who) ? "You" : who.name;
/** Everybody who has something, for choosing one. The owner comes on their own. */
export function whoIn(projects: readonly Project[]) {
  const all = new Map<string, Participant>();
  for (const p of projects)
    for (const { who } of issueRows(p).values())
      if (who && !isOwner(who)) all.set(personId(who), who);
  return [...all]
    .map(([id, { name }]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
export const ownerId = personId(owner);
/**
 * The epics to choose from, by project: those that aren't closed, by when they come. The one that is
 * chosen is always there to be seen.
 */
export function epicChoices(
  projects: readonly Project[],
  choice: Choice,
  chosen: string,
  lanes: readonly Definition[] = [],
) {
  const order = [...lanesHere, ...lanes.map(({ id }) => id), doneHere];
  const at = (item: Item) => order.indexOf(whenOf(item, lanes));
  return projects.flatMap((project) => {
    const here = !choice.size || choice.has(project.id);
    const epics = epicsOf(project)
      .filter((item) => pictureId(project, item.id) === chosen || (here && item.stage !== "Done"))
      .sort((a, b) => at(a) - at(b))
      .map((item) => ({ id: pictureId(project, item.id), title: item.title }));
    return epics.length ? [{ project, epics }] : [];
  });
}

export type IssuesInput = {
  projects: readonly Project[];
  choice: Choice;
  filters: Filters;
  /** Whether agents' own issues show. */
  steps: boolean;
  /** One that shows although the filters leave it out, because the owner asked for it by its key. */
  shown?: string | undefined;
  stages: readonly Definition[];
  priorities: readonly Definition[];
  /** Where the owner puts epics, and the types there are, by the names they gave them. */
  lanes?: readonly Definition[];
  kinds?: readonly Definition[];
  /** Today, as due dates have it. */
  today: string;
};
/** Whether a type is one for epics, which stand in Now, Next or Later and have no other status. */
export const isEpicType = (type: string, kinds: readonly Definition[] = []) =>
  type === "Epic" || kinds.some(({ id, semantic }) => id === type && semantic === "Epic");
/** On the board ideas have a column of their own, whatever the type, and epics and everything have none. */
export const boardType = (type: string, kinds?: readonly Definition[]) =>
  type === "idea" || type === "all" || isEpicType(type, kinds) ? "work" : type;
type Places = { lanes?: readonly Definition[]; stages: readonly Definition[] };
/** Where a row stands, in the owner's words: its status, or for an epic when it comes. */
export const placeName = (row: IssueRow, { lanes = [], stages }: Places) =>
  row.away ??
  (row.sign === "epic"
    ? whenName(whenOf(row.item, lanes), { lanes, stages })
    : display([...stages], row.stage));

const isWork = ({ sign }: IssueRow) => sign === "task" || sign === "bug" || sign === "subtask";
const ofType = (row: IssueRow, type: string) => {
  if (type === "all") return true;
  if (type === "work") return isWork(row);
  if (type === "bug" || type === "idea") return row.sign === type;
  return row.sign !== "bug" && row.sign !== "idea" && row.kind === type;
};
export const blockersOf = ({ project, item, open }: IssueRow) =>
  open ? blockedBy(item, facts(project).items) : [];
const isOverdue = ({ item, open }: IssueRow, today: string) =>
  open && !!item.due && item.due < today;
/** The status it stands under. One the owner has taken out of Settings since is the one it was made from. */
export const stageOf = ({ stage, item }: IssueRow, stages: readonly Definition[]) =>
  stages.some(({ id }) => id === stage) ? stage : item.stage;
const ofStatus = (
  row: IssueRow,
  status: string,
  { today, stages, lanes = [] }: Pick<IssuesInput, "today" | "stages" | "lanes">,
) => {
  if (status === "any") return true;
  if (status === "open") return row.open;
  if (status === "triage") return row.item.suggestion === "open";
  if (status === "blocked") return blockersOf(row).length > 0;
  if (status === "held") return row.open && !!row.item.hold;
  if (status === "overdue") return isOverdue(row, today);
  if (row.away) return false;
  // Of the statuses an epic has only the last one. Before that it stands where the owner put it.
  const when = row.sign === "epic" ? whenOf(row.item, lanes) : doneHere;
  return (when === doneHere ? stageOf(row, stages) : when) === status;
};
const ofWho = ({ who }: IssueRow, wanted: string) =>
  wanted === "anyone" || (wanted === "nobody" ? !who : !!who && personId(who) === wanted);
export const ofEpic = ({ project, item, epic }: IssueRow, wanted: string) =>
  wanted === "any" ||
  (wanted === "none"
    ? !epic
    : wanted.startsWith(`${project.id}:`) &&
      isInEpic(project, item.id, wanted.slice(project.id.length + 1)));
/** What the words are looked for in, by the ID of the item: its number and title, and all it says. */
const textsOf = perProject(
  (p): ReadonlyMap<string, { name: string; all: string }> =>
    new Map(
      [...issueRows(p).values()].map(({ key, item }) => {
        const name = `${key} ${item.title}`.toLowerCase();
        return [item.id, { name, all: `${name}\n${item.description.toLowerCase()}` }];
      }),
    ),
);
const wordsIn = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean);
/** A number on its own, as "8" or "#8". */
const bareNumber = /^#?([1-9][0-9]{0,5})$/;
/**
 * Whether a row has what the owner looks for, in its number and title or only in its description.
 * A number on its own finds the issues that have it, and is a word like any other when none does.
 * `inTitle` is for what has only a title.
 */
export function finder(projects: readonly Project[], typed: string) {
  const words = wordsIn(typed);
  const number = bareNumber.exec(typed)?.[1];
  const has = ({ number: own }: IssueRow) => own === Number(number);
  if (number && projects.some((p) => [...issueRows(p).values()].some(has))) {
    const whole = new RegExp(`(?<![0-9])${number}(?![0-9])`);
    return {
      what: "this number",
      find: (row: IssueRow) => (has(row) || whole.test(row.item.title) ? "name" : undefined),
      inTitle: (title: string) => whole.test(title),
    };
  }
  return {
    what: words.length === 1 ? "this word" : "these words",
    find(row: IssueRow): "name" | "text" | undefined {
      const text = textsOf(row.project).get(row.item.id);
      if (!text || words.every((word) => text.name.includes(word))) return "name";
      return words.every((word) => text.all.includes(word)) ? "text" : undefined;
    },
    inTitle: (title: string) => words.every((word) => title.toLowerCase().includes(word)),
  };
}

/** What keeps an issue the owner named by its key from showing, as a sentence. */
function whyAway(row: IssueRow, input: IssuesInput, board: boolean) {
  const { item, key: name, project } = row;
  const { filters, choice, steps } = input;
  const leaves = (is: string) => `${name} ${is}, so the filters hide it.`;
  if (choice.size && !choice.has(project.id))
    return `${name} is in ${project.title}, which isn't selected at the top.`;
  if (row.gone) return leaves("was removed when you undid an answer");
  if (item.suggestion === "dismissed" && (board || !ofStatus(row, filters.status, input)))
    return leaves(item.into ? "was merged into something else" : "won't be done");
  if (row.under && !steps) return `${name} is an agent subtask, and those are hidden.`;
  const kinds: Record<IssueRow["sign"], string> = {
    ...{ task: "a task", bug: "a bug", idea: "an idea", epic: "an epic" },
    ...{ milestone: "a milestone", subtask: "a subtask" },
  };
  if (!ofType(row, filters.type)) return leaves(`is ${kinds[row.sign]}`);
  if (row.away) return leaves(item.suggestion === "open" ? "is new" : "is kept for later");
  if (!board && !ofStatus(row, filters.status, input)) {
    const at = placeName(row, input);
    const stands = row.sign === "epic" ? `is under ${at}` : `has the status ${at}`;
    return leaves(item.stage === "Done" ? "is done" : stands);
  }
  if (!ofWho(row, filters.who))
    return leaves(row.who ? `is with ${isOwner(row.who) ? "you" : row.who.name}` : "is unassigned");
  if (!ofEpic(row, filters.epic))
    return leaves(row.epic ? `is in ${quoted(row.epic.title, 60)}` : "isn't in an epic");
  return undefined;
}

export type Let = {
  rows: IssueRow[];
  left: LeftOut;
  /** Said when the owner typed a key: why that issue is hidden, or that there is none. */
  asked?: { text: string; row?: IssueRow };
  /** How many more have the words they look for, and what shows all of them, while there are any. */
  hidden?: {
    text: string;
    one: boolean;
    show?: Pick<IssuesInput, "filters" | "steps"> & { list: boolean };
  };
};
/**
 * What the filters let through, in every project, and of that what is chosen. On the board an idea
 * is neither found nor hidden, since the column of ideas has it (ideasColumn.ts).
 */
export function letThrough(input: IssuesInput, board = false): Let {
  const { projects, choice, steps, shown, kinds: types } = input;
  const filters = board
    ? { ...input.filters, type: boardType(input.filters.type, types) }
    : input.filters;
  const typed = filters.words.trim();
  const { type, status, who, epic } = filters;
  const fits = (row: IssueRow) =>
    (steps || !row.under) &&
    ofType(row, type) &&
    !row.gone &&
    (board ? !row.away : ofStatus(row, status, input)) &&
    ofWho(row, who) &&
    ofEpic(row, epic);
  if (parseKey(typed)) {
    const to = knownKeys(projects)(typed);
    const p = projects.find(({ id }) => id === to?.project);
    const row = p && to && issueRows(p).get(to.item);
    if (row) {
      const here = !choice.size || choice.has(row.project.id);
      if (row.id === shown || (here && fits(row)))
        return { rows: [row], left: { others: 0, none: 0 } };
      if (board && here && drawnAsIdea(row.item)) return { rows: [], left: { others: 0, none: 0 } };
      const text = whyAway(row, { ...input, filters }, board) ?? `${row.key} isn't shown here.`;
      return { rows: [], left: { others: 0, none: 0 }, asked: { text, row } };
    }
  }
  const look = typed ? finder(projects, typed) : undefined;
  const found: IssueRow[] = [];
  const hides: IssueRow[] = [];
  for (const p of projects)
    for (const row of issueRows(p).values()) {
      if (board && drawnAsIdea(row.item)) continue;
      const there = fits(row) || row.id === shown;
      if (!there && (!look || (choice.size && !choice.has(p.id)))) continue;
      const at = look ? look.find(row) : "name";
      if (!at) continue;
      if (!there) hides.push(row);
      else found.push(at === "text" ? { ...row, inText: true } : row);
    }
  const { rows, left } = chosenOnly(found, choice, (row) => row.project.id);
  const none = parseKey(typed) && !rows.length && !left.others;
  const other = (fit: (row: IssueRow) => boolean) => hides.some((row) => !fit(row));
  // What has no card at all shows in the list, with what is done.
  const kinds = other((row) => ofType(row, type));
  const list = board && (kinds || other((row) => !row.away));
  return {
    rows,
    left,
    ...(none ? { asked: { text: `There's no issue ${typed.toUpperCase()}.` } } : {}),
    ...(look && hides.length
      ? {
          hidden: {
            text: hiddenWords(hides.length, rows.length > 0, look.what),
            one: hides.length === 1,
            show: {
              list,
              steps: steps || other((row) => !row.under),
              filters: {
                type: kinds ? "all" : type,
                status:
                  list || (!board && other((row) => ofStatus(row, status, input))) ? "any" : status,
                who: other((row) => ofWho(row, who)) ? "anyone" : who,
                epic: other((row) => ofEpic(row, epic)) ? "any" : epic,
                words: filters.words,
              },
            },
          },
        }
      : {}),
  };
}
/** "2 more have these words, but the filters leave them out." */
function hiddenWords(n: number, more: boolean, what: string) {
  const one = n === 1;
  const counted = more ? "more" : one ? "issue" : "issues";
  return `${n} ${counted} ${one ? "has" : "have"} ${what}, but the filters hide ${one ? "it" : "them"}.`;
}
/**
 * How many issues of a project aren't done yet, agents' own left out: what the list shows of it
 * while nothing narrows that down, so that a link which says how many opens these.
 */
export const openCount = perProject(
  (p) =>
    letThrough({
      ...{ projects: [p], choice: new Set<string>(), filters: noFilters, steps: false },
      ...{ stages: [], priorities: [], today: "" },
    }).rows.length,
);

/** Whether the owner has narrowed anything down. The board has no filter for the status. */
export const isFiltered = (
  { type, status, who, epic, words }: Filters,
  board: boolean,
  kinds?: readonly Definition[],
) =>
  (board ? boardType(type, kinds) : type) !== noFilters.type ||
  (!board && status !== noFilters.status) ||
  who !== noFilters.who ||
  epic !== noFilters.epic ||
  !!words.trim();

export type Listed = IssueRow & {
  /** It is there only because an agent's own issue under it is. */
  context?: true;
  /** Its issue is no longer in Hub, so there is nothing to open. */
  gone?: true;
  /** Where it belongs by now, while it still stands where it was. */
  moved?: string;
};
export const goneWords = "This issue is no longer in Hub";
export type IssueList = Omit<Let, "rows"> & {
  rows: Listed[];
  /** How many fit, and how many of those are agents' own. */
  count: number;
  steps: number;
};
function compare({ stages, priorities, lanes = [] }: IssuesInput, { by, down }: Sort) {
  const rank = rankBy(priorities);
  const place = new Map(stages.map(({ id }, i) => [id, i]));
  const when = [...lanesHere, ...lanes.map(({ id }) => id)];
  const stage = (row: IssueRow) => {
    if (row.away) return stages.length;
    const at = row.sign === "epic" ? whenOf(row.item, lanes) : doneHere;
    // Epics come before the issues, by when they come.
    if (at !== doneHere) return when.indexOf(at) - when.length;
    return place.get(stageOf(row, stages)) ?? stages.length;
  };
  const at = (a: IssueRow, b: IssueRow) =>
    a.project.title.localeCompare(b.project.title) || a.number - b.number;
  const ways: Record<SortBy, (a: IssueRow, b: IssueRow) => number> = {
    key: at,
    title: (a, b) => a.item.title.localeCompare(b.item.title),
    status: (a, b) => stage(a) - stage(b),
    priority: (a, b) => rank(a.priority) - rank(b.priority),
    who: (a, b) => {
      // Whoever has it comes before nobody, whichever way it is sorted.
      if (!a.who || !b.who) return (Number(!a.who) - Number(!b.who)) * (down ? -1 : 1);
      return whoWords(a.who).localeCompare(whoWords(b.who));
    },
    changed: (a, b) => (a.changed < b.changed ? -1 : a.changed > b.changed ? 1 : 0),
  };
  const way = ways[by];
  const newest = ways.changed;
  return (a: IssueRow, b: IssueRow) => way(a, b) * (down ? -1 : 1) || newest(b, a) || at(a, b);
}
/** The list: the owner's issues, each with the agents' own ones that belong to it below. */
export function issueList(input: IssuesInput, sort: Sort): IssueList {
  const { rows, ...rest } = letThrough(input);
  const order = compare(input, sort);
  const heads = new Map<string, Listed>();
  const below = new Map<string, IssueRow[]>();
  for (const row of rows) if (!row.under) heads.set(row.id, row);
  for (const row of rows) {
    if (!row.under) continue;
    const at = pictureId(row.project, row.under);
    const had = below.get(at);
    if (had) had.push(row);
    else below.set(at, [row]);
    const above = issueRows(row.project).get(row.under);
    if (above && !heads.has(at)) heads.set(at, { ...above, context: true });
  }
  const steps = rows.filter((row) => row.under).length;
  return {
    ...rest,
    rows: [...heads.values()]
      .sort(order)
      .flatMap((head) => [head, ...(below.get(head.id)?.sort(order) ?? [])]),
    count: rows.length,
    steps,
  };
}

/** What a type is called in the filter: "Tasks", and one of the owner's own by the name they gave. */
export const typeOption = (kind: Definition) => (ownName(kind) ? kind.name : `${kind.name}s`);
/** "12 issues", "1 bug", "5 issues, 2 of them agent subtasks". */
export function countWords(
  count: number,
  steps: number,
  type: string,
  kinds: readonly Definition[],
) {
  const kind = kinds.find(({ id }) => id === type);
  const named = kind && !ownName(kind) ? kind.name.toLowerCase() : "issue";
  const called = type === "bug" || type === "idea" ? type : named;
  const all = `${count} ${called}${count === 1 ? "" : "s"}`;
  if (!steps) return all;
  if (steps === count)
    return `${all}, ${count === 1 ? "an agent subtask" : "all of them agent subtasks"}`;
  return `${all}, ${steps} of them ${steps === 1 ? "an agent subtask" : "agent subtasks"}`;
}

/**
 * What an issue waits for or was sent back for, in a few words, or that nobody goes on with it.
 * `wait` is for the owner to act on, `ready` stands out because only someone to do it is missing, and
 * `stuck` is work that has stopped, as the red of its own page (PH-118).
 */
export function noteOf(
  row: IssueRow,
  at: WaitsNow,
): { text: string; wait?: true; ready?: true; stuck?: true } | undefined {
  const { item, project, open, under, away } = row;
  if (!open || away) return undefined;
  if (awaitingDecision(item)) return { text: "Waiting for your answer", wait: true };
  if (onHold(item)) return { text: "On hold" };
  const asks = asking(project, item)?.is;
  if (asks === "plan") return { text: "Waiting for you to read a plan", wait: true };
  if (asks === "question") return { text: "Waiting for your answer", wait: true };
  if (waiting(item) && !under) return { text: "Waiting for you", wait: true };
  if (inAgentReview(item)) return reviewNote(project, item, at);
  const waits = waitNote(project, item, at);
  if (waits) return waits;
  const quiet = quietWords(project, item, at.standard.now);
  if (quiet) return { text: quiet, stuck: true };
  const blocked = waitsForText(blockersOf(row).map((id) => facts(project).keys.get(id) ?? id));
  if (blocked) return { text: blocked };
  if (facts(project).returned.has(item.id)) return { text: returnedWords };
  return !row.onStep && putBack(project, item) ? { text: idleWords(item) } : undefined;
}
/** "Blocked by PS-3 and PS-4", and of more than that the first. */
export function waitsForText(names: readonly string[]) {
  const [first, ...more] = names;
  if (!first) return undefined;
  return `Blocked by ${listed(more.length > 1 ? [first, `${more.length} more`] : [...names])}`;
}
export const overdue = isOverdue;

/** What the list can't have, since it is in no project: ideas the owner keeps. */
export const looseWords = (n: number) =>
  n === 1 ? "1 idea has no project yet." : `${n} ideas have no project yet.`;

/** Nothing shows: why, and what to do. */
export function noneWords(projects: number, any: boolean) {
  if (!projects) return "Add a project first. Its issues will show up here.";
  return any
    ? "No issues match these filters."
    : "No issues yet. Use New issue at the top to add the first one.";
}
/** Whether there is any issue at all that isn't an agent's own. */
export const anyIssue = (projects: readonly Project[]) =>
  projects.some((p) => [...issueRows(p).values()].some((row) => !row.under));

/** The newest state of each project, by its ID. */
export const newestOf = (projects: readonly Project[]) => new Map(projects.map((p) => [p.id, p]));
/** A row as it is now, wherever it stands. `fresh` has those that fit the filters. */
export function asNow(
  row: Listed,
  newest: ReadonlyMap<string, Project>,
  fresh?: ReadonlyMap<string, Listed>,
): Listed {
  const fits = fresh?.get(row.id);
  if (fits) return fits;
  const p = newest.get(row.project.id);
  const now = p && issueRows(p).get(row.item.id);
  if (!now) return { ...row, gone: true };
  return row.context ? { ...now, context: true } : now;
}
/**
 * The list as the owner left it, with what is in each row as it is now. What they do themselves
 * shows at once, and still nothing jumps: a row they changed keeps its place although it would sort
 * elsewhere, or no longer fits. An issue they have just made comes where it belongs. `more` says
 * that something else would show if it was sorted anew.
 */
export function settled(
  had: readonly Listed[],
  now: readonly Listed[],
  projects: readonly Project[],
): { rows: Listed[]; more: boolean } {
  const fresh = new Map(now.map((row) => [row.id, row]));
  const newest = newestOf(projects);
  const rows = had.map((row) => asNow(row, newest, fresh));
  const known = new Set(had.map(({ id }) => id));
  let more = false;
  now.forEach((row, at) => {
    if (known.has(row.id)) return;
    const made = facts(row.project).created.get(row.item.id);
    if (made?.agent) {
      more = true;
      return;
    }
    const before = now[at - 1];
    const place = before ? rows.findIndex(({ id }) => id === before.id) + 1 : 0;
    rows.splice(place, 0, row);
    known.add(row.id);
  });
  return { rows, more };
}
