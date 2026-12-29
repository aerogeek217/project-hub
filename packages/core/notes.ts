import type { Project } from "../contracts";
import type { Note } from "../contracts/work";

/*
 * The notes of agents that a project's saved state has only the start of (B160, ADR 0091): those of
 * claims and reports, once they are long. Whoever needs all of one reads it by its revision from the
 * history. The contract gives a cut note a type of its own, so nobody takes one for the whole.
 */
type Entry = Pick<Project["history"][number], "revision" | "work">;
/** The whole notes of these entries of a project, by revision. The store reads them (`notes`). */
export type Notes = (
  projectId: string,
  revisions: readonly number[],
) => ReadonlyMap<number, string>;
/** So many are asked for at once, which is also as many as a page of a history has. */
export const notesAtOnce = 50;

export const noteOn = (entry: Entry): Note | undefined =>
  entry.work && "note" in entry.work ? entry.work.note : undefined;
/** The entries of which only the start of the note is here. */
export const cutIn = (entries: readonly Entry[]) =>
  entries.filter((entry) => typeof noteOn(entry) === "object").map(({ revision }) => revision);
/** Whether a note is the whole one that this was cut from. */
export const isWhole = (cut: Exclude<Note, string>, note: string | undefined): note is string =>
  note?.length === cut.length && note.startsWith(cut.start);
/** What there is of a note without reading more of it. */
export const startOf = (note: Note | undefined) =>
  typeof note === "object" ? `${note.start.trimEnd()}\u2026` : note;
/**
 * A note that is never cut: any of the owner's, and any that asks, answers, returns, delivers or
 * decides something, which the rules read. If one is cut all the same, that has to be seen.
 */
export function uncut(note: Note | undefined): string | undefined {
  if (typeof note === "object") throw Error("Only the start of this note was read");
  return note;
}
/** Gives the notes of these entries, whole. Those that are cut are read at once, and only those. */
export function wholeNotes(p: Pick<Project, "id">, entries: readonly Entry[], notes: Notes) {
  const cut = cutIn(entries);
  const read = cut.length ? notes(p.id, cut) : undefined;
  return (entry: Entry): string | undefined => {
    const note = noteOn(entry);
    return typeof note === "object" ? uncut(read?.get(entry.revision) ?? note) : note;
  };
}
/**
 * What a damaged catalog still gives of these notes, for the export, which is needed most then. The
 * others get what is there of them, and say that the rest is missing.
 */
export const whatIsLeft =
  (p: Project, notes: Notes): Notes =>
  (id, revisions) => {
    const read = (some: readonly number[]): ReturnType<Notes> => {
      try {
        return notes(id, some);
      } catch {
        return new Map();
      }
    };
    const all = read(revisions);
    const entries = new Map(p.history.map((entry) => [entry.revision, entry]));
    return new Map(
      revisions.map((revision) => {
        const entry = entries.get(revision);
        const cut = entry && noteOn(entry);
        const note = all.get(revision) ?? read([revision]).get(revision);
        if (typeof cut !== "object" || isWhole(cut, note)) return [revision, note ?? ""];
        return [revision, `${note ?? startOf(cut)} [Hub couldn't read the rest of this note.]`];
      }),
    );
  };
/** A project with every note whole, for what leaves Hub: the export, and a catalog that is printed. */
export function withNotes(p: Project, notes: Notes): Project {
  const noteOf = wholeNotes(p, p.history, notes);
  const history = p.history.map((entry) =>
    typeof noteOn(entry) === "object" && entry.work
      ? { ...entry, work: { ...entry.work, note: noteOf(entry) } as typeof entry.work }
      : entry,
  );
  return { ...p, history };
}
