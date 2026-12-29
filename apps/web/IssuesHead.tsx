import { type ReactNode, useLayoutEffect, useRef } from "react";

/** The views of Issues (W21, B133, B152). The first one keeps the ID that saved links have. */
export const issueViews = {
  picture: "Epics",
  list: "List",
  board: "Board",
  backlog: "Backlog",
} as const;
export type IssuesView = keyof typeof issueViews;

/** For what stays above a page. What sticks below it, and what scrolls there, knows how high it is. */
export function useHeadHeight() {
  const head = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const { style } = document.documentElement;
    const watch = new ResizeObserver(() => {
      style.setProperty("--issues-head", `${head.current?.offsetHeight ?? 0}px`);
    });
    if (head.current) watch.observe(head.current);
    return () => {
      watch.disconnect();
      style.removeProperty("--issues-head");
    };
  }, []);
  return head;
}

/**
 * What stays above every view of Issues: its name, the views, and in the second line what the open
 * one is about or what narrows it down, with how much shows. The epics have no such line.
 */
export function IssuesHead({
  crumbs,
  top,
  line,
  view,
  show,
  hint,
  pick,
  filters,
  size = "",
  left,
  newer,
  actions,
}: {
  crumbs: ReactNode;
  /** What is set for the project, where the page is about one alone (B203). */
  top?: ReactNode;
  /** Under the views: what isn't as usual with that project. */
  line?: ReactNode;
  view: IssuesView;
  show: (view: IssuesView) => void;
  hint?: ReactNode;
  /** The one choice there is where nothing else narrows it down. */
  pick?: ReactNode;
  filters?: ReactNode;
  /** How much shows. */
  size?: string;
  /** What the choice of projects leaves out. */
  left?: ReactNode;
  /** Shows what has changed since the page was drawn, while the owner is in it. */
  newer: { on: boolean; show: () => void };
  actions?: ReactNode;
}) {
  const views = useRef<HTMLElement>(null);
  const head = useHeadHeight();
  return (
    <header className="issues-head" ref={head}>
      <div className="issues-top">
        {crumbs}
        {top}
        <nav aria-label="Views of issues" ref={views}>
          {(Object.keys(issueViews) as IssuesView[]).map((one) => (
            <button key={one} type="button" aria-pressed={view === one} onClick={() => show(one)}>
              {issueViews[one]}
            </button>
          ))}
        </nav>
        <span role="status">
          {/* It has its place also while there is nothing new, so nothing moves when it comes. */}
          <button
            type="button"
            className="newer"
            data-on={newer.on}
            onClick={() => {
              newer.show();
              // It is gone then, and the focus stays in the page.
              views.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
            }}
          >
            Show new changes
          </button>
        </span>
        {!filters && actions}
      </div>
      {line}
      {(hint || filters || size) && (
        <div className="issues-hint">
          {filters}
          {pick}
          {hint && <p>{hint}</p>}
          <p className="issues-size">
            <span role="status">{size}</span>
          </p>
          {filters && actions}
        </div>
      )}
      {left}
    </header>
  );
}
