import { useState } from "react";
import {
  type Filters,
  firstSort,
  type IssueRow,
  noFilters,
  type Sort,
} from "../../packages/core/issuesPage";
import { boardStep } from "./IssueBoard";
import { listStep } from "./IssueList";
import type { IssuesView } from "./IssuesHead";

type Look = {
  view: IssuesView;
  filters: Filters;
  sort: Sort;
  /** The one that shows although the filters hide it, until they are changed. */
  shown?: IssueRow["id"] | undefined;
  rows: number;
  cards: ReadonlyMap<string, number>;
  /** How many rows of a project the backlog shows at least, by its ID. */
  reached: ReadonlyMap<string, number>;
  /** The status the owner chose on the board, where there is only room for one. */
  column?: string | undefined;
  /**
   * What the owner had before something else led here, which is theirs (B134). Of what they have
   * changed since, there is nothing to bring back.
   */
  before?: { view?: IssuesView | undefined; filters?: Filters | undefined } | undefined;
  /** The project whose open issues were counted, while the filters show just those. */
  counted?: string | undefined;
};
const nothing: ReadonlyMap<string, number> = new Map();
/** Where the list and the board are at their start again. */
const top = { shown: undefined, rows: listStep, cards: nothing } as const;
const start: Look = {
  ...{ view: "list", filters: noFilters, sort: firstSort, reached: nothing },
  ...top,
};

/**
 * What the owner set on Issues, and on the page of each project by its ID (B133, B134). The app
 * keeps it, so each comes back as they left it.
 */
export function useIssues() {
  const [looks, set] = useState<ReadonlyMap<string, Look>>(new Map());
  return (of = "") => {
    const change = (how: (had: Look) => Partial<Look>) =>
      set((all) => {
        const had = all.get(of) ?? start;
        return new Map(all).set(of, { ...had, ...how(had) });
      });
    const more = (map: ReadonlyMap<string, number>, key: string, to: (n: number) => number) =>
      new Map(map).set(key, to(map.get(key) ?? 0));
    return {
      ...(looks.get(of) ?? start),
      show: (view: IssuesView) =>
        change(({ before }) => ({ view, before: before && { ...before, view: undefined } })),
      filter: (filters: Filters) =>
        change(({ before }) => ({
          ...{ filters, counted: undefined, ...top },
          before: before && { ...before, filters: undefined },
        })),
      /**
       * What leads here from another page shows a view of its own, and for a count exactly what was
       * counted in that project. `back` gives the owner theirs again.
       */
      lead: (view: IssuesView, counted?: string) =>
        change(({ before, ...had }) => ({
          view,
          before: {
            view: before?.view ?? had.view,
            filters: before?.filters ?? (counted ? had.filters : undefined),
          },
          ...(counted ? { filters: noFilters, counted, ...top } : {}),
        })),
      back: () =>
        change(({ before, ...had }) => ({
          view: before?.view ?? had.view,
          ...(before?.filters ? { filters: before.filters, counted: undefined, ...top } : {}),
          before: undefined,
        })),
      setSort: (sort: Sort) => change(() => ({ sort, rows: listStep })),
      reveal: (shown: string) => change(() => ({ shown })),
      setColumn: (column: string) => change(() => ({ column })),
      moreRows: () => change(({ rows }) => ({ rows: rows + listStep })),
      moreCards: (column: string) =>
        change(({ cards }) => ({
          cards: more(cards, column, (n) => (n || boardStep) + boardStep),
        })),
      reach: (project: string, rows: number) =>
        change(({ reached }) => ({ reached: more(reached, project, (n) => Math.max(rows, n)) })),
    };
  };
}
export type IssuesState = ReturnType<ReturnType<typeof useIssues>>;
