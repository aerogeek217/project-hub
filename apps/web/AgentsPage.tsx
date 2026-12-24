import { ArrowLeft } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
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
import type { Choice } from "../../packages/core/choice";
import type { CrewInput } from "../../packages/core/crew";
import type { SessionRow } from "../../packages/core/harness";
import { inboxRows } from "../../packages/core/inboxPage";
import { whatItIs } from "../../packages/core/whatNext";
import { AgentPane, GonePane, SessionPane } from "./AgentPane";
import { foldKeys, Overview } from "./AgentsOverview";
import { useAgentWork } from "./agentWork";
import type { AgentView } from "./ClientAccess";
import { keptAs, useKept } from "./DiscussionForm";
import { LeftOutLine, ProjectDot } from "./TopBar";
import { AfterLine } from "./Triage";
import { age } from "./time";
import { useSame } from "./useCrew";
import { useInSight } from "./useInSight";
import { useNarrow } from "./useNarrow";
import { useStill } from "./useStill";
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
  openInbox: (id: string, project: string | null) => void;
  openMessages: () => void;
  /** Access, the sessions of programs and where those come from, each a page of its own. */
  openSettings: (view: AgentView) => void;
  /** The row that shows now, which Back opens again after the owner has been elsewhere. */
  keep: (id: string | undefined) => void;
  /** The row to open with. */
  id?: string | undefined;
};

/** The first row, which is about all of them. */
const overview = "overview";
const typing = "input:not([type=checkbox],[type=radio]),textarea,select";
const nobody: readonly never[] = [];
const overviewShows = {
  most: (list: string) =>
    keptAs(`agents:all:${list}`, false) ? Number.POSITIVE_INFINITY : rowsShown,
  open: (fold: "decided" | "closed" | "runs") => keptAs(foldKeys[fold], false),
};

export function AgentsPage(props: AgentsPageProps) {
  const { crumbs, projects, choice, showAll, access, crew, pending, sessions, now } = props;
  const { priorities, rank, keep, id } = props;
  const narrow = useNarrow();
  const [order, setOrder] = useKept<AgentOrder>("agents:order", "stuck");
  const [here, show] = useState(id ?? overview);
  /** In one column, whether the pane stands in the place of the list. */
  const [up, setUp] = useState(!!id);
  const [said, say] = useState("");
  /** Whether the owner is giving out work, on the Overview. */
  const [giving, give] = useState(false);
  const right = useRef<HTMLDivElement>(null);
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
  const showsPane = !narrow || up;
  const showsList = !narrow || !up;
  const paused = !!access?.state.paused;
  const latest = useMemo(
    () => agentsFrom({ view, crew, chosen, choice, order, access: grants, rank, paused, now }),
    [view, crew, chosen, choice, order, grants, rank, paused, now],
  );
  const shows = {
    list: showsList,
    ...(showsPane && here === overview ? { overview: { ...overviewShows, giving } } : {}),
  };
  // Nothing in the list or the Overview moves while the owner is here. One agent's page is live.
  const {
    value,
    newer,
    show: showNewer,
    within,
  } = useStill(latest, {
    own: showsAtOnce,
    same: (had, now) => seenOf(had, shows) === seenOf(now, shows),
  });
  const box = within.ref;
  const groups = steady(value.view.groups, view.all);
  const row = rowAt(view.all, here);
  /** An agent that has a session by now is the one that Hub knew only by its name. */
  const known = (one: string) => rowAt(view.all, one)?.id ?? one;
  /** The row as it was last, for when it goes while the owner has it open. */
  const last = useRef<AgentRow>(undefined);
  if (row) last.current = row;
  const work = useAgentWork(projects, props.update, say);

  useEffect(() => keep(narrow && !up ? undefined : here));
  /** Focus goes to the title of what opens, where the list is gone or the owner asked to read it. */
  const reading = useRef(narrow && !!id);
  const [, setTurn] = useState(0);
  const title = () => box.current?.querySelector<HTMLElement>(".inbox-detail h2");
  useEffect(() => {
    if (!reading.current || !title()) return;
    reading.current = false;
    title()?.focus();
  });
  function openRow(row: string, read = narrow) {
    // The page of an agent that has a session by now stays the one it was opened as.
    const next = known(row) === known(here) ? here : row;
    if (next !== here) {
      say("");
      give(false);
    }
    show(next);
    setUp(true);
    if (!read) return;
    reading.current = true;
    setTurn((n) => n + 1);
  }
  const backTo = useRef<string>(undefined);
  function back() {
    backTo.current = here;
    setUp(false);
  }
  const line = [overview, ...groups.flatMap((group) => group.rows).map((one) => one.id)];
  const placeOf = (one: string) => line.findIndex((id) => known(id) === known(one));
  const rowOf = (one: string | undefined) =>
    one === undefined
      ? undefined
      : box.current?.querySelector<HTMLElement>(
          `.ip-rows [data-nav="${CSS.escape(line[placeOf(one)] ?? one)}"]`,
        );
  useEffect(() => {
    if (!backTo.current || up) return;
    const place = rowOf(backTo.current);
    backTo.current = undefined;
    (place ?? box.current?.querySelector<HTMLElement>("h1"))?.focus();
  });
  // The row that is open stays in sight, however it came to be. An agent's write moves nothing.
  useEffect(() => {
    const place = rowOf(here);
    const rows = place?.closest<HTMLElement>(".ip-rows");
    if (!place || !rows) return;
    const [one, all] = [place.getBoundingClientRect(), rows.getBoundingClientRect()];
    if (one.top < all.top) rows.scrollTop -= all.top - one.top + 8;
    else if (one.bottom > all.bottom) rows.scrollTop += one.bottom - all.bottom + 8;
  }, [here, narrow, up]);
  /**
   * What had the focus keeps it: a button that was off while its write was on its way, a row that is
   * drawn anew where it is sorted to, or else what is open.
   */
  const focused = useRef<{ on: HTMLElement; row: string | undefined }>(undefined);
  useEffect(() => {
    if (!focused.current || reading.current || work.busy) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const { on, row } = focused.current;
    if (on.isConnected) {
      if (!on.matches(":disabled")) on.focus({ preventScroll: true });
    } else (rowOf(row) ?? title())?.focus({ preventScroll: true });
  });

  function rowKeys(event: KeyboardEvent<HTMLButtonElement>, one: string) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const by = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 }[event.key];
    // Focus opens the row.
    if (by) rowOf(line[placeOf(one) + by])?.focus();
    else if (event.key === "Enter") openRow(one, true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  function paneKeys(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    const { key, target } = event;
    if (!(target instanceof HTMLElement) || !target.closest(".ip-right")) return;
    if (key === "Escape" && narrow) back();
    else if (target.closest(typing)) return;
    else if (key === "j" || key === "k") {
      const next = line[placeOf(here) + (key === "j" ? 1 : -1)];
      if (next) openRow(next, true);
    } else return;
    event.preventDefault();
  }

  const rowProps = {
    now,
    keys: rowKeys,
    open: (one: string) => openRow(one),
    // On the row that shows already the focus can be Hub's, or the window's as it comes back.
    reach: (one: string) => {
      if (!narrow && known(one) !== known(here)) openRow(one, false);
    },
    current: narrow ? undefined : line[placeOf(here)],
    first: narrow || !id ? undefined : line[placeOf(here)],
  };
  const changed = (
    <span role="status" className="agents-newer">
      {/* It has its place also while there is nothing new, so nothing moves when it comes. */}
      <button
        type="button"
        data-on={newer}
        onClick={() => {
          showNewer();
          // It is gone then, and the focus stays in the page.
          (showsPane ? title() : box.current?.querySelector<HTMLElement>("h1"))?.focus();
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
        <Row {...rowProps} id={overview}>
          <span className="ip-main">
            <b>Overview</b>
          </span>
        </Row>
        {groups.map((group) => (
          <div key={group.id}>
            <h2 id={`agents-${group.id}`}>
              {group.name} ({group.rows.length})
            </h2>
            <ul aria-labelledby={`agents-${group.id}`}>
              {group.rows.map((one) => (
                <li key={one.id}>
                  <Row {...rowProps} id={one.id} state={one.state}>
                    <Agent row={one} now={now} />
                  </Row>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {value.view.left && <LeftOutLine words={value.view.left} all={showAll} />}
      </div>
    </div>
  );

  function pane() {
    const common = { ...props, chosen, today: crew.today, say, work, openRow };
    if (here === overview) return <Overview {...common} from={value} giving={giving} give={give} />;
    if (!row) return <GonePane {...common} id={here} was={last.current} />;
    const place = answerPlace(row, { projects, pending, sessions: sessions ?? nobody });
    const within = {
      projects: projects.filter((p) => p.id === place?.project),
      pending: [...pending],
      sessions: [...(sessions ?? [])],
    };
    // The Inbox has it under the same ID, and says there what it is in the same words (B139).
    const waits = place && inboxRows({ ...within, now }).find(({ id }) => id === place.id);
    const answer = place && { ...place, is: waits && whatItIs(waits.opens) };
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
      onFocus={(e) => {
        const row = e.target.closest<HTMLElement>(".ip-rows [data-nav]");
        focused.current = { on: e.target, row: row?.dataset.nav };
      }}
      onBlur={(e) => {
        // The window can be left with the focus where it is, and a button goes off for its write.
        if (document.hasFocus() && !e.target.matches(":disabled")) focused.current = undefined;
        within.onBlur();
      }}
      onPointerLeave={within.onPointerLeave}
      onKeyDown={paneKeys}
    >
      {list || <h1 className="sr-only">Agents</h1>}
      {showsPane && (
        <div className="ip-right" tabIndex={-1} ref={right}>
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
    </section>
  );
}

function Row({
  id,
  state,
  current,
  first,
  open,
  reach,
  keys,
  children,
}: {
  id: string;
  state?: AgentRow["state"];
  /** The row that is open, and the one that takes the focus as the page opens. */
  current: string | undefined;
  first: string | undefined;
  open: (id: string) => void;
  /** The same as the focus comes to it. */
  reach: (id: string) => void;
  keys: (event: KeyboardEvent<HTMLButtonElement>, id: string) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="inbox-row ip-row"
      data-nav={id}
      data-state={state}
      data-initial-focus={first === id || undefined}
      aria-current={current === id ? "true" : undefined}
      onClick={() => open(id)}
      onFocus={() => reach(id)}
      onKeyDown={(e) => keys(e, id)}
    >
      {children}
    </button>
  );
}
/** A model's name with more letters is cut where there is no room for it. */
const longModel = 12;
/**
 * Who it is and how it stands, what it is on, and what it is with who coordinates it. Each is one
 * line, however long the words are, so that a row is as high whatever it says.
 */
function Agent({ row, now }: { row: AgentRow; now: number }) {
  const { name, mark, state, says, since, works, away, model, about, noAccess } = row;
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
          <span data-tone={state === "waits" ? "wait" : undefined}>{says}</span>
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
