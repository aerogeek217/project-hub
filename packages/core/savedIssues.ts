import type { Project } from "../contracts";
import type { Preferences } from "../contracts/preferences";
import { type Filters, firstSort, noFilters, type Sort, statusIds, typeIds } from "./issuesPage";
import { epicsOf, pictureId } from "./picture";
import { listed } from "./requests";

/*
 * The views of the issues the owner saved under a name (W21, B133): the filters, the order and which
 * view it is. The window keeps them, as it keeps those of the projects, and never the store. Pure.
 */
export const savedTabs = ["list", "board"] as const;
export type SavedIssues = {
  name: string;
  tab: (typeof savedTabs)[number];
  filters: Filters;
  sort: Sort;
  steps: boolean;
};
export const nameMost = 80;
const sorts: readonly Sort["by"][] = ["key", "title", "status", "priority", "who", "changed"];

const text = (value: unknown, max = 240) =>
  typeof value === "string" && value.length <= max ? value : undefined;
const part = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};
/** What was saved, as far as it can be read. Anything else in there is left out. */
export function readSaved(stored: string | null): SavedIssues[] {
  let all: unknown;
  try {
    all = JSON.parse(stored ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(all)) return [];
  return all.flatMap((one): SavedIssues[] => {
    const { name, tab, filters, sort, steps } = part(one);
    const called = text(name, nameMost)?.trim();
    const view = savedTabs.find((id) => id === tab);
    if (!called || !view) return [];
    const { type, status, who, epic, words } = part(filters);
    const { by, down } = part(sort);
    const order = sorts.find((id) => id === by);
    return [
      {
        name: called,
        tab: view,
        filters: {
          type: text(type) ?? noFilters.type,
          status: text(status) ?? noFilters.status,
          who: text(who) ?? noFilters.who,
          // One that was saved before there was this choice has none.
          epic: text(epic) ?? noFilters.epic,
          words: text(words) ?? noFilters.words,
        },
        sort: order ? { by: order, down: down === true } : firstSort,
        steps: steps === true,
      },
    ];
  });
}
/** One more, or in place of the one with that name. */
export const withSaved = (had: readonly SavedIssues[], view: SavedIssues) => [
  ...had.filter(({ name }) => name !== view.name),
  view,
];

const isOneOf = (ids: readonly string[], id: string) => ids.includes(id);
/** A saved view with what is still there, and in words what it had that is gone. */
export function openSaved(
  { filters, ...view }: SavedIssues,
  {
    kinds,
    stages,
    lanes,
  }: Pick<Preferences, "kinds" | "stages"> & Partial<Pick<Preferences, "lanes">>,
  projects: readonly Project[],
): { view: SavedIssues; gone?: string } {
  const type = isOneOf(typeIds, filters.type) || kinds.some(({ id }) => id === filters.type);
  const status =
    isOneOf(statusIds, filters.status) ||
    [...stages, ...(lanes ?? [])].some(({ id }) => id === filters.status);
  const epic =
    ["any", "none"].includes(filters.epic) ||
    projects.some((p) => epicsOf(p).some(({ id }) => pictureId(p, id) === filters.epic));
  const lost = [
    ...(type ? [] : ["type"]),
    ...(status ? [] : ["status"]),
    ...(epic ? [] : ["epic"]),
  ];
  return {
    view: {
      ...view,
      filters: {
        ...filters,
        ...(type ? {} : { type: noFilters.type }),
        ...(status ? {} : { status: noFilters.status }),
        ...(epic ? {} : { epic: noFilters.epic }),
      },
    },
    ...(lost.length
      ? {
          gone: `The ${listed(lost.map((one, i) => (i ? `the ${one}` : one)))} this view was for ${lost.length > 1 ? "are" : "is"} gone, so it shows more than before.`,
        }
      : {}),
  };
}
