import { ArrowLeft } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { AccessState } from "../../packages/contracts/clients";
import type { PendingRequest } from "../../packages/contracts/inbox";
import {
  type AgentGroup,
  type AgentOrder,
  type AgentRow,
  type AgentsView,
  agentsView,
  answerPlace,
  steady,
} from "../../packages/core/agentsPage";
import type { Choice } from "../../packages/core/choice";
import type { CrewInput } from "../../packages/core/crew";
import type { SessionRow } from "../../packages/core/harness";
import { AgentPane, GonePane, SessionPane } from "./AgentPane";
import { Overview } from "./AgentsOverview";
import { useAgentWork } from "./agentWork";
import type { AgentView } from "./ClientAccess";
import { useKept } from "./DiscussionForm";
import { LeftOutLine, ProjectDot } from "./TopBar";
import { AfterLine } from "./Triage";
import { age } from "./time";
import { useInSight } from "./useInSight";
import { useNarrow } from "./useNarrow";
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
/** How long the pointer counts as in the list after it last moved there. */
const restMs = 20_000;
const nobody: readonly never[] = [];

/**
 * The groups as the owner has them before them: while they are in the list its rows stay where
 * they are, whatever agents do, and say what is so now. It is sorted again once they leave it, or
 * when they order or filter it another way.
 */
function useSteady(view: AgentsView, sorting: string) {
  const list = useRef<HTMLDivElement>(null);
  const moved = useRef(Number.NEGATIVE_INFINITY);
  const shown = useRef<{ sorting: string; groups: AgentGroup[] }>(undefined);
  const [, again] = useState(0);
  const { current: at } = list;
  const inIt =
    Date.now() - moved.current < restMs ||
    (document.hasFocus() && !!at?.contains(document.activeElement));
  const had = shown.current;
  const groups =
    at?.isConnected && inIt && had?.sorting === sorting
      ? steady(had.groups, view.groups)
      : view.groups;
  shown.current = { sorting, groups };
  const leave = () => requestAnimationFrame(() => again((n) => n + 1));
  return {
    groups,
    inList: {
      ref: list,
      onPointerMove: () => {
        moved.current = Date.now();
      },
      onPointerLeave: () => {
        moved.current = Number.NEGATIVE_INFINITY;
        leave();
      },
      onBlur: leave,
    },
  };
}

export function AgentsPage(props: AgentsPageProps) {
  const { crumbs, projects, choice, showAll, access, crew, pending, sessions, now } = props;
  const { priorities, keep, id } = props;
  const narrow = useNarrow();
  const [order, setOrder] = useKept<AgentOrder>("agents:order", "stuck");
  const [here, show] = useState(id ?? overview);
  /** In one column, whether the pane stands in the place of the list. */
  const [up, setUp] = useState(!!id);
  const [said, say] = useState("");
  const box = useRef<HTMLElement>(null);
  const right = useRef<HTMLDivElement>(null);
  const view = useMemo(
    () => agentsView({ ...crew, order, priorities }, sessions ?? nobody, choice),
    [crew, sessions, order, choice, priorities],
  );
  const chosen = useMemo(
    () => projects.filter((p) => !choice.size || choice.has(p.id)),
    [projects, choice],
  );
  const { groups, inList } = useSteady(view, `${order}/${[...choice].sort().join()}`);
  const row = view.all.find((one) => one.id === here);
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
  function openRow(next: string, read = narrow) {
    if (next !== here) say("");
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
  const rowOf = (one: string | undefined) =>
    one
      ? box.current?.querySelector<HTMLElement>(`.ip-rows [data-nav="${CSS.escape(one)}"]`)
      : undefined;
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
  const within = useRef<{ on: HTMLElement; row: string | undefined }>(undefined);
  useEffect(() => {
    if (!within.current || reading.current || work.busy) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const { on, row } = within.current;
    if (on.isConnected) {
      if (!on.matches(":disabled")) on.focus({ preventScroll: true });
    } else (rowOf(row) ?? title())?.focus({ preventScroll: true });
  });

  const line = [overview, ...groups.flatMap((group) => group.rows).map((one) => one.id)];
  function rowKeys(event: KeyboardEvent<HTMLButtonElement>, one: string) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const by = { j: 1, ArrowDown: 1, k: -1, ArrowUp: -1 }[event.key];
    // Focus opens the row.
    if (by) rowOf(line[line.indexOf(one) + by])?.focus();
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
      const next = line[line.indexOf(here) + (key === "j" ? 1 : -1)];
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
      if (!narrow && one !== here) openRow(one, false);
    },
    current: narrow ? undefined : here,
    first: narrow ? undefined : id && here,
  };
  const list = (!narrow || !up) && (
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
        </div>
      </div>
      <div className="ip-rows" {...inList}>
        <Row {...rowProps} id={overview}>
          <span className="ip-main">
            <b>Overview</b>
          </span>
        </Row>
        {groups.map((group) => (
          <div key={group.id}>
            <h2 id={`agents-${group.id}`}>
              {group.name} · {group.rows.length}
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
        {view.left && <LeftOutLine words={view.left} all={showAll} />}
      </div>
    </div>
  );

  function pane() {
    const common = { ...props, chosen, today: crew.today, say, work, openRow };
    if (here === overview)
      return <Overview {...common} rows={view.groups.flatMap((g) => g.rows)} />;
    if (!row) return <GonePane {...common} id={here} was={last.current} />;
    const answer = answerPlace(row, { projects, pending, sessions: sessions ?? nobody });
    if (row.session)
      return <SessionPane {...common} row={row} session={row.session} answer={answer} />;
    if (!row.agent) return null;
    return <AgentPane {...common} row={row} agent={row.agent} all={view.all} answer={answer} />;
  }
  const showsPane = !narrow || up;
  return (
    <section
      className="page ip agents"
      aria-label="Agents"
      data-pane={showsPane ? "" : undefined}
      ref={box}
      onFocus={(e) => {
        const row = e.target.closest<HTMLElement>(".ip-rows [data-nav]");
        within.current = { on: e.target, row: row?.dataset.nav };
      }}
      onBlur={(e) => {
        // The window can be left with the focus where it is, and a button goes off for its write.
        if (document.hasFocus() && !e.target.matches(":disabled")) within.current = undefined;
      }}
      onKeyDown={paneKeys}
    >
      {list || <h1 className="sr-only">Agents</h1>}
      {showsPane && (
        <div className="ip-right" tabIndex={-1} ref={right}>
          <Pane key={here} nav={here} back={narrow ? back : undefined}>
            {pane()}
          </Pane>
        </div>
      )}
      <div className="ip-after">
        {access?.error && (
          <p role="alert">Hub isn't answering this window. What you see may be old.</p>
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
/** Who it is and how it stands, what it is on, and what it is with who coordinates it. */
function Agent({ row, now }: { row: AgentRow; now: number }) {
  const { name, mark, state, says, since, works, elsewhere, about } = row;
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
          elsewhere > 0 && state !== "idle" && <span className="ip-where">in another project</span>
        )}{" "}
        <span className="ip-where">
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
  children,
}: {
  nav: string;
  /** In one column, the way to the list. */
  back: (() => void) | undefined;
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
            </div>
          )}
          {children}
        </div>
      </div>
    </aside>
  );
}
