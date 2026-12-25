import { Pause, Play } from "lucide-react";
import {
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import { type AgentWork, workerName } from "../../packages/core/agentsPage";
import { type AgentsFrom, aboutNow } from "../../packages/core/agentsStill";
import { canTake, type Ready, readyToDispatch } from "../../packages/core/control";
import { claimed } from "../../packages/core/issuePanel";
import { goneWords } from "../../packages/core/issuesPage";
import { itemKeys } from "../../packages/core/keys";
import { agentName, uncheckedWords } from "../../packages/core/requests";
import { sessionBoard } from "../../packages/core/sessionBoard";
import type { StopGroup, StoppedRow } from "../../packages/core/stopWaits";
import { type DecidedRow, triageId } from "../../packages/core/triagePage";
import { workspace } from "../../packages/core/work";
import { Beside, key, type PaneProps, Part, Rows, WorkLink, workNotes } from "./AgentPane";
import { useAnswerDesk } from "./Answers";
import { useKept } from "./DiscussionForm";
import { Fold, FoldsOf } from "./Fold";
import { KeyText } from "./KeyText";
import { setPaused } from "./pause";
import { useHere, useSendAny } from "./Requirements";
import { Runs, runWords } from "./Runs";
import { Named, Parts, Said } from "./Said";
import { useSession } from "./Session";
import { atClock, clock, dayOf, ExtendForm, FinishForm } from "./SessionBoard";
import { Config } from "./Settings";
import { ProjectDot } from "./TopBar";
import { DecidedFold, takeBack, unsaved } from "./Triage";
import { lasted, touchedLabel } from "./time";

/** Where each line that opens in place keeps whether it is open. */
export const foldKeys = {
  decided: "agents:decided",
  closed: "fold:agents:Closed without your check",
  runs: "fold:agents:Agent runs",
};
type Giving = { giving: boolean; give: (on: boolean) => void };
/**
 * All agents at a glance (B131, H27): the open work session, what has stopped, what comes next and
 * what they finished today. What is only looked up now and then is a line that opens in place. Everything has
 * the place it has in `from`, which stays as it was while the owner reads, and says what is so in
 * `latest` (B141).
 */
export function Overview({
  from,
  latest,
  ...props
}: PaneProps & Giving & { from: AgentsFrom; latest: AgentsFrom }) {
  const { access, say, open, openRequest, openSettings, openRules, projects, chosen } = props;
  const { stages } = useContext(Config);
  const { now } = latest;
  const rows = latest.view.groups.flatMap((group) => group.rows);
  const is = latest.about();
  const about = aboutNow(from.about(), { ...latest, stages, projects });
  const { next, finished, closed, runs, sessions, stopped, ready, resting } = about;
  const { going, silent, ended } = runs;
  const picked = is.closed.filter((row) => row.spot).length;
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
            <p>
              Agents are paused. They can read, but they can't change anything until you resume
              them.
            </p>
          )}
        </div>
        {access && (access.state.grants.length > 0 || rows.length > 0 || access.state.paused) && (
          <div className="actions">
            <PauseAll {...access} say={say} />
          </div>
        )}
      </header>
      {chosen
        .filter((project) => sessions.includes(project.id))
        .map((project) => (
          <OpenSession key={project.id} project={project} {...props} />
        ))}
      {stopped.length > 0 && (
        <Part title="Work that has stopped">
          <Rows name="stopped" rows={stopped}>
            {(row) => <Stopped key={row.id} {...{ row, now, open }} many={projects.length > 1} />}
          </Rows>
        </Part>
      )}
      <div className="agents-two">
        <ComesNext {...props} rows={next} none={!rows.length} {...{ ready, resting }} />
        {finished.length > 0 && (
          <Part title="Finished today">
            <Work name="finished" rows={finished} open={open} />
          </Part>
        )}
      </div>
      <FoldsOf.Provider value="agents">
        <div className="folds agents-folds">
          <Decided {...props} from={from} />
          {closed.length > 0 && (
            <Fold
              name="Closed without your check"
              note={`${is.closed.length}${picked ? `, ${picked} worth a look` : ""}`}
            >
              <Rows name="closed" rows={closed}>
                {(row) =>
                  row.item && (
                    <li key={row.item.id} className="agents-sorted" data-keeps>
                      <WorkLink
                        work={{
                          project: row.project,
                          item: row.item,
                          ...(row.key ? { key: row.key } : {}),
                          ...(row.left === goneWords ? { gone: true as const } : {}),
                        }}
                        at="agents-closed"
                        // One that is picked has its check in the Inbox (B63).
                        open={(p, item) => (row.spot ? openRequest(p, row.spot) : open(p, item))}
                      />
                      <p>
                        <Parts
                          parts={[
                            row.left,
                            touchedLabel(row.at, new Date(now)),
                            chosen.length > 1 && row.project.title,
                            row.spot && "worth a look",
                          ]}
                        />
                        . <Said text={uncheckedWords(agentName(row.unchecked), row.doneBy)} />
                      </p>
                    </li>
                  )
                }
              </Rows>
            </Fold>
          )}
          {going.length + silent.length + ended.length > 0 && (
            <Fold name="Agent runs" note={runWords(is.runs, now)}>
              <Runs {...{ runs, index, now }} open={(p, item) => item && open(p, item)} />
            </Fold>
          )}
        </div>
      </FoldsOf.Provider>
      <nav className="agents-settings" aria-label="Settings for agents">
        <button
          type="button"
          className="text-link"
          data-nav="agents-settings:rules"
          onClick={() => openRules()}
        >
          How agents work
        </button>
        {(access
          ? ([
              ["access", "Agent access"],
              ["sessions", "Agent sessions"],
              ["sources", "Where sessions come from"],
            ] as const)
          : []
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
    </>
  );
}

/**
 * An epic, or the issues of a work session, that nobody works on, with what it waits for (B163). All
 * that can change while the owner reads comes after the links, or beside the title, so none moves.
 */
function Stopped({
  row: { project, item, key: name, since, groups, gone, other, says = [], more, away, left },
  now,
  many,
  open,
}: {
  row: StoppedRow & { left?: string };
  now: number;
  /** Whether there are other projects. */
  many: boolean;
  open: PaneProps["open"];
}) {
  return (
    <li className="agents-stopped" data-keeps>
      <div>
        {item ? (
          <WorkLink
            work={{
              ...{ project, item },
              ...(name ? { key: name } : {}),
              ...(left === goneWords ? { gone: true as const } : {}),
            }}
            at="agents-stopped"
            open={open}
          />
        ) : (
          <b className="agents-work">Issues picked for the work session</b>
        )}
        {!left && <span className="agents-by">for {lasted(since, now)}</span>}
      </div>
      <p>
        {many && (
          <>
            <bdi>{project.title}</bdi>:{" "}
          </>
        )}
        {left ? (
          <Named text={`${left}.`} name={away?.name} />
        ) : (
          <>
            {groups.map((group) => (
              <Fragment key={group.one}>
                <Waits {...{ group, gone, other }} />{" "}
              </Fragment>
            ))}
            {says.map(({ text, name: who }) => (
              <Fragment key={text}>
                <Named text={text} name={who} />{" "}
              </Fragment>
            ))}
            {more > 0 && `${more} more ${more === 1 ? "is" : "are"} open. `}
            {away && <Named text={away.says} name={away.name} />}
          </>
        )}
      </p>
    </li>
  );
}
/** A sentence with a few issues and what they wait for. What isn't so any more is struck through. */
function Waits({
  group: { one, many, ids, issues, name },
  gone,
  other,
}: { group: StopGroup } & Pick<StoppedRow, "gone" | "other">) {
  const what = issues.length > 1 ? many : one;
  const over = (id: string | undefined) => !!id && (!!gone?.has(id) || !!other?.has(id));
  const words = (
    <>
      {issues.length > 1 ? "wait" : "waits"} for{" "}
      {name !== undefined ? (
        <Named text={what} name={name} />
      ) : what.includes("“") ? (
        <Said text={what} />
      ) : (
        <KeyText text={what} />
      )}
      .
    </>
  );
  return (
    <>
      {issues.map((key, i) => {
        const id = ids[i];
        const link = id && gone?.has(id) ? <b>{key}</b> : <KeyText text={key} />;
        return (
          <Fragment key={key}>
            {i > 0 && (i === issues.length - 1 ? " and " : ", ")}
            {over(id) ? <s>{link}</s> : link}
          </Fragment>
        );
      })}{" "}
      {ids.every(over) ? <s>{words}</s> : words}
    </>
  );
}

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
        <li key={work.item.id} data-keeps>
          <WorkLink work={work} at={`agents-${name}`} open={open} />
          <Beside parts={work.left ? [work.left] : [work.agent, ...workNotes(work)]} />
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
    if (!ok) say(`Hub couldn't ${paused ? "resume" : "pause"} your agents. Try again.`);
    else if (paused) say("Your agents can go on.");
    else say("Your agents are paused.");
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
    project: projects.find((p) => p.id === project.id) ?? project,
    update: (p) => {
      update(p);
      setChanged(Date.now());
    },
    panel,
    open: board?.session.id,
    say,
  });
  if (!board)
    return (
      <section className="agents-session" data-keeps aria-labelledby={id}>
        <p id={id} data-session tabIndex={-1}>
          The work session
          {projects.length > 1 && (
            <>
              {" "}
              in <bdi>{project.title}</bdi>
            </>
          )}{" "}
          is over.
        </p>
      </section>
    );
  const { session, phase, rows, counts } = board;
  const zone = session.timeZone;
  const time = (at: string) => clock(at, zone, dayOf(now, zone));
  const at = (instant: string) => atClock(instant, zone, dayOf(now, zone));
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
    <section ref={panel} className="agents-session" data-keeps aria-labelledby={id}>
      <div className="agents-session-line">
        <div>
          <p id={id} data-session tabIndex={-1}>
            <b>
              Work session until {time(session.end)}
              {phase === "paused" && ", paused"}.
            </b>{" "}
            {projects.length > 1 && (
              <>
                <bdi>{project.title}</bdi>:{" "}
              </>
            )}
            {rows.length
              ? `${counts.done} of ${rows.length} ${rows.length === 1 ? "issue" : "issues"} done`
              : `${projects.length > 1 ? "no" : "No"} issues in it yet`}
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
        <ExtendForm
          session={session}
          now={now}
          time={time}
          at={at}
          cancel={close}
          change={change}
        />
      )}
      {form === "finish" && (
        <FinishForm
          {...{ project, board, now, time, at, change }}
          keyOf={(one) => itemKeys(project).get(one) ?? "an issue that's gone"}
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
  ready,
  resting,
  giving,
  give,
  ...props
}: PaneProps &
  Giving & {
    rows: readonly AgentWork[];
    /** Nobody is in the list. */
    none: boolean;
    ready: () => Ready[];
    /** Which projects that leaves out, since agents leave them alone. */
    resting: () => string | undefined;
  }) {
  const { access, open, openSettings } = props;
  const connected = !access || access.state.grants.length > 0;
  const free = access ? ready() : [];
  const left = access && connected && (giving || !free.length) ? resting() : undefined;
  let why: ReactNode = "Nothing yet. Agents take the first issue in the backlog that's ready.";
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
        (giving || (connected && free.length > 0)) && (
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
      {giving && <GiveOut {...props} ready={free} left={left} />}
      {rows.length > 0 ? (
        <Work name="next" rows={rows} open={open} />
      ) : (
        (giving || !left) && <p className="agents-none">{why}</p>
      )}
      {!giving && left && <p className="agents-none">{left}</p>}
    </Part>
  );
}

const sameWork = (a: Ready) => (b: Ready) => a.item.id === b.item.id;
/**
 * What could start now, with the agent it goes to (ADR 0033). An agent takes it up by itself. Every
 * row stays where it is for as long as this is open, and says so once it was given or taken: the
 * owner's next press never lands on other work.
 */
function GiveOut({
  access,
  projects,
  chosen,
  rank,
  ready,
  left,
  open,
  openSettings,
  work: { busy, give },
}: PaneProps & { ready: Ready[]; left: string | undefined }) {
  const [rows, keep] = useState(ready);
  // What is ready since then goes below.
  const more = ready.filter((row) => !rows.some(sameWork(row)));
  if (more.length) keep([...rows, ...more]);
  const [given, setGiven] = useState<ReadonlyMap<string, string>>(new Map());
  const free = useMemo(() => readyToDispatch(projects, rank), [projects, rank]);
  const box = useRef<HTMLDivElement>(null);
  const grants = access?.state.grants ?? [];
  const takers = grants.filter((g) => rows.some(({ project }) => canTake(g, project.id)));
  const [picked, pick] = useState(takers[0]?.name ?? "");
  const agent = takers.find((g) => g.name === picked);
  // Once a row is given or taken its button is gone, and the focus goes to what the row says now.
  const aimed = useRef<string>(undefined);
  useEffect(() => {
    if (!aimed.current || busy) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    box.current
      ?.querySelector<HTMLElement>(`[data-given="${CSS.escape(aimed.current)}"]`)
      ?.focus({ preventScroll: true });
  });
  if (!agent && !picked && !takers.length)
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
  // It can go while this is open. The next one isn't picked for the owner then.
  const gone =
    !agent && picked
      ? `${agentName(picked)} ${grants.some((g) => g.name === picked) ? "can't take work any more" : "has no access any more"}.${takers.length ? " Pick another." : ""}`
      : undefined;
  const select = "agents-give-to";
  async function giveTo({ project, item }: Ready) {
    if (!agent) {
      box.current?.querySelector("select")?.focus();
      return;
    }
    const { name } = agent;
    if (await give(project, item, name)) setGiven((had) => new Map(had).set(item.id, name));
  }
  return (
    <div className="agents-give" ref={box}>
      <label htmlFor={select}>
        Give to
        <select id={select} value={agent?.name ?? ""} onChange={(e) => pick(e.target.value)}>
          {!agent && <option value="">{gone ?? "Pick an agent"}</option>}
          {takers.map((g) => (
            <option key={g.id} value={g.name}>
              {agentName(g.name)}
            </option>
          ))}
        </select>
      </label>
      <span className="sr-only" role="status">
        {gone}
      </span>
      <Rows name="ready" rows={rows}>
        {(row) => {
          const project = projects.find((p) => p.id === row.project.id) ?? row.project;
          const item = workspace(project).items.get(row.item.id) ?? row.item;
          const to = given.get(item.id);
          return (
            <li key={item.id} data-keeps>
              <span className="agents-ready">
                <WorkLink
                  work={{ project, item, ...(row.key ? { key: row.key } : {}) }}
                  at="agents-ready"
                  open={open}
                />
                {chosen.length > 1 && (
                  <small>
                    <ProjectDot id={project.id} /> <bdi>{project.title}</bdi>
                  </small>
                )}
              </span>
              {to || !free.some(sameWork(row)) ? (
                <span className="agents-by" data-given={item.id} tabIndex={-1}>
                  {to ? (
                    <>
                      Given to <bdi>{agentName(to)}</bdi>
                    </>
                  ) : (
                    <NotFree project={projects.find((p) => p.id === project.id)} id={item.id} />
                  )}
                </span>
              ) : agent && !canTake(agent, project.id) ? (
                <span className="agents-by">
                  <bdi>{agentName(agent.name)}</bdi> can't take this one
                </span>
              ) : (
                <button
                  type="button"
                  className="soft"
                  disabled={busy}
                  aria-disabled={!agent || undefined}
                  onFocus={() => {
                    aimed.current = item.id;
                  }}
                  onBlur={(e) => {
                    if (document.hasFocus() && !e.target.matches(":disabled"))
                      aimed.current = undefined;
                  }}
                  onClick={() => void giveTo({ ...row, project, item })}
                >
                  Give<span className="sr-only"> {key(project, item)}</span>
                </button>
              )}
            </li>
          );
        }}
      </Rows>
      {left && <p className="agents-none">{left}</p>}
      <p className="agents-none">
        The agent gets it the next time it asks Hub for work. Hub doesn't start agents.
      </p>
    </div>
  );
}
/** What became of work that was free when the box opened. */
function NotFree({ project, id }: { project: Project | undefined; id: string }) {
  const item = project && workspace(project).items.get(id);
  const { worker, assignee } = item ?? {};
  if (item?.stage === "Done") return "Already done";
  if (item && worker && claimed(item, Date.now()))
    return (
      <>
        <bdi>{workerName(worker)}</bdi> has started on it
      </>
    );
  if (assignee?.kind === "Agent" && item?.stage === "To do")
    return (
      <>
        Given to <bdi>{agentName(assignee.name)}</bdi>
      </>
    );
  return "Not free any more";
}

/** What agents decided on reports and ideas this week, with the way to take each back (B64). */
function Decided({
  chosen,
  projects,
  now,
  update,
  open,
  say,
  from,
}: PaneProps & { from: AgentsFrom }) {
  const answers = useAnswerDesk();
  const { triage: desk } = answers;
  const [under, setUnder] = useState<ReadonlySet<string>>(new Set());
  const onPage = useHere();
  const sends = useSendAny(projects, update);
  const shown = useKept(foldKeys.decided, false);
  async function undo(row: DecidedRow) {
    const { project, item } = row;
    const entry = triageId(project, item.id);
    if (desk.state().under.has(entry)) return;
    // The Inbox shows it as on its way too, should the owner go there meanwhile.
    desk.onWay([entry], true);
    setUnder((had) => new Set(had).add(entry));
    const live = projects.find((p) => p.id === project.id) ?? project;
    const { sent, after } = await takeBack(sends(live), row);
    if (sent.ok) desk.settled.delete(entry);
    desk.onWay([entry], false);
    setUnder((had) => new Set([...had].filter((one) => one !== entry)));
    say(after.text);
    if (!sent.ok && !onPage.current) answers.tell(unsaved(sent.project, item.id, sent.text));
  }
  return (
    <DecidedFold
      projects={chosen}
      from={from}
      now={now}
      shown={shown}
      under={(row) => under.has(triageId(row.project, row.item.id))}
      undo={(row) => void undo(row)}
      open={(row) => open(row.project, row.item.id)}
    />
  );
}
