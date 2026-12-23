import { Boxes, Pause, Play, Plus } from "lucide-react";
import { type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { DiscussionsWaiting } from "../../packages/contracts/discussions";
import { harnessOn } from "../../packages/contracts/harness";
import { display } from "../../packages/contracts/preferences";
import type { Item, ReviewSetting } from "../../packages/contracts/work";
import type { OwnerRow } from "../../packages/core/attention";
import { type Choice, chosenOnly, nothingLeft } from "../../packages/core/choice";
import { type LeftWaiting, leftWaiting } from "../../packages/core/coordinatorPage";
import { nextHold } from "../../packages/core/focus";
import { type SessionHold, sessionRows } from "../../packages/core/harness";
import {
  type AgentState,
  agentCounts,
  agentsWorking,
  inFilter,
  type LandedRow,
  landed,
  landedShown,
  type MovingRow,
  moving,
  type NeedFilter,
  type NeedRow,
  needFilterCounts,
  needsYou,
  needWords,
  type ProjectLine,
  projectLines,
  stateWords,
  summary,
} from "../../packages/core/now";
import { servedBy } from "../../packages/core/project";
import { checkedWords, uncheckedWords } from "../../packages/core/requests";
import { requirementKey } from "../../packages/core/requirements";
import { rollupWords } from "../../packages/core/rollup";
import { type EntryRow, triageRows, waitedLong } from "../../packages/core/triagePage";
import type { useActivity } from "./ClientAccess";
import { discussed, loadDiscussionsWaiting } from "./catalog";
import type { HarnessView } from "./Harness";
import { HoldMark } from "./Hold";
import type { useInbox } from "./Inbox";
import { Markdown } from "./Markdown";
import { setPaused } from "./pause";
import { Parts } from "./Said";
import { Config, Mark } from "./Settings";
import { touchedLabel, useRank } from "./Table";
import { age, agoFrom } from "./time";
import { LateLine, LeftLine } from "./Waiting";

const projectsShown = 24;
const agentStates: AgentState[] = ["working", "waiting", "quiet", "lapsed"];

const none: Project[] = [];
/**
 * What needs the owner, what is moving and what landed, computed once for the
 * menu, the Inbox and every project page, so they count the same (B58). Needs use
 * the one rule: held requests and dropped notes where the desktop has them,
 * harness sessions where a source is on, then the catalog's reviews, ideas,
 * handoffs and revisits. They change only with those inputs; Moving and Landed
 * move with the clock.
 */
/** What waits on the owner in discussions, read again when the catalog or an agent moves on (PH-15). */
export function useDiscussionsWaiting(projects: Project[] | undefined, changes: number) {
  const [waiting, setWaiting] = useState<DiscussionsWaiting>([]);
  const turn = useRef(0);
  useEffect(() => {
    const read = async () => {
      const mine = ++turn.current;
      // What could not be read keeps what was shown.
      const next = await loadDiscussionsWaiting().catch(() => undefined);
      if (next && mine === turn.current) setWaiting(next);
    };
    void read();
    window.addEventListener(discussed, read);
    return () => window.removeEventListener(discussed, read);
  }, [projects, changes]);
  return waiting;
}
export function useNowData({
  projects,
  inbox,
  owner,
  now,
  harness,
  holds,
  discussions,
  standard,
  coordinator,
}: {
  projects: Project[] | undefined;
  inbox: ReturnType<typeof useInbox>;
  owner: OwnerRow[];
  now: number;
  harness: HarnessView;
  /** Linked sessions by project, so a session that needs you marks its work. */
  holds: Map<string, SessionHold[]>;
  /** What waits on the owner in discussions (PH-15). */
  discussions: DiscussionsWaiting;
  /** How much the owner checks by default (B63). */
  standard: ReviewSetting | undefined;
  /** Whether an agent that could check finished work or triage is connected, once that is known (B63). */
  coordinator: boolean | undefined;
}) {
  const list = projects ?? none;
  const sessions = useMemo(
    () =>
      harnessOn(harness.state) ? sessionRows(harness.state, harness.links, harness.now) : undefined,
    [harness.state, harness.links, harness.now],
  );
  // All of it, also what a coordinator decides on, which is in none of the needs (B64).
  const triage = useMemo(
    () => triageRows(list, { standard, coordinator }),
    [list, standard, coordinator],
  );
  const needs = useMemo(
    () =>
      needsYou({
        projects: list,
        owner,
        triage,
        // Dropped notes come from the context folder, which works without the approvals bridge.
        ...(inbox.available ? { pending: inbox.pending } : {}),
        drops: inbox.drops,
        ...(sessions ? { sessions } : {}),
        discussions,
      }),
    [list, owner, triage, inbox.available, inbox.pending, inbox.drops, sessions, discussions],
  );
  // Apart from the needs, since it waits for a coordinator and nothing counts it (B63).
  const left = useMemo(
    () => leftWaiting(list, { standard, coordinator, now }),
    [list, standard, coordinator, now],
  );
  const late = useMemo(() => waitedLong(triage, now), [triage, now]);
  const moves = useMemo(() => moving(list, now, holds), [list, now, holds]);
  // All of it: the panel shows the first few, and the rest on request.
  const done = useMemo(() => landed(list, now, Number.POSITIVE_INFINITY), [list, now]);
  return {
    needs,
    triage,
    left,
    late,
    sessions,
    moves,
    done,
    bridge: { approvals: inbox.available, sessions: !!sessions },
  };
}
export type NowData = ReturnType<typeof useNowData>;

/** The same for the chosen projects alone, and how much of what needs the owner that leaves out. */
export function chosenData(data: NowData, projects: Project[], choice: Choice, now: number) {
  if (!choice.size) return { data, left: nothingLeft };
  const needs = chosenOnly(data.needs, choice, (r) => r.projectId);
  const of = <T extends { project: Project }>(rows: T[]) =>
    chosenOnly(rows, choice, (r) => r.project.id).rows;
  return {
    data: {
      ...data,
      needs: needs.rows,
      triage: of(data.triage),
      left: of(data.left),
      late: of(data.late),
      moves: of(data.moves),
      sessions: data.sessions && chosenOnly(data.sessions, choice, (r) => r.link?.projectId).rows,
      done: landed(projects, now, Number.POSITIVE_INFINITY),
    },
    left: needs.left,
  };
}

/**
 * The Inbox (B58, ADR 0044, W21), where Hub opens: what needs you, what is moving and what
 * landed, across projects, from data Hub already has. The demo shows a sample
 * question and a sample check beside the catalog's own reviews, ideas and
 * revisits, and says where real ones come from (B60).
 */
export function Now({
  projects,
  data,
  now,
  activity,
  agents,
  filter,
  choose,
  crumbs,
  openNeed,
  openLeft,
  openEntry,
  openProject,
  openItem,
  openRequirement,
  openRequest,
  openControl,
  newProject,
  allWork,
}: {
  projects: Project[];
  /** Needs, Moving and Landed, of the chosen projects. */
  data: NowData;
  /** The clock the pages share. */
  now: number;
  activity: ReturnType<typeof useActivity>;
  /** The desktop reports agent activity and can pause agents. */
  agents: boolean;
  filter: NeedFilter;
  choose: (filter: NeedFilter) => void;
  crumbs: ReactNode;
  openNeed: (row: NeedRow) => void;
  openLeft: (first: LeftWaiting) => void;
  openEntry: (row: EntryRow) => void;
  openProject: (p: Project) => void;
  openItem: (p: Project, item: string) => void;
  openRequirement: (p: Project, requirement: string) => void;
  openRequest: (p: Project, request: string) => void;
  openControl: () => void;
  newProject: () => void;
  allWork: () => void;
}) {
  const prefs = useContext(Config);
  const rank = useRank(prefs);
  const { needs, left, late, sessions, bridge, moves, done } = data;
  const completed = useMemo(
    () => new Set(prefs.statuses.filter((s) => s.completed).map((s) => s.id)),
    [prefs.statuses],
  );
  const lines = useMemo(
    () =>
      projectLines(projects, {
        now: new Date(now),
        rank,
        completed: (s) => completed.has(s),
        needs,
        moving: moves,
      }),
    [projects, now, rank, completed, needs, moves],
  );
  const counts = agentCounts(moves);
  const working = agentsWorking(moves, sessions, agents ? activity.state.events : []);
  const filters = needFilterCounts(needs, bridge);
  const shownFilter = filters.some((f) => f.id === filter) ? filter : "all";
  const shown = needs.filter((r) => inFilter(r, shownFilter));
  return (
    <section className="page now" aria-label="Inbox">
      <div className="now-head">
        {crumbs}
        <p className="now-summary">
          {summary({
            needs: needs.length,
            working,
            lapsed: counts.lapsed,
            landed: done.work,
            verified: done.verified,
          })}
        </p>
      </div>
      <div className="now-grid">
        <Needs
          rows={shown}
          total={needs.length}
          filters={filters}
          filter={shownFilter}
          choose={choose}
          open={openNeed}
          left={
            <>
              <LeftLine left={left} open={openLeft} />
              <LateLine rows={late} open={openEntry} />
            </>
          }
          now={now}
          desktop={bridge.approvals}
        />
        <Landed
          rows={done.rows}
          now={now}
          open={openItem}
          openRequirement={openRequirement}
          openRequest={openRequest}
        />
        <Agents
          counts={counts}
          working={working}
          agents={agents}
          activity={activity}
          openControl={openControl}
        />
      </div>
      <Moving rows={moves} now={now} open={openItem} />
      <Projects
        lines={lines}
        empty={!projects.length}
        open={openProject}
        openItem={openItem}
        newProject={newProject}
        allWork={allWork}
      />
    </section>
  );
}

/**
 * What was finished this week. Work an agent closed before the owner checked it
 * comes first and says so, once; its item keeps the record (B60). A requirement
 * the owner checked has one row, for the work that answer closed as well (B62). A
 * close Hub picked for the owner to look at says that too, and opens its check (B63).
 */
function Landed({
  rows,
  now,
  open,
  openRequirement,
  openRequest,
}: {
  rows: LandedRow[];
  now: number;
  open: (p: Project, item: string) => void;
  openRequirement: (p: Project, requirement: string) => void;
  openRequest: (p: Project, request: string) => void;
}) {
  const [all, setAll] = useState(false);
  const picked = rows.filter((r) => r.spot).length;
  const closed = (r: LandedRow) =>
    r.unchecked
      ? uncheckedWords(r.unchecked, r.doneBy)
      : r.checked
        ? checkedWords(r.checked, r.doneBy)
        : `${r.requirement ? "Verified" : "Closed"} by ${r.by}`;
  return (
    <section className="now-landed" aria-labelledby="now-landed">
      <h2 id="now-landed">Landed this week</h2>
      {picked > 0 && <p className="now-picked">{picked} picked for you to look at.</p>}
      {rows.length ? (
        <ul>
          {(all ? rows : rows.slice(0, landedShown)).map((r) => {
            const { requirement, item, pieces = 0 } = r;
            const id = requirement?.record.id ?? item?.id ?? "";
            const when = touchedLabel(r.at, new Date(now));
            return (
              <li key={`${r.project.id}:${id}`}>
                <button
                  type="button"
                  className="text-link"
                  data-nav={`landed:${id}`}
                  onClick={() => {
                    if (r.spot) openRequest(r.project, r.spot);
                    else if (item) open(r.project, id);
                    else openRequirement(r.project, id);
                  }}
                >
                  {r.key && <span className="key">{r.key}</span>} <bdi>{r.title}</bdi>
                </button>
                <small>
                  <Parts
                    parts={
                      r.spot
                        ? [r.project.title, when, `${closed(r)}. Picked for you to look at.`]
                        : r.since
                          ? [r.project.title, when, r.since]
                          : [
                              r.project.title,
                              closed(r),
                              pieces > 0 &&
                                `${pieces} ${pieces === 1 ? "piece" : "pieces"} of work`,
                              when,
                            ]
                    }
                  />
                </small>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="quiet">Nothing was finished in the last seven days.</p>
      )}
      {rows.length > landedShown && (
        <button type="button" className="text-link" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </section>
  );
}

const plain = new Set<NeedRow["kind"]>(["plan", "decide", "verify", "discuss", "triage"]);
function Needs({
  rows,
  total,
  filters,
  filter,
  choose,
  open,
  left,
  now,
  desktop,
}: {
  rows: NeedRow[];
  total: number;
  filters: ReturnType<typeof needFilterCounts>;
  filter: NeedFilter;
  choose: (filter: NeedFilter) => void;
  open: (row: NeedRow) => void;
  /** Finished work nobody came for: above the list, where a long one can't bury it, and in no count (B63). */
  left: ReactNode;
  now: number;
  desktop: boolean;
}) {
  const list = useRef<HTMLUListElement>(null);
  function move(from: HTMLElement, step: number) {
    const buttons = [...(list.current?.querySelectorAll<HTMLButtonElement>(".now-row") ?? [])];
    buttons[buttons.indexOf(from as HTMLButtonElement) + step]?.focus();
  }
  return (
    <section className="now-needs" aria-labelledby="now-needs">
      <div className="now-needs-head">
        <h2 id="now-needs" tabIndex={-1} data-section="needs">
          Needs you{" "}
          <span className="now-count" data-tone={total ? "wait" : undefined}>
            {total}
          </span>
        </h2>
        <nav aria-label="Needs you filters">
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={filter === f.id}
              onClick={() => choose(f.id)}
            >
              {f.label} <span>{f.count}</span>
            </button>
          ))}
        </nav>
      </div>
      {left}
      {rows.length > 0 && (
        <p className="now-keys">
          <kbd>j</kbd> <kbd>k</kbd> move · <kbd>Enter</kbd> open
        </p>
      )}
      {rows.length ? (
        <ul className="now-list" ref={list} aria-label="Needs you">
          {rows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className="now-row"
                data-kind={row.kind}
                data-nav={`need:${row.id}`}
                onClick={() => open(row)}
                onKeyDown={(event) => {
                  if (event.ctrlKey || event.metaKey || event.altKey) return;
                  const k = event.key;
                  if (k === "j" || k === "ArrowDown") move(event.currentTarget, 1);
                  else if (k === "k" || k === "ArrowUp") move(event.currentTarget, -1);
                  else return;
                  event.preventDefault();
                }}
              >
                <span className="now-kind">{needWords[row.kind]}</span>
                <span className="now-main">
                  <strong>{row.title}</strong>
                  {/* A revisit's title is its project already. */}
                  <small>
                    <Parts
                      parts={[
                        row.kind === "revisit" ? null : row.project,
                        row.key,
                        row.who,
                        row.pictures,
                      ]}
                    />
                  </small>
                  {row.line && (
                    <span className="now-line">
                      {/* Request, report and discussion text is plain, whatever it looks like (B60). */}
                      {plain.has(row.kind) ? row.line : <Markdown inline text={row.line} />}
                    </span>
                  )}
                  {row.part && <span className="now-part">{row.part}</span>}
                </span>
                <span className="now-age">
                  {row.date ? `Due ${row.date}` : row.since !== null ? age(row.since, now) : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="quiet">
          {total ? "Nothing of this kind is waiting on you." : "Nothing is waiting on you."}
        </p>
      )}
      {!desktop && (
        <p className="now-note">
          The question and the check in this demo are samples. In the desktop app, your agents' own
          show up here, with notes they drop and harness sessions.
        </p>
      )}
    </section>
  );
}

function Agents({
  counts,
  working,
  agents,
  activity,
  openControl,
}: {
  counts: Record<AgentState, number>;
  working: number;
  agents: boolean;
  activity: ReturnType<typeof useActivity>;
  openControl: () => void;
}) {
  const [message, say] = useState("");
  const [busy, setBusy] = useState(false);
  const paused = !!activity.state.paused;
  async function toggle() {
    setBusy(true);
    try {
      const ok = await setPaused(!paused, activity.update);
      say(
        ok
          ? paused
            ? "Agents resumed."
            : "Agents paused. They can still read; writes and requests wait for you."
          : "Could not change the pause. Try again.",
      );
    } catch {
      say("Could not change the pause. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="now-agents" aria-labelledby="now-agents">
      <h2 id="now-agents">Agents</h2>
      {agents ? (
        <>
          <p className="now-working">
            {paused
              ? "Agents are paused."
              : working
                ? `${working} ${working === 1 ? "agent is" : "agents are"} working.`
                : "No agents are working."}
          </p>
          <dl className="now-states">
            {agentStates.map((s) => (
              <div key={s} data-state={s}>
                <dt>{stateWords[s]}</dt>
                <dd data-tone={s === "waiting" && counts[s] ? "wait" : undefined}>{counts[s]}</dd>
              </div>
            ))}
          </dl>
          <div className="actions">
            <button type="button" className="soft" disabled={busy} onClick={toggle}>
              {paused ? <Play size={14} /> : <Pause size={14} />}
              {paused ? "Resume agents" : "Pause all agents"}
            </button>
            <button type="button" className="text-link" onClick={openControl}>
              Open control room
            </button>
          </div>
          <small role="status">{message}</small>
        </>
      ) : (
        <p className="now-note">
          Builder is a sample. Real agents connect to the desktop app, where this counts and pauses
          them.
        </p>
      )}
    </section>
  );
}

/** The requirements work is for, by their keys (B62). */
function Serves({ project, item }: { project: Project; item: Item }) {
  const keys = servedBy(project, item).map((view) => requirementKey(project, view));
  return keys.length ? <small>For {keys.join(", ")}</small> : null;
}

/** Agents in the demo, which has none of its own: the work its sample agent holds. */
export function AgentsDemo({
  rows,
  now,
  open,
  crumbs,
}: {
  rows: MovingRow[];
  now: number;
  open: (p: Project, item: string) => void;
  crumbs: ReactNode;
}) {
  return (
    <section className="page now" aria-label="Agents">
      <div className="now-head">
        {crumbs}
        <p className="now-summary">
          The agent here is a sample. Your own agents connect to the desktop app.
        </p>
      </div>
      <Moving rows={rows} now={now} open={open} />
    </section>
  );
}

function Moving({
  rows,
  now,
  open,
}: {
  rows: MovingRow[];
  now: number;
  open: (p: Project, item: string) => void;
}) {
  return (
    <section className="now-moving" aria-labelledby="now-moving">
      <h2 id="now-moving">Moving</h2>
      {rows.length ? (
        <div className="now-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Work</th>
                <th scope="col">Project</th>
                <th scope="col">Agent</th>
                <th scope="col">Tasks</th>
                <th scope="col">Last heard</th>
                <th scope="col">State</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.project.id}:${r.item.id}`}>
                  <td data-label="Work">
                    <button
                      type="button"
                      className="text-link"
                      data-nav={`moving:${r.item.id}`}
                      onClick={() => open(r.project, r.item.id)}
                    >
                      {r.key && <span className="key">{r.key}</span>} {r.item.title}
                    </button>
                    <Serves project={r.project} item={r.item} />
                  </td>
                  <td data-label="Project">{r.project.title}</td>
                  <td data-label="Agent">
                    {r.agent ?? "Unknown"}
                    {r.session && <small> · session {r.session.slice(0, 8)}</small>}
                  </td>
                  <td data-label="Tasks">{rollupWords(r.tasks) ?? "No agent tasks"}</td>
                  <td data-label="Last heard">
                    {r.heard ? agoFrom(Date.parse(r.heard), now) : "—"}
                  </td>
                  <td data-label="State">
                    <span
                      className="now-state"
                      data-state={r.state}
                      data-tone={r.state === "waiting" ? "wait" : undefined}
                    >
                      {r.text ?? stateWords[r.state]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="quiet">No agent is holding any work right now.</p>
      )}
    </section>
  );
}

function Next({
  line,
  openItem,
}: {
  line: ProjectLine;
  openItem: (p: Project, item: string) => void;
}) {
  const next = line.next;
  if (next.kind === "item")
    return (
      <button
        type="button"
        className="text-link"
        onClick={() => openItem(line.project, next.itemId)}
      >
        {next.key && <span className="key">{next.key}</span>} {next.text}
        {next.held && (
          <small>
            <HoldMark hold={nextHold(next)} />
          </small>
        )}
      </button>
    );
  if (next.kind === "revisit")
    return next.due ? (
      <span data-tone="wait">Revisit due {next.date}</span>
    ) : (
      <span>Revisit on {next.date}</span>
    );
  if (next.kind === "resume")
    return (
      <span>
        Resume when <Markdown inline text={next.text} />
      </span>
    );
  if (next.kind === "action") return <Markdown inline text={next.text} />;
  return <span className="quiet">No next action</span>;
}

function Projects({
  lines,
  empty,
  open,
  openItem,
  newProject,
  allWork,
}: {
  lines: ProjectLine[];
  /** The catalog has no projects at all. */
  empty: boolean;
  open: (p: Project) => void;
  openItem: (p: Project, item: string) => void;
  newProject: () => void;
  allWork: () => void;
}) {
  const prefs = useContext(Config);
  const [done, setDone] = useState(false);
  const [limit, setLimit] = useState(projectsShown);
  const open_ = lines.filter((l) => !l.completed);
  const closed = lines.filter((l) => l.completed);
  const list = done ? closed : open_;
  const agentsText = (l: ProjectLine) =>
    agentStates
      .filter((s) => l.agents[s])
      .map((s) => `${l.agents[s]} ${stateWords[s].toLowerCase()}`)
      .join(" · ") || "None";
  return (
    <section className="now-projects" aria-labelledby="now-projects">
      <div className="now-projects-head">
        <h2 id="now-projects">Projects</h2>
        <nav aria-label="Project filters">
          {[
            { id: false, label: "Open", count: open_.length },
            { id: true, label: "Completed", count: closed.length },
          ].map((f) => (
            <button
              key={f.label}
              type="button"
              aria-pressed={done === f.id}
              onClick={() => {
                setDone(f.id);
                setLimit(projectsShown);
              }}
            >
              {f.label} <span>{f.count}</span>
            </button>
          ))}
        </nav>
        <button type="button" className="primary" onClick={newProject}>
          <Plus size={16} />
          New project
        </button>
        <button type="button" className="text-link" onClick={allWork}>
          All issues
        </button>
      </div>
      {empty ? (
        // The desktop smoke test waits for this marker on a new, empty catalog.
        <div className="empty now-empty" data-empty="local">
          <Boxes size={36} />
          <h3>No projects yet</h3>
          Create a project with just a title. You can add the details later.
        </div>
      ) : list.length ? (
        <div className="now-table">
          <table>
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col">Progress</th>
                <th scope="col">Needs you</th>
                <th scope="col">Agents</th>
                <th scope="col">Next</th>
              </tr>
            </thead>
            <tbody>
              {list.slice(0, limit).map((l) => {
                const p = l.project;
                const categories = p.categories.map((id) => display(prefs.categories, id));
                return (
                  <tr key={p.id}>
                    <td data-label="Project">
                      <button
                        type="button"
                        className="text-link now-project"
                        data-nav={`now-project:${p.id}`}
                        onClick={() => open(p)}
                      >
                        {p.title}
                      </button>
                      {p.key && <span className="key">{p.key}</span>}
                      <small>
                        {categories.join(" · ") || "Uncategorized"} ·{" "}
                        <Mark rows={prefs.statuses} id={p.status} />
                      </small>
                    </td>
                    <td data-label="Progress">
                      {l.requirements
                        ? `${l.requirements.verified} of ${l.requirements.total} verified`
                        : l.total
                          ? `${l.done} of ${l.total} done`
                          : "No planned work"}
                    </td>
                    <td data-label="Needs you">
                      {l.needs ? <span data-tone="wait">{l.needs} waiting on you</span> : "None"}
                    </td>
                    <td data-label="Agents">{agentsText(l)}</td>
                    <td data-label="Next">
                      <Next line={l} openItem={openItem} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="quiet">
          {done ? "No completed projects." : "No open projects. Create one with just a title."}
        </p>
      )}
      {list.length > limit && (
        <button type="button" className="more" onClick={() => setLimit(limit + projectsShown)}>
          Show more ({list.length - limit} remaining)
        </button>
      )}
    </section>
  );
}
