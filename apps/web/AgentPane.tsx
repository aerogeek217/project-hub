import type { ReactNode } from "react";
import type { Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import {
  type AgentRow,
  comesNext,
  finishedToday,
  type LastReport,
  lastOf,
  type Report,
  reportsOn,
  standOf,
  whoIs,
} from "../../packages/core/agentsPage";
import { type CrewRow, type CrewWork, leadWords, modelWords } from "../../packages/core/crew";
import { awaitingDecision } from "../../packages/core/focus";
import type { SessionRow } from "../../packages/core/harness";
import { rollupOf, rollupWords, tasksOf } from "../../packages/core/rollup";
import { nameOf, sortedByAgents } from "../../packages/core/triagePage";
import type { AgentsPageProps } from "./AgentsPage";
import type { AgentWork } from "./agentWork";
import { useKept } from "./DiscussionForm";
import { KeyText } from "./KeyText";
import { AgentWorkSwitch } from "./Shell";
import { LeftOutLine, ProjectDot } from "./TopBar";
import { age, agoFrom } from "./time";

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

/** Rows of a list before "Show all 9". */
export const rowsShown = 5;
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
  work: { project, item, key },
  at,
  open,
}: {
  work: CrewWork;
  /** Where it stands, so that Back finds it again. */
  at: string;
  open: AgentsPageProps["open"];
}) {
  return (
    <button
      type="button"
      className="agents-work"
      data-nav={`${at}:${item.id}`}
      onClick={() => open(project, item.id)}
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

/** What it is called and how it stands, with what the owner can do about it. */
function Head({ row, now, children }: { row: AgentRow; now: number; children: ReactNode }) {
  return (
    <header className="agents-head">
      <div>
        <h2 tabIndex={-1}>
          <bdi>{row.name}</bdi>
        </h2>
        <p data-tone={row.state === "waits" ? "wait" : undefined}>
          {row.says}
          {row.since !== undefined && ` · ${age(row.since, now)}`}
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
        onClick={() => openInbox(answer.id, answer.project)}
      >
        Answer now
      </button>
    )
  );
}
type Answer = { id: string; project: string | null } | undefined;

/** What an agent said and did, the newest first. */
function Log({ rows, now, of }: { rows: (Report | LastReport)[]; now: number; of?: ReactNode }) {
  if (!rows.length) return of ?? null;
  return (
    <ul className="agents-log">
      {rows.map((row) => (
        <li key={row.id}>
          <time dateTime={row.at}>{age(Date.parse(row.at), now)}</time>
          <p>
            {"key" in row && row.key && (
              <>
                <KeyText text={row.key} />{" "}
              </>
            )}
            <KeyText text={row.text} />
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
  const { now, open, openRow, chosen, choice } = props;
  const who = { name: agent.name, session: agent.session };
  const lead = agent.coordinator;
  const helpers = agent.coordinates.flatMap((id) => all.find((one) => one.id === id) ?? []);
  const sorted = sortedByAgents(chosen, {
    from: props.today,
    agent: agent.name,
    session: row.mark ? agent.session : undefined,
  });
  // What stopped without a word, and what it works on. Work that a question to the owner holds only
  // waits, however long that takes. Of a silent agent both are the same.
  const lapsed = agent.lapsed.filter(({ item }) => !awaitingDecision(item));
  const works = agent.works
    .filter(({ item }) => !lapsed.some((one) => one.item.id === item.id))
    .map(({ project, item, key }) => ({ project, item, ...(key ? { key } : {}) }));
  const next = comesNext(agent);
  const shows = works.length + lapsed.length > 0;
  // What it still holds stands above, with who checks it.
  const finished = finishedToday([row]).filter(
    ({ item }) => !works.some((one) => one.item.id === item.id),
  );
  return (
    <>
      <Head row={row} now={now}>
        <AnswerNow answer={answer} openInbox={props.openInbox} />
        <button
          type="button"
          className="soft"
          data-nav="agents:messages"
          onClick={props.openMessages}
        >
          Messages
        </button>
      </Head>
      <Facts
        facts={[
          [
            "Model",
            agent.model ? <bdi>{modelWords(agent)}</bdi> : "Not said",
            !agent.model
              ? "It didn't say which model it is"
              : agent.model.by === "agent"
                ? "Its own word"
                : "From the settings of the program that started it",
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
        ]}
      />
      {shows && <Works {...props} who={who} works={works} lapsed={lapsed} mine={row.project?.id} />}
      {row.elsewhere > 0 && choice.size > 0 && (
        <LeftOutLine
          words={`${row.elsewhere} more of its issues in other projects`}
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
        <Part title="Sorted today">
          <Rows name={`${agent.id}:sorted`} rows={sorted}>
            {(one) => (
              <li key={one.id} className="agents-sorted">
                <WorkLink work={one} at="agents-sorted" open={open} />
                <p>
                  <b>{one.words}</b>
                  {one.why && (
                    <>
                      : <KeyText text={one.why} />
                    </>
                  )}
                </p>
              </li>
            )}
          </Rows>
        </Part>
      )}
      {!shows && agent.state === "idle" && !finished.length && !sorted.length && (
        <Last rows={lastOf(chosen, row.mark ? who : { name: agent.name })} now={now} />
      )}
      <Part title="Comes next">
        {next.length > 0 ? (
          <Rows name={`${agent.id}:next`} rows={next}>
            {(work) => (
              <li key={work.item.id}>
                <WorkLink work={work} at="agents-next" open={open} />
              </li>
            )}
          </Rows>
        ) : (
          <p className="agents-none">Nothing yet. It takes the top of the backlog.</p>
        )}
      </Part>
      {finished.length > 0 && (
        <Part title="Finished today">
          <Rows name={`${agent.id}:finished`} rows={finished}>
            {(work) => (
              <li key={work.item.id}>
                <WorkLink work={work} at="agents-finished" open={open} />
                <span className="agents-by">{standsWords(work.item)}</span>
              </li>
            )}
          </Rows>
        </Part>
      )}
    </>
  );
}
/** Delivered work still waits for a look, and is only done once somebody closed it. */
export const standsWords = (item: Item) => (item.stage === "Review" ? "In review" : "Done");

/** What it has in hand, each with its last few reports, and what it stopped on. */
function Works({
  who,
  works,
  lapsed,
  mine,
  now,
  open,
  agentWork,
  showAgentWork,
  work: { busy, takeOver },
}: PaneProps & {
  who: { name: string; session?: string | undefined };
  works: CrewWork[];
  lapsed: (CrewWork & { at: number })[];
  /** The project named above, which the work then needn't name. */
  mine: string | undefined;
}) {
  const all: (CrewWork & { at?: number })[] = [...works, ...lapsed];
  const withTasks = all.some(({ project, item }) => tasksOf(project, item).length > 0);
  return (
    <Part
      title={works.length ? "Works on" : "Was working on"}
      beside={withTasks && <AgentWorkSwitch shown={agentWork} show={showAgentWork} />}
    >
      {all.map((one) => {
        const { project, item, at } = one;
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
        ].filter(Boolean);
        return (
          <article key={item.id} className="agents-on">
            <h4>
              <WorkLink work={one} at="agents-on" open={open} />
            </h4>
            {(words.length > 0 || says) && (
              <p className="agents-none">
                {words.join(" · ")}
                {words.length > 0 && says && " · "}
                {says && <span data-tone={says.wait ? "wait" : undefined}>{says.text}</span>}
              </p>
            )}
            {at !== undefined && (
              <p className="agents-lapsed">
                <span>
                  {item.lease
                    ? `Its claim ran out ${agoFrom(at, now)}.`
                    : `Its run was last heard from ${agoFrom(at, now)}.`}
                </span>
                {/* A hold refuses every claim, the owner's too (B60, B70). */}
                {!item.hold && (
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
              <ul className="agents-tasks" aria-label={`Agent tasks of ${key(project, item)}`}>
                {tasks.map((task) => (
                  <li key={task.id}>
                    <KeyText text={key(project, task)} /> <bdi>{task.title}</bdi>
                    <span className="agents-by">
                      {task.stage === "Doing" && task.worker ? (
                        <bdi>{task.worker.name}</bdi>
                      ) : (
                        task.stage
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
      <Part title="Did last">
        <Log rows={rows} now={now} />
      </Part>
    )
  );
}

/** A session of a program that no agent's name covers. Only its own window has more. */
export function SessionPane({
  row,
  session: { session, presence, harness },
  answer,
  now,
  open,
  openInbox,
  openSettings,
}: PaneProps & { row: AgentRow; session: SessionRow; answer: Answer }) {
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
          Agent sessions
        </button>
      </Head>
      <Facts
        facts={[
          ["Session in", <bdi key="program">{harness}</bdi>],
          !!session.machine && ["Computer", <bdi key="machine">{session.machine}</bdi>],
          projectFact(row.project),
          !!session.waitingReason && ["Waits for", <bdi key="wait">{session.waitingReason}</bdi>],
        ]}
      />
      {work && (
        <Part title="Works on">
          <h4 className="agents-on">
            <WorkLink work={work} at="agents-on" open={open} />
          </h4>
        </Part>
      )}
      <p className="agents-none">
        Hub can't tell which agent this is. It only reads the session, so you answer it in its own
        window.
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
  const name = was?.id === id ? was.name : who?.name;
  const session = !who;
  return (
    <>
      <header className="agents-head">
        <div>
          <h2 tabIndex={-1}>{name ? <bdi>{name}</bdi> : "Not here any more"}</h2>
          <p>
            {session
              ? "This session isn't in the list any more. It ended, or it doesn't work or ask anything now."
              : "This agent isn't in the list any more."}
          </p>
        </div>
      </header>
      {who && <Last rows={lastOf(projects, who)} now={now} />}
    </>
  );
}
