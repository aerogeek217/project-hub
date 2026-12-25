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
import { display } from "../../packages/contracts/preferences";
import type { Item } from "../../packages/contracts/work";
import { author } from "../../packages/core";
import { entrySaid, ofItem, whoDid } from "../../packages/core/activity";
import { workerName } from "../../packages/core/agentsPage";
import { approveWords } from "../../packages/core/answerNames";
import { ownEntries, ranOut } from "../../packages/core/assignments";
import { fieldsOf } from "../../packages/core/control";
import { moment, timeOf } from "../../packages/core/dates";
import { awaitingDecision } from "../../packages/core/focus";
import {
  claimed,
  epicsFor,
  givenTo,
  holderOf,
  owner,
  partsOf,
  people,
  personId,
} from "../../packages/core/issuePanel";
import { branchName, itemKeys } from "../../packages/core/keys";
import { heldLine, itemLine } from "../../packages/core/levelPage";
import { planOn, type Standard } from "../../packages/core/levels";
import { agentWrote } from "../../packages/core/newer";
import { stillAsked } from "../../packages/core/ownerAsks";
import { doneHere, pictureId, whenName, whenOf } from "../../packages/core/picture";
import { startLine } from "../../packages/core/planPage";
import { stageFields } from "../../packages/core/preferences";
import { agentMark, servedBy, stageText } from "../../packages/core/project";
import { requests } from "../../packages/core/requests";
import { requirementKey } from "../../packages/core/requirements";
import { sessionRow } from "../../packages/core/sessionBoard";
import { asksFirst, unreadWords, unsettledSteps } from "../../packages/core/settle";
import { isQuestion } from "../../packages/core/talkHere";
import { takenIn } from "../../packages/core/tiers";
import type { TalkAsk } from "../../packages/core/topics";
import { trailOf } from "../../packages/core/trail";
import { backAsIdea, ownerTriage, stranded } from "../../packages/core/triage";
import {
  alsoReported,
  awayWords,
  canGoBack,
  type EntryRow,
  heldWords,
  nameOf,
  waitsForWords,
} from "../../packages/core/triagePage";
import { checkNext, type Told } from "../../packages/core/whatNext";
import {
  blockedBy,
  recheck,
  reserved,
  reservedBy,
  returned,
  sharing,
  workspace,
} from "../../packages/core/work";
import { useAnswerDesk } from "./Answers";
import { StopLine, useSeen } from "./asRead";
import { useBecomingDesk } from "./Becoming";
import { CommitLine } from "./Commits";
import { askedNow } from "./catalog";
import { copyText } from "./copy";
import { forget, useKept, useKeptForm } from "./DiscussionForm";
import { useEpicsDesk } from "./Epics";
import { checksFold, Fold } from "./Fold";
import { SessionDetails, useSessionViews } from "./Harness";
import { type CameBy, IdeaView } from "./IdeaView";
import { IssueTalk, type TalkAim } from "./IssueTalk";
import { Markdown } from "./Markdown";
import { AnswerFirst, OpenAsks, toQuestion, useOwnerAsks } from "./OwnerAsks";
import { BugPictures } from "./Pictures";
import { StartLine } from "./Plans";
import { Pulls, useOpenPulls } from "./Pulls";
import { Also, ItemRequests, openCheck, PlainText } from "./Requests";
import { Named, Said } from "./Said";
import { ItemSession } from "./SessionBoard";
import { Config, Mark, Options, useNames } from "./Settings";
import { EntryStanding } from "./Triage";
import { lasted } from "./time";
import { useStands } from "./useNow";
import type { Topics } from "./useTopics";
import { InMessages } from "./Waiting";
import { NextStep } from "./WhatNext";
import { Role, roleValue, type Send } from "./WorkForm";

type Props = {
  project: Project;
  item: Item;
  now: number;
  send: Send;
  /** Opens other work in the panel. */
  select: (id: string) => void;
};
/** That it waits for the owner, and the way to where they answer it. */
export type Asks = {
  /** Which of all it can wait for, to tell a new one. */
  id: string;
  /** It is the question that holds the issue. */
  holds: boolean;
  /** It is a plan of the issue itself. */
  plan: boolean;
  /** What it is, in the words of the Inbox (W26). */
  is: Told;
  /** The question itself, or what is on hold until they answer it. */
  more: string | undefined;
  go: string;
  open: () => void;
};
const isYou = (who: { kind: string; name: string } | null | undefined) =>
  !!who && workerName(who) === "you";
/** "Builder is working on this", or that the owner is. */
const worksOn = (who: { kind: string; name: string } | null | undefined): [string, string] => {
  if (isYou(who)) return ["You're working on this", ""];
  const name = who ? workerName(who) : "Somebody";
  return [`${name} is working on this`, name];
};
/** Who sent it back, by the entry that says so. */
function sentBackBy(p: Project, revision: number) {
  const entry = p.history.find((one) => one.revision === revision);
  return entry ? whoDid(entry) : "Somebody";
}
/** A few things in a sentence: "A", "A and B", "A, B and C". */
const inWords = (all: ReactNode[]) =>
  all.map((one, i) => (
    <Fragment key={i}>
      {i > 0 && (i === all.length - 1 ? " and " : ", ")}
      {one}
    </Fragment>
  ));

/** Other work by its key and title, which opens it here. */
function ItemLink({ project, id, select }: Pick<Props, "project" | "select"> & { id: string }) {
  const key = itemKeys(project).get(id);
  return (
    <button
      type="button"
      className="text-link item-link"
      data-nav={`item:${id}`}
      onClick={() => select(id)}
    >
      {key && <span className="key">{key}</span>}{" "}
      <bdi>{workspace(project).items.get(id)?.title}</bdi>
    </button>
  );
}
/** Work as rows: what it is, and how it stands. */
function Rows({ project, rows, select }: Pick<Props, "project" | "select"> & { rows: Item[] }) {
  const names = useNames();
  const { items } = workspace(project);
  return (
    <ul className="panel-rows">
      {rows.map((one) => (
        <li key={one.id}>
          <ItemLink project={project} id={one.id} select={select} />
          <small>
            {awayWords(one) ??
              stageText(one, items, undefined, agentMark(project, one) !== null, names)}
          </small>
        </li>
      ))}
    </ul>
  );
}
function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="panel-part" aria-labelledby={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

/**
 * An issue in the panel (B127): what it is, what it needs, and its fields to change in place. All
 * else is in folds, and what can go wrong is one line each above the description.
 */
export function IssueView({
  entry,
  work,
  asks,
  openTopic,
  topics,
  talk,
  page,
  ...props
}: Props & {
  /**
   * What the page of an epic has in place of its issues, when, and what goes wrong with it, which
   * stand above on that page (B152).
   */
  page?: ReactNode;
  /** Its row in triage, while it waits there. */
  entry: EntryRow | undefined;
  /** How the owner came to an idea. */
  work?: CameBy | undefined;
  /** What it asks the owner, which stands above the title. Undefined when it asks nothing. */
  asks: Asks | undefined;
  openTopic: (id: string, message?: string) => void;
  topics: Topics;
  /** What of its messages it opens at. */
  talk?: TalkAim | undefined;
}) {
  const { project, item, now, send, select } = props;
  const { id } = item;
  const prefs = useContext(Config);
  const standard = { review: prefs.review, now };
  const { items } = workspace(project);
  const { bugs, issues, steps, done } = useMemo(() => partsOf(project, item), [project, item]);
  const sessions = useSessionViews(project.id).filter((view) => view.link.itemId === id);
  const inSession = !!sessionRow(project, id, new Date(now), prefs.review);
  const also = alsoReported(project, [id]);
  const after = stranded(item, items);
  const claim = useRef<HTMLDetailsElement>(null);
  const answers = useAnswerDesk();
  // Nobody has planned it: what becomes of it comes before its fields.
  const idea = !!entry || item.suggestion === "parked";
  const asked =
    [...requests(project).values()].some((r) => r.on === id && !isQuestion(r)) ||
    !!startLine(project, item, items, standard);
  function openClaim() {
    if (!claim.current) return;
    claim.current.open = true;
    claim.current.querySelector("summary")?.focus();
  }
  const toCheck = (asks?: TalkAsk) => answers.open(project.id, { check: id, asks, label: "Open" });
  const onPage = page !== undefined;
  const facts = <Facts {...props} openClaim={openClaim} toCheck={toCheck} when={!onPage} />;
  const files = item.resources || item.candidate;
  return (
    <>
      {!onPage && <Troubles {...props} asks={asks} />}
      {item.suggestion === "dismissed" && (
        <EntryStanding project={project} item={item} send={send} select={select} />
      )}
      {item.description && <Markdown className="panel-text" text={item.description} />}
      <BugPictures project={project} item={id} />
      {page}
      {idea ? (
        <IdeaView project={project} item={item} row={entry} work={work} now={now} send={send} />
      ) : (
        facts
      )}
      <CommitLine project={project} item={item} now={now} />
      {!onPage && bugs.length > 0 && (
        <Part title={`Bugs (${bugs.length})`}>
          <Rows project={project} rows={bugs} select={select} />
        </Part>
      )}
      {!onPage && issues.length > 0 && (
        <Part title={`${item.kind === "Epic" ? "Issues" : "Issues under this"} (${issues.length})`}>
          <Rows project={project} rows={issues} select={select} />
        </Part>
      )}
      <div className="folds">
        <IssueTalk
          key={id}
          {...{ project, item, now, topics, openTopic, select }}
          aim={talk}
          told={asks?.id}
          lift={() => void send({ type: "unhold", id })}
        />
        {!onPage && steps.length > 0 && (
          <Fold name="Agents' own issues" note={`${done} of ${steps.length} done`}>
            <Rows project={project} rows={steps} select={select} />
          </Fold>
        )}
        {asked && (
          <Fold name={checksFold}>
            {!planWaits(project, item, standard) && (
              <StartLine project={project} item={item} now={now} />
            )}
            <ItemRequests project={project} item={item} now={now} told={!!asks} />
          </Fold>
        )}
        {also.length > 0 && (
          <Fold name="Merged into this" note={`${also.length}`}>
            <Also project={project} rows={also} />
          </Fold>
        )}
        {item.dependencies.length > 0 && (
          <Fold name="What this waits for" note={`${item.dependencies.length}`}>
            <Rows
              project={project}
              rows={item.dependencies.flatMap((one) => items.get(one) ?? [])}
              select={select}
            />
          </Fold>
        )}
        {after.length > 0 && (
          <Fold name="Issues waiting for this" note={`${after.length}`}>
            <Rows project={project} rows={after} select={select} />
          </Fold>
        )}
        {(sessions.length > 0 || inSession) && (
          <Fold name="Sessions">
            <ItemSession project={project} item={item} now={now} keys={itemKeys(project)} />
            {sessions.map((view) => (
              <SessionDetails key={view.session.id} view={view} now={now} />
            ))}
          </Fold>
        )}
        {files && (
          <Fold
            name={
              !item.candidate
                ? "Files it changes"
                : item.resources
                  ? "Files and version"
                  : "Version"
            }
          >
            <Files {...props} />
          </Fold>
        )}
        <Pulls project={project} items={[id]} now={now} fold />
        {(item.stage !== "Done" || claimed(item, now)) && (
          <Fold name="Who's working on this" at={claim}>
            <WhoWorks {...props} />
          </Fold>
        )}
        <Activity {...props} />
        <Fold name="Details">
          {idea && facts}
          <Details {...props} />
        </Fold>
      </div>
    </>
  );
}

/** Nobody starts on it until the owner has answered a plan, its own or one above it. */
const planWaits = (p: Project, item: Item, standard: Standard) =>
  !item.hold && planOn(p, item, workspace(p).items, standard)?.state === "waiting";
/** What can go wrong with it, one line each, but for what it asks the owner. Nothing when all is well. */
export function Troubles({
  project,
  item,
  now,
  send,
  select,
  asks,
}: Props & { asks: Asks | undefined }) {
  const prefs = useContext(Config);
  const { id } = item;
  const { items } = workspace(project);
  const blocked = blockedBy(item, items);
  // Sent back from review, and nobody has claimed it since (B73).
  const back = useMemo(() => returned(project).get(id), [project, id]);
  // Other items in Doing or Review that write the same files (B72).
  const taken =
    item.stage === "Done" ? [] : reservedBy(item, items, sharing(project, Date.now(), true));
  // Checks set up for another version than the one that was handed in since (B74).
  const again = recheck(item, items);
  const link = (one: string) => <ItemLink key={one} project={project} id={one} select={select} />;
  const stopped = item.hold ? undefined : ranOut(project, item, now);
  const lines: [string, ReactNode][] = [];
  if (item.hold && awaitingDecision(item)) {
    // Said above the title, with the way to answer it.
    if (!asks?.holds)
      lines.push(["hold", <Said key="hold" text={heldLine(project, item) ?? ""} />]);
  } else if (item.hold)
    lines.push([
      "hold",
      <>
        On hold: <bdi>{item.hold}</bdi>{" "}
        <button
          type="button"
          className="text-link"
          onClick={() => void send({ type: "unhold", id })}
        >
          Take off hold
        </button>
      </>,
    ]);
  if (blocked.length)
    lines.push([
      "blocked",
      <>
        This has to wait until {inWords(blocked.map(link))} {blocked.length === 1 ? "is" : "are"}{" "}
        done.
      </>,
    ]);
  if (stopped) {
    const who = item.worker ? workerName(item.worker) : "Somebody";
    const words =
      item.worker?.kind === "Agent"
        ? `${who} hasn't reported for ${lasted(stopped.heard, now)}, so nobody is working on this now.`
        : `${isYou(item.worker) ? "Your" : `${who}'s`} half hour is over, so nobody is working on this now.`;
    lines.push([
      "claim",
      <>
        <Named text={words} name={who} />{" "}
        <button
          type="button"
          className="text-link"
          onClick={() => void send({ type: "claim", id, worker: owner })}
        >
          {isYou(item.worker) ? "Go on with it" : "Take over"}
        </button>
      </>,
    ]);
  }
  if (back)
    lines.push([
      "back",
      <>
        <bdi>{sentBackBy(project, back.revision)}</bdi> sent this back, and{" "}
        <bdi>{back.to.worker ? workerName({ kind: "Agent", name: back.to.worker }) : "nobody"}</bdi>{" "}
        {back.to.worker ? "hasn't" : "has"} started on it again yet.
      </>,
    ]);
  for (const r of again)
    lines.push([
      `retest:${r.dependency}`,
      <>
        {link(r.dependency)} has changed since this check was set up. Check again with{" "}
        {r.delivered ? "the new version" : "what's there now"}.
      </>,
    ]);
  if (taken.length)
    lines.push([
      "taken",
      <>
        This has to wait, because{" "}
        {inWords(
          taken.map((c) => (
            <span key={`${c.id} ${c.resource}`}>
              {link(c.id)} is changing {c.resource}
            </span>
          )),
        )}{" "}
        too.
      </>,
    ]);
  for (const words of [heldWords(project, item), ...waitsForWords(project, item)])
    if (words) lines.push([words, <Said key={words} text={words} />]);
  const plan = !asks?.plan && planWaits(project, item, { review: prefs.review, now });
  if (!lines.length && !plan) return null;
  return (
    <div className="panel-troubles">
      {lines.map(([key, line]) => (
        <p className="warning" key={key}>
          {line}
        </p>
      ))}
      {plan && <StartLine project={project} item={item} now={now} />}
    </div>
  );
}

const other = "other";
/** The fields the owner changes in place, each by today's edit of the whole item. */
function Facts({
  project,
  item,
  now,
  send,
  select,
  openClaim,
  toCheck,
  when,
}: Props & {
  openClaim: () => void;
  /** What it waits with, or a question in its messages. */
  toCheck: (asks?: TalkAsk) => void;
  /** Whether it says when an epic comes, which its page has at the top. */
  when: boolean;
}) {
  const prefs = useContext(Config);
  const { id } = item;
  const { items } = workspace(project);
  // They wanted it done while something in it isn't settled, which is said until that is.
  const [tried, setTried] = useState(false);
  const talk = useContext(InMessages);
  const step =
    tried && item.stage !== "Done" ? unsettledSteps(project, item, now, talk)[0] : undefined;
  /** Nobody could say whether a question waits for them, so it wasn't closed. */
  const [unread, setUnread] = useState(false);
  const change = (fields: Partial<ReturnType<typeof fieldsOf>>) =>
    send({ type: "edit", id, fields: { ...fieldsOf(item), ...fields } });
  async function toStatus(chosen: string) {
    const fields = stageFields(prefs, chosen);
    const done = fields.stage === "Done";
    setTried(done);
    setUnread(false);
    // A question in the messages can have come this very moment, and changes no project (B150).
    const read = done ? await askedNow(project.id) : talk;
    // No status answers what waits for the owner or for a check, and none ends it (B133).
    const asks = asksFirst(project, item, fields.stage, read ?? talk);
    if (asks) toCheck(asks.talk);
    else if (!read) setUnread(true);
    else if (!done || !unsettledSteps(project, item, now, read).length) void change(fields);
  }
  const parent = item.parent ? items.get(item.parent) : undefined;
  const epics = epicsFor(project, item);
  // Work can be part of other work, which only the form for all of its fields changes.
  const inEpic = item.kind === "Issue" && (!parent || epics.includes(parent));
  const mark = agentMark(project, item);
  const line = item.ownerCheck
    ? "No agent can close this without you."
    : (itemLine(project, item, items, { review: prefs.review, now }) ??
      "Then no agent can close this without you.");
  return (
    <>
      <div className="panel-facts">
        {item.kind === "Epic" && takenIn(item) ? (
          when && <When project={project} item={item} />
        ) : (
          <>
            <label htmlFor={`${id}-status`}>Status</label>
            <select
              id={`${id}-status`}
              value={item.stageId ?? item.stage}
              onChange={(e) => void toStatus(e.target.value)}
            >
              <Options rows={prefs.stages} />
            </select>
            {unread && (
              <p role="alert" className="panel-first">
                {unreadWords(nameOf(project, id))}
              </p>
            )}
            {step && (
              <p role="alert" className="panel-first">
                {nameOf(project, step.id)} {step.why}, so this stays open.{" "}
                <button type="button" className="text-link" onClick={() => select(step.id)}>
                  Open {nameOf(project, step.id)}
                </button>
              </p>
            )}
          </>
        )}
        <label htmlFor={`${id}-priority`}>Priority</label>
        <select
          id={`${id}-priority`}
          value={item.priority ?? ""}
          onChange={(e) => void change({ priority: e.target.value || undefined })}
        >
          <option value="">{`${display(prefs.priorities, project.priority)}, like the project`}</option>
          <Options rows={prefs.priorities} />
        </select>
        <Who
          project={project}
          item={item}
          now={now}
          give={(fields) => change(fields)}
          openClaim={openClaim}
        />
        {inEpic && (epics.length > 0 || parent) && (
          <>
            <label htmlFor={`${id}-epic`}>Epic</label>
            <div className="fact-pair">
              <select
                id={`${id}-epic`}
                value={item.parent ?? ""}
                onChange={(e) => void change({ parent: e.target.value || null })}
              >
                <option value="">None</option>
                {epics.map((epic) => (
                  <option key={epic.id} value={epic.id}>
                    {epic.title}
                  </option>
                ))}
              </select>
              {parent && (
                <button
                  type="button"
                  className="text-link"
                  data-nav={`item:${parent.id}`}
                  aria-label={`Open ${nameOf(project, parent.id)}`}
                  title={parent.title}
                  onClick={() => select(parent.id)}
                >
                  Open
                </button>
              )}
            </div>
          </>
        )}
        {!inEpic && parent && (
          <>
            <span>Part of</span>
            <ItemLink project={project} id={parent.id} select={select} />
          </>
        )}
        {item.due && <Due id={id} due={item.due} change={(due) => change({ due })} />}
      </div>
      {!mark && item.stage !== "Done" && item.suggestion !== "dismissed" && (
        <div className="owner-check panel-card">
          <label>
            <input
              type="checkbox"
              checked={!!item.ownerCheck}
              aria-describedby={`${id}-owner-check`}
              onChange={(e) => void send({ type: "ownerCheck", id, on: e.target.checked })}
            />
            I check this myself
          </label>
          <small id={`${id}-owner-check`}>{line}</small>
        </div>
      )}
    </>
  );
}

/**
 * When an epic comes, which is all the status it has (B152): a lane, or Done. To put it in Done is
 * to close it, with what that asks, and to put one that is closed in a lane opens it again.
 */
export function When({ project, item }: Pick<Props, "project" | "item">) {
  const { lanes, stages } = useContext(Config);
  const { move } = useBecomingDesk();
  const { close, reopen, doing } = useEpicsDesk();
  const id = `${item.id}-when`;
  const going = doing.get(pictureId(project, item.id));
  const when =
    going?.to === "done" ? doneHere : going?.to === "epic" ? going.lane : whenOf(item, lanes);
  return (
    <>
      <label htmlFor={id}>When</label>
      <select
        id={id}
        value={when}
        onChange={({ target: { value } }) => {
          if (value === doneHere) close(project, item.id);
          else if (when === doneHere) void reopen(project, item.id, value);
          else void move(project, item.id, value);
        }}
      >
        <Options rows={lanes} />
        <option value={doneHere}>{whenName(doneHere, { lanes, stages })}</option>
      </select>
    </>
  );
}

/** Whom something can be given to, by the names Hub knows from the project. */
export const People = ({ project }: { project: Project }) => (
  <>
    <option value="">Nobody</option>
    <option value={personId(owner)}>You</option>
    {people(project).map((one) => (
      <option key={personId(one)} value={personId(one)}>
        {one.kind === "Agent" ? `${one.name} (agent)` : one.name}
      </option>
    ))}
  </>
);

function Who({
  project,
  item,
  now,
  give,
  openClaim,
}: Pick<Props, "project" | "item" | "now"> & {
  give: (fields: ReturnType<typeof givenTo>) => Promise<boolean>;
  openClaim: () => void;
}) {
  const { id, lease } = item;
  const [asking, ask] = useKept(`${id}:who`, false);
  const typed = useKeptForm(`${id}:who:typed`);
  const who = holderOf(item);
  if (lease && claimed(item, now)) {
    const [words, name] = worksOn(who);
    return (
      <>
        <span>Who</span>
        <p className="fact-pair">
          <span>
            <Named text={words} name={name} />
          </span>
          <button type="button" className="text-link" onClick={openClaim}>
            Change
          </button>
        </p>
      </>
    );
  }
  const named = people(project);
  const close = () => {
    forget(`${id}:who`);
    ask(false);
  };
  const set = async (next: Parameters<typeof givenTo>[1]) => {
    if (await give(givenTo(item, next, now))) close();
  };
  return (
    <>
      <label htmlFor={`${id}-who`}>Who</label>
      <select
        id={`${id}-who`}
        value={asking ? other : who ? personId(who) : ""}
        onChange={({ target: { value } }) => {
          if (value === other) return ask(true);
          void set(
            value === personId(owner)
              ? owner
              : (named.find((one) => personId(one) === value) ?? null),
          );
        }}
      >
        <People project={project} />
        <option value={other}>Someone else…</option>
      </select>
      {asking && (
        <form
          {...typed}
          className="who-else"
          onSubmit={(e) => {
            e.preventDefault();
            const next = roleValue(new FormData(e.currentTarget), "Their");
            if (next) void set(next);
          }}
        >
          <Role name="Their" />
          <div className="actions">
            <button type="submit">Give it to them</button>
            <button type="button" onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </>
  );
}

/** Saved on leaving it or with Enter, since a date is typed in parts. */
function Due({
  id,
  due,
  change,
}: {
  id: string;
  due: string;
  change: (due: string | null) => Promise<boolean>;
}) {
  const [typed, type] = useState(due);
  useEffect(() => type(due), [due]);
  const save = () => {
    if (typed !== due) void change(typed || null);
  };
  return (
    <>
      <label htmlFor={`${id}-due`}>Due</label>
      <input
        id={`${id}-due`}
        type="date"
        value={typed}
        data-saved={due}
        onChange={(e) => type(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
        }}
      />
    </>
  );
}

function Files({ item, now, send }: Props) {
  const { id, resources } = item;
  const held = reserved(item).length > 0;
  return (
    <>
      {resources && (
        <p>
          {resources.length ? resources.join(", ") : "None."}
          {held && ". No other issue can change them until this is done. "}
          {/* While somebody works on it, it keeps them: that ends first (B75). */}
          {held && !claimed(item, now) && (
            <button
              type="button"
              className="text-link"
              onClick={() => void send({ type: "unreserve", id })}
            >
              Let others change them
            </button>
          )}
        </p>
      )}
      {item.candidate && (
        <p>
          Version to check: <bdi>{item.candidate}</bdi>
        </p>
      )}
    </>
  );
}

function WhoWorks({ project, item, now, send }: Props) {
  const { id, lease } = item;
  const { items } = workspace(project);
  const [transfer, setTransfer] = useKept(`${id}:handoff`, false);
  const typed = useKeptForm(`${id}:handoff:typed`);
  const closeTransfer = () => {
    forget(`${id}:handoff`);
    setTransfer(false);
  };
  const [error, setError] = useState("");
  /** A reason for a hold is typed. */
  const [reason, setReason] = useKept(`${id}:hold`, "");
  const live = claimed(item, now);
  const [words, worker] = worksOn(item.worker);
  const yours = isYou(item.worker);
  // An agent takes work up itself. A name the owner wrote there is for somebody Hub doesn't reach.
  const itself = ownEntries(project, id)
    .filter(({ work }) => work.type === "claim")
    .at(-1);
  const starts = (itself?.actor === "Agent" ? null : item.worker) ?? owner;
  const free =
    item.stage !== "Done" &&
    !item.hold &&
    !blockedBy(item, items).length &&
    !reservedBy(item, items, sharing(project, Date.now(), true)).length;
  return (
    <>
      {live && lease ? (
        <>
          <p>
            <Named text={words} name={worker} />
            {yours
              ? ` until ${timeOf(lease.until)}.`
              : `. If Hub hears nothing more, this is free again at ${timeOf(lease.until)}.`}
          </p>
          <div className="actions">
            <button type="button" onClick={() => (transfer ? closeTransfer() : setTransfer(true))}>
              {transfer ? "Cancel" : "Give to somebody else"}
            </button>
            <button type="button" onClick={() => void send({ type: "release", id })}>
              {yours ? "Stop working on this" : `Take it from ${worker}`}
            </button>
          </div>
        </>
      ) : free ? (
        <div className="actions">
          <button type="button" onClick={() => void send({ type: "claim", id, worker: starts })}>
            Start working on this
          </button>
          <small>
            For <bdi>{workerName(starts)}</bdi>, for 30 minutes
          </small>
        </div>
      ) : (
        <p className="quiet">Nobody can start on this now.</p>
      )}
      {transfer && live && (
        <form
          {...typed}
          onSubmit={async (e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const worker = roleValue(data, "Recipient");
            if (!worker) return setError("Fill in who gets it.");
            if (await send({ type: "handoff", id, worker, note: String(data.get("note")) })) {
              closeTransfer();
              setError("");
            }
          }}
        >
          <Role name="Recipient" />
          <label>
            What they need to know
            <textarea required name="note" maxLength={16000} />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="soft" type="submit">
            Give it to them
          </button>
        </form>
      )}
      {!item.hold && item.stage !== "Done" && (
        <form
          className="actions"
          onSubmit={async (e) => {
            e.preventDefault();
            if (reason.trim() && (await send({ type: "hold", id, reason: reason.trim() })))
              setReason("");
          }}
        >
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            required
            maxLength={500}
            aria-label="Why this has to wait"
            placeholder="Why this has to wait"
          />
          <button type="submit">Put on hold</button>
        </form>
      )}
    </>
  );
}

function Activity({ project, item, now, send }: Props) {
  const prefs = useContext(Config);
  const { id } = item;
  // Kept while the owner looks elsewhere, or reloads after a conflict.
  const [note, setNote] = useKept(`${id}:note`, "");
  const [candidate, setCandidate] = useKept(`${id}:candidate`, "");
  const [error, setError] = useState("");
  const row = useRef<HTMLDivElement>(null);
  const live = claimed(item, now);
  /** An open check is settled with the requests. Here nothing has a verdict yet (B60, B63). */
  const finished = item.stage === "Review" && !openCheck(project, item);
  const asked = useOwnerAsks(project, [], finished ? [id] : []);
  const left = stillAsked(asked, {});
  const pulls = useOpenPulls(project, finished ? [id] : []);
  // It has no request to go by, so whatever an agent did since is something to read first.
  const seen = useSeen(undefined, project, id, String(agentWrote(project, id)));
  const stands = useStands(project);
  async function record(type: "progress" | "review" | "return") {
    // A review says what it delivers, so retests can be tied to it (B74).
    const delivered = type === "review" && candidate.trim() ? { candidate: candidate.trim() } : {};
    if (await send({ type, id, note, ...delivered })) {
      setNote("");
      setCandidate("");
    }
  }
  async function accept() {
    if (left) return toQuestion(row.current);
    const reason = note.trim();
    if (await send({ type: "close", id, ...(reason ? { note: reason } : {}) })) setNote("");
  }
  async function attach(file: File) {
    setError("");
    try {
      if (!file.size || file.size > 32768) throw Error();
      const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      await send({ type: "attach", id, attachment: { name: file.name, content } });
    } catch {
      setError(
        "The file wasn't attached. It has to be a text file of up to 32 KB with something in it.",
      );
    }
  }
  // What the owner says about it goes into Messages, so a note is for how the work itself goes on.
  const notes = live || finished || !!note || !!candidate;
  const button = (label: string, act: () => void) => (
    <button type="button" className="soft" disabled={!note.trim()} onClick={act}>
      {label}
    </button>
  );
  return (
    <Fold name="Activity" start={!!note || !!candidate}>
      {notes && (
        <label>
          Note
          <textarea
            maxLength={16000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={live ? "Say how far it is" : "Say what you found"}
          />
        </label>
      )}
      {live && (
        <label>
          Version (optional)
          <input
            maxLength={200}
            value={candidate}
            onChange={(e) => setCandidate(e.target.value)}
            placeholder="For example a commit"
          />
        </label>
      )}
      {left ? (
        <>
          <OpenAsks project={project} asked={asked} />
          <AnswerFirst asked={asked} left={left} id={`next-${id}`} />
        </>
      ) : (
        finished && <NextStep next={checkNext(project, id, [], pulls, stands)} id={`next-${id}`} />
      )}
      <div className="actions" ref={row}>
        {live && button("Report progress", () => void record("progress"))}
        {live && button("Ready to check", () => void record("review"))}
        {finished && (
          <span className="finished" data-stops>
            {button("Send back to fix", () => void record("return"))}
            <button
              type="button"
              className="primary"
              data-answer={!left || undefined}
              aria-disabled={!!left}
              aria-describedby={`next-${id}`}
              onClick={() => void accept()}
            >
              {approveWords()}
            </button>
            <StopLine
              stop={
                seen.changed && {
                  text: <Named text={seen.changed.text} name={seen.changed.by} />,
                  show: seen.see,
                }
              }
            />
          </span>
        )}
      </div>
      <label>
        Attach a text file, up to 32 KB
        <input
          type="file"
          accept="text/plain,.txt,.md,.csv,.json"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void attach(file);
          }}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      {project.history
        .filter(ofItem)
        .filter(({ work }) => work.item.id === id)
        .reverse()
        .map((entry) => {
          const { at, work, revision } = entry;
          const { text, names } = entrySaid(entry, (one) => nameOf(project, one));
          return (
            <article key={revision}>
              <small title={author(entry)}>
                <Named text={text} name={names} />, {moment(at, { now })}
              </small>
              {work.raise?.decide && <PlainText text={work.raise.decide.question} />}
              <p>
                <Mark rows={prefs.stages} id={work.item.stageId ?? work.item.stage} />
                {work.item.kind === "Epic" && (
                  <>
                    , <Mark rows={prefs.lanes} id={work.item.lane} />
                  </>
                )}
              </p>
              {work.note && <Markdown text={work.note} />}
              {work.attachment && (
                <details>
                  <summary>{work.attachment.name}</summary>
                  <p>{work.attachment.content}</p>
                </details>
              )}
            </article>
          );
        })}
    </Fold>
  );
}

const roles = [
  ["assignee", "Given to"],
  ["worker", "Worked on by"],
  ["reviewer", "Checked by"],
] as const;
/** A person or an agent by name, where nothing else says which it is. */
const named = (who: Item["worker"] | undefined) =>
  who && (isYou(who) ? "You" : who.kind === "Agent" ? `${who.name} (agent)` : who.name);

function Details({ project, item, now, send, select }: Props) {
  const prefs = useContext(Config);
  const answers = useAnswerDesk();
  const [copied, setCopied] = useState("");
  const { id } = item;
  const { items } = workspace(project);
  const mark = agentMark(project, item);
  const time = new Date(now);
  const accepted =
    takenIn(item) &&
    trailOf(project, id)?.answer?.outcome === "accept" &&
    canGoBack(project, item, time);
  // One that was an idea before goes back to being that, in its place, by the button above.
  const makes =
    takenIn(item) &&
    !(accepted && backAsIdea(project, item)) &&
    !ownerTriage(project, item, { outcome: "park" }, items, time);
  function copy() {
    const name = branchName(itemKeys(project).get(id) ?? id.slice(0, 8), item.title);
    setCopied(copyText(name) ? `Copied ${name}` : `Couldn't copy. The name is ${name}`);
  }
  return (
    <>
      {servedBy(project, item).map((view) => (
        <p className="work-serves" key={view.record.id}>
          For{" "}
          <button
            type="button"
            className="text-link"
            data-nav={`serves:${view.record.id}`}
            onClick={() => answers.open(project.id, { requirement: view.record.id, label: "Open" })}
          >
            <span className="key">{requirementKey(project, view)}</span>{" "}
            <bdi>{view.record.title}</bdi>
          </button>{" "}
          <button
            type="button"
            className="text-link"
            aria-label={`Remove the link to ${requirementKey(project, view)}`}
            onClick={() => void send({ type: "cite", id, remove: [view.record.id] })}
          >
            Remove
          </button>
        </p>
      ))}
      {accepted && <EntryStanding project={project} item={item} send={send} select={select} />}
      {/* Only an epic has one, and a planned one has it at the top of its page. */}
      {item.kind === "Epic" && !accepted && (
        <label className="panel-lane">
          When
          <select
            value={item.lane}
            onChange={(e) =>
              void send({ type: "edit", id, fields: { ...fieldsOf(item), lane: e.target.value } })
            }
          >
            <Options rows={prefs.lanes} />
          </select>
        </label>
      )}
      <dl>
        {item.milestone && (
          <>
            <dt>Milestone</dt>
            <dd>
              <ItemLink project={project} id={item.milestone} select={select} />
            </dd>
          </>
        )}
        {item.start && (
          <>
            <dt>Start</dt>
            <dd>{item.start}</dd>
          </>
        )}
        {roles.map(([role, words]) => (
          <div key={role}>
            <dt>{words}</dt>
            <dd>{named(item[role]) ?? "Nobody"}</dd>
          </div>
        ))}
        {(mark || item.creator) && (
          <>
            <dt>Made by</dt>
            <dd>{mark ?? named(item.creator)}</dd>
          </>
        )}
      </dl>
      {makes && (
        <p className="make-idea">
          <button
            type="button"
            className="text-link"
            onClick={() => void send({ type: "triage", id, outcome: "park" })}
          >
            Make it an idea
          </button>{" "}
          <small>Then nobody works on it until you plan it.</small>
        </p>
      )}
      <p>
        <button type="button" className="text-link" onClick={copy}>
          Copy branch name
        </button>{" "}
        <span role="status" className="quiet">
          {copied}
        </span>
      </p>
    </>
  );
}
