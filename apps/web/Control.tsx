import { Pause, Play } from "lucide-react";
import { useContext, useEffect, useMemo, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { AccessState, SessionInfo } from "../../packages/contracts/clients";
import type { PendingRequest } from "../../packages/contracts/inbox";
import type { Item } from "../../packages/contracts/work";
import {
  canTake,
  controlRoom,
  dispatchAction,
  type Lane,
  type LaneEvent,
  type Ready,
  readyToDispatch,
  refusalText,
  windows,
} from "../../packages/core/control";
import { holdText, returnedWords } from "../../packages/core/focus";
import type { SessionHold } from "../../packages/core/harness";
import { itemKeys } from "../../packages/core/keys";
import { agentMark } from "../../packages/core/project";
import { quoted } from "../../packages/core/requests";
import { rollupOf, rollupWords, tasksOf } from "../../packages/core/rollup";
import { submitWork } from "./catalog";
import { Help } from "./Help";
import { setPaused } from "./pause";
import { Runs } from "./Runs";
import { Config } from "./Settings";
import { AgentWorkSwitch } from "./Shell";
import { useRank } from "./Table";

type Window = (typeof windows)[number]["id"];
const readyShown = 12;
const eventsShown = 8;
const eventLabel: Record<LaneEvent["type"], string> = {
  dispatch: "Dispatched",
  claim: "Claimed",
  progress: "Progress",
  review: "Sent for review",
  handoff: "Handed off",
  release: "Released",
  changes: "Changes requested",
};
const clock = (at: string | number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const errors: Record<string, string> = {
  conflict: "This project changed. It has been reloaded; try again.",
  claimed: "An agent holds this item.",
  invalid: "This item can no longer be changed that way.",
  blocked: "This item waits for its prerequisites. Open it to see which.",
  held: "This item is on hold. Open it to lift the hold first.",
  reserved: "Another item holds the files this one writes. Open it to see which.",
  unscoped: "This project needs to know what the work writes. Open the item and fill in Writes.",
  expired: "The claim has expired. Try again.",
  over: "This item's time has ended. Give it more time before starting it.",
  sessionPaused: "This item belongs to a paused work session. Resume the session first.",
  forbidden: "Hub wouldn't accept this change. Nothing was saved.",
  limited: "Too many requests are open in this project. Nothing was saved.",
};

/** How much work the control room would show of some projects: ready, with an agent or waiting for one. */
export function controlCount(
  projects: Project[],
  holds: Map<string, SessionHold[]>,
  rank: (priority: string) => number,
  now: number,
) {
  const lanes = controlRoom(projects, holds, now, now);
  return lanes.reduce(
    (n, l) => n + l.running.length + l.stalled.length + l.returned.length + l.queued,
    readyToDispatch(projects, rank, now).length,
  );
}

/**
 * Dispatch and the control room (ADR 0033). Hub records assignments in the
 * catalog; agents pull them with `queue` and claim as usual. Nothing here
 * starts, stops or answers a harness session.
 */
export function ControlRoom({
  projects,
  refresh,
  access,
  update,
  pending,
  holds,
  agentWork,
  showAgentWork,
  open,
}: {
  projects: Project[];
  refresh: (projects: Project[]) => void;
  access: AccessState;
  update: (state: AccessState) => void;
  pending: PendingRequest[];
  holds: Map<string, SessionHold[]>;
  /**
   * With Show agent work off, an agent's work on its tasks shows on the owner's
   * work above them; on, the tasks show themselves (B59).
   */
  agentWork: boolean;
  showAgentWork: (shown: boolean) => void;
  open: (p: Project, item?: string) => void;
}) {
  const prefs = useContext(Config);
  const rank = useRank(prefs);
  const [span, setSpan] = useState<Window>("day");
  const [now, setNow] = useState(Date.now());
  const [message, say] = useState("");
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const ms = windows.find((w) => w.id === span)?.ms ?? windows[1].ms;
  const ready = useMemo(() => readyToDispatch(projects, rank, now), [projects, rank, now]);
  const lanes = useMemo(
    () => controlRoom(projects, holds, now - ms, now, { agentWork }),
    [projects, holds, now, ms, agentWork],
  );
  const index = useMemo(() => indexOf(projects), [projects]);
  const asking = new Map<string, number>();
  for (const r of pending) asking.set(r.agent, (asking.get(r.agent) ?? 0) + 1);
  const totals = {
    running: lanes.reduce((n, l) => n + l.running.length, 0),
    queued: lanes.reduce((n, l) => n + l.queued, 0),
    waiting: lanes.reduce((n, l) => n + l.waiting, 0) + pending.length,
    failed: lanes.reduce((n, l) => n + l.failed, 0),
  };
  const paused = !!access.paused;

  async function work(p: Project, action: Parameters<typeof submitWork>[1], done: string) {
    setBusy(true);
    try {
      const result = await submitWork(p, action);
      if (result.ok) {
        refresh(projects.map((row) => (row.id === p.id ? result.project : row)));
        say(done);
        return { ok: true as const };
      }
      // A hold or a reservation names the item in the way (B70, B72).
      const named =
        "id" in action && action.id ? refusalText(p, action.id, result.reason) : undefined;
      say(named ?? errors[result.reason] ?? "Could not save. Check available storage.");
      return { ok: false as const, reason: result.reason };
    } catch {
      say("Could not save. Reload to check the catalog.");
      return { ok: false as const, reason: "failed" };
    } finally {
      setBusy(false);
    }
  }
  async function dispatch(row: Ready, agent: string) {
    await work(
      row.project,
      dispatchAction(row.item, agent),
      `Dispatched ${row.key ?? quoted(row.item.title)} to ${agent}. It appears in that agent's queue.`,
    );
  }
  /**
   * Claim what the row shows for the owner. A row that stands for the agent's
   * tasks under the owner's work claims that work, not the tasks (B59).
   */
  async function takeOver(lane: Lane, item: Item, tasks: number) {
    const found = index.get(item.id);
    if (!found) return;
    const p = found.project;
    const key = found.key ?? item.title;
    const result = await work(
      p,
      { type: "claim", id: item.id, worker: { kind: "Human", name: "Owner" } },
      tasks
        ? `You hold ${key} now. ${lane.name} can add no more tasks under it. Tasks it has claimed stay its own to finish.`
        : `You hold ${key} now. ${lane.name} can no longer change it.`,
    );
    if (!result.ok && result.reason === "claimed" && item.lease)
      say(`${lane.name} holds ${key} until ${clock(item.lease.until)}. Try again after that.`);
  }
  async function togglePause() {
    setBusy(true);
    try {
      const ok = await setPaused(!paused, update);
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
  const shown = more ? ready : ready.slice(0, readyShown);
  return (
    <section className="control" aria-label="Control room">
      <div className="control-bar">
        <button
          type="button"
          className={paused ? "primary" : "soft"}
          aria-pressed={paused}
          disabled={busy}
          onClick={togglePause}
        >
          {paused ? <Play size={14} /> : <Pause size={14} />}
          {paused ? "Resume agents" : "Pause all agents"}
        </button>
        <fieldset className="segmented" aria-label="Time window">
          {windows.map((w) => (
            <button
              key={w.id}
              type="button"
              aria-pressed={span === w.id}
              onClick={() => setSpan(w.id)}
            >
              {w.label}
            </button>
          ))}
        </fieldset>
        <dl className="control-counts">
          <div>
            <dt>Running</dt>
            <dd>{totals.running}</dd>
          </div>
          <div>
            <dt>Queued</dt>
            <dd>{totals.queued}</dd>
          </div>
          <div data-tone={totals.waiting ? "amber" : undefined}>
            <dt>Waiting on you</dt>
            <dd>{totals.waiting}</dd>
          </div>
          <div data-tone={totals.failed ? "red" : undefined}>
            <dt>Changes requested</dt>
            <dd>{totals.failed}</dd>
          </div>
        </dl>
      </div>
      <div role="status" className="control-status">
        {message}
      </div>
      <div className="control-grid">
        <section aria-label="Ready to dispatch" className="control-ready">
          <h3>
            Ready to dispatch{" "}
            <Help label="About dispatch">
              To do items in Now or Next with no blockers, worker or agent, in Next up order.
              Dispatch assigns one to a live agent. The agent reads it with the queue command and
              claims it as usual. Hub does not start agents.
            </Help>
          </h3>
          {!ready.length && <p className="muted">Nothing is ready. Plan work into Now or Next.</p>}
          <ul>
            {shown.map((row) => (
              <ReadyRow
                key={`${row.project.id}:${row.item.id}`}
                row={row}
                grants={access.grants.filter((g) => canTake(g, row.project.id))}
                busy={busy}
                dispatch={dispatch}
                open={() => open(row.project, row.item.id)}
              />
            ))}
          </ul>
          {ready.length > readyShown && (
            <button type="button" className="text-link" onClick={() => setMore(!more)}>
              {more ? "Show fewer" : `Show all ${ready.length}`}
            </button>
          )}
        </section>
        <section aria-label="Agent lanes" className="control-lanes">
          <Runs runs={access.runs ?? []} index={index} since={now - ms} now={now} open={open} />
          <div className="lanes-head">
            <h3>Agents</h3>
            <AgentWorkSwitch shown={agentWork} show={showAgentWork} />
          </div>
          {!lanes.length && (
            <p className="muted">No agent work in this window. Dispatched items show up here.</p>
          )}
          {lanes.map((lane) => (
            <AgentLane
              key={lane.name}
              lane={lane}
              live={access.grants.some((g) => g.name === lane.name)}
              asking={asking.get(lane.name) ?? 0}
              index={index}
              agentWork={agentWork}
              busy={busy}
              takeOver={(item, tasks) => takeOver(lane, item, tasks)}
              open={open}
            />
          ))}
        </section>
      </div>
    </section>
  );
}

type Index = Map<string, { project: Project; key?: string }>;
/** Each item's project and key, once per catalog change. */
function indexOf(projects: Project[]): Index {
  const index: Index = new Map();
  for (const project of projects)
    for (const [id, key] of itemKeys(project)) index.set(id, { project, key });
  return index;
}

function ReadyRow({
  row,
  grants,
  busy,
  dispatch,
  open,
}: {
  row: Ready;
  grants: SessionInfo[];
  busy: boolean;
  dispatch: (row: Ready, agent: string) => void;
  open: () => void;
}) {
  const label = row.key ?? row.item.title;
  const [agent, pick] = useState("");
  const chosen = grants.some((g) => g.name === agent) ? agent : (grants[0]?.name ?? "");
  return (
    <li className="ready-row">
      <button type="button" className="ready-open" onClick={open}>
        <code>{row.key}</code> {row.item.title}
        <small>
          {row.project.title} · {row.item.lane}
        </small>
      </button>
      {grants.length ? (
        <>
          <select
            aria-label={`Agent for ${label}`}
            value={chosen}
            onChange={(e) => pick(e.target.value)}
          >
            {grants.map((g) => (
              <option key={g.id} value={g.name}>
                {g.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="soft"
            disabled={busy || !chosen}
            onClick={() => dispatch(row, chosen)}
          >
            Dispatch
          </button>
        </>
      ) : (
        <small className="muted">No agent can take this</small>
      )}
    </li>
  );
}

function AgentLane({
  lane,
  live,
  asking,
  index,
  agentWork,
  busy,
  takeOver,
  open,
}: {
  lane: Lane;
  live: boolean;
  asking: number;
  index: Index;
  agentWork: boolean;
  busy: boolean;
  takeOver: (item: Item, tasks: number) => void;
  open: (p: Project, item?: string) => void;
}) {
  const byItem = (id: string) => index.get(id)?.project;
  const keyOf = (id: string) => index.get(id)?.key;
  const markOf = (item: Item) => {
    const p = byItem(item.id);
    return p ? agentMark(p, item) : null;
  };
  /** With Show agent work off: the open agent tasks under this work that this agent holds. */
  const heldUnder = (item: Item) => {
    const p = byItem(item.id);
    if (agentWork || !p) return [];
    return tasksOf(p, item).filter(
      (t) => t.stage !== "Done" && t.worker?.kind === "Agent" && t.worker.name === lane.name,
    );
  };
  const waiting = lane.waiting + asking + lane.sessions.filter((s) => s.needsYou).length;
  const recent = lane.events.slice(-eventsShown).reverse();
  return (
    <section className="lane" aria-label={`Agent ${lane.name}`}>
      <header>
        <strong>{lane.name}</strong>
        <span className="lane-state" data-live={live}>
          {live ? "Connected" : "No grant"}
        </span>
        <span className="lane-counts">
          {lane.running.length} running · {lane.queued} queued
          {waiting > 0 && <span data-tone="amber"> · {waiting} waiting on you</span>}
          {lane.failed > 0 && <span data-tone="red"> · {lane.failed} sent back</span>}
        </span>
      </header>
      {[...lane.running, ...lane.stalled, ...lane.returned].map((item) => {
        const stalled = lane.stalled.includes(item);
        // Sent back for corrections: it waits for the agent to claim it again (B73).
        const back = lane.returned.includes(item);
        // A hold, a question's too, refuses every claim, Take over included, until it is
        // lifted (B60, B70).
        const hold = holdText(item);
        const held = !!item.hold;
        const p = byItem(item.id);
        const label = keyOf(item.id) ?? item.title;
        const mark = markOf(item);
        // Off, a row can stand for the agent's tasks under the owner's work: say so, and that
        // Take over claims that work, not the tasks.
        const tasks = heldUnder(item);
        const rollup = tasks.length && p ? rollupWords(rollupOf(p, item)) : null;
        return (
          <div key={item.id} className="lane-item" data-stalled={stalled || undefined}>
            <button type="button" className="text-link" onClick={() => p && open(p, item.id)}>
              <code>{keyOf(item.id)}</code> {item.title}
            </button>
            {(mark ?? rollup) && <small className="lane-tier">{mark ?? rollup}</small>}
            <small
              title={held ? item.hold : undefined}
              data-tone={hold?.wait ? "amber" : undefined}
            >
              {hold
                ? hold.text
                : back
                  ? returnedWords
                  : stalled
                    ? "Lease ended"
                    : tasks.length
                      ? `Working on ${tasks.length === 1 ? "an agent task" : `${tasks.length} agent tasks`} under it`
                      : item.lease
                        ? `Leased until ${clock(item.lease.until)}`
                        : item.stage}
            </small>
            {!held && (
              <button
                type="button"
                className="soft"
                disabled={busy}
                aria-label={
                  tasks.length
                    ? `Take over ${label}, not the agent tasks under it`
                    : `Take over ${label}`
                }
                onClick={() => takeOver(item, tasks.length)}
              >
                Take over
              </button>
            )}
          </div>
        );
      })}
      {lane.sessions.map((s) => (
        <div key={s.id} className="lane-item" data-amber={s.needsYou || undefined}>
          <span>Session · {s.text}</span>
          {s.needsYou && <small>{s.waitingText ?? "Needs you"}</small>}
        </div>
      ))}
      {recent.length > 0 && (
        <ol className="lane-events" aria-label={`${lane.name} recent activity`}>
          {recent.map((e) => (
            <li key={`${e.at}:${e.item.id}:${e.type}`} data-type={e.type}>
              <time>{clock(e.at)}</time>
              <span>{eventLabel[e.type]}</span>
              <button
                type="button"
                className="text-link"
                onClick={() => open(e.project, e.item.id)}
              >
                <code>{e.key}</code> {e.item.title}
              </button>
              {agentMark(e.project, e.item) && (
                <small className="agent-mark">{agentMark(e.project, e.item)}</small>
              )}
              {e.note && <small>{e.note.split("\n", 1)[0]?.slice(0, 120)}</small>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
