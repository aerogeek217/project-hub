import type { Project } from "../contracts";
import { type Discussion, isOver } from "./discussions";
import { overWith, putTo, type Spot, spotOf, standsOn } from "./issueTalk";
import { isPlan } from "./plans";
import { agentName, personName, type Request, requests } from "./requests";
import { toOwner } from "./toOwner";
import { nameIn, newIn, type Said, saidIn, type Talk, topicsAbout, type Written } from "./topics";

/*
 * The talk on an issue as its panel shows it (B150, W28, ADR 0079): what is there and in which
 * order, how each topic stands, and who hears of what the owner writes. Pure.
 */

const put = new WeakMap<Discussion, Map<string, Written>>();
/**
 * A topic as it stands on its issue now: a question that names nobody is put to whoever has the
 * issue. It is the same one for as long as that is so, and the topic itself when nothing differs.
 */
export function asPut(w: Written, spot: Spot | undefined): Written {
  const to = w.d.kind === "update" ? w.d.to : putTo(w.d, spot);
  if (to === w.d.to || !to) return w;
  const all = put.get(w.d) ?? new Map<string, Written>();
  put.set(w.d, all);
  const key = JSON.stringify(to);
  const had = all.get(key) ?? { entries: w.entries, d: { ...w.d, to } };
  all.set(key, had);
  return had;
}
/** Whether somebody should still answer it. */
export const waitsStill = (d: Discussion, spot: Spot | undefined) =>
  d.kind !== "update" && !isOver(d) && !d.answered && !overWith(d, spot);
const isOwner = (who: { kind: string } | null) => who?.kind === "Owner";

/** One topic on an issue. */
export type Here = Written & {
  id: string;
  spot: Spot;
  /** It is a question nobody has answered yet. */
  open: boolean;
  /** That question is the owner's to answer. */
  asksYou: boolean;
  /** What in it the owner hasn't read, oldest first. */
  fresh: readonly string[];
  /** Some of that is written to them. */
  toYou: boolean;
};
/** The topics that show on an issue, in no order. */
export function talkHere(p: Project, talk: Talk | undefined, item: string): Here[] {
  return [...(talk?.topics ?? [])].flatMap(([id, w]): Here[] => {
    const spot = spotOf(p, w.d);
    if (!talk || spot?.item.id !== item) return [];
    const at = asPut(w, spot);
    const open = waitsStill(at.d, spot);
    const fresh = talk.muted.has(id) ? [] : newIn(at, talk.seen);
    const theirs = toOwner(at.d);
    const more = { toYou: fresh.some((one) => theirs.has(one)), asksYou: open && isOwner(at.d.to) };
    return [{ ...at, id, spot, open, fresh, ...more }];
  });
}
/** The other issue where the talk about this work is, for an agent's own step and for what was merged. */
export const talkElsewhere = (p: Project, item: string) => {
  const at = standsOn(p, item);
  return at && at.id !== item ? at : undefined;
};
/** The topics that are only linked to it, and stand in Messages or on another issue. */
export const linkedHere = (p: Project, talks: ReadonlyMap<string, Talk>, item: string) =>
  topicsAbout(talks, p.id, item).filter((d) => {
    const own = talks.get(p.id)?.topics.get(d.id);
    return !own || spotOf(p, own.d)?.item.id !== item;
  });

/** A question with choices, which has a record of its own (B60). A plan has its place with the checks. */
export const isQuestion = (r: Request) => r.kind === "decide" && !isPlan(r);
/** What stands in Messages on an issue: a topic, or a question with choices. */
export type TalkRow = { id: string } & (
  | { is: "topic"; at: Here }
  | { is: "question"; request: Request }
);
export const talkRows = (p: Project, talk: Talk | undefined, item: string): TalkRow[] => [
  ...talkHere(p, talk, item).map((at) => ({ is: "topic" as const, id: at.id, at })),
  ...[...requests(p).values()].flatMap((request) =>
    request.on === item && isQuestion(request)
      ? [{ is: "question" as const, id: request.id, request }]
      : [],
  ),
];
const asksYou = (row: TalkRow) =>
  row.is === "topic" ? row.at.asksYou : row.request.resolution === undefined;
const isOpen = (row: TalkRow) => (row.is === "topic" ? row.at.open : asksYou(row));

/** Where a row is in the list, and whether it shows before the owner asks for the older ones. */
export type Place = { rank: number; when: string; shows: boolean };
/** So many of the last show, or more of them when the owner hasn't read them. */
const lastShown = 3;
const lastNew = 10;
/**
 * The place of each row: what asks the owner, then other open questions, then the rest, each part
 * oldest first. `had` is how they were while the owner has it open. Those stay where they are, also
 * once they are answered, and what comes in meanwhile goes to the end (W21).
 */
export function placesOf(
  rows: readonly TalkRow[],
  had?: ReadonlyMap<string, Place>,
): ReadonlyMap<string, Place> {
  const when = (row: TalkRow) => {
    if (row.is === "question") return row.request.resolution?.at ?? row.request.at;
    // An open question goes by when it was asked, and the rest by when they were written in last.
    return row.at.open ? row.at.d.at : row.at.d.last;
  };
  const news = (row: TalkRow) => row.is === "topic" && row.at.fresh.length > 0;
  const rest = rows
    .filter((row) => !isOpen(row))
    .sort((a, b) => when(b).localeCompare(when(a)) || a.id.localeCompare(b.id));
  const last = new Set(
    rest.filter((row, i) => i < lastShown || (i < lastNew && news(row))).map((row) => row.id),
  );
  return new Map(
    rows.map((row): [string, Place] => {
      const was = had?.get(row.id);
      if (was) return [row.id, was];
      if (had) return [row.id, { rank: 3, when: when(row), shows: true }];
      const open = isOpen(row);
      const shows = open || last.has(row.id) || (row.is === "topic" && row.at.toYou);
      return [row.id, { rank: asksYou(row) ? 0 : open ? 1 : 2, when: when(row), shows }];
    }),
  );
}
/** The rows in their places: those that show, and how many are left out with how many new ones. */
export function talkList(
  rows: readonly TalkRow[],
  places: ReadonlyMap<string, Place>,
  all: boolean,
) {
  const at = (row: TalkRow) => places.get(row.id) ?? { rank: 3, when: "", shows: true };
  const sorted = [...rows].sort((a, b) => {
    const [x, y] = [at(a), at(b)];
    return x.rank - y.rank || x.when.localeCompare(y.when) || a.id.localeCompare(b.id);
  });
  const older = sorted.filter((row) => !at(row).shows);
  return {
    shown: all ? sorted : sorted.filter((row) => at(row).shows),
    older: older.length,
    olderNew: older.filter((row) => row.is === "topic" && row.at.fresh.length).length,
  };
}
/** What the closed part says of it. That it waits for the owner stands above the title (W26). */
export function talkNote(rows: readonly TalkRow[], linked: number): string {
  const open = rows.filter(isOpen).length;
  if (open) return `${open} open`;
  const fresh = rows.reduce((sum, row) => sum + (row.is === "topic" ? row.at.fresh.length : 0), 0);
  if (fresh) return `${fresh} new`;
  return rows.length + linked ? `${rows.length + linked}` : "";
}
/** Whether it is open when the owner comes to the issue. */
export const talkStands = (rows: readonly TalkRow[]) =>
  rows.some((row) => isOpen(row) || (row.is === "topic" && row.at.fresh.length > 0));

/** How a topic on an issue stands, in a few words. Nothing for a remark. */
export function standsHere(d: Discussion, spot: Spot): string {
  if (d.state === "resolved") return "Closed";
  if (d.kind === "update") return "";
  if (d.answered) return "Answered";
  if (overWith(d, spot)) return "Nobody has to answer this any more";
  if (!d.to) return "Nobody has answered yet";
  return isOwner(d.to) ? "Waiting for your answer" : `Waiting for ${nameIn(d.to)} to answer`;
}

/**
 * Who hears of what the owner writes on an issue, for the line below the box, and the name in it.
 * `reaches` says whether an agent of that name has access now.
 */
export function hearsWords(
  { holder, item }: Spot,
  asks: boolean,
  reaches: (name: string) => boolean,
): { text: string; name?: string } {
  if (holder?.kind === "Agent") {
    const name = agentName(holder.name);
    const text = reaches(holder.name)
      ? `${name} will see this.`
      : `${name} has this, but isn't connected now. It will see this once it is.`;
    return { text, name };
  }
  if (holder?.kind === "Human") {
    const name = personName(holder.name);
    return {
      text: `${name} has this, and Hub can't tell people. Agents in this project can read it here.`,
      name,
    };
  }
  if (asks) return { text: "Any agent in this project can answer this." };
  if (holder) return { text: "You have this yourself. Agents can read what you write here." };
  // Nobody will take what is done or put away.
  if (item.stage === "Done" || item.suggestion === "dismissed")
    return { text: "Agents in this project can read this here." };
  return { text: "Nobody has this yet. The agent that takes it will see what you write." };
}

/** What there is to read in a topic: its messages, how it was closed, and why it was reopened. */
export type Line = Extract<Said, { is: "message" | "closed" | "reopened" }>;
export const linesIn = (w: Written): Line[] =>
  saidIn(w).filter(
    (one): one is Line => one.is === "message" || one.is === "closed" || one.is === "reopened",
  );
/** The last of them always show, and of the new ones no more than so many. */
const shownLast = 2;
const shownNew = 20;
/** The ones between the first and the last that wait until the owner asks for them, by their IDs. */
export function foldedIn(lines: readonly Line[], fresh: readonly string[]): string[] {
  const replies = lines.slice(1).map((one) => one.id);
  const isNew = replies.findIndex((id) => fresh.includes(id));
  const last = Math.max(replies.length - shownLast, 0);
  const from = isNew < 0 ? last : Math.max(Math.min(isNew, last), replies.length - shownNew);
  // One alone takes no more room than the line that would say so.
  return from > 1 ? replies.slice(0, from) : [];
}
