import type { Project } from "../contracts";
import type { Definition } from "../contracts/preferences";
import type { Item, ReviewSetting } from "../contracts/work";
import { idleWords, letGo, putBack, quietWords } from "./assignments";
import { backlogIds, barWords } from "./backlog";
import type { Made } from "./becomes";
import { counted, inAgentReview, returnedWords } from "./focus";
import { whyNot } from "./issueChanges";
import { claimed } from "./issuePanel";
import { blockersOf, type IssueRow, issueRows, type Listed, waitsForText } from "./issuesPage";
import { itemByNumber, parseKey, prefixesOf } from "./keys";
import { hubNames, type Names } from "./names";
import { nextWork, rankBy } from "./next";
import type { NeedKind, NeedRow } from "./now";
import { epicIn, issuesOf, linksTo, unplannedOf } from "./picture";
import { quoted } from "./requests";
import { requirementKey, requirements } from "./requirements";
import { facts, tasksOf } from "./rollup";
import type { Sends } from "./sends";
import { heldBy } from "./settle";
import { takenIn, waitsInTriage } from "./tiers";
import type { There } from "./trail";
import { nameOf, type TriageRow, titleShown, triageId, waitsForOwner } from "./triagePage";
import { waitNote } from "./wakePage";
import { reviewNote } from "./whatNext";

/*
 * The page of one epic (W21, B152): its issues by what needs the owner, what is in progress and what
 * comes next, and adding one. It has the same issues as its card, which picture.ts counts. What the
 * owner changes in a row is in issueChanges.ts, and closing it in epicClose.ts. Pure.
 */

export const epicParts = ["needs", "doing", "next", "later", "done"] as const;
export type EpicPart = (typeof epicParts)[number];
/** What the parts of the page are called. The last one is a status, which the owner can rename. */
export const partNames = ({ Doing, Done }: Names = hubNames): Record<EpicPart, string> => ({
  needs: "Needs you",
  doing: Doing,
  next: "Up next",
  later: "Not planned yet",
  done: Done,
});
/** Something that waits for the owner, by its row in the Inbox. */
export type Waits = { id: string; kind: NeedKind };
export type EpicRow = Listed & {
  part: EpicPart;
  /** The first thing in it that waits for the owner, which the button in the row leads to. */
  waits?: Waits;
  /** Nobody has said yet whether it is done at all, or it is kept for later: it can be planned. */
  unplanned?: "unsorted" | "kept";
  /** Why nobody goes on with it, or what else sets it apart. */
  says?: string;
  /** It is in the backlog, where the owner can put it elsewhere. */
  placed?: true;
  /** What agents broke it into, while that shows. */
  steps: IssueRow[];
};
/** What waits for the owner in the epic and is none of its issues, such as a requirement to check. */
export type OtherWait = Waits & { key?: string; title: string };
export type EpicView = {
  /** All five, in their order, also when there is nothing in them. */
  parts: { id: EpicPart; rows: EpicRow[] }[];
  others: OtherWait[];
  /** What waits for the owner with the epic itself, such as its plan. */
  own?: Waits;
  /** Epics and milestones in it, which have issues of their own. */
  inside: Item[];
};
export type EpicInput = {
  project: Project;
  epic: string;
  needs: readonly NeedRow[];
  triage: readonly TriageRow[];
  priorities: readonly Definition[];
  /** How much the owner checks by default, once that is known. */
  standard: ReviewSetting | undefined;
  /** Who with full access Hub has heard from, once that is known. */
  there?: There | undefined;
  /** The order the owner has just given the backlog, while Hub saves it. */
  placing?: readonly string[] | undefined;
  /** Whether agents' own issues show. */
  steps: boolean;
  now: number;
};

/** A planned epic, which has a page. One that is still an idea, or won't be done, has none. */
export const hasPage = (item: Item | undefined) => item?.kind === "Epic" && takenIn(item);

/** What waits for the owner in it, by the row it is told with. */
function waitsIn({ project: p, epic, needs, triage }: EpicInput, rows: ReadonlySet<string>) {
  const { items } = facts(p);
  const rowOf = (id: string) => {
    const seen = new Set<string>();
    for (let at: string | null | undefined = id; at && !seen.has(at); at = items.get(at)?.parent) {
      if (rows.has(at)) return at;
      seen.add(at);
    }
    return undefined;
  };
  const on = new Map<string, Waits>();
  const others: OtherWait[] = [];
  let own: Waits | undefined;
  const isFor = (ask: string | undefined) =>
    !!ask && requirements(p).get(ask)?.record.capability === epic;
  for (const need of needs) {
    if (need.projectId !== p.id || need.kind === "triage") continue;
    const waits = { id: need.id, kind: need.kind };
    const about = [need.itemId, ...(need.about ?? [])].flatMap((id) => id ?? []);
    const at = new Set(about.flatMap((id) => rowOf(id) ?? []));
    for (const id of at) if (!on.has(id)) on.set(id, waits);
    if (at.size) continue;
    if (about.includes(epic)) own ??= waits;
    else if (isFor(need.requirement ?? need.part) || about.some((id) => epicIn(p, id) === epic))
      others.push({ ...waits, ...(need.key ? { key: need.key } : {}), title: need.title });
  }
  /** Those the owner has to sort themselves. */
  const sorts = new Set<string>();
  for (const row of triage) {
    if (row.project.id !== p.id || !waitsForOwner(row)) continue;
    if (row.kind === "entry") {
      if (rows.has(row.item.id)) sorts.add(row.item.id);
    } else if (isFor(row.view.record.id))
      others.push({
        ...{ id: triageId(p, row.view.record.id), kind: "triage" },
        ...{ key: requirementKey(p, row.view), title: row.view.record.title },
      });
  }
  return { on, others, own, sorts };
}

/**
 * Why nobody goes on with it, in a few words. Who has it stands in the row anyway, and what waits
 * for the owner has a button there.
 */
function stuckWords(
  row: IssueRow,
  { standard, now, there }: Pick<EpicInput, "standard" | "now" | "there">,
): string | undefined {
  const { project: p, item } = row;
  if (!row.open || row.away) return undefined;
  if (item.hold && !item.heldFor) return `On hold: ${item.hold}`;
  if (item.stage === "To do") return barWords(row, { standard, now, who: false })?.text;
  const { keys, returned } = facts(p);
  const at = { standard: { review: standard, now }, there };
  if (inAgentReview(item)) return reviewNote(p, item, at).text;
  const waits = waitNote(p, item, at);
  if (waits) return waits.text;
  const quiet = quietWords(p, item, now);
  if (quiet) return quiet;
  const blocked = waitsForText(blockersOf(row).map((id) => keys.get(id) ?? id));
  if (blocked) return blocked;
  if (returned.has(item.id)) return returnedWords;
  return letGo(p, item, now) || putBack(p, item) ? idleWords(item) : undefined;
}

export function epicView(input: EpicInput): EpicView {
  const { project: p, epic, priorities, placing, steps, now } = input;
  const rows = issueRows(p);
  const planned = issuesOf(p, epic);
  const all = new Set([...planned, ...unplannedOf(p, epic)].map(({ id }) => id));
  const { on, others, own, sorts } = waitsIn(input, all);
  const rank = rankBy(priorities);
  const next = backlogIds(p, priorities, placing, now);
  // What waits for an epic under Later has the same order, and can't be put elsewhere.
  const waiting = nextWork(p, rank, now).waits.map(({ item }) => item.id);
  const placed = new Set(next);
  const order = new Map([...next, ...waiting].map((id, at) => [id, at]));
  const { children, closed } = facts(p);
  const partOf = (row: IssueRow): EpicPart => {
    const { item } = row;
    if (on.has(item.id) || sorts.has(item.id)) return "needs";
    if (!takenIn(item)) return "later";
    if (item.stage === "Done") return "done";
    return item.stage !== "To do" || claimed(item, now) ? "doing" : "next";
  };
  const made = [...all].flatMap((id): EpicRow[] => {
    const row = rows.get(id);
    if (!row) return [];
    const { item } = row;
    const part = partOf(row);
    const waits = on.get(id);
    const unplanned = waitsInTriage(item) ? "unsorted" : takenIn(item) ? undefined : "kept";
    const says = waits
      ? undefined
      : unplanned === "kept"
        ? "Kept for later"
        : stuckWords(row, input);
    return [
      {
        ...{ ...row, part },
        ...(waits ? { waits } : {}),
        ...(unplanned ? { unplanned } : {}),
        ...(says ? { says } : {}),
        ...(placed.has(id) ? { placed: true as const } : {}),
        steps: steps ? tasksOf(p, item).flatMap((one) => rows.get(one.id) ?? []) : [],
      },
    ];
  });
  const asked = [...on.keys()];
  const end = Number.POSITIVE_INFINITY;
  const place: Record<EpicPart, (row: EpicRow) => number> = {
    needs: ({ item }) => (on.has(item.id) ? asked.indexOf(item.id) : end),
    doing: ({ priority }) => rank(priority),
    next: ({ item }) => order.get(item.id) ?? end,
    // First what nobody has sorted, then what was kept.
    later: ({ unplanned }) => (unplanned === "unsorted" ? 0 : 1),
    done: ({ item }) => -Date.parse(closed.get(item.id)?.at ?? ""),
  };
  const compare = (id: EpicPart) => (a: EpicRow, b: EpicRow) => {
    const [first, second] = [place[id](a), place[id](b)];
    return (
      (first === second ? 0 : first - second || 0) ||
      rank(a.priority) - rank(b.priority) ||
      a.number - b.number
    );
  };
  return {
    parts: epicParts.map((id) => ({
      id,
      rows: made.filter(({ part }) => part === id).sort(compare(id)),
    })),
    others,
    ...(own ? { own } : {}),
    inside: (children.get(epic) ?? []).filter((i) => !counted(i) && takenIn(i)),
  };
}
/** Whether an issue can be ticked. What an agent holds and what is done takes no change in a row. */
export const canTick = ({ item, open, gone }: Listed, now: number) =>
  open && !gone && !heldBy(item, now);

/** Where everything stands, which moves something when it changes. What a row says isn't in it. */
export const placesOfEpic = ({ parts, others, inside, own }: EpicView, done: boolean) =>
  JSON.stringify([
    parts.map(({ id, rows }) =>
      id === "done" && !done ? !!rows.length : rows.map(({ item }) => item.id),
    ),
    others.map(({ id }) => id),
    inside.map(({ id }) => id),
    !!own,
  ]);
/** Where it is by now, for one that still stands where it was. */
const movedWords = ({ Doing, Done }: Names): Record<EpicPart, string> => ({
  needs: "Waiting for you now",
  doing: `${Doing} now`,
  next: "Up next now",
  later: "No longer planned",
  done: `${Done} now`,
});
/** Everything where it stood while the owner reads, and each row as it is now (B141). */
export function epicNow(had: EpicView, now: EpicView, p: Project, names = hubNames): EpicView {
  if (had === now) return now;
  const moved = movedWords(names);
  const is = new Map(now.parts.flatMap(({ rows }) => rows).map((row) => [row.item.id, row]));
  const rows = issueRows(p);
  return {
    ...now,
    others: had.others,
    inside: had.inside.map((one) => facts(p).items.get(one.id) ?? one),
    ...(had.own ? { own: now.own ?? had.own } : {}),
    parts: had.parts.map((part) => ({
      ...part,
      rows: part.rows.map((was): EpicRow => {
        const row = is.get(was.item.id);
        if (row) return row.part === part.id ? row : { ...row, moved: moved[row.part] };
        const { waits: _waits, says: _says, unplanned: _un, placed: _placed, ...rest } = was;
        const there = rows.get(was.item.id);
        if (!there) return { ...rest, project: p, steps: [], gone: true };
        return { ...rest, ...there, steps: [], moved: there.away ?? "No longer in this epic" };
      }),
    })),
  };
}
/** How many there are now, whatever still stands there. */
export const countOf = ({ parts, others }: EpicView, id: EpicPart) =>
  (parts.find((part) => part.id === id)?.rows.length ?? 0) + (id === "needs" ? others.length : 0);

/** An issue the owner may mean with what they type, to put it in the epic instead of a new one. */
export type Found = {
  row: IssueRow;
  /** Why it can't come here, as the end of a sentence about it. */
  not?: string;
};
/** How many of them show. */
export const foundShown = 5;
/** A number on its own, as "8" or "#8". */
const bareNumber = /^#?([1-9][0-9]{0,5})$/;
/**
 * What the owner may mean with what they type: the one with that number, which they mean for sure,
 * or those with all these words in their title. Only the first can be one that is done.
 */
export function findFor(
  p: Project,
  epic: string,
  typed: string,
  now: number,
): { exact?: Found; found: Found[] } {
  const text = typed.trim();
  const rows = issueRows(p);
  const inEpic = new Set([...issuesOf(p, epic), ...unplannedOf(p, epic)].map(({ id }) => id));
  const find = (row: IssueRow): Found => {
    const { item } = row;
    if (inEpic.has(item.id)) return { row, not: "is already in this epic" };
    const not = whyNot(p, item, { to: "epic", epic }, { now });
    return not ? { row, not } : { row };
  };
  const key = parseKey(text);
  const mine = key && prefixesOf(p).some((one) => one.toUpperCase() === key.prefix);
  const number = mine ? key.number : Number(bareNumber.exec(text)?.[1]);
  const named = number ? rows.get(itemByNumber(p, number) ?? "") : undefined;
  if (named) return { exact: find(named), found: [] };
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (text.length < 2) return { found: [] };
  const found = [...rows.values()]
    .filter(
      ({ item, open, under }) =>
        open &&
        !under &&
        counted(item) &&
        words.every((word) => item.title.toLowerCase().includes(word)),
    )
    .map(find)
    // Those that can come here are what this is for.
    .sort((a, b) => Number(!!a.not) - Number(!!b.not) || b.row.number - a.row.number);
  return { found: found.slice(0, foundShown) };
}

/**
 * Makes a new issue in the epic, in the backlog. Where the epic has exactly one requirement it
 * counts toward that, as whatever else is put in it does (picture.ts, rule 4).
 */
export async function addIssue(
  sends: Sends,
  project: Project,
  epic: string,
  title: string,
): Promise<Made & { id?: string }> {
  const itemIn = (p: Project) => facts(p).items.get(epic);
  const open = (p: Project) => hasPage(itemIn(p)) && itemIn(p)?.stage !== "Done";
  const closed = (p: Project): Made => ({
    ok: false,
    project: p,
    text: `The epic has been closed, so ${quoted(title, titleShown)} wasn't added.`,
  });
  if (!open(project)) return closed(project);
  let ask: string | undefined;
  const sent = await sends.send((p) => {
    if (!open(p)) return undefined;
    ask = linksTo(p, epic)?.record.id;
    const fields = { kind: "Issue" as const, title, parent: epic };
    return { action: { type: "create", fields, ...(ask ? { cites: [ask] } : {}) } };
  }, open);
  const { project: p } = sent;
  if (sent.ok && !sent.requestId) return closed(p);
  if (!sent.ok)
    return open(p)
      ? { ok: false, project: p, text: `${quoted(title, titleShown)} wasn't added. ${sent.text}` }
      : closed(p);
  const view = ask === undefined ? undefined : requirements(p).get(ask);
  const counts = view ? ` It counts toward ${requirementKey(p, view)}.` : "";
  return {
    ok: true,
    project: p,
    id: sent.requestId,
    // While its epic is under Later it isn't in the backlog.
    text: `Added ${nameOf(p, sent.requestId)} to the ${itemIn(p)?.lane === "Later" ? "epic" : "backlog"}.${counts}`,
  };
}
