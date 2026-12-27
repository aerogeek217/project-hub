import type { Project } from "../contracts";
import { launchEvent } from "../contracts/launches";
import { locationDelta } from "../contracts/locations";

/*
 * What of a project's history belongs to the computer (B104, ADR 0092): where a folder was, and what
 * a named launch left. The history and the saved state have only a marker in its place, `computer`
 * with the kind, so that they hold no path. The rest is in a table of the computer (packages/sqlite,
 * computer.ts), and whoever reads a project from the catalog gets both together again.
 */
type Entry = Project["history"][number];
const kinds = ["location", "launch"] as const;
export type Kind = (typeof kinds)[number];

/** The same with other fields in the place of one, so that the rest of it stays as it was written. */
const inPlace = (of: object, key: string, by: object) =>
  Object.fromEntries(
    Object.entries(of).flatMap((field) => (field[0] === key ? Object.entries(by) : [field])),
  );
/**
 * An entry or a line with the marker alone, and what the computer keeps of it. Hub never wrote one
 * with both, and a marker says one thing. So such an entry stays as it is, and is never sent.
 */
export function apart<T extends object>(entry: T): { entry: T; kind?: Kind; detail?: unknown } {
  const has: { readonly [K in Kind]?: unknown } = entry;
  const [kind, more] = kinds.filter((one) => has[one] !== undefined);
  if (!kind || more) return { entry };
  return { entry: inPlace(entry, kind, { computer: kind }) as T, kind, detail: has[kind] };
}
const isElsewhere = (detail: unknown) =>
  !!detail && typeof detail === "object" && "elsewhere" in detail && detail.elsewhere === true;
/** An entry with what the computer kept of it, which has to be of the kind that the marker says. */
export function together(entry: Entry, detail: unknown): Entry {
  const { computer } = entry;
  // Of one that another computer wrote this one knows no more than the marker says (B106).
  if (!computer || isElsewhere(detail)) return entry;
  const kept = computer === "location" ? locationDelta.parse(detail) : launchEvent.parse(detail);
  return inPlace(entry, "computer", { [computer]: kept }) as Entry;
}
