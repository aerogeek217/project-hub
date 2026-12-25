import type { Project } from "../contracts";
import { glimpse } from "./index";

/*
 * What an agent needn't read twice (B171, ADR 0086).
 */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
type Row = { id?: string | null; key?: string | null };
const named = (row: Row) => row.id ?? row.key;
const rows = (part: unknown): part is Row[] =>
  Array.isArray(part) && part.every((row: Row | null) => !!row && !!named(row));
/** The rows that are new or different. All of them once one is gone, since nothing else says so. */
function freshRows(now: readonly Row[], then: readonly Row[]) {
  const had = new Map(then.map((row) => [named(row), row]));
  const kept = new Set(now.map(named));
  return then.some((row) => !kept.has(named(row)))
    ? now
    : now.filter((row) => !same(row, had.get(named(row))));
}
/**
 * The parts of a reply that are new since an agent read it, and the names of those it knows, whole
 * or a row of them. A part that is in neither isn't there any more.
 */
export function newIn<T extends object>(now: T, then: { readonly [K in keyof T]?: unknown }) {
  const leftOut: string[] = [];
  const parts = Object.entries(now).flatMap(([name, is]) => {
    const was = then[name as keyof T];
    if (rows(is) && rows(was)) {
      const fresh = freshRows(is, was);
      if (fresh.length < is.length) leftOut.push(name);
      return fresh.length || !is.length ? [[name, fresh]] : [];
    }
    if (!same(is, was)) return [[name, is]];
    if (is) leftOut.push(name);
    return [];
  });
  return { parts: Object.fromEntries(parts) as Partial<T>, leftOut };
}

/**
 * The revision each session was last given an item at, and when that was written, since another
 * catalog can have the same revision. This process keeps them, so after a start of Hub an agent
 * gets everything once.
 */
const given = new Map<string, { revision: number; at: string | undefined }>();
const givenMost = 5000;
const place = (client: string, projectId: string, id: string) => `${client} ${projectId} ${id}`;
export function gave(client: string, p: Project, id: string) {
  const key = place(client, p.id, id);
  given.delete(key);
  given.set(key, { revision: p.revision, at: p.history.at(-1)?.at });
  for (const old of given.keys()) {
    if (given.size <= givenMost) break;
    given.delete(old);
  }
}
/**
 * From where on an item is new to a session that says it knows it at a revision. Never later than
 * Hub gave it to that session, or a revision from another reply would hide what came in between.
 */
export function knownFrom(client: string, p: Project, id: string, since: number | undefined) {
  const last = given.get(place(client, p.id, id));
  return since === undefined || !last || p.history[last.revision - 1]?.at !== last.at
    ? undefined
    : Math.min(since, last.revision);
}

/**
 * A project with the notes in its history cut (B171). `keep` is for what the caller has no way to
 * read whole, by whether `inspect` gives it.
 */
export function shortHistory(p: Project, keep: (inspected: boolean) => boolean): Project {
  type Work = NonNullable<Project["history"][number]["work"]>;
  const cut = (work: Work, inspected: boolean): Work =>
    "note" in work && work.note && !keep(inspected)
      ? ({ ...work, ...glimpse(work.note) } as Work)
      : work;
  return {
    ...p,
    history: p.history.map((e) => ({
      ...e,
      ...(e.work ? { work: cut(e.work, "item" in e.work) } : {}),
      ...(e.undone ? { undone: { ...e.undone, work: cut(e.undone.work, false) } } : {}),
    })),
  };
}
