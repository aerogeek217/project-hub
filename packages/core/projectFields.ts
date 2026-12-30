import type { Fields } from "../contracts";
import { display, historical, labelIds, type Preferences } from "../contracts/preferences";
import { dayOf } from "./dates";

/*
 * What the owner fills in about a project (B134): what each field is called, how it reads, and
 * what a form may write when the project has changed since it opened. Pure.
 */

export type FieldName = keyof Fields;
export const fieldNames = {
  title: "Title",
  key: "Issue prefix",
  status: "Status",
  priority: "Priority",
  brief: "Description",
  nextAction: "Next action",
  resumeConditions: "Resume when",
  revisitDate: "Reminder date",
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

/** The fields as a form has them: a text each, also for labels. No cover is none. */
export type Typed = Record<Exclude<FieldName, "cover">, string> & { cover?: string | undefined };
/** What a form for these begins with. */
export const typedFrom = (prefs: Preferences, f: Fields): Typed => ({
  ...{ title: f.title, key: f.key ?? "", status: f.status, priority: f.priority },
  ...{ brief: f.brief, nextAction: f.nextAction, resumeConditions: f.resumeConditions },
  ...{ revisitDate: f.revisitDate ?? "", cover: f.cover },
  categories: f.categories.map((id) => display(prefs.categories, id)).join(", "),
  tags: f.tags.map((id) => display(prefs.tags, id)).join(", "),
});
/** What a form with that in it says. */
export const fieldsFrom = (prefs: Preferences, typed: Typed): Fields => ({
  ...typed,
  key: typed.key.trim() || undefined,
  revisitDate: typed.revisitDate || null,
  categories: labelIds(prefs.categories, typed.categories),
  tags: labelIds(prefs.tags, typed.tags),
});
export const fieldList = Object.keys(fieldNames) as FieldName[];
/** Whether a form holds the same as another. */
export const sameTyped = (a: Typed, b: Typed) => fieldList.every((name) => a[name] === b[name]);
/**
 * What the owner changed in a form that began with `was`, for the fields as they were then. A label
 * that Hub shows by another name by now reads as another, though nobody touched it (B134).
 */
export function editedIn(prefs: Preferences, opened: Fields, was: Typed, typed: Typed) {
  const changed = changedIn(opened, fieldsFrom(prefs, typed));
  for (const name of fieldList) if (typed[name] === was[name]) delete changed[name];
  return changed;
}

/** A text box has one kind of line ending, whatever the stored text has. */
const plain = (value: unknown) =>
  JSON.stringify(typeof value === "string" ? value.replace(/\r\n?/g, "\n") : (value ?? null));

/** What the owner changed in a form since it opened. Only that is theirs to write. */
export function changedIn(opened: Fields, typed: Fields): Partial<Fields> {
  const theirs = fieldList.filter((name) => plain(opened[name]) !== plain(typed[name]));
  return Object.fromEntries(theirs.map((name) => [name, typed[name]]));
}
/** Which of those say something else by now than when the form opened, and than what they typed. */
export const clashes = (opened: Fields, changed: Partial<Fields>, now: Fields): FieldName[] =>
  fieldList.filter(
    (name) =>
      name in changed &&
      plain(now[name]) !== plain(opened[name]) &&
      plain(now[name]) !== plain(changed[name]),
  );
/** Whether all of it is there already. */
export const isThere = (changed: Partial<Fields>, now: Fields) =>
  fieldList.every((name) => !(name in changed) || plain(now[name]) === plain(changed[name]));
