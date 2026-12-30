import { ArrowDown, ArrowUp } from "lucide-react";
import { type MouseEvent, type RefObject, useContext } from "react";
import { display } from "../../packages/contracts/preferences";
import { dayOf } from "../../packages/core/dates";
import {
  goneWords,
  type IssueRow,
  type Listed,
  noteOf,
  overdue,
  placeName,
  type Sort,
  type SortBy,
  sortOn,
  whoWords,
} from "../../packages/core/issuesPage";
import { pictureId } from "../../packages/core/picture";
import { focusRow } from "./focusRow";
import { IssueSign } from "./IssueSign";
import { Config } from "./Settings";
import { ProjectDot } from "./TopBar";
import { agoFrom } from "./time";
import { Connected } from "./Waiting";

/** How the page opens a row, and which one is open in the panel. */
export type Opens = { isOpen: (row: IssueRow) => boolean; open: (row: IssueRow) => void };
/** Something so small beside a title that it says it all when it is pointed at, where it was cut. */
export const Note = ({
  text,
  wait,
  ready,
  stuck,
}: {
  text: string;
  wait?: boolean | undefined;
  /** Only someone to go on with it is missing, so it stands out (B182). */
  ready?: boolean | undefined;
  /** It has stopped, as its own page says in red (PH-118). */
  stuck?: boolean | undefined;
}) => (
  <small
    data-tone={wait ? "wait" : stuck ? "late" : undefined}
    data-ready={ready || undefined}
    title={text}
  >
    {text}
  </small>
);

const heads: { by: SortBy; name: string }[] = [
  { by: "key", name: "Issue" },
  { by: "title", name: "Title" },
  { by: "status", name: "Status" },
  { by: "priority", name: "Priority" },
  { by: "who", name: "Assignee" },
  { by: "changed", name: "Changed" },
];
/** A date at noon, so no time zone moves it to another day. */
const dayNamed = (date: string, today: string) =>
  dayOf(`${date}T12:00:00`, { now: `${today}T12:00:00` });

/** When an issue is due: that it is late always, and any other date only when nothing else is said. */
export function DueNote({ row, today, alone }: { row: IssueRow; today: string; alone: boolean }) {
  const { due } = row.item;
  if (!due || !row.open || row.away) return null;
  if (overdue(row, today)) return <small data-tone="late">Was due {dayNamed(due, today)}</small>;
  return alone && <small>Due {dayNamed(due, today)}</small>;
}
/**
 * What a row waits for, what its session asks and when it is due, in a few words. Where a row still
 * stands although it belongs elsewhere by now, that comes after what waits for the owner.
 */
export function IssueNotes({
  row,
  today,
  now,
  asks,
}: {
  row: Listed;
  today: string;
  now: number;
  /** What agents' sessions ask of the owner, by row. */
  asks: ReadonlyMap<string, string>;
}) {
  const { review } = useContext(Config);
  const there = useContext(Connected);
  if (row.gone) return <Note text={goneWords} />;
  const note = noteOf(row, { standard: { review, now }, there });
  const asked = asks.get(row.id);
  return (
    <>
      {note && <Note {...note} />}
      {asked && <Note text={asked} wait />}
      {row.moved && <Note text={row.moved} />}
      <DueNote row={row} today={today} alone={!note && !asked} />
      {row.inText && <small>Found in the description</small>}
    </>
  );
}
/** The epic a row is in, cut to fit. With only one epic in view (`of`) that says nothing new. */
export function EpicName({ row, of }: { row: Listed; of: string }) {
  if (!row.epic || row.gone || of === pictureId(row.project, row.epic.id)) return null;
  return (
    <small className="issue-epic" title={`In the epic ${row.epic.title}`}>
      <bdi>{row.epic.title}</bdi>
    </small>
  );
}
/** The title of an issue, which opens it. The whole row or card is the place to press. */
export function PickIssue({ row, isOpen, open }: { row: Listed } & Opens) {
  return (
    <button
      type="button"
      className="pick"
      data-pick
      data-nav={`item:${row.item.id}`}
      title={row.item.title}
      aria-current={isOpen(row) || undefined}
      // It can have the focus as its issue goes, so it stays a button.
      aria-disabled={row.gone}
      onClick={() => row.gone || open(row)}
    >
      <bdi>{row.item.title}</bdi>
    </button>
  );
}

/** Presses the button of the row, which then has the focus to come back to. */
function press(e: MouseEvent<HTMLElement>) {
  const pick = e.currentTarget.closest("[data-row]")?.querySelector<HTMLElement>("[data-pick]");
  pick?.focus();
  pick?.click();
}

/** The issues as a list (W21, B133). A click on a head sorts it, and on a row opens the issue. */
export function IssueList({
  rows,
  box,
  several,
  most,
  more,
  sort,
  setSort,
  now,
  today,
  asks,
  epic,
  ...opens
}: {
  rows: readonly Listed[];
  /** The page, where the focus goes to the first of the rows that come with more. */
  box: RefObject<HTMLElement | null>;
  /** Whether the rows can be of more than one project, and say which. */
  several: boolean;
  /** How many are drawn, and the way to more of them. */
  most: number;
  more: () => void;
  sort: Sort;
  setSort: (sort: Sort) => void;
  now: number;
  today: string;
  asks: ReadonlyMap<string, string>;
  /** The epic that everything here is in, as the filters have it. */
  epic: string;
} & Opens) {
  const { stages, priorities, lanes } = useContext(Config);
  /** The one that matters most is told apart. */
  const [top] = priorities;
  return (
    <>
      <table className="issue-list" data-several={several || undefined}>
        <thead>
          <tr>
            {heads.map(({ by, name }) => (
              <th
                key={by}
                scope="col"
                aria-sort={sort.by === by ? (sort.down ? "descending" : "ascending") : undefined}
              >
                <button type="button" onClick={() => setSort(sortOn(sort, by))}>
                  {name}
                  {sort.by === by &&
                    (sort.down ? (
                      <ArrowDown size={13} aria-hidden="true" />
                    ) : (
                      <ArrowUp size={13} aria-hidden="true" />
                    ))}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, most).map((row) => (
            <tr
              key={row.id}
              data-row={row.id}
              data-keeps
              data-current={opens.isOpen(row) || undefined}
              data-own={!row.under || undefined}
              data-context={row.context}
            >
              <td>
                {/* It lies above the button of the row so that it can say what it is, and does the same. */}
                {/* biome-ignore lint/a11y: the button in the row is there for the keyboard */}
                <span className="issue-no" title={row.project.title} onClick={press}>
                  <IssueSign row={row} />
                  <span className="key">{row.key}</span>
                  {several && (
                    <span className="issue-of">
                      <ProjectDot id={row.project.id} /> <bdi>{row.project.title}</bdi>
                    </span>
                  )}
                </span>
              </td>
              <th scope="row">
                <div className="issue-says">
                  <PickIssue row={row} {...opens} />
                  <EpicName row={row} of={epic} />
                  <IssueNotes row={row} today={today} now={now} asks={asks} />
                </div>
              </th>
              <td>
                <span
                  className="issue-state"
                  data-stage={
                    row.away
                      ? "away"
                      : row.sign === "epic" && row.item.stage !== "Done"
                        ? "when"
                        : row.item.stage
                  }
                >
                  {placeName(row, { stages, lanes })}
                </span>
              </td>
              <td data-top={row.priority === top?.id || undefined}>
                {display(priorities, row.priority)}
              </td>
              <td data-none={!row.who || undefined}>
                <bdi>{whoWords(row.who)}</bdi>
              </td>
              <td className="dim">{row.changed && agoFrom(Date.parse(row.changed), now)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > most && (
        <button
          type="button"
          className="soft issue-more"
          onClick={() => focusRow(box, more, rows[most]?.id)}
        >
          Show {Math.min(rows.length - most, listStep)} more
        </button>
      )}
    </>
  );
}
/** How many rows the list shows at first, and how many more each time. */
export const listStep = 100;
