import {
  type ReactNode,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import { type Choice, leftOutWords, nothingMore } from "../../packages/core/choice";
import type { SessionHold } from "../../packages/core/harness";
import { ideaList } from "../../packages/core/ideas";
import { type IdeaNow, ideasWords } from "../../packages/core/ideasColumn";
import { freshFilters } from "../../packages/core/issuesBoard";
import {
  anyIssue,
  asNow,
  boardType,
  countWords,
  type Filters,
  type IssueRow,
  type Listed,
  looseWords,
  newestOf,
  noneWords,
  openCount,
} from "../../packages/core/issuesPage";
import {
  asksOf,
  type Drawn,
  drawnNext,
  type IssuesFrom,
  issuesAtOnce,
  issuesView,
  leftOf,
  placesOfIssues,
  sameFilters,
} from "../../packages/core/issuesView";
import { localDay } from "../../packages/core/work";
import { useBecomingDesk } from "./Becoming";
import { focusRow } from "./focusRow";
import { IdeasColumn, useTheirs } from "./IdeasColumn";
import { IssueBacklog, nothingNext, nothingOfIt } from "./IssueBacklog";
import { boardStep, IssueBoard, isNew } from "./IssueBoard";
import { EpicFilter, IssueFilters } from "./IssueFilters";
import { IssueList } from "./IssueList";
import type { IssueMoves } from "./IssueMoves";
import { IssuesHead, type IssuesView, issueViews } from "./IssuesHead";
import { KeepsSize } from "./KeepsSize";
import { Picture, type PictureDesk } from "./Picture";
import { Config } from "./Settings";
import { AgentWorkSwitch, type Beside } from "./Shell";
import { LeftOutLine } from "./TopBar";
import type { IssuesState } from "./useIssues";
import { useRows } from "./useRows";
import { useStill } from "./useStill";
import "./issues.css";

/** How many of each project the backlog shows at first, among several projects and on its own. */
const backlogFew = 5;
const backlogMost = 50;

type Props = {
  state: IssuesState;
  /** The projects to show, and the way to all of them. The page of a project is about that alone. */
  choice: Choice;
  showAll: (() => void) | undefined;
  projects: Project[];
  /** What the panel shows, which is marked here. */
  beside: Beside | undefined;
  openItem: (p: Project, item: string, work?: Beside["work"]) => void;
  /** Agents' own issues show only with their switch on (B59). */
  agentWork: boolean;
  showAgentWork: (shown: boolean) => void;
  moves: IssueMoves;
  update: (p: Project) => void;
  /** Agents' sessions by project, for what they ask of the owner. */
  holds: ReadonlyMap<string, readonly SessionHold[]>;
  now: number;
  crumbs: ReactNode;
  /** What is set for the project the page is about alone, and what isn't as usual with it. */
  top: ReactNode;
  line: ReactNode;
};
/**
 * The issues of the chosen projects (W21): the epics (B132, B152), a list, a board by status and the
 * backlog (B133). An issue opens in the panel (B127).
 */
export function Issues({
  picture,
  ...props
}: Props & {
  picture: PictureDesk;
}) {
  const { state } = props;
  if (state.view !== "picture") return <Views {...props} tab={state.view} desk={picture} />;
  const { projects, choice, showAll, beside, openItem, crumbs, top, line } = props;
  return (
    <Picture
      {...picture}
      {...{ projects, choice, showAll, beside, openItem }}
      head={(newer) => (
        <IssuesHead {...{ crumbs, top, line, newer }} view={state.view} show={state.show} />
      )}
    />
  );
}

/**
 * The list, the board and the backlog, which share their head. What they say is always so now, and
 * while the owner reads every row and card keeps its place and its height (B141).
 */
function Views({
  tab,
  desk,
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
  top,
  line,
}: Props & {
  tab: Exclude<IssuesView, "picture">;
  /** What the column of ideas needs, and the ideas that belong to no project. */
  desk: PictureDesk;
}) {
  const { entries, needs, triage, kept } = desk;
  const { stages, priorities, statuses, kinds, lanes } = useContext(Config);
  const { doing: making, toIdea } = useBecomingDesk();
  const { filters, sort, shown, reached, cards, rows } = state;
  /** The card or the row the owner drags. */
  const [grabbed, hold] = useState<Listed>();
  const held = useMemo(() => grabbed && asNow(grabbed, newestOf(projects)), [grabbed, projects]);
  /** The idea they drag, which can go other ways. */
  const [idea, holdIdea] = useState<IdeaNow>();
  const theirs = useTheirs();
  /** Whoever looks for something sees all that has it. */
  const searched = !!filters.words.trim();
  const unfolded = theirs[0] || searched;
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
  const ideasFrom = useMemo(
    () => (tab === "board" ? { entries, needs, triage, making, lanes, kept } : undefined),
    [tab, entries, needs, triage, making, lanes, kept],
  );
  const latest = useMemo(() => {
    const from: IssuesFrom = {
      ideas: ideasFrom,
      ...{ tab, projects, choice, filters, sort, steps, shown, today, now, doing, placing, most },
      asks,
      prefs: { stages, priorities, statuses, lanes, kinds },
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
    ideasFrom,
    stages,
    priorities,
    statuses,
    lanes,
    kinds,
  ]);
  /** Only what is drawn, since nothing further down can move what the owner reads. */
  const depth = tab === "board" ? Math.max(boardStep, ...cards.values()) : rows;
  const { value, newer, reads, show, within } = useStill(latest, {
    own: (had, next) => issuesAtOnce(had.from, next.from),
    same: (had, next) =>
      placesOfIssues(had.view, depth, unfolded) === placesOfIssues(next.view, depth, unfolded),
    busy: !!held || !!idea,
    also: ".issue-panel",
  });
  const looseIn = useMemo(() => ideaList([], entries ?? []).ideas.length, [entries]);
  const drawn = useRef<Drawn>(undefined);
  const anew = useRef(false);
  const next = drawnNext(drawn.current, value, latest, { reads, anew: anew.current });
  const showNew = () => {
    anew.current = true;
    show();
  };
  // Before anything can be pressed, as in `useStill`. Later, it would undo a `showNew` that came first.
  useLayoutEffect(() => {
    drawn.current = next;
    anew.current = false;
  });
  const box = within.ref;
  useRows(box);

  const { view } = next;
  const list = view.tab === "list" ? view.list : undefined;
  const board = view.tab === "board" ? view.board : undefined;
  const ideas = view.tab === "board" ? view.ideas : undefined;
  const ideaCount = latest.view.tab === "board" ? (latest.view.ideas?.ideas.length ?? 0) : 0;
  const backlog = view.tab === "backlog" ? view.backlog : undefined;
  const { asked, hidden } = list ?? board ?? {};
  const ideasToo = filters.type === "idea" || filters.type === "all";
  const loose = list && !asked && !choice.size && ideasToo ? looseIn : 0;
  // The rows name their projects for as long as they stand as they do.
  const several = (value.from.choice.size || value.from.projects.length) > 1;
  /** The project as it is now, and not as it was when the page was drawn. */
  const latestOf = (p: Project) => projects.find(({ id }) => id === p.id) ?? p;
  /** Opens an idea, and at the question what to do with it when they dropped it on some work. */
  const openIdea = ({ project, of }: IdeaNow, work?: Beside["work"]) =>
    project ? openItem(latestOf(project), of, work) : desk.openIdea(of, work);
  /** Those that nobody has touched for a month, as they are now. */
  function lookAtOld() {
    const { ideas, old = [] } = (latest.view.tab === "board" && latest.view.ideas) || {};
    desk.look(old.flatMap((id) => ideas?.find((one) => one.id === id) ?? []));
  }
  const makeIdea = (row: Listed) => {
    showNew();
    return toIdea(latestOf(row.project), row.item.id, row.project);
  };
  const toDo = stages.find(({ semantic }) => semantic === "To do");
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
  const { before } = state;
  // The project whose open issues were counted, while the list shows just those.
  const counted =
    list && showAll && choice.size === 1 && choice.has(state.counted ?? "")
      ? projects.find((p) => p.id === state.counted)
      : undefined;
  const changed = before?.filters && !sameFilters(before.filters, filters);
  // A project's page opens on its epics, so that is nothing to go back to.
  const from = showAll && before?.view !== tab ? before?.view : undefined;
  const type = backlog ? "work" : board ? boardType(filters.type, kinds) : filters.type;
  const { count, steps: own } = list ?? board ?? { count: backlog?.count ?? 0, steps: 0 };
  return (
    <section className="issues-page" data-tab={tab} aria-label="Issues" {...within}>
      <IssuesHead
        {...{ crumbs, top, line }}
        view={tab}
        show={state.show}
        hint={
          backlog &&
          `${several ? "In each project, agents" : "Agents"} start with the first one that's ready. Drag an issue to change the order, or use the arrows.`
        }
        pick={backlog && <EpicFilter {...{ projects, choice, filters }} set={state.filter} />}
        filters={
          !backlog && (
            <IssueFilters
              projects={projects}
              choice={choice}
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
        size={[countWords(count, own, type, kinds), ideaCount > 0 && ideasWords(ideaCount)]
          .filter(Boolean)
          .join(", ")}
        left={
          showAll &&
          choice.size > 0 && (
            <LeftOutLine words={leftOutWords(leftOf(view)) || nothingMore} all={showAll} />
          )
        }
        newer={{
          on: newer || next.more,
          show: showNew,
        }}
        actions={!backlog && <AgentWorkSwitch shown={steps} show={showAgentWork} />}
      />
      {!backlog && (counted || changed || from) && (
        <p className="issue-asked">
          {counted && (
            <span role="status">
              <bdi>{counted.title}</bdi>, {openCount(counted)} open{" "}
              {openCount(counted) === 1 ? "issue" : "issues"}
            </span>
          )}{" "}
          {(changed || from) && (
            <button type="button" className="text-link" onClick={() => focusRow(box, state.back)}>
              Back to {changed || !from ? "filters" : issueViews[from].toLowerCase()}
            </button>
          )}
        </p>
      )}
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
          {hidden.show && (
            <button
              type="button"
              className="text-link"
              onClick={() =>
                focusRow(box, () => {
                  const { show } = hidden;
                  if (!show) return;
                  state.filter(show.filters);
                  if (show.list) state.show("list");
                  if (show.steps !== steps) showAgentWork(show.steps);
                })
              }
            >
              Show {hidden.one ? "it" : "them"}
            </button>
          )}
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
            asks={asks}
            epic={filters.epic}
            {...opens}
          />
        ) : (
          !asked &&
          !hidden && <p className="issue-none">{noneWords(projects.length, anyIssue(projects))}</p>
        ))}
      {loose > 0 && (
        <p className="issue-loose dim">
          {looseWords(loose)}{" "}
          <button type="button" className="text-link" onClick={() => state.show("board")}>
            Show on board
          </button>
        </p>
      )}
      {board && ideas && (
        <IssueBoard
          board={board}
          box={box}
          several={several}
          most={(id) => cards.get(id) ?? boardStep}
          more={state.moreCards}
          column={state.column}
          setColumn={state.setColumn}
          looksAt={JSON.stringify([[...value.from.choice], value.from.filters])}
          held={held}
          hold={hold}
          move={async ({ project, item }, to) => {
            showNew();
            await moves.move(latestOf(project), item.id, to, item.stageId ?? item.stage);
          }}
          make={async ({ project, item }, move) => {
            showNew();
            await moves.make(latestOf(project), item.id, move);
          }}
          toOlder={(status) => toList({ ...filters, type: boardType(filters.type, kinds), status })}
          toFresh={() => toList(freshFilters(filters))}
          today={today}
          now={now}
          asks={asks}
          idea={idea}
          work={(one) => openIdea(one, {})}
          toIdea={makeIdea}
          ideas={{
            ...ideas,
            count: ideaCount,
            draw: (alone) => (
              <IdeasColumn
                column={ideas}
                count={ideaCount}
                theirs={theirs}
                searched={searched}
                now={now}
                isOpen={(p, id) =>
                  p ? beside?.project === p.id && beside.item === id : beside?.idea === id
                }
                open={openIdea}
                look={lookAtOld}
                // The menu does what a drop does, so that nothing needs a pointer.
                places={() => (toDo ? [{ id: toDo.id, name: `Move to ${toDo.name}…` }] : [])}
                move={(one) => openIdea(one, {})}
                held={idea}
                hold={holdIdea}
                take={
                  held && isNew(held)
                    ? { words: "Back to an idea", drop: () => void makeIdea(held) }
                    : undefined
                }
                anew={showNew}
                alone={alone}
                several={several}
                projects={projects.filter((p) => !choice.size || choice.has(p.id))}
                today={latestOf}
                choice={choice}
                desk={desk}
              />
            ),
          }}
          epic={filters.epic}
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
            epic={filters.epic}
            {...opens}
          />
        ) : (
          <p className="issue-none">
            {!projects.length
              ? noneWords(0, false)
              : filters.epic === "any"
                ? nothingNext
                : nothingOfIt}
          </p>
        ))}
      <KeepsSize box={box} on={reads} turn={next.turn} />
    </section>
  );
}
