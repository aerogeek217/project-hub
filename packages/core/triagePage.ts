import type { Project } from "../contracts";
import type { Item, ReviewSetting, WorkEvent } from "../contracts/work";
import { alike } from "./alike";
import { landed } from "./blockers";
import { itemKeys } from "./keys";
import { listed, quoted } from "./requests";
import { type RequirementView, requirementKey, requirements } from "./requirements";
import { facts } from "./rollup";
import type { Sends } from "./sends";
import { perProject, waitsInTriage } from "./tiers";
import { type Advice, byAgent, mergedInto, originOf, trailOf } from "./trail";
import {
  adviceOn,
  decidedByAgents,
  decides,
  ownerTriage,
  reportedByWords,
  stranded,
  type TriageCall,
} from "./triage";
import { workspace } from "./work";

/*
 * What the owner's screens show of triage and how they say it (H37, B64): the rows and their
 * order, who reported something, what an agent advises, what an answer did, and who decided.
 * Who may decide what is in triage.ts, and is asked there and never worked out here.
 */

const day = 86_400_000;
/** More entries than this from one project are one row in Needs you, and "See all" on its page. */
export const entriesShown = 3;
/** How much of a title stands in for a key, for something that has none. */
const titleShown = 60;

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
  /** Whom it waits for. The owner can answer one that waits for a coordinator too. */
  waits: "owner" | "coordinator";
};
/** A requirement an agent proposes, or proposes to change. It is read and answered on the project's page. */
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
/** What says whom an entry waits for. `coordinator` is undefined until Hub knows. */
export type Places = {
  standard: ReviewSetting | undefined;
  coordinator: boolean | undefined;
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
      since: facts(p).created.get(item.id)?.at ?? trail?.at ?? "",
    };
  });
});
/** Proposals first, since agents may wait for one, then what the owner reported. An idea can wait longest. */
const place = (row: TriageRow) =>
  row.kind === "proposal" ? 0 : row.origin === "idea" ? 3 : row.mine ? 1 : 2;
const others = (row: TriageRow) => Number(row.kind === "entry" && row.waits === "coordinator");
/**
 * What the Triage tab lists: first what waits for the owner, then what waits for a coordinator.
 * The oldest first in each kind.
 */
export function triageRows(projects: Project[], { standard, coordinator }: Places): TriageRow[] {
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
      const waits = decides(project, entry.item, items, standard, coordinator) ?? "owner";
      rows.push({ ...entry, project, waits });
    }
  }
  return rows.sort(
    (a, b) => others(a) - others(b) || place(a) - place(b) || a.since.localeCompare(b.since),
  );
}
export const waitsForOwner = (row: TriageRow) => row.kind === "proposal" || row.waits === "owner";
const isEntry = (row: TriageRow): row is EntryRow => row.kind === "entry";

/** How many of what: "1 report", "4 ideas" or "23 reports and ideas". */
export function entriesWords(rows: readonly EntryRow[]) {
  const n = rows.length;
  const ideas = rows.filter((row) => row.origin === "idea").length;
  const one = n === 1;
  if (ideas === n) return `${n} ${one ? "idea" : "ideas"}`;
  return `${n} ${one ? "report" : "reports"}${ideas ? " and ideas" : ""}`;
}
/**
 * What waits for the owner, as Needs you has it: the entries of a project that has more than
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
/** The quiet line for those. Undefined when there are none. */
export const waitedWords = (rows: readonly EntryRow[]) =>
  rows.length
    ? `${entriesWords(rows)} ${rows.length === 1 ? "has" : "have"} waited more than a day for a coordinator.`
    : undefined;

/** What an item goes by in a sentence: its key, else its title in quotation marks. */
export const nameOf = (p: Project, id: string) => {
  const key = itemKeys(p).get(id);
  const title = workspace(p).items.get(id)?.title;
  return key ?? (title === undefined ? "other work" : quoted(title, titleShown));
};
/** Who reported it, for the line below its title. `who` is somebody's own name, so it is told apart. */
export function fromWords({ mine, origin, who = "an agent" }: EntryRow) {
  if (mine) return origin === "idea" ? "Your idea" : "Reported by you";
  return `${origin === "idea" ? "Idea from" : "Reported by"} ${who}`;
}
/** Whom it waits for and why, where the owner may wonder. Undefined when it is simply theirs. */
export function waitsWords(p: Project, row: EntryRow) {
  if (row.waits === "coordinator")
    return "A coordinator will decide on this. You can answer it yourself at any time.";
  return trailOf(p, row.item.id)?.kept?.why === "back"
    ? "You put this back, so agents leave it to you."
    : undefined;
}

/** What an agent would do, as the pane shows it. */
export type Advised = {
  by: string;
  words: string;
  note?: string;
  /** What "Do that" sends. None when it said nothing it would do, or that can't be done any more. */
  call?: TriageCall;
  /** Why it can't be done any more. */
  gone?: string;
};
const would = (p: Project, { outcome, into, under }: Advice, what: string) =>
  ({
    accept: `accept ${what}${under ? ` and put it under ${nameOf(p, under)}` : ""}`,
    merge: `merge ${what}${into ? ` into ${nameOf(p, into.id)}` : ""}`,
    park: `park ${what}`,
    drop: `drop ${what}`,
    back: "",
  })[outcome ?? "back"];
/** The newest advice on an entry, in the owner's words. */
export function advised(p: Project, item: Item): Advised | undefined {
  const advice = adviceOn(p, item, workspace(p).items);
  if (!advice) return undefined;
  const { outcome, into, under, note, left, gone } = advice;
  const by = advice.by.agent ?? "An agent";
  const it = would(p, advice, "it");
  const words = !left
    ? `${by} would ${would(p, advice, "this")}.`
    : `${by} left this to you.${it ? ` It would ${it}.` : ""}`;
  // Core says why for whoever asks. Its first sentence is what the owner needs of it.
  const why = gone && `That can't be done any more. ${gone.split(/(?<=\.) /)[0]}`;
  const does = outcome && outcome !== "back" && !why;
  return {
    by,
    words,
    ...(note ? { note } : {}),
    ...(why ? { gone: why } : {}),
    ...(does
      ? { call: { outcome, ...(into ? { into: into.id } : {}), ...(under ? { under } : {}) } }
      : {}),
  };
}

/** What looks like an entry, with whether it can be merged into that. */
export type AlikeRow = ReturnType<typeof alike>[number] & { merges: boolean };
/** Whether the owner can merge an entry into some work now, whoever is working on the entry. */
const merges = (p: Project, item: Item, into: string, now: Date) =>
  !ownerTriage(
    p,
    { ...item, lease: null },
    { outcome: "merge", into },
    workspace(p).items as ReadonlyMap<string, Item>,
    now,
  );
export const alikeRows = (p: Project, item: Item, now: Date): AlikeRow[] =>
  alike(p, item.id).map((one) => ({ ...one, merges: merges(p, item, one.id, now) }));
/** What such a thing is by now, beside its title. */
export const alikeWords = {
  planned: "Planned",
  triage: "In triage too",
  done: "Done",
  parked: "Parked",
  dropped: "Dropped",
} as const;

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
  return fits
    .filter((one) => merges(p, item, one.id, now))
    .sort(
      (a, b) =>
        exact(b) - exact(a) ||
        nearness(b) - nearness(a) ||
        Number(waitsInTriage(a)) - Number(waitsInTriage(b)) ||
        b.revision - a.revision,
    )
    .slice(0, findsShown);
}
/** The planned work that would be stuck, for before and after an answer. */
const waiters = (p: Project, left: readonly Item[]) => {
  const [first, ...rest] = left.map(({ id }) => nameOf(p, id));
  return rest.length ? `${first} and ${rest.length} more wait` : `${first} waits`;
};
/** What Park or Drop would leave stuck. The owner is told, and can go on. */
export function stuckWords(p: Project, item: Item) {
  const left = stranded(item, workspace(p).items);
  if (!left.length) return undefined;
  const they = left.length === 1 ? "It" : "They";
  return `${waiters(p, left)} for this. ${they} can't go on if you park or drop it.`;
}

/** Everything merged into an item, with who reported it, for whoever checks or reads that item. */
export type AlsoRow = { item: Item; words: string; mine: boolean; who?: string };
export function alsoReported(p: Project, id: string): AlsoRow[] {
  return mergedInto(id, workspace(p).items).map((item) => {
    const by = trailOf(p, item.id)?.by;
    const who = by ? (by.agent ?? "an agent") : undefined;
    return {
      item,
      words: `Also reported as ${nameOf(p, item.id)} by ${who ?? "you"}`,
      mine: !by,
      ...(who ? { who } : {}),
    };
  });
}

/**
 * What of an entry the owner answers: its text, what is in it and that it waits. An answer goes
 * only for that. `advice` is for "Do that", which answers what an agent said as well.
 */
export function readOfEntry(p: Project, id: string, advice = false) {
  const { items } = workspace(p);
  const item = items.get(id);
  if (!item) return "";
  const parts = mergedInto(id, items).map((one) => [one.id, one.title, one.description]);
  const said = advice ? adviceOn(p, item, items)?.revision : undefined;
  return JSON.stringify([item.title, item.description, item.suggestion, parts, said]);
}
/** Whether the owner's own answer like this stands already, as after a reply that got lost. */
function stands(p: Project, id: string, { outcome, into, under }: TriageCall) {
  const item = workspace(p).items.get(id);
  if (outcome === "back") return !!item && waitsInTriage(item);
  const answer = trailOf(p, id)?.answer;
  return (
    !!answer &&
    !byAgent(answer.by) &&
    answer.outcome === outcome &&
    answer.into?.id === into &&
    answer.under === under
  );
}
export const changedWords =
  "This has changed since you opened it. Read it again, then answer it. Nothing was saved.";
/** A link the merged entry had that the other work doesn't have, for the owner to add. */
export type LinkLeft = { words: string; label: string; to: string; add: string[] };
export type EntryAnswered =
  | { ok: true; project: Project; text: string; link?: LinkLeft }
  | { ok: false; project: Project; text: string };
/** Sends the owner's answer to an entry, or takes one back, and says what came of it. */
export async function answerEntry(
  sends: Sends,
  project: Project,
  id: string,
  call: TriageCall,
  still: (p: Project) => boolean = () => true,
): Promise<EntryAnswered> {
  const { items } = workspace(project);
  const item = items.get(id);
  const left = item && call.outcome !== "back" ? stranded(item, items, call.into) : [];
  const stuck = call.outcome === "accept" ? [] : left;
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
    const text = `${answeredText(now, id, call)}${stuckAfter(now, stuck, call.into)}`;
    return { ok: true, project: now, text, ...(link ? { link } : {}) };
  }
  const there = workspace(now).items.get(id);
  if (sent.ok || !there || !still(now)) return { ok: false, project: now, text: changedWords };
  const why = ownerTriage(now, there, call, workspace(now).items, new Date())?.why;
  return { ok: false, project: now, text: why ?? sent.text };
}
/** What an answer did, and where the entry is now. */
function answeredText(p: Project, id: string, { outcome, into, under }: TriageCall) {
  const name = nameOf(p, id);
  const item = workspace(p).items.get(id);
  if (outcome === "back") return `${name} is back in triage.`;
  if (outcome === "merge" && into) return `Merged ${name} into ${nameOf(p, into)}.`;
  if (outcome === "park") return `Parked ${name}. You'll find it under Ideas.`;
  if (outcome === "drop") return `Dropped ${name}. You'll find it in All work.`;
  if (under) return `Accepted. ${name} is under ${nameOf(p, under)} now.`;
  return item?.stage === "To do" ? `Accepted. ${name} is in Up next.` : `Accepted ${name}.`;
}
function stuckAfter(p: Project, left: readonly Item[], into?: string) {
  const [first] = left;
  if (!first) return "";
  if (into !== undefined)
    return ` ${nameOf(p, first.id)} and ${nameOf(p, into)} now wait for each other.`;
  return ` ${waiters(p, left)} for it, and can't go on now.`;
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
    words: `${nameOf(p, id)} was for ${names}, and ${nameOf(p, to.id)} isn't linked to ${it}.`,
    label: `Link ${nameOf(p, to.id)}`,
    to: to.id,
    add: views.map((view) => view.record.id),
  };
}

/** Who decided on something that was in triage and what, while that stands. */
export type DecidedWords = {
  /** The agent that decided. None when it was the owner. */
  by?: string;
  words: string;
  note?: string;
  at: string;
  /** Whether it is still out of the plan because of it. */
  outcome: "accept" | "merge" | "park" | "drop";
};
export function decidedWords(p: Project, id: string): DecidedWords | undefined {
  const { items } = workspace(p);
  const answer = trailOf(p, id)?.answer;
  if (!answer) return undefined;
  const { outcome, into, under, note, at, doneBy } = answer;
  const by = byAgent(answer.by) ? (answer.by.agent ?? "An agent") : undefined;
  const who = by ?? "You";
  const withdrew =
    outcome === "drop" && decidedByAgents(p, 0).some((d) => d.id === id && d.withdrew);
  const said = () => {
    if (withdrew) return `${who} withdrew this`;
    if (outcome === "park") return `${who} parked this`;
    if (outcome === "drop") return `${who} dropped this`;
    if (into?.type === "requirement") {
      const view = requirements(p).get(into.id);
      return `${who} made this ${view ? `requirement ${requirementKey(p, view)}` : "a requirement"}`;
    }
    if (outcome === "accept")
      return `${who} accepted this${under ? ` and put it under ${nameOf(p, under)}` : ""}`;
    const at = landed(id, items);
    const on = into && at !== into.id && at !== id ? `, which went into ${nameOf(p, at)}` : "";
    return `${who} merged this${into ? ` into ${nameOf(p, into.id)}` : ""}${on}`;
  };
  const helper = reportedByWords(doneBy);
  return {
    ...(by ? { by } : {}),
    words: `${said()}.${helper ? ` ${helper}` : ""}`,
    ...(note ? { note } : {}),
    at,
    outcome,
  };
}
/** Whether the owner can put something back in triage now. */
export const canGoBack = (p: Project, item: Item, now: Date) =>
  !ownerTriage(p, item, { outcome: "back" }, workspace(p).items, now);

const did = {
  accept: "Accepted",
  merge: "Merged",
  park: "Parked",
  drop: "Dropped",
  back: "Put back in triage",
} as const;
/** What a history entry about triage is called, with `name` for other work. Undefined for any other entry. */
export function triageEntryWords(work: WorkEvent, name: (id: string) => string) {
  if (work.type !== "triage" || !("item" in work) || !work.triage) return undefined;
  const { outcome, into, under, advice, left } = work.triage;
  if (into?.type === "requirement") return "Made a requirement";
  const to = into ? ` into ${name(into.id)}` : under ? ` under ${name(under)}` : "";
  if (!advice) return outcome ? `${did[outcome]}${to}` : "Triage";
  const would = outcome && `would ${outcome} it${to}`;
  if (left) return `Left to you${would ? `, ${would}` : ""}`;
  return `Said it ${would ?? "can't tell"}`;
}
/** What an item outside the plan is called in a list. Undefined for planned work. */
export function awayWords({ suggestion, into }: Item) {
  if (suggestion === "open") return "In triage";
  if (suggestion === "parked") return "Parked";
  if (suggestion !== "dismissed") return undefined;
  if (into) return into.type === "item" ? "Merged" : "Now a requirement";
  return "Dropped";
}
