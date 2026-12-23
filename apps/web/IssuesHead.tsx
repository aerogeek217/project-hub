import type { ReactNode } from "react";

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
  actions,
}: {
  crumbs: ReactNode;
  view: IssuesView;
  show: (view: IssuesView) => void;
  hint?: ReactNode;
  size?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="issues-head">
      <div className="issues-top">
        {crumbs}
        <nav aria-label="Views of issues">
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
          <p className="issues-size">{size}</p>
        </div>
      )}
    </header>
  );
}
