import type { Project } from "../contracts";
import { cursorOf } from "./feed";
import { holderSession } from "./index";
import { grantOf } from "./rounds";
import { undoHeard } from "./undoNews";

/*
 * Which of the owner's Undos an agent hears of, and when (B166, ADR 0082): once, with the reply to
 * whatever it asks or writes next. Every reply that brings one asks `hearsBack`.
 */

type Entry = Project["history"][number];
/** The entries of what the owner took back that somebody hears of, oldest first. `far` ends the search. */
function undosFor(
  p: Project,
  far: (entry: Entry) => boolean,
  hears: (entry: Entry, first: number) => boolean,
): Entry[] {
  const out: Entry[] = [];
  for (let i = p.history.length - 1; i >= 0; i--) {
    const entry = p.history[i] as Entry;
    if (far(entry)) break;
    if (entry.work?.type !== "undo") continue;
    const { answer, takes } = entry.work;
    if (hears(entry, Math.min(answer, ...takes))) out.push(entry);
  }
  return out.reverse();
}
/**
 * What the owner took back that somebody can have read, who last read the project at `seen`: it was
 * there then, and is gone since.
 */
export const undoneSince = (p: Project, seen: number) =>
  undosFor(
    p,
    (entry) => entry.revision <= seen,
    (_entry, first) => first <= seen,
  );

/** That one session of an access was told of an answer that was taken back. */
export type SaidBack = { project: string; event: string; session: string; at: number };
/** What the sessions of one access were told, which outlasts Hub for an access that does (ADR 0082). */
export interface HeardBack {
  /** When the owner gave the access, in milliseconds. */
  since: number;
  said(): readonly SaidBack[];
  keep(all: SaidBack[]): void;
}
/** How long after an undo Hub still tells a session of it that it hasn't heard from since it started. */
const tellFor = 7 * 24 * 60 * 60_000;
/** Those that matter still, and no more than fit in a small file. */
export const saidLately = (all: readonly SaidBack[], now: number) =>
  all.filter(({ at }) => now - at < tellFor).slice(-500);
/**
 * What a session hears that Hub hasn't heard from since it was started. Nobody knows what it has
 * read, so it goes by the undo: one of the last days, since the access was given, that nobody with
 * this access was told of, or only another session while this one was here already. It was once it
 * had written here, or been told of an undo.
 */
function undoneLately(p: Project, session: string, heard: HeardBack, now: number): Entry[] {
  const from = Math.max(heard.since, now - tellFor);
  const all = heard.said().filter(({ project }) => project === p.id);
  const said = new Set(all.map(({ event }) => event));
  const mine = new Set(all.flatMap((one) => (one.session === session ? [one.event] : [])));
  const was = (e: Entry) => e.session === session || mine.has(cursorOf(e));
  const here = session ? p.history.find(was)?.revision : undefined;
  return undosFor(
    p,
    ({ at }) => Date.parse(at) < from,
    (entry) => !said.has(cursorOf(entry)) || (here ?? entry.revision) < entry.revision,
  );
}

/** How many of them one reply tells of. */
const told = 10;
/** How far each session has read each project, and what it still has to hear. This process keeps it. */
const readTo = new Map<string, { at: number; requestId: string; says: string[]; rest: string[] }>();
const readKept = 5000;
/** What each access was told, where whoever calls keeps nothing of that. */
const saidBack = new Map<string, SaidBack[]>();
const heardHere = (access: string): HeardBack => ({
  since: 0,
  said: () => saidBack.get(access) ?? [],
  keep: (all) => void saidBack.set(access, saidLately(all, Date.now())),
});
/**
 * What the owner took back of what a session has read in a project, in a sentence each. It hears
 * that with whatever it asks or writes next, once (B166). The same call sent again gets what it got
 * the first time, and what was undone since waits for the next one. Of many it hears the oldest
 * first, and that there are more, which the next replies have.
 *
 * What a session has read is what Hub replied to it, whatever revision a write of its own names.
 * When Hub hasn't heard from it since it was started, it goes by what this access was told of the
 * last undos. `heard` is null for a look that wasn't the agent's own. What the reply `shows` of
 * them itself is said by that.
 */
export function hearsBack(
  client: string,
  p: Project,
  requestId: string,
  heard: HeardBack | null | undefined,
  shows: ReadonlySet<number> = new Set(),
): string[] {
  if (heard === null) return [];
  const key = `${client} ${p.id}`;
  const had = readTo.get(key);
  if (had?.requestId === requestId) {
    const since = undoneSince(p, Math.min(had.at, p.revision));
    const waits = since.filter(({ revision }) => !shows.has(revision)).map(cursorOf);
    readTo.set(key, { ...had, at: p.revision, rest: [...had.rest, ...waits] });
    return had.says;
  }
  const session = holderSession(client) ?? "";
  const kept = heard ?? heardHere(grantOf(client));
  const now = Date.now();
  const mine = kept.said().filter((one) => one.project === p.id && one.session === session);
  const said = new Set(mine.map(({ event }) => event));
  const left = new Set(had?.rest);
  const waited = (entry: Entry) => left.has(cursorOf(entry));
  const found = [
    ...(left.size ? undosFor(p, () => false, waited) : []),
    // Of a catalog restored from a backup it read what is there now, and no more.
    ...(had ? undoneSince(p, Math.min(had.at, p.revision)) : undoneLately(p, session, kept, now)),
  ].filter((entry) => !said.has(cursorOf(entry)));
  const news = found.filter(({ revision }) => !shows.has(revision));
  const later = new Set(news.slice(told));
  const tells = found.filter((entry) => !later.has(entry));
  if (tells.length) {
    const about = { project: p.id, session, at: now };
    kept.keep([...kept.said(), ...tells.map((one) => ({ ...about, event: cursorOf(one) }))]);
  }
  const rest = [...later].map(cursorOf);
  const says = [
    ...news.slice(0, told).flatMap((entry) => undoHeard(p, entry) ?? []),
    ...(later.size ? [moreBack(p, rest.length)] : []),
  ];
  readTo.delete(key);
  readTo.set(key, { at: p.revision, requestId, says, rest });
  for (const old of [...readTo.keys()].slice(0, -readKept)) readTo.delete(old);
  return says;
}
const moreBack = (p: Project, more: number) =>
  `The owner took back ${more === 1 ? "one more answer" : `${more} more answers`} in ${p.key ?? "this project"}. Your next call there says which.`;
/** The same as a reply has it. */
export const takenBackIn = (says: readonly string[]) => (says.length ? { takenBack: says } : {});
