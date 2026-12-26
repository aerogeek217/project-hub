import type { ReactNode } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import {
  type AgentRow,
  comesNext,
  cutOff,
  finishedToday,
  type LastReport,
  lastOf,
  reportsOn,
  standOf,
  whoIs,
} from "../../packages/core/agentsPage";
import { rowsShown } from "../../packages/core/agentsStill";
import {
  type CrewRow,
  type CrewWork,
  type Lapsed,
  leadWords,
  modelWords,
  type Resting,
} from "../../packages/core/crew";
import { awaitingDecision } from "../../packages/core/focus";
import type { SessionRow } from "../../packages/core/harness";
import { agentName } from "../../packages/core/requests";
import { rollupOf, rollupWords, tasksOf } from "../../packages/core/rollup";
import { nameOf, sortedByAgents } from "../../packages/core/triagePage";
import type { Told } from "../../packages/core/whatNext";
import type { AgentsPageProps } from "./AgentsPage";
import type { AgentWork } from "./agentWork";
import { useKept } from "./DiscussionForm";
import { KeyText } from "./KeyText";
import { Named, Parts, Said } from "./Said";
import { useStatusOf } from "./Settings";
import { AgentWorkSwitch } from "./Shell";
import { LeftOutLine, ProjectDot } from "./TopBar";
import { age, lasted } from "./time";
import { Line } from "./WhatNext";

/** What every pane of the page is given. */
export type PaneProps = AgentsPageProps & {
  /** The projects that are chosen. */
  chosen: Project[];
  /** When the owner's day began. */
  today: number;
  /** Says what came of something, under the list. */
  say: (text: string) => void;
  work: AgentWork;
  openRow: (id: string, read?: boolean) => void;
};

export const key = (p: Project, { id }: Item) => nameOf(p, id);

/** The heading of a part, with what the owner can do there. */
export function Part({
  title,
  beside,
  children,
}: {
  title: string;
  beside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <div className="agents-part">
        <h3>{title}</h3>
        {beside}
      </div>
      {children}
    </section>
  );
}
/** Some work by its key and its title, which opens it. */
export function WorkLink({
  work: { project, item, key, gone },
  at,
  open,
}: {
  /** With `gone` there is nothing left to open. */
  work: CrewWork & { gone?: true };
  /** Where it stands, so that Back finds it again. */
  at: string;
  open: AgentsPageProps["open"];
}) {
  return (
    <button
      type="button"
      className="agents-work"
      data-nav={`${at}:${item.id}`}
      aria-disabled={gone}
      onClick={() => gone || open(project, item.id)}
    >
      {key && <span className="agents-key">{key}</span>} <bdi>{item.title}</bdi>
    </button>
  );
}
/** The first few of some rows, with the rest on request. */
export function Rows<T>({
  name,
  rows,
  most = rowsShown,
  children,
}: {
  name: string;
  rows: readonly T[];
  most?: number;
  children: (row: T) => ReactNode;
}) {
  const [all, setAll] = useKept(`agents:all:${name}`, false);
  return (
    <>
      <ul className="agents-rows">{(all ? rows : rows.slice(0, most)).map(children)}</ul>
      {rows.length > most && (
        <button type="button" className="text-link agents-all" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      )}
    </>
  );
}

/** What an agent wrote, in marks that nothing in it closes, so that it never reads as if Hub said it. */
const Quote = ({ text }: { text: string }) => (
  <bdi>
    “<KeyText text={text.trim().replace(/[\u201c\u201d]/g, '"')} />”
  </bdi>
);
const capital = (part: ReactNode) =>
  typeof part === "string" ? part.charAt(0).toUpperCase() + part.slice(1) : part;
/** What is said of some work beside its title, when there is something to say. */
export function Beside({ parts }: { parts: ReactNode[] }) {
  const said = parts.filter(Boolean).map((part, i) => (i ? part : capital(part)));
  return (
    said.length > 0 && (
      <span className="agents-by">
        <Parts parts={said} />
      </span>
    )
  );
}
/** That work was sent back, and that whoever has it can't open its project. */
export const workNotes = ({ back, noAccess }: { back?: true; noAccess?: boolean }) => [
  back && "sent back",
  noAccess && "no access to this project",
];

/** What it is called and how it stands, with what the owner can do about it. */
function Head({
  row,
  now,
  is,
  children,
}: {
  row: AgentRow;
  now: number;
  /** What waits for the owner, in the words of the Inbox (W26). */
  is?: Told | undefined;
  children: ReactNode;
}) {
  return (
    <header className="agents-head">
      <div>
        <h2 tabIndex={-1}>
          <bdi>{row.name}</bdi>
        </h2>
        <p data-tone={row.state === "waits" ? "wait" : undefined}>
          {is && (
            <>
              <Line is={is} />{" "}
            </>
          )}
          {row.says}
          {row.since !== undefined &&
            (row.state === "silent"
              ? ` ${lasted(row.since, now)} ago`
              : ` for ${lasted(row.since, now)}`)}
          {row.noAccess && ", with no access to its work"}
        </p>
      </div>
      <div className="actions">{children}</div>
    </header>
  );
}
type Fact = [name: string, says: ReactNode, title?: string];
const Facts = ({ facts }: { facts: (Fact | false | undefined)[] }) => (
  <dl className="agents-facts">
    {facts.map(
      (fact) =>
        fact && (
          <div key={fact[0]} title={fact[2]}>
            <dt>{fact[0]}</dt>
            <dd>{fact[1]}</dd>
          </div>
        ),
    )}
  </dl>
);
const projectFact = (p: Project | undefined): Fact | undefined =>
  p && [
    "Project",
    <>
      <ProjectDot id={p.id} /> <bdi>{p.title}</bdi>
    </>,
  ];
function AnswerNow({ answer, openInbox }: Pick<PaneProps, "openInbox"> & { answer: Answer }) {
  return (
    answer && (
      <button
        type="button"
        className="primary"
        data-nav="agents:answer"
        onClick={() => openInbox(answer.id)}
      >
        Answer now
      </button>
    )
  );
}
/** Where the owner answers what an agent waits for, and what that is, as the Inbox says it. */
type Answer = { id: string; project: string | null; is: Told | undefined } | undefined;

const asked = { permission: "Your permission", question: "Your answer", other: undefined };
/** What a session of a program waits for, and what it asks as it stands in the session. */
function asksFact({ session }: SessionRow): Fact | undefined {
  const { waitingReason, waitingText: text } = session;
  const reason = waitingReason ? asked[waitingReason] : undefined;
  if (!text) return reason === undefined ? undefined : ["Asks for", reason];
  return [
    "Asks for",
    <>
      {reason && `${reason}: `}
      <Quote text={text} />
    </>,
  ];
}

/** What an agent said and did, the newest first. */
function Log({ rows, now, of }: { rows: LastReport[]; now: number; of?: ReactNode }) {
  if (!rows.length) return of ?? null;
  return (
    <ul className="agents-log">
      {rows.map((row) => (
        <li key={row.id}>
          <time dateTime={row.at}>{age(Date.parse(row.at), now)}</time>
          <p>
            {row.key && (
              <>
                <KeyText text={row.key} />{" "}
              </>
            )}
            {row.says && (
              <span className="agents-says">
                <Named text={row.says} name={row.names} />
                {row.quote && ": "}
              </span>
            )}
            {row.quote && <Quote text={row.quote} />}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** One agent: what it is, what it works on with what it said, and what comes next (B131, H27). */
export function AgentPane({
  row,
  agent,
  all,
  answer,
  ...props
}: PaneProps & {
  row: AgentRow;
  agent: CrewRow;
  /** Every agent, for the names of those around this one. */
  all: readonly AgentRow[];
  answer: Answer;
}) {
  const statusOf = useStatusOf();
  const { now, open, openRow, chosen, choice, access } = props;
  const who = { name: agent.name, session: agent.session };
  const lead = agent.coordinator;
  const helpers = agent.coordinates.flatMap((id) => all.find((one) => one.id === id) ?? []);
  const sorted = sortedByAgents(chosen, {
    from: props.today,
    agent: agent.name,
    session: row.mark ? agent.session : undefined,
  });
  // What stopped, and what it works on. Work on hold only waits, as does what a question to the
  // owner holds, however long that takes. Of an agent that has stopped both are the same.
  const stopped = [...agent.lapsed, ...agent.rests.filter(({ why }) => why === "paused")];
  const works = [...agent.works, ...agent.rests].filter(
    ({ item }, i, all) =>
      !stopped.some((one) => one.item.id === item.id) &&
      all.findIndex((one) => one.item.id === item.id) === i,
  );
  const next = comesNext(agent);
  const noAccess = (p: Project) => cutOff(access?.state.grants, agent.name, p.id);
  const shows = works.length + stopped.length > 0;
  // What it still holds stands above, with who checks it.
  const finished = finishedToday([row]).filter(
    ({ item }) => !works.some((one) => one.item.id === item.id),
  );
  return (
    <>
      <Head row={row} now={now} is={row.asks ? undefined : answer?.is}>
        <AnswerNow answer={answer} openInbox={props.openInbox} />
        <button
          type="button"
          className="soft"
          data-nav="agents:messages"
          onClick={() => props.openMessages(agent.name)}
        >
          Messages
        </button>
      </Head>
      <Facts
        facts={[
          [
            "Model",
            <bdi key="model">{modelWords(agent)}</bdi>,
            agent.model &&
              (agent.model.by === "agent"
                ? `${row.name} says so itself`
                : `From the settings of the program that started ${row.name}`),
          ],
          [
            "Coordinated by",
            !lead.owner && lead.row ? (
              <button
                type="button"
                className="text-link"
                data-nav={`agents-lead:${lead.row}`}
                onClick={() => openRow(lead.row ?? "", true)}
              >
                <bdi>{leadWords(lead)}</bdi>
              </button>
            ) : (
              <bdi>{leadWords(lead)}</bdi>
            ),
          ],
          projectFact(row.project),
          !!row.mark && ["Session", row.mark, "Another agent has the same name"],
          row.asks && asksFact(row.asks),
        ]}
      />
      {shows && <Works {...props} {...{ who, works, stopped, noAccess }} mine={row.project?.id} />}
      {row.elsewhere > 0 && choice.size > 0 && (
        <LeftOutLine
          words={`${row.elsewhere} more of ${row.name}'s issues ${row.elsewhere === 1 ? "is" : "are"} in ${row.elsewhere === 1 ? "another project" : "other projects"}`}
          all={props.showAll}
        />
      )}
      {helpers.length > 0 && (
        <Part title="Coordinates">
          <Rows name={`${agent.id}:helpers`} rows={helpers}>
            {(one) => (
              <li key={one.id}>
                <button
                  type="button"
                  className="agents-work"
                  data-nav={`agents-helper:${one.id}`}
                  onClick={() => openRow(one.id, true)}
                >
                  <span className="agents-key">
                    <bdi>{one.name}</bdi>
                  </span>{" "}
                  {one.works[0] && (
                    <bdi>
                      {one.works[0].key} {one.works[0].item.title}
                    </bdi>
                  )}
                </button>
                <span className="agents-by" data-tone={one.state === "waits" ? "wait" : undefined}>
                  {one.says}
                </span>
              </li>
            )}
          </Rows>
        </Part>
      )}
      {sorted.length > 0 && (
        <Part title="Decided today">
          <Rows name={`${agent.id}:sorted`} rows={sorted}>
            {(one) => (
              <li key={one.id} className="agents-sorted">
                <WorkLink work={one} at="agents-sorted" open={open} />
                <p>
                  <b>{one.words}</b>
                  {one.helper ? (
                    <>
                      . <Said text={one.helper} />{" "}
                    </>
                  ) : (
                    one.why && ": "
                  )}
                  {one.why && <Quote text={one.why} />}
                </p>
              </li>
            )}
          </Rows>
        </Part>
      )}
      {!shows && agent.state === "idle" && !finished.length && !sorted.length && (
        <Last rows={lastOf(chosen, row.mark ? who : { name: agent.name })} now={now} />
      )}
      <Part title="Up next">
        {next.length > 0 ? (
          <Rows name={`${agent.id}:next`} rows={next}>
            {(work) => (
              <li key={work.item.id}>
                <WorkLink work={work} at="agents-next" open={open} />
                <Beside parts={workNotes({ ...work, noAccess: noAccess(work.project) })} />
              </li>
            )}
          </Rows>
        ) : (
          <p className="agents-none">
            Nothing yet. <bdi>{row.name}</bdi> can take the first issue in the backlog that's ready.
          </p>
        )}
      </Part>
      {finished.length > 0 && (
        <Part title="Finished today">
          <Rows name={`${agent.id}:finished`} rows={finished}>
            {(work) => (
              <li key={work.item.id}>
                <WorkLink work={work} at="agents-finished" open={open} />
                {/* Delivered work still waits for a look, and is only done once someone closed it. */}
                <span className="agents-by">
                  {work.item.stage === "Review" ? "In review" : statusOf(work.item)}
                </span>
              </li>
            )}
          </Rows>
        </Part>
      )}
    </>
  );
}

/** What stopped, in a sentence. */
const stoppedWords = (one: Lapsed | Resting, who: string, now: number) =>
  `${who} hasn't reported on this for ${lasted(one.heard, now)}${"why" in one ? ", because agents were paused" : ""}.`;

/** What it has in hand, each with its last few reports, and what it stopped on. */
function Works({
  who,
  works,
  stopped,
  noAccess,
  mine,
  now,
  open,
  agentWork,
  showAgentWork,
  work: { busy, takeOver },
}: PaneProps & {
  who: { name: string; session?: string | undefined };
  works: CrewWork[];
  stopped: (Lapsed | Resting)[];
  noAccess: (p: Project) => boolean;
  /** The project named above, which the work then needn't name. */
  mine: string | undefined;
}) {
  const statusOf = useStatusOf();
  const all = [
    ...works.map((work) => ({ work, stop: undefined })),
    ...stopped.map((stop) => ({ work: stop, stop })),
  ];
  const withTasks = all.some(({ work }) => tasksOf(work.project, work.item).length > 0);
  return (
    <Part
      title={works.length ? "Working on" : "Was working on"}
      beside={withTasks && <AgentWorkSwitch shown={agentWork} show={showAgentWork} />}
    >
      {all.map(({ work: one, stop }) => {
        const { project, item } = one;
        const tasks = tasksOf(project, item);
        const under = tasks.filter(
          (t) => t.stage !== "Done" && t.worker?.kind === "Agent" && t.worker.name === who.name,
        );
        const stand = standOf(item);
        // With one alone, the head and its last report say already that it asked something.
        const says = (all.length > 1 || !awaitingDecision(item)) && stand;
        const words = [
          project.id !== mine && project.title,
          rollupWords(rollupOf(project, item)),
          noAccess(project) && "no access to this project",
        ].filter(Boolean);
        return (
          <article key={item.id} className="agents-on">
            <h4>
              <WorkLink work={one} at="agents-on" open={open} />
            </h4>
            {(words.length > 0 || says) && (
              <p className="agents-none">
                {words.join(", ")}
                {words.length > 0 && says && ". "}
                {says && <span data-tone={says.wait ? "wait" : undefined}>{says.text}</span>}
              </p>
            )}
            {stop && (
              <p className="agents-lapsed">
                <span>{stoppedWords(stop, agentName(who.name), now)}</span>
                {/* A hold refuses every claim, the owner's too (B60, B70), and a claim would bring
                    what was delivered back to Doing. */}
                {!item.hold && (item.stage === "Doing" || item.stage === "To do") && (
                  <button
                    type="button"
                    className="soft"
                    disabled={busy}
                    onClick={() => void takeOver(project, item, who.name, under.length > 0)}
                  >
                    Take over<span className="sr-only"> {key(project, item)}</span>
                  </button>
                )}
              </p>
            )}
            {agentWork && tasks.length > 0 && (
              <ul
                className="agents-tasks"
                aria-label={`Agent subtasks under ${key(project, item)}`}
              >
                {tasks.map((task) => (
                  <li key={task.id}>
                    <KeyText text={key(project, task)} /> <bdi>{task.title}</bdi>
                    <span className="agents-by">
                      {task.stage === "Doing" && task.worker ? (
                        <bdi>
                          {task.worker.kind === "Agent"
                            ? agentName(task.worker.name)
                            : task.worker.name}
                        </bdi>
                      ) : (
                        statusOf(task)
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Log rows={reportsOn(project, item, who)} now={now} />
          </article>
        );
      })}
    </Part>
  );
}
function Last({ rows, now }: { rows: LastReport[]; now: number }) {
  return (
    rows.length > 0 && (
      <Part title="Latest reports">
        <Log rows={rows} now={now} />
      </Part>
    )
  );
}

/** A session of a program that no agent's name covers. Only its own window has more. */
export function SessionPane({
  row,
  session: from,
  answer,
  now,
  open,
  openInbox,
  openSettings,
}: PaneProps & { row: AgentRow; session: SessionRow; answer: Answer }) {
  const { session, presence, harness, quietMs } = from;
  const [work] = row.works;
  return (
    <>
      <Head row={row} now={now}>
        {presence.needsYou && <AnswerNow answer={answer} openInbox={openInbox} />}
        <button
          type="button"
          className="soft"
          data-nav="agents:sessions"
          onClick={() => openSettings("sessions")}
        >
          See all sessions
        </button>
      </Head>
      <Facts
        facts={[
          ["Session in", <bdi key="program">{harness}</bdi>],
          !!session.model && ["Model", <bdi key="model">{session.model}</bdi>],
          !!session.machine && ["Computer", <bdi key="machine">{session.machine}</bdi>],
          projectFact(row.project),
          asksFact(from),
        ]}
      />
      {work && (
        <Part title="Working on">
          <h4 className="agents-on">
            <WorkLink work={work} at="agents-on" open={open} />
          </h4>
        </Part>
      )}
      <p className="agents-none">
        Hub can't tell which agent this is. Hub can only read the session, so you answer it in its
        own window.
        {quietMs !== null && ` ${harness} doesn't tell Hub when it waits for you.`}
      </p>
    </>
  );
}

/** One that was in the list once, with what it did last. */
export function GonePane({
  id,
  was,
  projects,
  now,
}: PaneProps & { id: string; was: AgentRow | undefined }) {
  const who = whoIs(id);
  const name = who ? agentName(who.name) : was?.id === id ? was.name : undefined;
  const session = !who;
  return (
    <>
      <header className="agents-head">
        <div>
          <h2 tabIndex={-1}>{name ? <bdi>{name}</bdi> : "No longer available"}</h2>
          <p>
            {session
              ? "This session is no longer in the list. Either it ended, or it isn't working or asking anything right now."
              : "This agent is no longer in the list."}
          </p>
        </div>
      </header>
      {who && <Last rows={lastOf(projects, who)} now={now} />}
    </>
  );
}
