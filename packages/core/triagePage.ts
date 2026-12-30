import type { Project } from "../contracts";
import { evaluationLimits } from "../contracts/evaluation";
import type { PictureProblem } from "../contracts/pictures";
import type { Image } from "../contracts/requests";
import type { Item } from "../contracts/work";
import { alike } from "./alike";
import { addWords, wontDo } from "./answerNames";
import { landed } from "./blockers";
import { forNextUp } from "./focus";
import { elsewhereWords, picturesOn, pictureWords } from "./images";
import type { InboxRow } from "./inboxPage";
import { itemKeys } from "./keys";
import { heldByEpic } from "./later";
import type { Standard } from "./levels";
import { hubNames, type Names } from "./names";
import { agentName, listed, quoted } from "./requests";
import { type RequirementView, requirementKey, requirements } from "./requirements";
import { facts } from "./rollup";
import type { Sends } from "./sends";
import { agentTasks, perProject, takenIn, waitsInTriage } from "./tiers";
import {
  type Advice,
  byAgent,
  hubKept,
  mergedInto,
  originOf,
  sameAgent,
  type There,
  trailOf,
  waitsAbove,
  withOwner,
} from "./trail";
import {
  adviceOn,
  answered,
  backAsIdea,
  decidedByAgents,
  decides,
  ownerTriage,
  reportedByWords,
  stranded,
  type TriageCall,
  triageWords,
  type WaitsFor,
} from "./triage";
import { awayWhy, eventOf, plannedWords, putAway } from "./undo";
import { asBefore, type HowMany } from "./undoNews";
import { workspace } from "./work";

/*
 * What the owner's screens show of triage and how they say it (H37, B64): the rows and their
 * order, who reported something, what an agent advises, what an answer did, and who decided.
 * Who may decide what is in triage.ts, and is asked there and never worked out here.
 */

const day = 86_400_000;
/** More entries than this from one project are one row in the Inbox, which opens them all. */
const entriesShown = 3;
/** How much of a title stands in for a key, for something that has none. */
export const titleShown = 60;
/** The longest title an item takes, where all of it is told. */
const titleMost = 160;

/** A report or an idea that waits in triage. */
export type EntryRow = {
  kind: "entry";
  id: string;
  project: Project;
  item: Item;
  key?: string;
  title: string;
  origin: "report" | "idea";
  /** The owner reported it, or it is their own idea. */
  mine: boolean;
  /** The agent it came from, where Hub knows its name. */
  who?: string;
  since: string;
  /** Whom it waits for. The owner can answer any of them. */
  waits: WaitsFor;
  /** The agent that put it to the owner and why, while that is why they have it (B129). */
  passed?: Passed;
};
/** Who passed an entry on to the owner, and the reason that agent gave. */
export type Passed = { by: string; why: string };
/** A requirement an agent proposes, or proposes to change. It is read and answered in the Inbox. */
export type ProposalRow = {
  kind: "proposal";
  id: string;
  project: Project;
  view: RequirementView;
  key?: string;
  title: string;
  who: string;
  since: string;
  why: string;
};
export type TriageRow = EntryRow | ProposalRow;
/** Many entries of one project, as the one thing they are for the owner. */
export type GroupRow = {
  kind: "group";
  id: string;
  project: Project;
  title: string;
  since: string;
  entries: EntryRow[];
};
/** What says whom an entry waits for. `there` is who could sort it, undefined until Hub knows. */
export type Places = {
  standard: Standard;
  there: There | undefined;
};

/** The row an entry or a proposal has, wherever it shows. */
export const triageId = (p: Pick<Project, "id">, id: string) => `triage:${p.id}:${id}`;
/** The entries of a project, whatever their kind or stage, so that none waits where nobody sees it. */
const entries = perProject((p): Omit<EntryRow, "project" | "waits">[] => {
  const keys = itemKeys(p);
  return [...workspace(p).items.values()].filter(waitsInTriage).map((item) => {
    const trail = trailOf(p, item.id);
    const key = keys.get(item.id);
    return {
      kind: "entry",
      id: triageId(p, item.id),
      item,
      ...(key ? { key } : {}),
      title: item.title,
      origin: originOf(item),
      mine: !trail?.by,
      ...(trail?.by?.agent ? { who: trail.by.agent } : {}),
      ...(trail?.passed
        ? { passed: { by: trail.passed.by.agent ?? "An agent", why: trail.passed.why } }
        : {}),
      since: facts(p).created.get(item.id)?.at ?? trail?.at ?? "",
    };
  });
});
/** Proposals first, since agents may wait for one, then what the owner reported. An idea can wait longest. */
const place = (row: TriageRow) =>
  row.kind === "proposal" ? 0 : row.origin === "idea" ? 3 : row.mine ? 1 : 2;
const others = (row: TriageRow) => Number(!waitsForOwner(row));
/**
 * All that waits in triage: first what waits for the owner, then what isn't sorted yet.
 * The oldest first in each kind.
 */
export function triageRows(projects: Project[], { standard, there }: Places): TriageRow[] {
  const rows: TriageRow[] = [];
  for (const project of projects) {
    const { items } = workspace(project);
    for (const view of facts(project).proposals) {
      const { proposal, record } = view;
      if (!proposal) continue;
      rows.push({
        kind: "proposal",
        id: triageId(project, record.id),
        project,
        view,
        ...(project.key || record.ref ? { key: requirementKey(project, view) } : {}),
        title: record.title,
        who: proposal.by,
        since: proposal.at,
        why: proposal.why,
      });
    }
    for (const entry of entries(project)) {
      const waits = decides(project, entry.item, items, standard, there) ?? "owner";
      rows.push({ ...entry, project, waits });
    }
  }
  return rows.sort(
    (a, b) => others(a) - others(b) || place(a) - place(b) || a.since.localeCompare(b.since),
  );
}
export const waitsForOwner = (row: TriageRow) => row.kind === "proposal" || row.waits === "owner";
const isEntry = (row: TriageRow): row is EntryRow => row.kind === "entry";

/** How many of what: "1 bug", "4 ideas" or "23 bugs and ideas". */
export function entriesWords(rows: readonly EntryRow[]) {
  const n = rows.length;
  const ideas = rows.filter((row) => row.origin === "idea").length;
  const one = n === 1;
  if (ideas === n) return `${n} ${one ? "idea" : "ideas"}`;
  return `${n} ${one ? "bug" : "bugs"}${ideas ? " and ideas" : ""}`;
}
/**
 * The one line for what nobody has put to the owner yet, such as "3 ideas are new" or
 * "2 bugs are waiting for your coordinator, 1 of them for over a day" (B129). `late` is what
 * `waitedLong` gives of them. Undefined when there is none.
 */
export function unsortedWords(rows: readonly TriageRow[], late: readonly EntryRow[] = []) {
  const words = (who: WaitsFor) => {
    const some = rows.filter(isEntry).filter((row) => row.waits === who);
    const ideas = some.filter((row) => row.origin === "idea").length;
    const parts = [
      [ideas, ideas === 1 ? "idea" : "ideas"],
      [some.length - ideas, some.length - ideas === 1 ? "bug" : "bugs"],
    ].flatMap(([n, what]) => (n ? [`${n} ${what}`] : []));
    const long = some.filter((row) => late.some(({ id }) => id === row.id)).length;
    const one = some.length === 1;
    const what = parts.join(" and ");
    if (!what) return [];
    if (who === "nobody") return [`${what} ${one ? "is" : "are"} new`];
    if (long === some.length)
      return [`${what} ${one ? "has" : "have"} been waiting for your coordinator for over a day`];
    const which = long ? `, ${long} of them for over a day` : "";
    return [`${what} ${one ? "is" : "are"} waiting for your coordinator${which}`];
  };
  const told = [...words("coordinator"), ...words("nobody")];
  return told.length ? told.join(", and ") : undefined;
}
/**
 * What waits for the owner, as the Inbox has it: the entries of a project that has more than
 * three are one row, so that whoever reports much doesn't bury the rest. Proposals stay apart.
 */
export function gathered(rows: readonly TriageRow[]): (TriageRow | GroupRow)[] {
  const waiting = rows.filter(waitsForOwner);
  const by = new Map<string, EntryRow[]>();
  for (const row of waiting)
    if (isEntry(row)) by.set(row.project.id, [...(by.get(row.project.id) ?? []), row]);
  const told = new Set<string>();
  return waiting.flatMap((row): (TriageRow | GroupRow)[] => {
    const { project } = row;
    const all = isEntry(row) ? (by.get(project.id) ?? []) : [];
    if (all.length <= entriesShown) return [row];
    if (told.has(project.id)) return [];
    told.add(project.id);
    return [
      {
        kind: "group",
        id: `triage:${project.id}`,
        project,
        title: `${entriesWords(all)} to look at`,
        since: all.map(({ since }) => since).sort()[0] ?? row.since,
        entries: all,
      },
    ];
  });
}

/** What no coordinator has come for in more than a day, the oldest first. The owner can answer it too. */
export function waitedLong(rows: readonly TriageRow[], now: number): EntryRow[] {
  return rows
    .filter(isEntry)
    .filter((row) => {
      // One that was put back waits from then on.
      const at = trailOf(row.project, row.item.id)?.at ?? row.since;
      return row.waits === "coordinator" && now - Date.parse(at) > day;
    })
    .sort((a, b) => a.since.localeCompare(b.since));
}
/** What an item goes by in a sentence: its key, else its title in quotation marks. */
export const nameOf = (p: Project, id: string) => {
  const key = itemKeys(p).get(id);
  const title = workspace(p).items.get(id)?.title;
  return key ?? (title === undefined ? "another issue" : quoted(title, titleShown));
};
/** Who reported it, for the line below its title. `who` is someone's own name, so it is told apart. */
export function fromWords({
  mine,
  origin,
  who = "an agent",
}: Pick<EntryRow, "mine" | "origin" | "who">) {
  if (mine) return origin === "idea" ? "Your idea" : "Reported by you";
  return `${origin === "idea" ? "Idea from" : "Reported by"} ${agentName(who)}`;
}
/** Whose it is, where it is read by itself and not in a list with its kind (B153). */
export const whoseWords = (from: Pick<EntryRow, "mine" | "origin" | "who">) =>
  from.origin === "idea" && !from.mine
    ? `${from.who ? agentName(from.who) : "An agent"}'s idea`
    : fromWords(from);
/**
 * Whom it waits for and why, where the owner may wonder. `by` is the agent that is named in it.
 * Undefined when it is simply theirs. Whether a coordinator comes for it, and what it can decide
 * then, nobody knows, so nothing of that is promised.
 */
export function waitsWords(
  p: Project,
  { item, waits }: Pick<EntryRow, "item" | "waits">,
): { words: string; by?: string } | undefined {
  if (waits === "coordinator")
    return { words: "This is waiting for your coordinator. You can also decide yourself." };
  if (waits === "nobody") return { words: "Nobody has decided on this yet, but you can." };
  const kept = withOwner(p, item);
  if (!kept) return undefined;
  if (kept.why === "back") return { words: "You moved this back to New, so it's up to you now." };
  const by = kept.by.agent ?? "An agent";
  if (kept.why === "asked")
    return { words: `${by} asked you a question about this, so it's up to you now.`, by };
  // The newest advice says that it was left, unless another agent has advised since.
  return adviceOn(p, item, workspace(p).items)?.left
    ? undefined
    : { words: `${by} left this to you.`, by };
}

/** What an agent suggests, as the pane shows it. */
export type Advised = {
  by: string;
  words: string;
  /** What it suggests for an entry it left to the owner, for where that it did so is told already. */
  would?: string;
  note?: string;
  /** The answer it suggests. None when it named none, or when that can no longer be given. */
  call?: TriageCall;
  /** Why it can no longer be done. */
  gone?: string;
};
const doing = (p: Project, item: Item, { outcome, into, under }: Advice, what: string) =>
  ({
    accept: `adding ${what} to ${placeFor(p, item, under)}`,
    merge: `merging ${what}${into ? ` into ${nameOf(p, into.id)}` : ""}`,
    park: `keeping ${what} for later`,
    drop: `not doing ${what}`,
    back: "",
  })[outcome ?? "back"];
/**
 * Where a yes puts something. What is begun or done stays that, so it goes to no backlog, and an
 * epic under Later keeps its issues out of there.
 */
export function goesInto(
  p: Project,
  item: Item,
  { kind, under }: Pick<TriageCall, "kind" | "under">,
  now: number,
): keyof typeof addWords {
  const then = answered(p, item, {
    ...{ outcome: "accept" },
    ...(kind ? { kind } : {}),
    ...(under ? { under } : {}),
  });
  if (then.stage !== "To do") return "plan";
  const items = new Map(workspace(p).items).set(then.id, then);
  return heldByEpic(p, then, items, { now }) ? "epic" : "backlog";
}
/** What the button for an answer says, wherever the answer is given or suggested (B139, B149). */
export const callWords = (p: Project, item: Item, call: TriageCall, now: number) => {
  const { outcome, into } = call;
  return {
    accept: addWords[goesInto(p, item, outcome === "accept" ? call : {}, now)],
    merge: into ? `Merge into ${nameOf(p, into)}` : "Merge",
    park: "Keep for later",
    drop: wontDo,
    back: "Restore",
  }[outcome ?? "back"];
};
/** Where an entry goes once the owner takes it: under an epic, to the backlog or somewhere else in the plan. */
function placeFor(p: Project, item: Item, under: string | undefined) {
  const then = answered(p, item, { outcome: "accept", ...(under ? { under } : {}) });
  if (then.parent) return nameOf(p, then.parent);
  return then.stage === "To do" && inBacklog(p, then) ? "the backlog" : "the plan";
}
/** The newest advice on an entry, in the owner's words. */
export function advised(p: Project, item: Item): Advised | undefined {
  const advice = adviceOn(p, item, workspace(p).items);
  if (!advice) return undefined;
  const { outcome, into, under, note, left, gone } = advice;
  const by = advice.by.agent ?? "An agent";
  const it = doing(p, item, advice, "it");
  const words = !left
    ? `${by} suggests ${doing(p, item, advice, "this")}.`
    : `${by} left this to you${it ? ` and suggests ${it}` : ""}.`;
  // Core says why for whoever asks. Its first sentence is what the owner needs of it.
  const why = gone && `That's no longer possible. ${gone.split(/(?<=\.) /)[0]}`;
  const does = outcome && outcome !== "back" && !why;
  return {
    by,
    words,
    ...(left && it ? { would: `${by} suggests ${it}.` } : {}),
    ...(note ? { note } : {}),
    ...(why ? { gone: why } : {}),
    ...(does
      ? { call: { outcome, ...(into ? { into: into.id } : {}), ...(under ? { under } : {}) } }
      : {}),
  };
}

/**
 * Who put an entry to the owner and why, while newer advice is above that, so that the reason they
 * have it for stays in view. Undefined when the newest advice says it, or when nobody did (B129).
 */
export function passedOn(
  p: Project,
  item: Item,
): Pick<Advised, "by" | "words" | "note"> | undefined {
  const passed = waitsInTriage(item) ? trailOf(p, item.id)?.passed : undefined;
  if (!passed || adviceOn(p, item, workspace(p).items)?.revision === passed.revision)
    return undefined;
  const by = passed.by.agent ?? "An agent";
  return { by, words: `${by} left this to you.`, ...(passed.why ? { note: passed.why } : {}) };
}

/** What looks like an entry, with whether it can be merged into that. */
export type AlikeRow = ReturnType<typeof alike>[number] & { merges: boolean };
/** Whether the owner can merge an entry into some work now, whoever is working on the entry. */
const merges = (
  p: Project,
  item: Item,
  into: string,
  now: Date,
  items: ReadonlyMap<string, Item> = workspace(p).items,
) => !ownerTriage(p, { ...item, lease: null }, { outcome: "merge", into }, items, now);
export const alikeRows = (p: Project, item: Item, now: Date): AlikeRow[] =>
  alike(p, item.id).map((one) => ({ ...one, merges: merges(p, item, one.id, now) }));
/** What such a thing is by now, beside its title. */
export const alikeWords = ({ Done }: Names = hubNames) => ({
  planned: "Planned",
  triage: "New too",
  done: Done,
  parked: "Kept for later",
  dropped: wontDo,
});

/** How many finds the merge box lists. */
const findsShown = 6;
/**
 * What an entry could be merged into, by key or by words of the title: with nothing typed what
 * looks like it, then the newest work.
 */
export function mergeFinds(p: Project, item: Item, query: string, now: Date): Item[] {
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const near = alike(p, item.id, findsShown).map(({ id }) => id);
  const fits = [...items.values()].filter((one) => {
    const text = `${keys.get(one.id) ?? ""} ${one.title}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const exact = (one: Item) => Number(keys.get(one.id)?.toLowerCase() === words.join(" "));
  const nearness = (one: Item) => (near.includes(one.id) ? near.length - near.indexOf(one.id) : 0);
  fits.sort(
    (a, b) =>
      exact(b) - exact(a) ||
      nearness(b) - nearness(a) ||
      Number(waitsInTriage(a)) - Number(waitsInTriage(b)) ||
      b.revision - a.revision,
  );
  // Whether it can be merged there takes far longer to find out than the order, so that is asked
  // only until the list is full.
  const finds: Item[] = [];
  for (const one of fits) {
    if (finds.length === findsShown) break;
    if (merges(p, item, one.id, now, items)) finds.push(one);
  }
  return finds;
}
/** Some work by its key, and how much more there is of the same. */
const several = (p: Project, left: readonly Item[]) => {
  const [first, ...rest] = left.map(({ id }) => nameOf(p, id));
  return `${first}${rest.length ? ` and ${rest.length} more` : ""}`;
};
/** What stands under something and can't go on while that is in triage or put away. */
type Under = {
  /** Planned work, on which no agent works then. */
  planned: Item[];
  /** What is in triage itself. Accepting it is refused there. */
  waiting: Item[];
};
/**
 * The same for an item now, or for planned work once it is put away or back in triage. Of what
 * hangs together only the topmost.
 */
function stuckUnder(p: Project, item: Item): Under {
  const { items } = workspace(p);
  /** Whether nothing between them keeps it from going on, but `item`. `from` is what is asked about. */
  const reaches = ({ parent }: Item, from: Item | undefined) => {
    const held = from && waitsAbove(p, from, items);
    if (held) return held.id === item.id;
    const seen = new Set<string>();
    let at = parent;
    while (at && at !== item.id && !seen.has(at)) {
      seen.add(at);
      at = items.get(at)?.parent ?? null;
    }
    return at === item.id;
  };
  const top = (under: Item[]) => {
    const ids = new Set(under.map(({ id }) => id));
    return under.filter(({ parent }) => !parent || !ids.has(parent));
  };
  const below = [...items.values()].filter(({ parent }) => parent);
  return {
    planned: top(below.filter((i) => takenIn(i) && i.stage !== "Done" && reaches(i, i))),
    // It is out of the plan by itself, so what counts for it begins above it.
    waiting: top(below.filter((i) => waitsInTriage(i) && reaches(i, items.get(i.parent ?? "")))),
  };
}
/** What all that needs to go on: `way` is what the owner does with what it is under. */
function underWords(
  p: Project,
  { planned, waiting }: Under,
  name: string,
  way: "accept" | "restore",
): string[] {
  const does = way === "accept" ? `plan ${name}` : `restore ${name}`;
  const words = (under: readonly Item[], cant: string) => {
    if (!under.length) return [];
    const [are, them] = under.length === 1 ? ["is", "it"] : ["are", "them"];
    return `${several(p, under)} ${are} under ${name}. ${cant} ${them} until you ${does} or move ${them} somewhere else.`;
  };
  return [words(planned, "Nobody can work on"), words(waiting, "You can't plan")].flat();
}
/** What the work that waits for an entry needs to go on. */
function waitingWords(p: Project, waiting: readonly Item[], name: string): string[] {
  if (!waiting.length) return [];
  const [wait, them, link] =
    waiting.length === 1 ? ["waits", "it", "that link"] : ["wait", "them", "those links"];
  return [
    `${several(p, waiting)} ${wait} for ${name}. Nobody can work on ${them} until you plan or merge ${name}, or remove ${link}.`,
  ];
}
/** What any answer but Accept would leave stuck, and the way on. The owner is told, and can go on. */
export const stuckWords = (p: Project, item: Item): string[] => [
  ...waitingWords(p, stranded(item, workspace(p).items), "this"),
  ...underWords(p, stuckUnder(p, item), "this", "accept"),
];
/**
 * What putting an entry back in triage would leave stuck, told before the owner does. What was
 * parked or dropped holds nothing up that it doesn't already.
 */
export function backLeaves(p: Project, item: Item) {
  const { items } = workspace(p);
  const planned = takenIn(item);
  if (!planned && item.into?.type !== "item") return undefined;
  const back = answered(p, item, { outcome: "back" });
  // Work that waited for what this was merged into waits for this again.
  const waiting = stranded(back, new Map(items).set(item.id, back));
  const under = planned ? stuckUnder(p, item) : { planned: [], waiting: [] };
  const what = backAsIdea(p, item)
    ? "If you make this an idea again"
    : planned
      ? "If you move this to New"
      : "If you restore this";
  const below = (some: readonly Item[], cant: string) => {
    if (!some.length) return [];
    const [is, them] = some.length === 1 ? ["is", nameOf(p, some[0]?.id ?? "")] : ["are", "them"];
    return `${what}, ${cant} ${several(p, some)}, which ${is} under it, until you plan this again or move ${them} somewhere else.`;
  };
  const [wait, link] = waiting.length === 1 ? ["waits", "that link"] : ["wait", "those links"];
  const told = [
    waiting.length
      ? `${what}, nobody can work on ${several(p, waiting)}, which ${wait} for it, until you plan or merge this again, or remove ${link}.`
      : [],
    below(under.planned, "nobody can work on"),
    below(under.waiting, "you can't plan"),
  ].flat();
  return told.length ? told.join(" ") : undefined;
}
/** What is stuck under planned work that the owner put away. */
export const putAwayHolds = (p: Project, item: Item): string[] =>
  underWords(p, stuckUnder(p, item), "this", "restore");
/** Why planned work can't go on, when something it waits for is in triage or was put away, and the way on. */
/** Why nobody can work on something, and what the owner does about it, a sentence each. */
export type Stopped = { on: string; why: string; until: string };
const stoppedWords = ({ why, until }: Omit<Stopped, "on">) => `${why} ${until}`;
/** The links to work that isn't in the plan, which nobody will ever finish as things stand. */
export function linksStop(p: Project, item: Item): Stopped[] {
  if (!takenIn(item) || item.stage === "Done") return [];
  const { items } = workspace(p);
  const on = new Set(item.dependencies.map((id) => landed(id, items)));
  return [...on].flatMap((id) => {
    const at = items.get(id);
    if (!at || at.stage === "Done" || takenIn(at)) return [];
    const name = nameOf(p, id);
    const [is, way] = waitsInTriage(at)
      ? ["isn't planned yet", `plan ${name} or `]
      : at.suggestion === "parked"
        ? ["is kept for later", `plan ${name} or `]
        : at.into
          ? ["is a requirement now", ""]
          : ["won't be done", `restore ${name} or `];
    return {
      on: id,
      why: `This is blocked by ${name}, which ${is}.`,
      until: `Nobody can work on this until you ${way}remove that link.`,
    };
  });
}
export const waitsForWords = (p: Project, item: Item) => linksStop(p, item).map(stoppedWords);
/**
 * Why no agent works on planned work, when something above it is in triage or was put away, and
 * the way on. It stays in the backlog, so nothing else says it.
 */
/** What it is under isn't in the plan, so no agent takes it up. */
export function placeStops(
  p: Project,
  item: Item,
  it: "this" | "it" = "this",
): Stopped | undefined {
  if (!takenIn(item) || item.stage !== "To do") return undefined;
  const at = waitsAbove(p, item, workspace(p).items);
  if (!at) return undefined;
  const name = nameOf(p, at.id);
  const [is, way] = waitsInTriage(at)
    ? ["isn't planned yet", `plan ${name}`]
    : at.suggestion === "parked"
      ? ["is kept for later", `plan ${name}`]
      : ["won't be done", `restore ${name}`];
  return {
    on: at.id,
    why: `${name}, which ${it} is under, ${is}.`,
    until: `No agent can work on ${it} until you ${way} or move ${it} somewhere else.`,
  };
}
export function heldWords(p: Project, item: Item, it: "this" | "it" = "this") {
  const stopped = placeStops(p, item, it);
  return stopped && stoppedWords(stopped);
}
/** The same for all the owner ticked, in one sentence for each project. */
export function stuckByMany(rows: readonly EntryRow[]): string[] {
  const projects = new Map(rows.map(({ project }) => [project.id, project]));
  return [...projects.values()].flatMap((p) => {
    const mine = rows.filter(({ project }) => project.id === p.id);
    const under = mine.map(({ item }) => stuckUnder(p, item));
    const left = new Set([
      ...mine.flatMap(({ item }) => stranded(item, workspace(p).items)),
      ...under.flatMap(({ planned }) => planned),
    ]);
    // What is ticked as well has its answer with the rest.
    const ticked = new Set(mine.map(({ item }) => item.id));
    const waiting = new Set(
      under.flatMap((one) => one.waiting).filter(({ id }) => !ticked.has(id)),
    );
    const words = (
      some: ReadonlySet<Item>,
      [one, more]: readonly [string, string],
      cant: string,
    ) =>
      some.size
        ? `${several(p, [...some])} ${some.size === 1 ? one : more} something you selected, so ${cant} ${some.size === 1 ? "it" : "them"} until you plan that.`
        : [];
    return [
      words(left, ["needs", "need"], "nobody can work on"),
      words(waiting, ["is under", "are under"], "you can't plan"),
    ].flat();
  });
}

/**
 * What of the owner's own was merged into something: a bug they reported, or an idea of theirs.
 * Whoever parks or drops that puts it away as well.
 */
const ownIn = (p: Project, item: Item) =>
  mergedInto(item.id, workspace(p).items).filter(({ id }) => !trailOf(p, id)?.by);
/** The same in words, after "Also covers": "SY-1 and 2 more, which you reported". Undefined for none. */
function ownParts(p: Project, own: readonly Item[]) {
  const ideas = own.filter((one) => originOf(one) === "idea");
  const bugs = own.filter((one) => !ideas.includes(one));
  const parts = [
    ...(bugs.length ? [`${several(p, bugs)}, which you reported`] : []),
    ...(ideas.length
      ? [`${several(p, ideas)}, which ${ideas.length === 1 ? "was your idea" : "were your ideas"}`]
      : []),
  ];
  return parts.length ? parts.join(", and ") : undefined;
}
/**
 * That something of the owner's is in an entry, wherever that can be parked or dropped, so that
 * their own bug never goes unseen with an agent's report. Undefined when nothing is.
 */
export function ownWords(p: Project, item: Item) {
  const own = ownParts(p, ownIn(p, item));
  return own && `Also covers ${own}.`;
}
/** The same for all the owner ticked, in one sentence for each project. */
export function ownByMany(
  rows: readonly EntryRow[],
  who = "What you selected also covers",
): string[] {
  const projects = new Map(rows.map(({ project }) => [project.id, project]));
  return [...projects.values()].flatMap((p) => {
    const mine = rows.filter(({ project }) => project.id === p.id);
    const own = ownParts(
      p,
      mine.flatMap(({ item }) => ownIn(p, item)),
    );
    return own ? `${who} ${own}.` : [];
  });
}

/** Something that was merged into some work, told where that work is read or checked. */
export type AlsoRow = {
  item: Item;
  words: string;
  /** What of the words isn't Hub's: the title in its quotation marks, then who reported it. */
  names: string[];
  mine: boolean;
};
/**
 * Everything that was merged into some work, the owner's own first, so that nobody passes that
 * work without knowing what else it is to settle (B64). The work itself doesn't say it. With
 * several pieces each line says which it is in, but for `self`, which the page is about.
 */
export function alsoReported(p: Project, on: readonly string[], self?: string): AlsoRow[] {
  const { items } = workspace(p);
  const keys = itemKeys(p);
  const rows = [...new Set(on)].flatMap((id) =>
    mergedInto(id, items).map((item) => {
      const by = trailOf(p, item.id)?.by;
      const who = by && (by.agent ?? "an agent");
      const key = keys.get(item.id);
      // In quotation marks, or a title could go on as if Hub said it.
      const title = quoted(item.title, titleMost);
      const idea = who ? `${who} suggested` : "was your idea";
      const which = originOf(item) === "idea" ? idea : `${who ?? "you"} reported`;
      const what = on.length > 1 && id !== self ? nameOf(p, id) : "This";
      return {
        item,
        words: `${what} also covers ${key ? `${key}, ` : ""}${title}, which ${which}.`,
        names: [title, ...(who ? [who] : [])],
        mine: !by,
      };
    }),
  );
  return rows.sort((a, b) => Number(b.mine) - Number(a.mine));
}
/** How many of those stand open: all of the owner's, and others while there are no more than three. */
export const alsoOpen = (rows: readonly AlsoRow[]) =>
  Math.max(rows.filter(({ mine }) => mine).length, 3);

/** The pictures the owner added to a bug, and what is said of them. */
export type BugPictures = {
  images: readonly Image[];
  /** When Hub deletes them. */
  goes: string;
  /** Why one can't show. Nobody can send it again. */
  words: (problem: PictureProblem | "broken", computer?: string) => { text: string; retry?: true };
};
/** Those of an item, or undefined when it has none. */
export function bugPictures(p: Project, id: string): BugPictures | undefined {
  const { items } = workspace(p);
  const on = items.has(id) ? picturesOn(p, id) : undefined;
  if (!on?.images.length) return undefined;
  const last = items.get(landed(id, items));
  const over = last?.suggestion === "dismissed" || last?.stage === "Done";
  const when = `${evaluationLimits.keepDays} days after the bug is closed`;
  return {
    images: on.images,
    goes: `Hub deletes these ${when}, unless you keep them.`,
    words(problem, computer) {
      if (problem === "gone")
        return { text: `This picture is gone.${over ? ` Hub deletes them ${when}.` : ""}` };
      if (problem === "elsewhere")
        return { text: elsewhereWords(computer, over ? when : undefined) };
      return pictureWords(problem, true);
    },
  };
}

/**
 * What of an entry the owner answers: its text, what is in it and that it waits. An answer goes
 * only for that. `advice` is for the answer an agent suggests and for a tick, which go by what
 * that agent said as well.
 */
export function readOfEntry(p: Project, id: string, advice = false) {
  const { items } = workspace(p);
  const item = items.get(id);
  if (!item) return "";
  const parts = mergedInto(id, items).map((one) => [one.id, one.title, one.description]);
  const said = advice ? adviceOn(p, item, items)?.revision : undefined;
  return JSON.stringify([item.title, item.description, item.suggestion, parts, said]);
}
/** How far Hub is with the entries that are answered together. */
export type Running = { done: number; of: number };
/** Why the owner answers an entry as they do, and what they had read of it as they typed that. */
export type Note = { text: string; read: string };
/**
 * What the owner has typed and ticked in triage and not sent, by row, and what is being saved. It
 * outlives a look at another page, and answers to many that go on meanwhile. `line` says what
 * the last answer did. In the window's memory only.
 */
export class TriageDrafts<Line = unknown> {
  readonly notes = new Map<string, Note>();
  /** The rows the owner answered, and hasn't put back, since they last left the page. */
  readonly settled = new Set<string>();
  /** What was open in the Inbox, as the owner had it, for when it has ended as they return (B211). */
  last?: { id: string; row: InboxRow };
  private now: { ticks: Ticks; under: ReadonlySet<string>; running?: Running; line?: Line } = {
    ticks: new Map(),
    under: new Set(),
  };
  private readonly pages = new Set<() => void>();

  readonly listen = (page: () => void) => {
    this.pages.add(page);
    return () => void this.pages.delete(page);
  };
  /** Whether a page shows it, so that what goes wrong needn't be said elsewhere. */
  get watched() {
    return this.pages.size > 0;
  }
  readonly state = () => this.now;
  /** What the owner typed. A page hears of it once that is no longer for an earlier text. */
  note(row: string, note: Note | undefined) {
    const had = this.notes.get(row);
    if (note) this.notes.set(row, note);
    else this.notes.delete(row);
    if (had && had.read !== note?.read) this.set({ ...this.now });
  }
  tick(rows: readonly EntryRow[], on: boolean) {
    this.set({ ...this.now, ticks: tickRows(this.now.ticks, rows, on) });
  }
  /** Rows with an answer on its way, or not any more. */
  onWay(rows: readonly string[], on: boolean) {
    const under = new Set(this.now.under);
    for (const row of rows) on ? under.add(row) : under.delete(row);
    this.set({ ...this.now, under });
  }
  run(running: Running | undefined) {
    const { running: _was, ...now } = this.now;
    this.set(running ? { ...now, running } : now);
  }
  say(line: Line | undefined) {
    const { line: _was, ...now } = this.now;
    this.set(line === undefined ? now : { ...now, line });
  }
  /** Its answer is saved, so nothing that was typed or ticked for it is left to send. */
  done(row: string) {
    this.notes.delete(row);
    if (!this.now.ticks.has(row)) return;
    const ticks = new Map(this.now.ticks);
    ticks.delete(row);
    this.set({ ...this.now, ticks });
  }
  private set(now: typeof this.now) {
    this.now = now;
    for (const page of this.pages) page();
  }
}
/** Whether the last answer made it the idea it was, as for planned work that was one (B65). */
function ideaAgain(p: Project, { id, suggestion }: Item) {
  const answers = p.history.flatMap(({ work }) =>
    work?.type === "triage" && work.item.id === id && !work.triage?.advice ? [work.triage] : [],
  );
  return suggestion === "parked" && answers.at(-1)?.outcome === "back";
}
/** Whether the owner's own answer like this stands already, as after a reply that got lost. */
function stands(
  p: Project,
  id: string,
  { outcome, into, under, kind, lane, priority }: TriageCall,
) {
  const item = workspace(p).items.get(id);
  if (outcome === "back") return !!item && (waitsInTriage(item) || ideaAgain(p, item));
  const answer = trailOf(p, id)?.answer;
  return (
    !!answer &&
    !byAgent(answer.by) &&
    answer.outcome === outcome &&
    answer.into?.id === into &&
    answer.under === under &&
    (kind === undefined || item?.kind === kind) &&
    (lane === undefined || item?.lane === lane) &&
    (priority === undefined || item?.priority === priority)
  );
}
export const changedWords = "This has changed since you read it, so nothing was saved.";
/** The same where it is in a list and not open. */
export const readAgainWords = "This has changed since you looked. Read it again.";
/** What the owner had read of each entry when they ticked it, by the ID of its row. */
export type Ticks = ReadonlyMap<string, string>;
const readRow = ({ project, item }: EntryRow) => readOfEntry(project, item.id, true);
/** The ticks once these rows are ticked, or not any more. Each is for what the row says now. */
export function tickRows(had: Ticks, rows: readonly EntryRow[], on: boolean): Ticks {
  const next = new Map(had);
  for (const row of rows) on ? next.set(row.id, readRow(row)) : next.delete(row.id);
  return next;
}
/**
 * How a row stands with its tick. One whose text, or an agent's word on it, has changed since
 * counts for nothing until the owner ticks it again: the list shows only its first line.
 */
export function tickOf(ticks: Ticks, row: EntryRow): "on" | "changed" | undefined {
  const read = ticks.get(row.id);
  if (read === undefined) return undefined;
  return read === readRow(row) ? "on" : "changed";
}
/** Whether the owner typed their reason for what the entry said before. */
export const notedBefore = (note: Note | undefined, row: EntryRow) =>
  !!note && note.read !== readRow(row);
/** What saving a requirement that is made from an entry does to that, above its form. */
export function entryBecomes(p: Project, id: string) {
  const item = workspace(p).items.get(id);
  const name = nameOf(p, id);
  return item && (waitsInTriage(item) || item.suggestion === "parked")
    ? `${name} becomes this requirement when you save it.`
    : `This comes from ${name}, which has already been decided. Saving this won't change it.`;
}
/** A link the merged entry had that the other work doesn't have, for the owner to add. */
export type LinkLeft = {
  words: string;
  label: string;
  /** What is said once it is linked. */
  done: string;
  to: string;
  add: string[];
};
export type EntryAnswered =
  | {
      ok: true;
      project: Project;
      text: string;
      /** The end of the text: what can't go on now. */
      stuck?: string;
      link?: LinkLeft;
      /** The answer it was, for taking that back. Not when it stood so already. */
      event?: number;
    }
  /** `changed` when it is no longer what the owner had read. */
  | { ok: false; project: Project; text: string; changed?: true };
/** Sends the owner's answer to an entry, or takes one back, and says what came of it. */
export async function answerEntry(
  sends: Sends,
  project: Project,
  id: string,
  call: TriageCall,
  still: (p: Project) => boolean = () => true,
  /** Other entries that get an answer with it, so that nothing is said of those here. */
  rest: ReadonlySet<string> = new Set(),
): Promise<EntryAnswered> {
  const { items } = workspace(project);
  const item = items.get(id);
  const away = item && call.outcome !== "back" && call.outcome !== "accept" ? item : undefined;
  const waiting = away ? stranded(away, items, call.into) : [];
  const under = away ? stuckUnder(project, away) : { planned: [], waiting: [] };
  // Asked before the answer, while it is still in triage: an agent's report can hold their own bug.
  const own =
    away && call.outcome !== "merge" ? ownParts(project, ownIn(project, away)) : undefined;
  // Asked again each time it is about to go out, so what the owner hasn't read is never answered.
  let moved = false;
  const sent = await sends.send((p) => {
    const stood = stands(p, id, call);
    moved = !stood && !still(p);
    return stood || moved ? undefined : { action: { type: "triage", id, ...call } };
  }, still);
  const { project: now } = sent;
  if (sent.ok && !moved) {
    const link = call.outcome === "merge" ? linkLeft(now, id) : undefined;
    const name = nameOf(now, id);
    const there = call.outcome === "back" ? workspace(now).items.get(id) : undefined;
    const stuck =
      there && !takenIn(there)
        ? [
            ...waitingWords(now, stranded(there, workspace(now).items), name),
            ...underWords(now, stuckUnder(now, there), name, "accept"),
          ].join(" ")
        : stuckAfter(now, name, { waiting, under, into: call.into, rest });
    const also = own && `It also covers ${own}.`;
    const text = [answeredText(now, id, call), also, stuck].filter(Boolean).join(" ");
    const event = eventOf(now, sent.part);
    return {
      ok: true,
      project: now,
      text,
      ...(stuck ? { stuck } : {}),
      ...(link ? { link } : {}),
      ...(event === undefined ? {} : { event }),
    };
  }
  const there = workspace(now).items.get(id);
  if (sent.ok || !there || !still(now))
    return { ok: false, project: now, text: changedWords, changed: true };
  const why = ownerTriage(now, there, call, workspace(now).items, new Date())?.why;
  return { ok: false, project: now, text: why ?? sent.text };
}
/** What is said when what the owner takes back is no longer the last answer. */
const newerWords = (name: string) =>
  `There's a newer decision on ${name}, so Hub didn't undo this one.`;
/**
 * Takes back one answer to an entry, the owner's or an agent's. `answer` says which: when
 * someone has answered it another way since, that stands.
 */
export async function backEntry(
  sends: Sends,
  project: Project,
  id: string,
  answer: number | undefined,
): Promise<EntryAnswered> {
  const last = (p: Project) => trailOf(p, id)?.answer?.revision === answer;
  const sent = await answerEntry(sends, project, id, { outcome: "back" }, last);
  if (sent.ok || !sent.changed) return sent;
  return { ...sent, text: newerWords(nameOf(sent.project, id)) };
}
/**
 * What is said once several things went back together: "Undone. Both are back in To do." `back` is
 * how each of them stands now, and `left` why others don't.
 */
export function undoneWords(back: readonly HowMany[], of: number, left: readonly string[]) {
  const [first, ...rest] = back;
  const same = first && rest.every(({ many }) => many === first.many) ? first : asBefore;
  const words = first
    ? [`Undone. ${ofAll(back.length, of)} ${rest.length ? same.many : same.one}.`]
    : [`${of === 2 ? "Neither of them" : "None of them"} could be undone.`];
  return [...words, ...some(left, "couldn't be undone.")].join(" ");
}
/** The start of a sentence about several: "Both", "All 3" or "2 of 3". */
export const ofAll = (n: number, of: number) =>
  n < of ? `${n} of ${of}` : n === 2 ? "Both" : `All ${n}`;
/** How the owner still gets to what was dropped, and to what is kept for later. */
export const droppedAt = "You can still find it in Issues by its number.";
export const keptAt = "You'll find it under Ideas on the board.";
/** What became of one that won't be done. */
export const droppedWords = (name: string) => `You decided not to do ${name}. ${droppedAt}`;
/** Whether the backlog shows some work, as it is or as an answer would leave it. */
export const inBacklog = (p: Project, item: Item, now = Date.now()) =>
  forNextUp(p, item) &&
  !agentTasks(p).has(item.id) &&
  !waitsAbove(p, item, workspace(p).items) &&
  !heldByEpic(p, item, workspace(p).items, { now });
/** What an answer did, and where the entry is now. */
function answeredText(p: Project, id: string, { outcome, into, under, kind }: TriageCall) {
  const name = nameOf(p, id);
  const item = workspace(p).items.get(id);
  if (outcome === "back")
    return item?.suggestion === "parked"
      ? `You restored ${name}. It's an idea again. ${keptAt}`
      : `You moved ${name} back to New. It's waiting for you again.`;
  if (outcome === "merge" && into) return `You merged ${name} into ${nameOf(p, into)}.`;
  if (outcome === "park") return `You kept ${name} for later. ${keptAt}`;
  if (outcome === "drop") return droppedWords(name);
  if (kind === "Epic")
    return `You made ${name} an epic${under ? ` under ${nameOf(p, under)}` : ""}.`;
  if (under) return `You added ${name} to ${nameOf(p, under)}.`;
  if (item?.parent) return `You planned ${name} under ${nameOf(p, item.parent)}.`;
  return item && inBacklog(p, item) ? `You added ${name} to the backlog.` : `You planned ${name}.`;
}
function stuckAfter(
  p: Project,
  name: string,
  {
    waiting,
    under,
    into,
    rest,
  }: {
    waiting: readonly Item[];
    under: Under;
    into: string | undefined;
    rest: ReadonlySet<string>;
  },
) {
  const first = waiting.find(takenIn) ?? waiting[0];
  const told: string[] = [];
  if (first && into !== undefined) {
    const [one, other] = [nameOf(p, first.id), nameOf(p, into)];
    // An entry holds nothing up yet, so it isn't said as if it did.
    told.push(
      takenIn(first)
        ? `${one} and ${other} now block each other.`
        : `Once ${one} is planned, it and ${other} will block each other.`,
    );
  } else if (first)
    told.push(
      `${several(p, waiting)} ${waiting.length === 1 ? "is" : "are"} blocked by ${name} and can't continue now.`,
    );
  const { planned } = under;
  if (planned.length) {
    const [are, them] = planned.length === 1 ? ["is", "it"] : ["are", "them"];
    told.push(
      `${several(p, planned)} ${are} still under ${name}. Move ${them} somewhere else so that agents can work on ${them}.`,
    );
  }
  const left = under.waiting.filter(({ id }) => !rest.has(id));
  if (left.length) {
    const [are, them] = left.length === 1 ? ["is", "it"] : ["are", "them"];
    told.push(
      `${several(p, left)} ${are} still under ${name}. Move ${them} somewhere else before you plan ${them}.`,
    );
  }
  return told.join(" ");
}
function linkLeft(p: Project, id: string): LinkLeft | undefined {
  const { items } = workspace(p);
  const item = items.get(id);
  const to = items.get(landed(id, items));
  if (!item?.cites || !to || to.id === id) return undefined;
  const views = item.cites.flatMap((one) => {
    const view = requirements(p).get(one);
    return view && view.record.state !== "dropped" && !to.cites?.includes(one) ? [view] : [];
  });
  if (!views.length) return undefined;
  const names = listed(views.map((view) => requirementKey(p, view)));
  const it = views.length === 1 ? "it" : "them";
  return {
    words: `${nameOf(p, id)} was linked to ${names}, but ${nameOf(p, to.id)} isn't linked to ${it}.`,
    label: `Link ${nameOf(p, to.id)}`,
    done: `You merged ${nameOf(p, id)} into ${nameOf(p, to.id)}, which is now linked to ${names}.`,
    to: to.id,
    add: views.map((view) => view.record.id),
  };
}

/** Who decided on something that was in triage and what, while that stands. */
export type DecidedWords = {
  /** The agent that decided. None when it was the owner. */
  by?: string;
  words: string;
  /** What became of it alone, without the full stop, for a sentence that goes on. */
  said: string;
  note?: string;
  at: string;
  /** Whether it is still out of the plan because of it. */
  outcome: "accept" | "merge" | "park" | "drop";
};
export function decidedWords(p: Project, id: string): DecidedWords | undefined {
  const { items } = workspace(p);
  const { answer, from } = trailOf(p, id) ?? {};
  if (!answer) return undefined;
  const { outcome, into, under, note, at, doneBy } = answer;
  const plain = (said: string) => ({ said, words: `${said}.`, at, outcome });
  if (putAway(p).has(id)) return plain(awayWhy.slice(0, -1));
  const turned = from?.kind !== "Epic" && items.get(id)?.kind === "Epic" ? " as an epic" : "";
  if (hubKept(answer)) return plain(triageWords.sorted);
  const by = byAgent(answer.by) ? agentName(answer.by.agent ?? "An agent") : undefined;
  const who = by ?? "You";
  const withdrew =
    outcome === "drop" && decidedByAgents(p, 0).some((d) => d.id === id && d.withdrew);
  const said = () => {
    if (withdrew) return `${who} took this back`;
    if (outcome === "park") return `${who} kept this for later`;
    if (outcome === "drop") return `${who} decided not to do this`;
    if (into?.type === "requirement") {
      const view = requirements(p).get(into.id);
      return `${who} made this ${view ? `requirement ${requirementKey(p, view)}` : "a requirement"}`;
    }
    const own = by || under ? undefined : items.get(id);
    if (outcome === "accept" && own) return `You ${plannedWords("this", own)}`;
    if (outcome === "accept")
      return `${who} added this to ${under ? nameOf(p, under) : "the plan"}${turned}`;
    const at = landed(id, items);
    const on =
      into && at !== into.id && at !== id ? `, which was merged into ${nameOf(p, at)}` : "";
    return `${who} merged this${into ? ` into ${nameOf(p, into.id)}` : ""}${on}`;
  };
  const helper = reportedByWords(doneBy, who);
  return {
    ...(by ? { by } : {}),
    said: said(),
    words: `${said()}.${helper ? ` ${helper}` : ""}`,
    ...(note ? { note } : {}),
    at,
    outcome,
  };
}
/** Why the owner can't put something back in triage now, or undefined when they can. */
const backWhy = (p: Project, item: Item, now: Date) =>
  ownerTriage(p, item, { outcome: "back" }, workspace(p).items, now)?.why;
export const canGoBack = (p: Project, item: Item, now: Date) => !backWhy(p, item, now);
/**
 * What the button says that takes an answer back. Some were ideas and not in triage (B65), and what
 * is in the plan isn't gone, so nothing restores it.
 */
export const backWords = (p: Project, item: Item) =>
  backAsIdea(p, item) ? "Restore as idea" : takenIn(item) ? "Move to New" : "Restore";

/** What an agent decided in triage, for the owner to look over. */
export type DecidedRow = {
  id: string;
  project: Project;
  item: Item;
  key?: string;
  title: string;
  /** Who reported it. */
  from: string;
  who?: string;
  said: Omit<DecidedWords, "said">;
  at: string;
  /** How the owner takes it back: into triage, or into the plan when it was put away since. */
  undo?: "back" | "restore";
  /** Which answer that is about, so that a later one stands. */
  answer: number | undefined;
  /** Why it doesn't go back. */
  why?: string;
  /** What putting it back would leave stuck. */
  leaves?: string;
};
/** What agents decided in the last seven days that still stands, the newest first. Told, never counted. */
export function decidedRows(projects: readonly Project[], now: Date): DecidedRow[] {
  const since = now.getTime() - 7 * day;
  const rows = projects.flatMap((project) => {
    const { items } = workspace(project);
    const keys = itemKeys(project);
    return decidedByAgents(project, since).flatMap(({ id, away }): DecidedRow[] => {
      const item = items.get(id);
      const said = decidedWords(project, id);
      if (!item || !said) return [];
      // Accepted once and out of the plan by now: that is what the owner may want to undo,
      // unless they put it away themselves.
      if (away && !byAgent(away.by)) return [];
      const { at } = away ?? said;
      const putAway = away && agentName(away.by.agent ?? "An agent");
      const by = trailOf(project, id)?.by;
      const who = by?.agent;
      const why = away ? undefined : backWhy(project, item, now);
      const leaves = away || why ? undefined : backLeaves(project, item);
      const key = keys.get(id);
      return [
        {
          id: triageId(project, id),
          project,
          item,
          ...(key ? { key } : {}),
          title: item.title,
          from: fromWords({ mine: !by, origin: originOf(item), ...(who ? { who } : {}) }),
          ...(who ? { who } : {}),
          said: away
            ? {
                ...(putAway && away.by.agent ? { by: putAway } : {}),
                words: `${putAway} decided not to do this after it was planned.`,
                at,
                outcome: "accept",
              }
            : said,
          at,
          answer: (away ?? trailOf(project, id)?.answer)?.revision,
          ...(away ? { undo: "restore" } : why ? { why } : { undo: "back" }),
          ...(leaves ? { leaves } : {}),
        },
      ];
    });
  });
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}
/** What an agent did with a report or an idea on the way to the owner, or instead of that. */
export type SortedRow = {
  /** The row it has anywhere else, and one entry has one row here. */
  id: string;
  project: Project;
  item: Item;
  /** The reason the agent gave. */
  why: string;
  /** That a helper of the agent's reported it, which only the agent says. */
  helper?: string;
  at: string;
  /** "Left to you", "Merged into SY-3", "Kept for later" or "Dropped". */
  words: string;
};
/** One such thing, and when, before anybody asks for a time or an agent. */
type Sorting = { time: number; by: string; session: string | undefined; row: SortedRow };
/**
 * All of them in a project, the oldest first. A long history has few, so only they are looked at
 * closely, once for as long as the project stays as it is.
 */
const sortings = perProject((project): readonly Sorting[] => {
  const { items } = workspace(project);
  const rows: Sorting[] = [];
  for (const { work, at, actor, agent: by = "An agent", session } of project.history) {
    if (work?.type !== "triage" || !work.triage || actor !== "Agent") continue;
    const { outcome, into, advice, left } = work.triage;
    const { id } = work.item;
    const item = items.get(id);
    const what = left ? "passed" : advice ? undefined : outcome;
    if (!item || !what || what === "accept" || what === "back") continue;
    const trail = trailOf(project, id);
    const itsOwn = sameAgent(trail?.by, { agent: by, ...(session ? { session } : {}) });
    if (what === "drop" && itsOwn && work.doneBy === undefined) continue;
    const name = into?.type === "item" ? nameOf(project, into.id) : undefined;
    const helper =
      what === "passed" ? undefined : reportedByWords(work.doneBy, by && agentName(by));
    const row: SortedRow = {
      id: triageId(project, id),
      project,
      item,
      why: work.note ?? "",
      ...(helper ? { helper } : {}),
      at,
      words: what === "passed" ? "Left to you" : `${did[what]}${name ? ` into ${name}` : ""}`,
    };
    rows.push({ time: Date.parse(at), by, session, row });
  }
  return rows;
});
/**
 * What agents did with reports and ideas in a time span, the newest first, for the page of a
 * coordinator (B129, W23): each entry once, with the last such thing. `agent` is for one of them,
 * by name, and `session` for one of those that share it. What an agent takes back of its own is no
 * sorting, and nor is an accept, which the plan shows.
 */
export function sortedByAgents(
  projects: readonly Project[],
  {
    from,
    to = Number.POSITIVE_INFINITY,
    agent,
    session: own,
  }: { from: number; to?: number; agent?: string; session?: string | undefined },
): SortedRow[] {
  const rows = projects.flatMap((project) => {
    const last = new Map<string, SortedRow>();
    for (const { time, by, session, row } of sortings(project)) {
      if (time < from || time >= to || (agent !== undefined && by !== agent)) continue;
      if (own !== undefined && session !== own) continue;
      // The project can have been loaded anew since, and is the same.
      last.set(row.item.id, { ...row, project });
    }
    return [...last.values()];
  });
  return rows.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}
/**
 * Puts work back in the plan that was accepted once and put away since. `answer` says when it was
 * put away: what someone did with it after that stands.
 */
export async function restoreEntry(
  sends: Sends,
  id: string,
  answer: number | undefined,
): Promise<EntryAnswered> {
  const gone = (p: Project) => workspace(p).items.get(id)?.suggestion === "dismissed";
  const newer = (p: Project) => gone(p) && trailOf(p, id)?.away?.revision !== answer;
  let moved = false;
  const sent = await sends.send(
    (p) => {
      moved = newer(p);
      return gone(p) && !moved ? { action: { type: "accept", id } } : undefined;
    },
    (p) => !newer(p),
  );
  const { project } = sent;
  if (moved || newer(project)) {
    const text = `${nameOf(project, id)} has been dropped again, so Hub didn't restore it.`;
    return { ok: false, project, text, changed: true };
  }
  if (!sent.ok) return { ok: false, project, text: sent.text };
  const item = workspace(project).items.get(id);
  const held = item && heldWords(project, item, "it");
  const text = `You planned ${nameOf(project, id)} again.${held ? ` ${held}` : ""}`;
  return { ok: true, project, text };
}

/** What a button above the list does with everything the owner ticked. */
export type Many = "advised" | "park" | "drop";
/** What of the ticked entries such a button answers. Accepting is for one at a time, once it is read. */
export function manyCalls(
  rows: readonly EntryRow[],
  what: Many,
): { row: EntryRow; call: TriageCall }[] {
  return rows.flatMap((row) => {
    if (what !== "advised") return [{ row, call: { outcome: what } }];
    const call = advised(row.project, row.item)?.call;
    return call && call.outcome !== "accept" ? [{ row, call }] : [];
  });
}
export const manyWords = {
  advised: { button: "Apply suggestions", did: (what) => `applied the suggestions for ${what}` },
  park: { button: "Keep for later", did: (what) => `kept ${what} for later` },
  drop: { button: wontDo, did: (what) => `marked ${what} as won't do` },
} as const satisfies Record<Many, { button: string; did: (what: string) => string }>;
/** What came of that: "You kept both for later." */
function manyDid(p: Project | undefined, saved: readonly Saved[], of: number, what: Many) {
  const [one] = saved;
  if (!one) return of === 1 ? "It wasn't saved." : "None of them were saved.";
  const name = of === 1 ? nameOf(p ?? one.row.project, one.row.item.id) : ofAll(saved.length, of);
  return `You ${manyWords[what].did(of === 1 ? name : name.toLowerCase())}.`;
}
/** How many of the entries that weren't answered are named with why, and how much else is said of the rest. */
const manyTold = 3;
/** What was answered with the rest, and which answer that is, to undo it. */
export type Saved = { row: EntryRow; event: number | undefined };
/** A list of things to say, cut short: a line above the list has no room for two hundred. */
const some = (list: readonly string[], more: string) =>
  list.length > manyTold
    ? [...list.slice(0, manyTold), `And ${list.length - manyTold} more ${more}`]
    : list;
/**
 * Sends one answer after another, so that each can be undone by itself. When one is refused it
 * goes on, and names that at the end. Each goes only for what the owner had read when they
 * ticked it, since the list shows no more than its first line, and with what they typed for it.
 */
export async function answerMany(
  sends: (p: Project) => Sends,
  rows: readonly EntryRow[],
  ticks: Ticks,
  what: Many,
  step: (row: EntryRow, sent: EntryAnswered) => void,
  notes: ReadonlyMap<string, Note> = new Map(),
): Promise<{ text: string; saved: Saved[] }> {
  const picks = manyCalls(rows, what);
  const latest = new Map<string, Project>();
  const saved: Saved[] = [];
  const left: string[] = [];
  const after: string[] = [];
  const away: EntryRow[] = [];
  const rest = new Set(picks.map(({ row }) => row.item.id));
  for (const { row, call } of picks) {
    const { id } = row.item;
    const project = latest.get(row.project.id) ?? row.project;
    const still = (p: Project) => readOfEntry(p, id, true) === ticks.get(row.id);
    const note = notes.get(row.id)?.text.trim();
    const said = note ? { ...call, note } : call;
    const sent = await answerEntry(sends(project), project, id, said, still, rest);
    latest.set(project.id, sent.project);
    if (sent.ok) {
      saved.push({ row, event: sent.event });
      if (call.outcome !== "merge") away.push(row);
      if (sent.stuck) after.push(sent.stuck);
      if (sent.link) after.push(sent.link.words);
    } else {
      const name = nameOf(sent.project, id);
      left.push(
        sent.changed
          ? `${name} has changed since you looked, so it's still waiting for you.`
          : `${name} wasn't saved: ${sent.text}`,
      );
    }
    step(row, sent);
  }
  const text = [
    manyDid([...latest.values()][0], saved, picks.length, what),
    ...ownByMany(away, away.length === 1 ? "It also covers" : "They also cover"),
    ...some(left, "weren't saved."),
    ...some(after, "left something waiting."),
  ];
  return { text: text.join(" "), saved };
}

const did = {
  accept: "Added to the plan",
  merge: "Merged",
  park: "Kept for later",
  drop: wontDo,
  back: "Moved back to New",
} as const;
/** What an item outside the plan is called in a list. Undefined for planned work. */
export function awayWords({ suggestion, into }: Item) {
  if (suggestion === "open") return "New";
  if (suggestion === "parked") return "Kept for later";
  if (suggestion !== "dismissed") return undefined;
  if (into) return into.type === "item" ? "Merged" : "Now a requirement";
  return wontDo;
}
