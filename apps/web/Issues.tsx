import {
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import { barWords } from "../../packages/core/backlog";
import { type Choice, leftOutWords, nothingMore } from "../../packages/core/choice";
import type { SessionHold } from "../../packages/core/harness";
import { ideaList } from "../../packages/core/ideas";
import { freshFilters } from "../../packages/core/issuesBoard";
import {
  anyIssue,
  boardType,
  countWords,
  type Filters,
  firstSort,
  type IssueRow,
  looseWords,
  noFilters,
  noneWords,
  type Sort,
} from "../../packages/core/issuesPage";
import {
  asksOf,
  type Drawn,
  drawnNext,
  type IssuesFrom,
  type IssuesView as IssuesShown,
  issuesAtOnce,
  issuesView,
  leftOf,
  seenOfIssues,
} from "../../packages/core/issuesView";
import { localDay } from "../../packages/core/work";
import { load } from "./catalog";
import { focusRow } from "./focusRow";
import { IssueBacklog, nothingNext } from "./IssueBacklog";
import { boardStep, IssueBoard } from "./IssueBoard";
import { IssueFilters } from "./IssueFilters";
import { IssueList, listStep } from "./IssueList";
import type { IssueMoves } from "./IssueMoves";
import { IssuesHead, type IssuesView } from "./IssuesHead";
import { Picture, type PictureDesk } from "./Picture";
import { messages } from "./refusals";
import { Config } from "./Settings";
import { AgentWorkSwitch, type Beside } from "./Shell";
import { SureDialog } from "./SureDialog";
import { LeftOutLine } from "./TopBar";
import { useRows } from "./useRows";
import { useStill } from "./useStill";
import "./issues.css";

const nothing: ReadonlyMap<string, number> = new Map();
/** How many of each project the backlog shows at first, among several projects and on its own. */
const backlogFew = 5;
const backlogMost = 50;

/** What the owner set on Issues. The app keeps it, so the page comes back as they left it. */
export function useIssues() {
  const [view, show] = useState<IssuesView>("list");
  const [filters, setFilters] = useState(noFilters);
  const [sort, setSort] = useState(firstSort);
  /** The one that shows although the filters hide it, until they are changed. */
  const [shown, reveal] = useState<string>();
  const [rows, setRows] = useState(listStep);
  const [cards, setCards] = useState(nothing);
  /** How many rows of a project the backlog shows at least, by its ID. */
  const [reached, setReached] = useState(nothing);
  /** The status the board shows where there is only room for one. */
  const [column, setColumn] = useState<string>();
  return {
    ...{ view, show, filters, sort, shown, reveal, rows, cards, reached, column, setColumn },
    filter(next: Filters) {
      setFilters(next);
      reveal(undefined);
      setRows(listStep);
      setCards(nothing);
    },
    setSort(next: Sort) {
      setSort(next);
      setRows(listStep);
    },
    moreRows: () => setRows((n) => n + listStep),
    moreCards: (of: string) =>
      setCards((had) => new Map(had).set(of, (had.get(of) ?? boardStep) + boardStep)),
    reach: (project: string, rows: number) =>
      setReached((had) => new Map(had).set(project, Math.max(rows, had.get(project) ?? 0))),
  };
}
type Props = {
  state: ReturnType<typeof useIssues>;
  /** The projects to show, and the way back to all of them. */
  choice: Choice;
  showAll: () => void;
  projects: Project[];
  /** What the panel shows, which is marked here. */
  beside: Beside | undefined;
  openItem: (p: Project, item: string) => void;
  /** Agents' own issues show only with their switch on (B59). */
  agentWork: boolean;
  showAgentWork: (shown: boolean) => void;
  moves: IssueMoves;
  update: (p: Project) => void;
  /** Agents' sessions by project, for what they ask of the owner. */
  holds: ReadonlyMap<string, readonly SessionHold[]>;
  now: number;
  crumbs: ReactNode;
};
/**
 * The issues of the chosen projects (W21): the big picture (B132), a list, a board by status and the
 * backlog (B133). An issue opens in the panel (B127).
 */
export function Issues({
  refresh,
  picture,
  ...props
}: Props & { refresh: (ps: Project[]) => void; picture: PictureDesk }) {
  const { state } = props;
  const [error, say] = useState("");
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    let live = true;
    load().then(
      (rows) => live && latest.current(rows),
      () => live && say(messages.storage),
    );
    return () => {
      live = false;
    };
  }, []);
  const failed = error && <p role="alert">{error}</p>;
  if (state.view !== "picture")
    return <Views {...props} tab={state.view} failed={failed} entries={picture.entries} />;
  const { projects, choice, showAll, beside, openItem, crumbs } = props;
  return (
    <Picture
      {...picture}
      {...{ projects, choice, showAll, beside, openItem }}
      head={(hint, size, newer) => (
        <>
          <IssuesHead {...{ crumbs, hint, size, newer }} view={state.view} show={state.show} />
          {failed}
        </>
      )}
    />
  );
}

/** The list, the board and the backlog, which share their head and stay still while the owner reads. */
function Views({
  tab,
  failed,
  entries,
  state,
  choice,
  showAll,
  projects,
  beside,
  openItem,
  agentWork: steps,
  showAgentWork,
  moves,
  update,
  holds,
  now,
  crumbs,
}: Props & {
  tab: Exclude<IssuesView, "picture">;
  failed: ReactNode;
  /** The ideas that belong to no project, which are kept apart from the issues. */
  entries: PictureDesk["entries"];
}) {
  const { stages, priorities, statuses, kinds, review } = useContext(Config);
  const { filters, sort, shown, reached, cards, rows } = state;
  /** The card or the row the owner drags. */
  const [held, hold] = useState<IssueRow>();
  const today = localDay(new Date(now));
  const { doing, placing } = moves;
  const most = useCallback(
    (project: string, several: boolean) =>
      Math.max(reached.get(project) ?? 0, several ? backlogFew : backlogMost),
    [reached],
  );
  // Sessions are read every few seconds, and what they ask is mostly the same.
  const said = JSON.stringify(asksOf(holds));
  const asks = useMemo(() => new Map<string, string>(JSON.parse(said)), [said]);
  const latest = useMemo(() => {
    const from: IssuesFrom = {
      ...{ tab, projects, choice, filters, sort, steps, shown, today, now, doing, placing, most },
      asks,
      prefs: { stages, priorities, statuses },
    };
    return { from, view: issuesView(from) };
  }, [
    tab,
    projects,
    choice,
    filters,
    sort,
    steps,
    shown,
    today,
    now,
    doing,
    placing,
    most,
    asks,
    stages,
    priorities,
    statuses,
  ]);
  /** Only what is drawn, since nothing further down can move what the owner reads. */
  const depth = tab === "board" ? Math.max(boardStep, ...cards.values()) : rows;
  const seen = ({ view, from }: { view: IssuesShown; from: IssuesFrom }) =>
    seenOfIssues(view, {
      rows: depth,
      asks: from.asks,
      words: (row) => barWords(row, { standard: review, now })?.text,
    });
  const { value, newer, reads, show, within } = useStill(latest, {
    own: (had, next) => issuesAtOnce(had.from, next.from),
    same: (had, next) => seen(had) === seen(next),
    busy: !!held,
    also: ".issue-panel",
  });
  const looseIn = useMemo(() => ideaList([], entries ?? []).ideas.length, [entries]);
  const drawn = useRef<Drawn>(undefined);
  const anew = useRef(false);
  const next = drawnNext(drawn.current, value, { reads, anew: anew.current });
  useEffect(() => {
    drawn.current = next;
    anew.current = false;
  });
  const box = within.ref;
  useRows(box);

  const { view } = value;
  const drawnAsks = value.from.asks;
  const list = view.tab === "list" ? view.list : undefined;
  const board = view.tab === "board" ? view.board : undefined;
  const backlog = view.tab === "backlog" ? view.backlog : undefined;
  const { asked, hidden } = list ?? board ?? {};
  const ideasToo = filters.type === "idea" || filters.type === "all";
  const loose = list && !asked && !choice.size && ideasToo ? looseIn : 0;
  const several = (choice.size || projects.length) > 1;
  /** The project as it is now, and not as it was when the page was drawn. */
  const latestOf = (p: Project) => projects.find(({ id }) => id === p.id) ?? p;
  const opens = {
    isOpen: (row: IssueRow) => beside?.project === row.project.id && beside.item === row.item.id,
    open: (row: IssueRow) => openItem(latestOf(row.project), row.item.id),
  };
  /** The list, narrowed down to what a line on the board counts, with the focus on the first row. */
  const toList = (narrow: Filters) =>
    focusRow(box, () => {
      state.filter(narrow);
      state.show("list");
    });
  const type = backlog ? "work" : board ? boardType(filters.type) : filters.type;
  const { count, steps: own } = list ?? board ?? { count: backlog?.count ?? 0, steps: 0 };
  return (
    <section className="issues-page" data-tab={tab} aria-label="Issues" {...within}>
      <IssuesHead
        crumbs={crumbs}
        view={tab}
        show={state.show}
        hint={
          backlog &&
          `${several ? "In each project, agents" : "Agents"} start with the first one that's ready. Drag an issue to change the order, or use the arrows.`
        }
        filters={
          !backlog && (
            <IssueFilters
              projects={projects}
              board={!!board}
              filters={filters}
              set={state.filter}
              sort={sort}
              setSort={state.setSort}
              steps={steps}
              use={(saved) => {
                state.filter(saved.filters);
                state.setSort(saved.sort);
                state.show(saved.tab);
                showAgentWork(saved.steps);
              }}
            />
          )
        }
        size={countWords(count, own, type, kinds)}
        left={
          choice.size > 0 && (
            <LeftOutLine words={leftOutWords(leftOf(view)) || nothingMore} all={showAll} />
          )
        }
        newer={{
          on: newer || next.more,
          show: () => {
            anew.current = true;
            show();
          },
        }}
        actions={!backlog && <AgentWorkSwitch shown={steps} show={showAgentWork} />}
      />
      {failed}
      {asked && (
        <p className="issue-asked">
          <span role="status">{asked.text}</span>{" "}
          {asked.row && (
            <button
              type="button"
              className="text-link"
              onClick={() => {
                const { row } = asked;
                if (!row) return;
                // Nothing that isn't planned has a column, so on the board it only opens.
                if (!board || !row.away) state.reveal(row.id);
                opens.open(row);
              }}
            >
              Show it
            </button>
          )}
        </p>
      )}
      {hidden && (
        <p className="issue-asked">
          <span role="status">{hidden.text}</span>{" "}
          <button
            type="button"
            className="text-link"
            onClick={() =>
              focusRow(box, () => {
                const { show } = hidden;
                state.filter(show.filters);
                if (show.list) state.show("list");
                if (show.steps !== steps) showAgentWork(show.steps);
              })
            }
          >
            Show {hidden.one ? "it" : "them"}
          </button>
        </p>
      )}
      {list &&
        (next.rows.length ? (
          <IssueList
            rows={next.rows}
            box={box}
            several={several}
            most={rows}
            more={state.moreRows}
            sort={sort}
            setSort={state.setSort}
            now={now}
            today={today}
            asks={drawnAsks}
            {...opens}
          />
        ) : (
          !asked &&
          !hidden && <p className="issue-none">{noneWords(projects.length, anyIssue(projects))}</p>
        ))}
      {loose > 0 && (
        <p className="issue-loose dim">
          {looseWords(loose)}{" "}
          <button type="button" className="text-link" onClick={() => state.show("picture")}>
            Show in the big picture
          </button>
        </p>
      )}
      {board && (
        <IssueBoard
          board={board}
          box={box}
          several={several}
          most={(id) => cards.get(id) ?? boardStep}
          more={state.moreCards}
          column={state.column}
          setColumn={state.setColumn}
          held={held}
          hold={hold}
          move={async ({ project, item }, to) => {
            show();
            await moves.move(latestOf(project), item.id, to, item.stageId ?? item.stage);
          }}
          toOlder={(status) => toList({ ...filters, type: boardType(filters.type), status })}
          toFresh={() => toList(freshFilters(filters))}
          today={today}
          asks={drawnAsks}
          {...opens}
        />
      )}
      {backlog &&
        (backlog.groups.length ? (
          <IssueBacklog
            backlog={backlog}
            several={several}
            box={box}
            held={held}
            hold={hold}
            today={latestOf}
            moves={moves}
            update={update}
            now={now}
            day={today}
            reach={state.reach}
            {...opens}
          />
        ) : (
          <p className="issue-none">{projects.length ? nothingNext : noneWords(0, false)}</p>
        ))}
      {moves.asks && (
        <SureDialog {...moves.asks} yes="Open it again" no="Leave it done" key={moves.asks.text} />
      )}
    </section>
  );
}
