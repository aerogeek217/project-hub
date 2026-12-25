import { ArrowLeft } from "lucide-react";
import { type ReactNode, useContext, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { AccessState } from "../../packages/contracts/clients";
import type { PendingRequest } from "../../packages/contracts/inbox";
import {
  type AgentOrder,
  type AgentRow,
  agentsView,
  answerPlace,
  rowAt,
  steady,
} from "../../packages/core/agentsPage";
import { agentsFrom, rowsShown, seenOf, showsAtOnce } from "../../packages/core/agentsStill";
import { type Choice, nothingMore } from "../../packages/core/choice";
import type { CrewInput } from "../../packages/core/crew";
import type { SessionRow } from "../../packages/core/harness";
import { inboxRows } from "../../packages/core/inboxPage";
import { inactiveStatuses } from "../../packages/core/next";
import { whatItIs } from "../../packages/core/whatNext";
import { AgentPane, GonePane, SessionPane } from "./AgentPane";
import { foldKeys, Overview } from "./AgentsOverview";
import { useAgentWork } from "./agentWork";
import type { AgentView } from "./ClientAccess";
import { keptAs, useKept } from "./DiscussionForm";
import { Divider } from "./Divider";
import { KeepsSize } from "./KeepsSize";
import { ListRow, usePlace, useRows } from "./ListAndPane";
import { Config } from "./Settings";
import { LeftOutLine, ProjectDot } from "./TopBar";
import { AfterLine } from "./Triage";
import { age } from "./time";
import { useSame } from "./useCrew";
import { useInSight } from "./useInSight";
import { useStill } from "./useStill";
import { Connected } from "./Waiting";
import "./agentsPage.css";

/**
 * Agents (B131, W24, H27): who works on what, who is stuck and what comes next, with the page of
 * one agent beside the list. The list and the pane are those of the Inbox.
 */
export type AgentsPageProps = {
  /** The page's name, with a way back when something on another page led here. */
  crumbs: ReactNode;
  /** Every project, since who coordinates whom doesn't end at the ones that are chosen. */
  projects: Project[];
  choice: Choice;
  showAll: () => void;
  /** What Hub says of the agents, or undefined in the demo, which has only a sample. */
  access: { state: AccessState; error: boolean; update: (next: AccessState) => void } | undefined;
  /** What Hub knows of the agents, as the menu has it (`useCrew`). */
  crew: CrewInput;
  pending: readonly PendingRequest[];
  sessions: readonly SessionRow[] | undefined;
  rank: (priority: string) => number;
  priorities: readonly { id: string }[];
  /** The clock the pages share. */
  now: number;
  agentWork: boolean;
  showAgentWork: (shown: boolean) => void;
  update: (p: Project) => void;
  open: (p: Project, item: string) => void;
  openRequest: (p: Project, request: string) => void;
  /** The Inbox on one row, and the project that is of. */
  openInbox: (id: string) => void;
  /** Messages, with the topics of this agent. */
  openMessages: (agent: string) => void;
  /** Access, the sessions of programs and where those come from, each a page of its own. */
  openSettings: (view: AgentView) => void;
  /** The owner's rules for agents, and how to run work with them (B156). */
  openRules: () => void;
  /** The row that shows now, which Back opens again after the owner has been elsewhere. */
  keep: (id: string | undefined) => void;
  /** The row to open with. */
  id?: string | undefined;
};

/** The first row, which is about all of them. */
const overview = "overview";
const nobody: readonly never[] = [];
const overviewShows = {
  most: (list: string) =>
    keptAs(`agents:all:${list}`, false) ? Number.POSITIVE_INFINITY : rowsShown,
  open: (fold: "decided" | "closed" | "runs") => keptAs(foldKeys[fold], false),
};

export function AgentsPage(props: AgentsPageProps) {
  const { crumbs, projects, choice, showAll, access, crew, pending, sessions, now } = props;
  const { priorities, rank, keep } = props;
  const { review, statuses } = useContext(Config);
  const there = useContext(Connected);
  const [order, setOrder] = useKept<AgentOrder>("agents:order", "stuck");
  const place = usePlace(props.id, overview);
  const { narrow, here = overview, showsPane, showsList } = place;
  const [said, say] = useState("");
  /** Whether the owner is giving out work, on the Overview. */
  const [giving, give] = useState(false);
  // Every app that may connect counts here, also one that Hub hasn't heard for a while.
  const grants = useSame(
    access?.state.grants.map(({ name, scope }) => ({
      name,
      ...(scope ? { scope: { projectId: scope.projectId } } : {}),
    })),
  );
  const view = useMemo(
    () => agentsView({ ...crew, order, priorities, access: grants }, sessions ?? nobody, choice),
    [crew, sessions, order, choice, priorities, grants],
  );
  const chosen = useMemo(
    () => projects.filter((p) => !choice.size || choice.has(p.id)),
    [projects, choice],
  );
  const paused = !!access?.state.paused;
  const up = access && !paused ? (access.state.upSince ?? 0) : undefined;
  const latest = useMemo(
    () =>
      agentsFrom({
        ...{ view, crew, chosen, choice, order, access: grants, rank, paused, now },
        inactive: inactiveStatuses(statuses),
        stops: up === undefined ? undefined : { review, there, up },
      }),
    [view, crew, chosen, choice, order, grants, rank, paused, now, statuses, review, there, up],
  );
  const shows = {
    list: showsList,
    ...(showsPane && here === overview ? { overview: { ...overviewShows, giving } } : {}),
  };
  // What it all says is as it is now. Nothing in the list or the Overview moves while they are here.
  const {
    value,
    newer,
    reads,
    turn,
    show: showNewer,
    within,
  } = useStill(latest, {
    own: showsAtOnce,
    same: (had, now) => seenOf(had, shows) === seenOf(now, shows),
  });
  const box = within.ref;
  const groups = steady(value.view.groups, view);
  const row = rowAt(view.all, here);
  /** An agent that has a session by now is the one that Hub knew only by its name. */
  const known = (one: string) => rowAt(view.all, one)?.id ?? one;
  /** The row as it was last, for when it goes while the owner has it open. */
  const last = useRef<AgentRow>(undefined);
  if (row) last.current = row;
  const work = useAgentWork(projects, props.update, say);

  const { openRow, back, ...rows } = useRows({
    ...{ place, box, known, keep, busy: work.busy },
    line: [overview, ...groups.flatMap((group) => group.rows).map((one) => one.id)],
    leave: () => {
      say("");
      give(false);
    },
  });
  const changed = (
    <span role="status" className="agents-newer">
      {/* It has its place also while there is nothing new, so nothing moves when it comes. */}
      <button
        type="button"
        className="newer"
        data-on={newer}
        onClick={() => {
          showNewer();
          // It is gone then, and the focus stays in the page.
          rows.rest();
        }}
      >
        Show new changes
      </button>
    </span>
  );
  const list = showsList && (
    <div className="ip-list">
      <div className="ip-list-head">
        <div className="ip-title">
          {crumbs}
          <span role="status">{view.count}</span>
        </div>
        <div className="ip-filters">
          <select
            aria-label="Order"
            value={order}
            onChange={(e) => setOrder(e.target.value === "coordinator" ? "coordinator" : "stuck")}
          >
            <option value="stuck">Stuck agents first</option>
            <option value="coordinator">By coordinator</option>
          </select>
          {changed}
        </div>
      </div>
      <div className="ip-rows">
        <ListRow row={rows.row(overview)}>
          <span className="ip-main">
            <b>Overview</b>
          </span>
        </ListRow>
        {groups.map((group) => (
          <div key={group.id}>
            <h2 id={`agents-${group.id}`}>
              {group.name} ({group.count ?? group.rows.length})
            </h2>
            <ul aria-labelledby={`agents-${group.id}`}>
              {group.rows.map((one) => (
                <li key={one.id} data-keeps>
                  <ListRow row={rows.row(one.id)} state={one.state}>
                    <Agent row={one} now={now} />
                  </ListRow>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {value.view.left && <LeftOutLine words={view.left || nothingMore} all={showAll} />}
      </div>
    </div>
  );

  function pane() {
    const common = { ...props, chosen, today: crew.today, say, work, openRow };
    if (here === overview)
      return <Overview {...common} from={value} latest={latest} giving={giving} give={give} />;
    if (!row) return <GonePane {...common} id={here} was={last.current} />;
    const place = answerPlace(row, { projects, pending, sessions: sessions ?? nobody });
    const within = {
      projects: projects.filter((p) => p.id === place?.project),
      pending: [...pending],
      sessions: [...(sessions ?? [])],
    };
    // The Inbox has it under the same ID, and says there what it is in the same words (B139).
    const waits = place && inboxRows({ ...within, now }).find(({ id }) => id === place.id);
    const answer = place && {
      ...place,
      is: waits && whatItIs(waits.opens, { standard: { review, now }, there }),
    };
    if (row.session)
      return <SessionPane {...common} row={row} session={row.session} answer={answer} />;
    if (!row.agent) return null;
    return <AgentPane {...common} row={row} agent={row.agent} all={view.all} answer={answer} />;
  }
  return (
    <section
      className="page ip agents"
      aria-label="Agents"
      data-pane={showsPane ? "" : undefined}
      ref={box}
      {...rows.page}
      onBlur={(e) => {
        rows.page.onBlur(e);
        within.onBlur();
      }}
      onPointerLeave={within.onPointerLeave}
    >
      {list || <h1 className="sr-only">Agents</h1>}
      {list && !narrow && <Divider side="list" label="Width of the list" />}
      {showsPane && (
        <div className="ip-right" tabIndex={-1}>
          <Pane
            key={here}
            nav={here}
            back={narrow ? back : undefined}
            beside={narrow && here === overview && changed}
          >
            {pane()}
          </Pane>
        </div>
      )}
      <div className="ip-after">
        {access?.error && (
          <p role="alert">
            Hub isn't answering right now, so what you see here may be out of date.
          </p>
        )}
        <AfterLine after={said ? { text: said } : undefined} undo={undefined} link={() => {}} />
      </div>
      <KeepsSize box={box} on={reads} turn={turn} />
    </section>
  );
}

/** A model's name with more letters is cut where there is no room for it. */
const longModel = 12;
/**
 * Who it is and how it stands, what it is on, and what it is with who coordinates it. Each is one
 * line, however long the words are, so that a row is as high whatever it says.
 */
function Agent({ row, now }: { row: AgentRow; now: number }) {
  const { name, mark, state, since, works, away, model, about, noAccess, gone } = row;
  const says = gone ? "Not here any more" : row.says;
  const [work] = works;
  return (
    <>
      <span className="agents-dot" aria-hidden="true" />
      <span className="ip-main">
        <span className="agents-name">
          <b>
            <bdi>{name}</bdi>
          </b>{" "}
          {mark && <small>{mark} </small>}
          <span data-tone={state === "waits" && !gone ? "wait" : undefined}>{says}</span>
          {noAccess && <small> no access to its work</small>}
        </span>{" "}
        {work ? (
          <span className="ip-where agents-what">
            <ProjectDot id={work.project.id} />
            <bdi>
              {work.key} {work.item.title}
            </bdi>
            {works.length > 1 && <span>+{works.length - 1}</span>}
          </span>
        ) : (
          away && <span className="ip-where">in another project</span>
        )}{" "}
        <span className="ip-where agents-about">
          {model && (
            <>
              <bdi className="agents-model" data-long={model.length > longModel}>
                {model}
              </bdi>{" "}
            </>
          )}
          <bdi>{about}</bdi>
        </span>
      </span>{" "}
      <span className="ip-age">{since === undefined ? "" : age(since, now)}</span>
    </>
  );
}

/** What is open. It scrolls by itself. */
function Pane({
  nav,
  back,
  beside,
  children,
}: {
  nav: string;
  /** In one column, the way to the list, and what stands beside it. */
  back: (() => void) | undefined;
  beside: ReactNode;
  children: ReactNode;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  useInSight(scroll);
  return (
    <aside className="inbox-detail" aria-label="Details" data-nav={nav}>
      <div className="ip-scroll" ref={scroll}>
        <div className="ip-body agents-body">
          {back && (
            <div className="ip-head">
              <button type="button" className="soft ip-back" onClick={back}>
                <ArrowLeft size={16} aria-hidden="true" /> Back to the list
              </button>
              {beside}
            </div>
          )}
          {children}
        </div>
      </div>
    </aside>
  );
}
