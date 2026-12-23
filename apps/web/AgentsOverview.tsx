import { Pause, Play } from "lucide-react";
import { type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import {
  type AgentRow,
  type AgentWork,
  closedUnchecked,
  finishedToday,
  nextUp,
} from "../../packages/core/agentsPage";
import { canTake, readyToDispatch } from "../../packages/core/control";
import { itemKeys } from "../../packages/core/keys";
import { uncheckedWords } from "../../packages/core/requests";
import { sessionBoard } from "../../packages/core/sessionBoard";
import { type DecidedRow, triageId } from "../../packages/core/triagePage";
import { key, type PaneProps, Part, Rows, WorkLink } from "./AgentPane";
import { useAnswerDesk } from "./Answers";
import { Fold, FoldsOf } from "./Fold";
import { setPaused } from "./pause";
import { useHere, useSendAny } from "./Requirements";
import { limitWords, Runs, runsSince } from "./Runs";
import { Parts } from "./Said";
import { useSession } from "./Session";
import { clock, dayOf, ExtendForm, FinishForm } from "./SessionBoard";
import { Config } from "./Settings";
import { touchedLabel } from "./Table";
import { DecidedFold, takeBack, unsaved } from "./Triage";

/**
 * All agents at a glance (B131, H27): the open work session, what comes next and what they
 * finished today. What is only looked up now and then is a line that opens in place.
 */
export function Overview({
  rows,
  ...props
}: PaneProps & {
  /** The agents of the list, in its order. */
  rows: readonly AgentRow[];
}) {
  const { access, crew, chosen, now, say, open, openRequest, openSettings } = props;
  const next = nextUp(rows);
  const finished = finishedToday(rows);
  const mine = (crew.runs ?? []).filter((run) => chosen.some((p) => p.id === run.projectId));
  const since = now - dayMs;
  const { going, ended } = runsSince(mine, since);
  const closed = useMemo(() => closedUnchecked(chosen, now), [chosen, now]);
  const picked = closed.filter((row) => row.spot).length;
  const index = useMemo(() => {
    const at = new Map<string, { project: Project; key?: string }>();
    for (const project of chosen)
      for (const [id, key] of itemKeys(project)) at.set(id, { project, key });
    return at;
  }, [chosen]);
  return (
    <>
      <header className="agents-head">
        <div>
          <h2 tabIndex={-1}>Overview</h2>
          {!access && (
            <p>The agent here is a sample. Your own agents connect to the desktop app.</p>
          )}
          {access?.state.paused && (
            <p>Agents are paused. They can still read, but what they write or ask waits for you.</p>
          )}
        </div>
        {access && (access.state.grants.length > 0 || rows.length > 0 || access.state.paused) && (
          <div className="actions">
            <PauseAll {...access} say={say} />
          </div>
        )}
      </header>
      {chosen.map((project) => (
        <OpenSession key={project.id} project={project} {...props} />
      ))}
      <div className="agents-two">
        <ComesNext {...props} rows={next} none={!rows.length} />
        {finished.length > 0 && (
          <Part title="Finished today">
            <Work name="finished" rows={finished} open={open} />
          </Part>
        )}
      </div>
      <FoldsOf.Provider value="agents">
        <div className="folds agents-folds">
          <Decided {...props} />
          {closed.length > 0 && (
            <Fold
              name="Closed without your check"
              note={[`${closed.length}`, picked && `${picked} picked for you to look at`]
                .filter(Boolean)
                .join(" · ")}
            >
              <Rows name="closed" rows={closed}>
                {(row) =>
                  row.item && (
                    <li key={row.item.id} className="agents-sorted">
                      <WorkLink
                        work={{
                          project: row.project,
                          item: row.item,
                          ...(row.key ? { key: row.key } : {}),
                        }}
                        at="agents-closed"
                        // One that is picked has its check in the Inbox (B63).
                        open={(p, item) => (row.spot ? openRequest(p, row.spot) : open(p, item))}
                      />
                      <p>
                        <Parts
                          parts={[
                            chosen.length > 1 && row.project.title,
                            uncheckedWords(row.unchecked ?? row.by, row.doneBy),
                            touchedLabel(row.at, new Date(now)),
                            row.spot && "Picked for you to look at",
                          ]}
                        />
                      </p>
                    </li>
                  )
                }
              </Rows>
            </Fold>
          )}
          {going.length + ended.length > 0 && (
            <Fold
              name="Runs"
              note={[
                going.length ? `${going.length} going` : `${ended.length} since yesterday`,
                limitWords(mine, now),
              ]
                .filter(Boolean)
                .join(" · ")}
            >
              <Runs
                {...{ runs: mine, index, since, now }}
                open={(p, item) => item && open(p, item)}
              />
            </Fold>
          )}
        </div>
      </FoldsOf.Provider>
      {access && (
        <nav className="agents-settings" aria-label="Settings for agents">
          {(
            [
              ["access", "Agent access"],
              ["sessions", "Agent sessions"],
              ["sources", "Session sources"],
            ] as const
          ).map(([view, words]) => (
            <button
              key={view}
              type="button"
              className="text-link"
              data-nav={`agents-settings:${view}`}
              onClick={() => openSettings(view)}
            >
              {words}
            </button>
          ))}
        </nav>
      )}
    </>
  );
}
const dayMs = 86_400_000;

/** Work with the agent that has it. */
function Work({
  name,
  rows,
  open,
}: {
  name: string;
  rows: readonly AgentWork[];
  open: PaneProps["open"];
}) {
  return (
    <Rows name={name} rows={rows}>
      {(work) => (
        <li key={work.item.id}>
          <WorkLink work={work} at={`agents-${name}`} open={open} />
          <span className="agents-by">
            <bdi>{work.agent}</bdi>
          </span>
        </li>
      )}
    </Rows>
  );
}

/** Stops every write of every agent until the owner lets them go on (ADR 0033). */
function PauseAll({
  state,
  update,
  say,
}: NonNullable<PaneProps["access"]> & Pick<PaneProps, "say">) {
  const [busy, setBusy] = useState(false);
  const paused = !!state.paused;
  async function toggle() {
    setBusy(true);
    const ok = await setPaused(!paused, update).catch(() => false);
    setBusy(false);
    if (!ok) say("Couldn't change the pause. Try again.");
    else if (paused) say("Agents resumed.");
    else say("Agents paused.");
  }
  return (
    <button
      type="button"
      className="soft"
      aria-pressed={paused}
      disabled={busy}
      onClick={() => void toggle()}
    >
      {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
      {paused ? "Resume agents" : "Pause all agents"}
    </button>
  );
}

/** The work session that is open in a project, with how far it is and what the owner can change (PH-5). */
function OpenSession({
  project,
  projects,
  now: tick,
  update,
  say,
}: PaneProps & { project: Project }) {
  const { review } = useContext(Config);
  const panel = useRef<HTMLElement>(null);
  const id = useId();
  // The page's clock, or the moment the session was changed once that is later.
  const [changed, setChanged] = useState(0);
  const now = Math.max(tick, changed);
  const board = useMemo(() => sessionBoard(project, new Date(now), review), [project, now, review]);
  const { form, busy, control, close, change } = useSession({
    project,
    update: (p) => {
      update(p);
      setChanged(Date.now());
    },
    panel,
    open: board?.session.id,
    say,
  });
  if (!board) return null;
  const { session, phase, rows, counts } = board;
  const zone = session.timeZone;
  const time = (at: string) => clock(at, zone, dayOf(now, zone));
  const button = (which: Parameters<typeof control>[0], words: string) => (
    <button
      type="button"
      className="soft"
      data-control={which}
      aria-expanded={which === "extend" || which === "finish" ? form === which : undefined}
      disabled={busy}
      onClick={() => void control(which)}
    >
      {words}
      <span className="sr-only"> the work session</span>
    </button>
  );
  return (
    <section ref={panel} className="agents-session" aria-labelledby={id}>
      <div className="agents-session-line">
        <div>
          <p id={id} data-session tabIndex={-1}>
            <b>
              Work session until {time(session.end)}
              {phase === "paused" && ", paused"}
            </b>{" "}
            ·{" "}
            {projects.length > 1 && (
              <>
                <bdi>{project.title}</bdi> ·{" "}
              </>
            )}
            {rows.length
              ? `${counts.done} of ${rows.length} ${rows.length === 1 ? "issue" : "issues"} done`
              : "no issues in it yet"}
          </p>
          {rows.length > 0 && (
            <div className="agents-bar" aria-hidden="true">
              <span style={{ width: `${(100 * counts.done) / rows.length}%` }} />
            </div>
          )}
        </div>
        <div className="actions">
          {button("extend", "Extend")}
          {phase === "paused" ? button("resume", "Resume") : button("pause", "Pause")}
          {button("finish", "Finish")}
        </div>
      </div>
      {form === "extend" && (
        <ExtendForm session={session} now={now} time={time} cancel={close} change={change} />
      )}
      {form === "finish" && (
        <FinishForm
          {...{ project, board, now, time, change }}
          keyOf={(one) => itemKeys(project).get(one) ?? "an item that is gone"}
          cancel={close}
        />
      )}
    </section>
  );
}

/** What agents take up next, and the way to give one more. */
function ComesNext({
  rows,
  none,
  ...props
}: PaneProps & {
  rows: readonly AgentWork[];
  /** Nobody is in the list. */
  none: boolean;
}) {
  const { access, chosen, rank, now, open, openSettings } = props;
  const [giving, give] = useState(false);
  const ready = useMemo(
    () => (access ? readyToDispatch(chosen, rank, now) : []),
    [access, chosen, rank, now],
  );
  const connected = !access || access.state.grants.length > 0;
  let why: ReactNode = "Nothing yet. Agents take the top of the backlog.";
  if (none && !connected)
    why = (
      <>
        No agent is connected yet.{" "}
        <button
          type="button"
          className="text-link"
          data-nav="agents:connect"
          onClick={() => openSettings("access")}
        >
          Connect one
        </button>
      </>
    );
  return (
    <Part
      title="Comes next"
      beside={
        connected &&
        ready.length > 0 && (
          <button
            type="button"
            className="text-link"
            aria-expanded={giving}
            data-give
            onClick={() => give(!giving)}
          >
            Give out work…
          </button>
        )
      }
    >
      {giving && connected && ready.length > 0 && <GiveOut {...props} ready={ready} />}
      {rows.length > 0 ? (
        <Work name="next" rows={rows} open={open} />
      ) : (
        <p className="agents-none">{why}</p>
      )}
    </Part>
  );
}

/** What could start now, with the agent it goes to (ADR 0033). An agent takes it up by itself. */
function GiveOut({
  access,
  ready,
  open,
  openSettings,
  work: { busy, give },
}: PaneProps & { ready: ReturnType<typeof readyToDispatch> }) {
  const [picked, pick] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const grants = access?.state.grants ?? [];
  const takers = grants.filter((g) => ready.some(({ project }) => canTake(g, project.id)));
  const agent = takers.find((g) => g.name === picked) ?? takers[0];
  // The row that was given out goes with its button, so the focus goes on to the next one.
  const at = useRef(-1);
  useEffect(() => {
    if (at.current < 0 || busy) return;
    const buttons = box.current?.querySelectorAll<HTMLElement>("li .soft") ?? [];
    const place = buttons[Math.min(at.current, buttons.length - 1)];
    at.current = -1;
    if (!document.activeElement || document.activeElement === document.body) place?.focus();
  });
  if (!agent)
    return (
      <div className="agents-give">
        <p>
          None of your agents can take work. Give one the right to change issues first.{" "}
          <button type="button" className="text-link" onClick={() => openSettings("access")}>
            Agent access
          </button>
        </p>
      </div>
    );
  return (
    <div className="agents-give" ref={box}>
      <label>
        Give to
        <select value={agent.name} onChange={(e) => pick(e.target.value)}>
          {takers.map((g) => (
            <option key={g.id}>{g.name}</option>
          ))}
        </select>
      </label>
      <Rows name="ready" rows={ready}>
        {(row) => {
          const { project, item } = row;
          return (
            <li key={item.id}>
              <WorkLink
                work={{ project, item, ...(row.key ? { key: row.key } : {}) }}
                at="agents-ready"
                open={open}
              />
              {canTake(agent, project.id) ? (
                <button
                  type="button"
                  className="soft"
                  disabled={busy}
                  onClick={(e) => {
                    const all = [...(box.current?.querySelectorAll("li .soft") ?? [])];
                    at.current = all.indexOf(e.currentTarget);
                    void give(project, item, agent.name);
                  }}
                >
                  Give<span className="sr-only"> {key(project, item)}</span>
                </button>
              ) : (
                <span className="agents-by">
                  Not for <bdi>{agent.name}</bdi>
                </span>
              )}
            </li>
          );
        }}
      </Rows>
      <p className="agents-none">
        An agent takes it up when it next asks Hub for work. Hub doesn't start agents.
      </p>
    </div>
  );
}

/** What agents decided on reports and ideas this week, with the way to take each back (B64). */
function Decided({ chosen, projects, now, update, open, say }: PaneProps) {
  const answers = useAnswerDesk();
  const { triage: desk } = answers;
  const [under, setUnder] = useState<ReadonlySet<string>>(new Set());
  const onPage = useHere();
  const sends = useSendAny(projects, update);
  const shown = useState(false);
  async function undo(row: DecidedRow) {
    const { project, item } = row;
    const entry = triageId(project, item.id);
    if (desk.state().under.has(entry)) return;
    // The Inbox shows it as on its way too, should the owner go there meanwhile.
    desk.onWay([entry], true);
    setUnder((had) => new Set(had).add(entry));
    const { sent, after } = await takeBack(sends(project), row);
    if (sent.ok) desk.settled.delete(entry);
    desk.onWay([entry], false);
    setUnder((had) => new Set([...had].filter((one) => one !== entry)));
    say(after.text);
    if (!sent.ok && !onPage.current) answers.tell(unsaved(sent.project, item.id, sent.text));
  }
  return (
    <DecidedFold
      projects={chosen}
      now={now}
      shown={shown}
      under={(row) => under.has(triageId(row.project, row.item.id))}
      undo={(row) => void undo(row)}
      open={(row) => open(row.project, row.item.id)}
    />
  );
}
