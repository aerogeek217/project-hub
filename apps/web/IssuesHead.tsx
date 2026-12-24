import { type ReactNode, useRef } from "react";

/** The views of Issues (W21). The board and the backlog come with B133. */
export const issueViews = { picture: "Big picture", list: "List" } as const;
export type IssuesView = keyof typeof issueViews;

/** What stays above every view of Issues: its name, the views, and what the open one says of itself. */
export function IssuesHead({
  crumbs,
  view,
  show,
  hint,
  size,
  newer,
  actions,
}: {
  crumbs: ReactNode;
  view: IssuesView;
  show: (view: IssuesView) => void;
  hint?: ReactNode;
  size?: string;
  /** Shows what has changed since the page was drawn, while the owner is in it. */
  newer?: { on: boolean; show: () => void };
  actions?: ReactNode;
}) {
  const views = useRef<HTMLElement>(null);
  return (
    <header className="issues-head">
      <div className="issues-top">
        {crumbs}
        <nav aria-label="Views of issues" ref={views}>
          {(Object.keys(issueViews) as IssuesView[]).map((one) => (
            <button key={one} type="button" aria-pressed={view === one} onClick={() => show(one)}>
              {issueViews[one]}
            </button>
          ))}
        </nav>
        {actions && <div className="actions">{actions}</div>}
      </div>
      {hint && (
        <div className="issues-hint">
          <p>{hint}</p>
          <div className="issues-size">
            {newer && (
              <span role="status">
                {/* It has its place also while there is nothing new, so nothing moves when it comes. */}
                <button
                  type="button"
                  data-on={newer.on}
                  onClick={() => {
                    newer.show();
                    // It is gone then, and the focus stays in the page.
                    views.current?.querySelector<HTMLElement>("[aria-pressed=true]")?.focus();
                  }}
                >
                  Changed since. Show
                </button>
              </span>
            )}
            <p>{size}</p>
          </div>
        </div>
      )}
    </header>
  );
}
