import type { Fields } from "../contracts";
import { display, historical, type Preferences } from "../contracts/preferences";
import { dayOf } from "./dates";

/*
 * What the owner fills in about a project (B134): what each field is called, how it reads, and
 * what a form may write when the project has changed since it opened. Pure.
 */

export type FieldName = keyof Fields;
export const fieldNames = {
  title: "Title",
  key: "Letters in front of the number",
  status: "Status",
  priority: "Priority",
  brief: "What it's for",
  nextAction: "Next action",
  resumeConditions: "When to continue",
  revisitDate: "Come back to it on",
  categories: "Categories",
  tags: "Tags",
  cover: "Cover",
} as const satisfies Record<FieldName, string>;

/** How a field reads. Nothing is an empty text. */
export function fieldText(prefs: Preferences, f: Fields, name: FieldName): string {
  const names = (group: "categories" | "tags") =>
    f[group].map((id) => display(prefs[group], id)).join(", ");
  switch (name) {
    case "status":
      return historical(prefs, "statuses", f.status);
    case "priority":
      return historical(prefs, "priorities", f.priority);
    case "categories":
    case "tags":
      return names(name);
    case "revisitDate":
      return f.revisitDate ? dayOf(`${f.revisitDate}T00:00:00`) : "";
    case "cover":
      return f.cover ? "a picture" : "";
    default:
      return f[name] ?? "";
  }
}

/** A text box has one kind of line ending, whatever the stored text has. */
const plain = (value: unknown) =>
  JSON.stringify(typeof value === "string" ? value.replace(/\r\n?/g, "\n") : (value ?? null));
const names = Object.keys(fieldNames) as FieldName[];

/** What the owner changed in a form since it opened. Only that is theirs to write. */
export function changedIn(opened: Fields, typed: Fields): Partial<Fields> {
  const theirs = names.filter((name) => plain(opened[name]) !== plain(typed[name]));
  return Object.fromEntries(theirs.map((name) => [name, typed[name]]));
}
/** Which of those say something else by now than when the form opened, and than what they typed. */
export const clashes = (opened: Fields, changed: Partial<Fields>, now: Fields): FieldName[] =>
  names.filter(
    (name) =>
      name in changed &&
      plain(now[name]) !== plain(opened[name]) &&
      plain(now[name]) !== plain(changed[name]),
  );
/** Whether all of it is there already. */
export const isThere = (changed: Partial<Fields>, now: Fields) =>
  names.every((name) => !(name in changed) || plain(now[name]) === plain(changed[name]));
