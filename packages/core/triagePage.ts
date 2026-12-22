import type { Project } from "../contracts";
import { evaluationLimits } from "../contracts/evaluation";
import type { PictureProblem } from "../contracts/pictures";
import type { Image } from "../contracts/requests";
import type { Item, ReviewSetting, WorkEvent } from "../contracts/work";
import { alike } from "./alike";
import { landed } from "./blockers";
import { picturesOn, pictureWords } from "./images";
import { itemKeys } from "./keys";
import { listed, quoted } from "./requests";
import { type RequirementView, requirementKey, requirements } from "./requirements";
import { facts } from "./rollup";
import type { Sends } from "./sends";
import { perProject, takenIn, waitsInTriage } from "./tiers";
import { type Advice, byAgent, mergedInto, originOf, trailOf, waitsAbove } from "./trail";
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
export function fromWords({
  mine,
  origin,
  who = "an agent",
}: Pick<EntryRow, "mine" | "origin" | "who">) {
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
/** Some work by its key, and how much more there is of the same. */
const several = (p: Project, left: readonly Item[]) => {
  const [first, ...rest] = left.map(({ id }) => nameOf(p, id));
  return `${first}${rest.length ? ` and ${rest.length} more` : ""}`;
};
/**
 * The planned work under something, on which no agent works while that is in triage or put away.
 * Under planned work it is what would be stuck once that is. Of what hangs together only the
 * topmost.
 */
function plannedUnder(p: Project, item: Item) {
  const { items } = workspace(p);
  const reaches = (one: Item) => {
    const held = waitsAbove(p, one, items);
    if (held) return held.id === item.id;
    const seen = new Set<string>();
    let at = one.parent;
    while (at && at !== item.id && !seen.has(at)) {
      seen.add(at);
      at = items.get(at)?.parent ?? null;
    }
    return at === item.id;
  };
  const under = [...items.values()].filter(
    (one) => takenIn(one) && one.stage !== "Done" && reaches(one),
  );
  const ids = new Set(under.map(({ id }) => id));
  return under.filter(({ parent }) => !parent || !ids.has(parent));
}
/** What such work needs to go on: `way` is what the owner does with what it is under. */
function underWords(p: Project, under: readonly Item[], name: string, way: "accept" | "restore") {
  const [are, they, them] = under.length === 1 ? ["is", "it", "it"] : ["are", "they", "them"];
  return `${several(p, under)} ${are} under ${name}, so ${they} can only go on if you ${way} ${name} or move ${them} elsewhere.`;
}
/** What any answer but Accept would leave stuck, and the way on. The owner is told, and can go on. */
export function stuckWords(p: Project, item: Item): string[] {
  const waiting = stranded(item, workspace(p).items);
  const under = plannedUnder(p, item);
  const told: string[] = [];
  if (waiting.length) {
    const [wait, they, link] =
      waiting.length === 1 ? ["waits", "it", "that link"] : ["wait", "they", "those links"];
    told.push(
      `${several(p, waiting)} ${wait} for this, so ${they} can only go on if you accept or merge this, or take ${link} away.`,
    );
  }
  if (under.length) told.push(underWords(p, under, "this", "accept"));
  return told;
}
/** What putting an accepted entry back in triage would leave stuck, told before the owner does. */
export function backLeaves(p: Project, item: Item) {
  const under = takenIn(item) ? plannedUnder(p, item) : [];
  if (!under.length) return undefined;
  const them = under.length === 1 ? nameOf(p, under[0]?.id ?? "") : "them";
  return `If you put this back, ${several(p, under)} under it can only go on if you accept this again or move ${them} elsewhere.`;
}
/** What is stuck under planned work that the owner put away. */
export function putAwayHolds(p: Project, item: Item) {
  const under = plannedUnder(p, item);
  return under.length ? underWords(p, under, "this", "restore") : undefined;
}
/**
 * Why no agent works on planned work, when something above it is in triage or was put away, and
 * the way on. It stays in Up next, so nothing else says it.
 */
export function heldWords(p: Project, item: Item, it: "this" | "it" = "this") {
  if (!takenIn(item) || item.stage !== "To do") return undefined;
  const at = waitsAbove(p, item, workspace(p).items);
  if (!at) return undefined;
  const [is, way] = waitsInTriage(at)
    ? ["is still in triage", "accept that"]
    : at.suggestion === "parked"
      ? ["is parked", "accept that"]
      : ["was put away", "bring that back"];
  return `${nameOf(p, at.id)} above ${it} ${is}, so no agent can work on ${it} until you ${way} or move ${it} elsewhere.`;
}
/** The same for all the owner ticked, in one sentence for each project. */
export function stuckByMany(rows: readonly EntryRow[]): string[] {
  const projects = new Map(rows.map(({ project }) => [project.id, project]));
  return [...projects.values()].flatMap((p) => {
    const mine = rows.filter(({ project }) => project.id === p.id);
    const left = new Set(
      mine.flatMap(({ item }) => [...stranded(item, workspace(p).items), ...plannedUnder(p, item)]),
    );
    if (!left.size) return [];
    const [need, they] = left.size === 1 ? ["needs", "it"] : ["need", "they"];
    return `${several(p, [...left])} ${need} something you ticked, so ${they} can only go on if you accept that.`;
  });
}

/** Something that was merged into some work, told where that work is read or checked. */
export type AlsoRow = {
  item: Item;
  words: string;
  /** What of the words isn't Hub's: the title, then who reported it. */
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
      const title = item.title.replace(/[\s.]+$/, "");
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
  words: (problem: PictureProblem | "broken") => { text: string; retry?: true };
};
/** Those of an item, or undefined when it has none. */
export function bugPictures(p: Project, id: string): BugPictures | undefined {
  const { items } = workspace(p);
  const on = items.has(id) ? picturesOn(p, id) : undefined;
  if (!on?.images.length) return undefined;
  const last = items.get(landed(id, items));
  const over = last?.suggestion === "dismissed" || last?.stage === "Done";
  const when = `${evaluationLimits.keepDays} days after the bug is fixed or dropped`;
  return {
    images: on.images,
    goes: `Hub deletes these ${when}, unless you keep them.`,
    words: (problem) =>
      problem === "gone"
        ? { text: `This picture is gone.${over ? ` Hub deletes them ${when}.` : ""}` }
        : pictureWords(problem, true),
  };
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
/** What saving a requirement that is made from an entry does to that, above its form. */
export function entryBecomes(p: Project, id: string) {
  const item = workspace(p).items.get(id);
  const name = nameOf(p, id);
  return item && (waitsInTriage(item) || item.suggestion === "parked")
    ? `From ${name}, which leaves triage when you save this.`
    : `From ${name}, which isn't in triage any more. It stays as it is.`;
}
/** A link the merged entry had that the other work doesn't have, for the owner to add. */
export type LinkLeft = { words: string; label: string; to: string; add: string[] };
export type EntryAnswered =
  /** `stuck` is the end of the text: what can't go on now. */
  | { ok: true; project: Project; text: string; stuck?: string; link?: LinkLeft }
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
  const away = item && call.outcome !== "back" && call.outcome !== "accept" ? item : undefined;
  const waiting = away ? stranded(away, items, call.into) : [];
  const under = away ? plannedUnder(project, away) : [];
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
    const there = call.outcome === "back" ? workspace(now).items.get(id) : undefined;
    const held = there && waitsInTriage(there) ? plannedUnder(now, there) : [];
    const stuck = held.length
      ? underWords(now, held, nameOf(now, id), "accept")
      : stuckAfter(now, nameOf(now, id), { waiting, under, into: call.into });
    const text = [answeredText(now, id, call), stuck].filter(Boolean).join(" ");
    return { ok: true, project: now, text, ...(stuck ? { stuck } : {}), ...(link ? { link } : {}) };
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
function stuckAfter(
  p: Project,
  name: string,
  {
    waiting,
    under,
    into,
  }: { waiting: readonly Item[]; under: readonly Item[]; into: string | undefined },
) {
  const first = waiting.find(takenIn) ?? waiting[0];
  const told: string[] = [];
  if (first && into !== undefined) {
    const [one, other] = [nameOf(p, first.id), nameOf(p, into)];
    // An entry holds nothing up yet, so it isn't said as if it did.
    told.push(
      takenIn(first)
        ? `${one} and ${other} now wait for each other.`
        : `Once ${one} is planned, it and ${other} wait for each other.`,
    );
  } else if (first)
    told.push(
      `${several(p, waiting)} ${waiting.length === 1 ? "waits" : "wait"} for ${name}, and can't go on now.`,
    );
  if (under.length) {
    const [are, them] = under.length === 1 ? ["is", "it"] : ["are", "them"];
    told.push(
      `${several(p, under)} ${are} still under ${name}. Move ${them} elsewhere to go on with ${them}.`,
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
/** Why the owner can't put something back in triage now, or undefined when they can. */
const backWhy = (p: Project, item: Item, now: Date) =>
  ownerTriage(p, item, { outcome: "back" }, workspace(p).items, now)?.why;
export const canGoBack = (p: Project, item: Item, now: Date) => !backWhy(p, item, now);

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
  said: DecidedWords;
  at: string;
  /** How the owner takes it back: into triage, or into the plan when it was put away since. */
  undo?: "back" | "restore";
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
      const putAway = away && (away.by.agent ?? "An agent");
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
                ...(away.by.agent ? { by: away.by.agent } : {}),
                words: `${putAway} put this away after it was accepted.`,
                at,
                outcome: "accept",
              }
            : said,
          at,
          ...(away ? { undo: "restore" } : why ? { why } : { undo: "back" }),
          ...(leaves ? { leaves } : {}),
        },
      ];
    });
  });
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}
/** Puts work back in the plan that was accepted once and put away since. */
export async function restoreEntry(sends: Sends, id: string): Promise<EntryAnswered> {
  const sent = await sends.send((p) => {
    const item = workspace(p).items.get(id);
    return item?.suggestion === "dismissed" ? { action: { type: "accept", id } } : undefined;
  });
  const { project } = sent;
  if (!sent.ok) return { ok: false, project, text: sent.text };
  const item = workspace(project).items.get(id);
  const held = item && heldWords(project, item, "it");
  const text = `${nameOf(project, id)} is in the plan again.${held ? ` ${held}` : ""}`;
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
  advised: { button: "Do what's advised", done: "done as advised" },
  park: { button: "Park", done: "parked" },
  drop: { button: "Drop", done: "dropped" },
} as const satisfies Record<Many, { button: string; done: string }>;
/** How many of the entries that weren't answered are named with why, and how much else is said of the rest. */
const manyTold = 3;
/**
 * Sends one answer after another, so that each can be undone by itself. When one is refused it
 * goes on, and names that at the end. Each goes only for what the list showed when it began.
 */
export async function answerMany(
  sends: (p: Project) => Sends,
  rows: readonly EntryRow[],
  what: Many,
  step: (row: EntryRow, sent: EntryAnswered) => void,
): Promise<{ text: string; saved: EntryRow[] }> {
  const onAdvice = what === "advised";
  const picks = manyCalls(rows, what).map((pick) => ({
    ...pick,
    read: readOfEntry(pick.row.project, pick.row.item.id, onAdvice),
  }));
  const latest = new Map<string, Project>();
  const saved: EntryRow[] = [];
  const left: string[] = [];
  const after: string[] = [];
  for (const { row, call, read } of picks) {
    const { id } = row.item;
    const project = latest.get(row.project.id) ?? row.project;
    const still = (p: Project) => readOfEntry(p, id, onAdvice) === read;
    const sent = await answerEntry(sends(project), project, id, call, still);
    latest.set(project.id, sent.project);
    if (sent.ok) {
      saved.push(row);
      if (sent.stuck) after.push(sent.stuck);
      if (sent.link) after.push(sent.link.words);
    } else {
      const why = sent.text === changedWords ? "It has changed. Read it again." : sent.text;
      left.push(`${nameOf(sent.project, id)} wasn't: ${why}`);
    }
    step(row, sent);
  }
  const some = (list: string[], more: string) =>
    list.length > manyTold
      ? [...list.slice(0, manyTold), `And ${list.length - manyTold} more ${more}`]
      : list;
  const text = [
    `${saved.length} of ${picks.length} ${manyWords[what].done}.`,
    ...some(left, "weren't."),
    ...some(after, "left something waiting."),
  ];
  return { text: text.join(" "), saved };
}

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
