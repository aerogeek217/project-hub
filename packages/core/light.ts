import type { Project } from "../contracts";
import { apart } from "./computer";
import { clip } from "./index";

/*
 * The saved state of a project (B160, ADR 0091): one line for each entry of its history, without
 * what the lines before it say already. An entry holds the project's fields twice and an item whole,
 * and nearly all of that is as it was, so the lines are a small part of the history. The entries
 * they give back are the same ones, so whoever works with a project's history works from the saved
 * state. Only a long note of an agent isn't there as a whole, and the contract says so (notes.ts).
 *
 * A line depends on its entry and on those before it, and on nothing else. So a line that was
 * written with a change is the same text as one that is worked out again years later.
 */
export type Entry = Project["history"][number];
type Values = Readonly<Record<string, unknown>>;
type Change = { set?: Values; gone?: string[] };
export type Line = Values;
/** What the lines so far say: the project's fields as the last entry left them, and each item. */
export type Seen = { fields: Values | null; items: Map<string, Values> };
export const seenNothing = (): Seen => ({ fields: null, items: new Map() });

const isValues = (value: unknown): value is Values => !!value && typeof value === "object";
/** The same whatever the order of the fields, where one that says undefined isn't there. */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!isValues(a) || !isValues(b)) return false;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((one, i) => same(one, b[i]))
    );
  return (
    Object.keys(a).every((key) => same(a[key], b[key])) &&
    Object.keys(b).every((key) => b[key] === undefined || a[key] !== undefined)
  );
}
/** What is different now, or nothing. What wasn't there before is new as a whole. */
function changed(now: Values, was: Values | null | undefined): Change | undefined {
  if (!was) return { set: now };
  const set = Object.entries(now).filter(([key, value]) => !same(value, was[key]));
  const gone = Object.keys(was).filter((key) => was[key] !== undefined && now[key] === undefined);
  const news = set.filter(([, value]) => value !== undefined);
  if (!news.length && !gone.length) return undefined;
  return {
    ...(news.length ? { set: Object.fromEntries(news) } : {}),
    ...(gone.length ? { gone: gone.sort() } : {}),
  };
}
function applied(was: Values | null | undefined, { set, gone = [] }: Change): Values {
  const next: Record<string, unknown> = { ...was, ...set };
  for (const key of gone) delete next[key];
  return next;
}

/** A note that is longer than `over` is cut to `to`. Pages show 280 characters of one at most. */
const noteCut = { over: 350, to: 300 };
/**
 * What an entry does, with only the start of a long note where that is an agent's claim or report
 * that raises, settles and doubts nothing. No rule reads those, and they are most of a history.
 */
function slim({ work, actor }: Entry): Entry["work"] {
  if (work?.type !== "claim" && work?.type !== "progress") return work;
  const { note, raise, resolve, concerns } = work;
  if (actor !== "Agent" || raise || resolve || concerns) return work;
  if (typeof note !== "string" || note.length <= noteCut.over) return work;
  return { ...work, note: { start: clip(note, noteCut.to), length: note.length } };
}
/**
 * An entry as its line gives it: as it was written, whatever the owner took back since, which isn't
 * stored (B166), with a long note cut, and with a marker for what belongs to the computer (B104).
 */
export function inLine({ undone, ...rest }: Entry): Entry {
  const { entry } = apart(undone ? { ...rest, work: undone.work } : rest);
  const work = slim(entry);
  return work === entry.work ? entry : { ...entry, work };
}
/** The line of the next entry, which `seen` then counts. */
export function lineOf(entry: Entry, seen: Seen): Line {
  const { revision, before, after, work, ...rest } = inLine(entry);
  const fields = changed(after, before);
  const line: Record<string, unknown> = {
    ...rest,
    ...(same(before, seen.fields) ? {} : { before }),
    ...(fields ? { fields } : {}),
  };
  seen.fields = after;
  if (work && "item" in work) {
    const { item, ...does } = work;
    const { revision: at, ...now } = item;
    const { id } = item;
    line.work = does;
    line.item = {
      id,
      ...changed(now, seen.items.get(id)),
      ...(at === revision ? {} : { revision: at }),
    };
    seen.items.set(id, now);
  } else if (work) line.work = work;
  return line;
}
type Read = Omit<Entry, "revision" | "before" | "after" | "work"> & {
  before?: Entry["before"];
  fields?: Change;
  work?: Entry["work"];
  item?: Change & { id: string; revision?: number };
};
/**
 * The entry of the next line, which `seen` then counts. What didn't change is the same object in
 * every entry, so nobody may change an entry.
 */
export function entryOf(line: Line, revision: number, seen: Seen): Entry {
  const { before: said, fields, work, item, ...rest } = line as unknown as Read;
  const before = said === undefined ? seen.fields : said;
  const after = fields || !before ? applied(before, fields ?? {}) : before;
  seen.fields = after;
  const entry = { ...rest, revision, before, after };
  if (!item) return (work ? { ...entry, work } : entry) as Entry;
  const { id, revision: at = revision, ...change } = item;
  const was = seen.items.get(id);
  const now = was && !change.set && !change.gone ? was : applied(was, change);
  seen.items.set(id, now);
  return { ...entry, work: { ...work, item: { ...now, revision: at } } } as Entry;
}
/** What the lines of these entries say, from the entries themselves. */
export function seenIn(history: readonly Entry[]): Seen {
  const seen = seenNothing();
  for (const entry of history) {
    const work = entry.undone?.work ?? entry.work;
    seen.fields = entry.after;
    if (!work || !("item" in work)) continue;
    const { revision: _at, ...now } = work.item;
    seen.items.set(now.id, now);
  }
  return seen;
}
