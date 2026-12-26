import {
  Fragment,
  type ReactNode,
  type Ref,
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
import { entriesOn, entrySaid, whoDid } from "../../packages/core/activity";
import { workerName } from "../../packages/core/agentsPage";
import { approveWords } from "../../packages/core/answerNames";
import { hasNow, ownEntries, ranOut } from "../../packages/core/assignments";
import { fieldsOf } from "../../packages/core/control";
import { moment, timeOf } from "../../packages/core/dates";
import { awaitingDecision } from "../../packages/core/focus";
import {
  claimed,
  epicsFor,
  givenTo,
  owner,
  partsOf,
  people,
  personId,
} from "../../packages/core/issuePanel";
import type { About } from "../../packages/core/issueStands";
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
import { asksFirst, unsettledSteps } from "../../packages/core/settle";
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
import { endsWork } from "../../packages/core/undoDesk";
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
import { copyText } from "./copy";
import { forget, savedAs, useKept, useKeptForm } from "./DiscussionForm";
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
import { LastAnswer } from "./Undo";
import { useNotes } from "./useNotes";
import { useStands } from "./useNow";
import type { Topics } from "./useTopics";
import { InMessages } from "./Waiting";
import { NextStep } from "./WhatNext";
import { Role, roleValue, type Send } from "./WorkForm";

export type IssueProps = {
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
  /** From the text of a message to where it stands, when the button only marks it as read (B184). */
  there?: (() => void) | undefined;
};
export const isYou = (who: { kind: string; name: string } | null | undefined) =>
  !!who && workerName(who) === "you";
/** "Builder is working on this", or that the owner is. */
const worksOn = (who: { kind: string; name: string } | null | undefined): [string, string] => {
  if (isYou(who)) return ["You're working on this", ""];
  const name = who ? workerName(who) : "Someone";
  return [`${name} is working on this`, name];
};
/** Who sent it back, by the entry that says so. */
function sentBackBy(p: Project, revision: number) {
  const entry = p.history.find((one) => one.revision === revision);
  return entry ? whoDid(entry) : "Someone";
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
export function ItemLink({
  project,
  id,
  select,
}: Pick<IssueProps, "project" | "select"> & { id: string }) {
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
export function Rows({
  project,
  rows,
  select,
}: Pick<IssueProps, "project" | "select"> & { rows: Item[] }) {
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
export function Part({ title, children }: { title: string; children: ReactNode }) {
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
}: IssueProps & {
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
  const { bugs, issues } = useMemo(() => partsOf(project, item), [project, item]);
  const claim = useRef<HTMLDetailsElement>(null);
  const answers = useAnswerDesk();
  // Nobody has planned it: what becomes of it comes before its fields.
  const idea = !!entry || item.suggestion === "parked";
  function openClaim() {
    if (!claim.current) return;
    claim.current.open = true;
    claim.current.querySelector("summary")?.focus();
  }
  const toCheck = (asks?: TalkAsk) => answers.open(project.id, { check: id, asks, label: "Open" });
  const onPage = page !== undefined;
  const facts = <Facts {...props} openClaim={openClaim} toCheck={toCheck} when={!onPage} />;
  return (
    <>
      {!onPage && <Troubles {...props} asks={asks} />}
      <LastAnswer project={project} id={id} />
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
        <Part title={`${item.kind === "Epic" ? "Issues" : "Child issues"} (${issues.length})`}>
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
        <Folds {...props} {...{ claim, onPage }} told={!!asks} about={idea ? facts : undefined} />
      </div>
    </>
  );
}

/**
 * What of an issue is rarely needed (B127): each part in a fold of its own. With `sheet` they are
 * what its Details show (B181), where all of them stand open and nothing answers a check.
 */
export function Folds({
  claim,
  onPage = false,
  sheet = false,
  stops = false,
  told,
  about,
  ...props
}: IssueProps & {
  /** Who works on it, which the line that says so opens. */
  claim: Ref<HTMLDetailsElement>;
  /** On the page of an epic, which has what is in it above. */
  onPage?: boolean;
  sheet?: boolean;
  /** The strip at the top has the button to stop working on it (B181). */
  stops?: boolean;
  /** That it waits for the owner stands above, with the way to answer. */
  told: boolean;
  /** What else says something about it, such as the fields of an idea. */
  about?: ReactNode;
}) {
  const { project, item, now, select } = props;
  const { id } = item;
  const prefs = useContext(Config);
  const standard = { review: prefs.review, now };
  const { items } = workspace(project);
  const { steps, done } = useMemo(() => partsOf(project, item), [project, item]);
  const sessions = useSessionViews(project.id).filter((view) => view.link.itemId === id);
  const inSession = !!sessionRow(project, id, new Date(now), prefs.review);
  const also = alsoReported(project, [id]);
  const after = stranded(item, items);
  const files = item.resources || item.candidate;
  const asked =
    [...requests(project).values()].some((r) => r.on === id && !isQuestion(r)) ||
    !!startLine(project, item, items, standard);
  const activity = <Activity {...props} sheet={sheet} />;
  return (
    <>
      {sheet && activity}
      {!onPage && steps.length > 0 && (
        <Fold name="Agent subtasks" note={`${done} of ${steps.length} done`} start={sheet}>
          <Rows project={project} rows={steps} select={select} />
        </Fold>
      )}
      {asked && (
        <Fold name={checksFold} start={sheet}>
          {!planWaits(project, item, standard) && (
            <StartLine project={project} item={item} now={now} />
          )}
          <ItemRequests {...{ project, item, now, told, sheet }} />
        </Fold>
      )}
      {also.length > 0 && (
        <Fold name="Merged into this" note={`${also.length}`} start={sheet}>
          <Also project={project} rows={also} />
        </Fold>
      )}
      {item.dependencies.length > 0 && (
        <Fold name="Blocked by" note={`${item.dependencies.length}`} start={sheet}>
          <Rows
            project={project}
            rows={item.dependencies.flatMap((one) => items.get(one) ?? [])}
            select={select}
          />
        </Fold>
      )}
      {after.length > 0 && (
        <Fold name="Blocking" note={`${after.length}`} start={sheet}>
          <Rows project={project} rows={after} select={select} />
        </Fold>
      )}
      {(sessions.length > 0 || inSession) && (
        <Fold name="Sessions" start={sheet}>
          <ItemSession project={project} item={item} now={now} keys={itemKeys(project)} />
          {sessions.map((view) => (
            <SessionDetails key={view.session.id} view={view} now={now} />
          ))}
        </Fold>
      )}
      {files && (
        <Fold
          name={
            !item.candidate ? "Affected files" : item.resources ? "Files and version" : "Version"
          }
          start={sheet}
        >
          <Files {...props} />
        </Fold>
      )}
      <Pulls project={project} items={[id]} now={now} fold />
      {(item.stage !== "Done" || claimed(item, now)) && (
        <Fold name="Assignment" at={claim} start={sheet}>
          <WhoWorks {...props} stops={stops} />
          {sheet && <OwnerCheck {...props} />}
        </Fold>
      )}
      {!sheet && activity}
      <Fold name={sheet ? "About this issue" : "Details"} start={sheet}>
        {about}
        <Details {...props} />
      </Fold>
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
  but,
  told,
}: IssueProps & {
  asks: Pick<Asks, "holds" | "plan"> | undefined;
  /** The answer of the owner that is told beside the buttons, by its entry in the history. */
  told?: number | undefined;
  /** What the sentence about where it stands says already (B181). */
  but?: About | undefined;
}) {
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
  if (but === "hold") {
    // With the way to take it off hold.
  } else if (item.hold && awaitingDecision(item)) {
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
  if (blocked.length && but !== "blocked")
    lines.push([
      "blocked",
      <>
        This has to wait until {inWords(blocked.map(link))} {blocked.length === 1 ? "is" : "are"}{" "}
        done.
      </>,
    ]);
  if (stopped && but !== "claim") {
    const who = item.worker ? workerName(item.worker) : "Someone";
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
          {isYou(item.worker) ? "Continue" : "Take over"}
        </button>
      </>,
    ]);
  }
  if (back && but !== "back" && back.revision !== told)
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
        {link(r.dependency)} has changed since this was set up. Review it again with{" "}
        {r.delivered ? "the new version" : "what's there now"}.
      </>,
    ]);
  if (taken.length && but !== "taken")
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
  const waits = waitsForWords(project, item);
  // The sentence is about the first of them.
  const away = but === "away" ? (waits.length ? 1 : 0) : undefined;
  for (const words of [away === 0 ? undefined : heldWords(project, item), ...waits.slice(away)])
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

/**
 * The status of an issue, to change right where it stands (B133). Under its own strip it is part of
 * the sentence there (B181), so its name is only read out.
 */
export function Status({
  project,
  item,
  now,
  send,
  select,
  toCheck,
  strip = false,
}: IssueProps & {
  /** What it waits with, or a question in its messages. */
  toCheck: (asks?: TalkAsk) => void;
  strip?: boolean;
}) {
  const prefs = useContext(Config);
  const { id } = item;
  // They wanted it done while something in it isn't settled, which is said until that is.
  const [tried, setTried] = useState(false);
  const talk = useContext(InMessages);
  const step =
    tried && item.stage !== "Done" ? unsettledSteps(project, item, now, talk)[0] : undefined;
  function toStatus(chosen: string) {
    const fields = stageFields(prefs, chosen);
    // No status answers what waits for the owner or for a check, and none ends it (B133).
    const asks = asksFirst(project, item, fields.stage, talk);
    const stays = fields.stage === "Done" && unsettledSteps(project, item, now, talk).length > 0;
    setTried(!asks && stays);
    if (asks) toCheck(asks.talk);
    // What only the last look finds is said in the bar (B150).
    else if (!stays) void send({ type: "edit", id, fields: { ...fieldsOf(item), ...fields } });
  }
  return (
    <>
      <label htmlFor={`${id}-status`} className={strip ? "sr-only" : undefined}>
        Status
      </label>
      <select
        id={`${id}-status`}
        className={strip ? "sheet-status" : undefined}
        value={item.stageId ?? item.stage}
        onChange={(e) => toStatus(e.target.value)}
      >
        <Options rows={prefs.stages} />
      </select>
      {step && (
        <p role="alert" className="panel-first">
          {nameOf(project, step.id)} {step.why}, so this stays open.{" "}
          <button type="button" className="text-link" onClick={() => select(step.id)}>
            Open {nameOf(project, step.id)}
          </button>
        </p>
      )}
    </>
  );
}
/** The name of a field and what is in it. In the sheet each such pair is a small button of its own. */
const Pair = ({ on, children }: { on: boolean; children: ReactNode }) =>
  on ? <div className="sheet-fact">{children}</div> : children;

const other = "other";
/** The fields the owner changes in place, each by today's edit of the whole item. */
export function Facts({
  project,
  item,
  now,
  send,
  select,
  openClaim,
  toCheck,
  when,
  sheet = false,
}: IssueProps & {
  openClaim: () => void;
  /** What it waits with, or a question in its messages. */
  toCheck: (asks?: TalkAsk) => void;
  /** Whether it says when an epic comes, which its page has at the top. */
  when: boolean;
  /** One line of small buttons, without the status, which stands above in the strip (B181). */
  sheet?: boolean;
}) {
  const prefs = useContext(Config);
  const { id } = item;
  const { items } = workspace(project);
  const change = (fields: Partial<ReturnType<typeof fieldsOf>>) =>
    send({ type: "edit", id, fields: { ...fieldsOf(item), ...fields } });
  const parent = item.parent ? items.get(item.parent) : undefined;
  const epics = epicsFor(project, item);
  // Work can be part of other work, which only the form for all of its fields changes.
  const inEpic = item.kind === "Issue" && (!parent || epics.includes(parent));
  return (
    <>
      <div className={sheet ? "sheet-facts" : "panel-facts"}>
        {sheet ? null : item.kind === "Epic" && takenIn(item) ? (
          when && <When project={project} item={item} />
        ) : (
          <Status {...{ project, item, now, send, select, toCheck }} />
        )}
        <Pair on={sheet}>
          <label htmlFor={`${id}-priority`}>Priority</label>
          <select
            id={`${id}-priority`}
            value={item.priority ?? ""}
            onChange={(e) => void change({ priority: e.target.value || undefined })}
          >
            <option value="">{`${display(prefs.priorities, project.priority)}, like the project`}</option>
            <Options rows={prefs.priorities} />
          </select>
        </Pair>
        <Pair on={sheet}>
          <Who
            project={project}
            item={item}
            now={now}
            give={(fields) => change(fields)}
            openClaim={openClaim}
            sheet={sheet}
          />
        </Pair>
        {inEpic && (epics.length > 0 || parent) && (
          <Pair on={sheet}>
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
          </Pair>
        )}
        {!inEpic && parent && (
          <Pair on={sheet}>
            <span>Parent</span>
            <ItemLink project={project} id={parent.id} select={select} />
          </Pair>
        )}
        {item.due && (
          <Pair on={sheet}>
            <Due id={id} due={item.due} change={(due) => change({ due })} />
          </Pair>
        )}
      </div>
      {!sheet && <OwnerCheck {...{ project, item, now, send }} />}
    </>
  );
}
/** That the owner checks it themselves, whoever else could. */
export function OwnerCheck({ project, item, now, send }: Omit<IssueProps, "select">) {
  const { review } = useContext(Config);
  const { id } = item;
  if (agentMark(project, item) || item.stage === "Done" || item.suggestion === "dismissed")
    return null;
  const line = item.ownerCheck
    ? "No agent can close this without you."
    : (itemLine(project, item, workspace(project).items, { review, now }) ??
      "Then no agent can close this without you.");
  return (
    <div className="owner-check panel-card">
      <label>
        <input
          type="checkbox"
          checked={!!item.ownerCheck}
          aria-describedby={`${id}-owner-check`}
          onChange={(e) => void send({ type: "ownerCheck", id, on: e.target.checked })}
        />
        Require my review
      </label>
      <small id={`${id}-owner-check`}>{line}</small>
    </div>
  );
}

/**
 * When an epic comes, which is all the status it has (B152): a lane, or Done. To put it in Done is
 * to close it, with what that asks, and to put one that is closed in a lane opens it again.
 */
export function When({ project, item }: Pick<IssueProps, "project" | "item">) {
  const { lanes, stages } = useContext(Config);
  const { move } = useBecomingDesk();
  const { close, reopen, doing } = useEpicsDesk();
  const id = `${item.id}-when`;
  const going = doing.get(pictureId(project, item.id));
  const when =
    going?.to === "done" ? doneHere : going?.to === "epic" ? going.lane : whenOf(item, lanes);
  return (
    <>
      <label htmlFor={id}>Roadmap</label>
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
    <option value="">Unassigned</option>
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
  sheet,
}: Pick<IssueProps, "project" | "item" | "now"> & {
  give: (fields: ReturnType<typeof givenTo>) => Promise<boolean>;
  openClaim: () => void;
  sheet: boolean;
}) {
  const { id, lease } = item;
  const [asking, ask] = useKept(`${id}:who`, false);
  const typed = useKeptForm(`${id}:who:typed`);
  const who = hasNow(project, item);
  if (lease && claimed(item, now)) {
    const [words, name] = worksOn(who);
    // It can be assigned to someone else than whoever works on it.
    const other = item.assignee && item.assignee.name !== who?.name;
    return (
      <>
        <span>{other ? "Working on it" : "Assignee"}</span>
        <p className="fact-pair">
          <span>
            {/* The sentence above says that they work on it. */}
            {sheet ? <bdi>{name || "You"}</bdi> : <Named text={words} name={name} />}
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
      <label htmlFor={`${id}-who`}>Assignee</label>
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
            <button type="submit">Assign</button>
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

function Files({ item, now, send }: IssueProps) {
  const { id, resources } = item;
  const held = reserved(item).length > 0;
  return (
    <>
      {resources && (
        <p>
          {resources.length ? resources.join(", ") : "None."}
          {held && ". No other issue can change them until this is done. "}
          {/* While someone works on it, it keeps them: that ends first (B75). */}
          {held && !claimed(item, now) && (
            <button
              type="button"
              className="text-link"
              onClick={() => void send({ type: "unreserve", id })}
            >
              Release files
            </button>
          )}
        </p>
      )}
      {item.candidate && (
        <p>
          Version to review: <bdi>{item.candidate}</bdi>
        </p>
      )}
    </>
  );
}

function WhoWorks({ project, item, now, send, stops }: IssueProps & { stops: boolean }) {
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
  // An agent takes work up itself. A name the owner wrote there is for someone Hub doesn't reach.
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
              {transfer ? "Cancel" : "Reassign…"}
            </button>
            {!stops && (
              <button type="button" onClick={() => void send({ type: "release", id })}>
                {yours ? "Stop work" : endsWork(worker)}
              </button>
            )}
          </div>
        </>
      ) : free ? (
        <div className="actions">
          <button type="button" onClick={() => void send({ type: "claim", id, worker: starts })}>
            Start work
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
            Assign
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

/** What was done on it, the newest first, with a note and a file to add. */
function Activity({ project, item, now, send, sheet }: IssueProps & { sheet: boolean }) {
  const prefs = useContext(Config);
  const { id } = item;
  // Kept while the owner looks elsewhere, or reloads after a conflict.
  const [note, setNote] = useKept(`${id}:note`, "");
  const [candidate, setCandidate] = useKept(`${id}:candidate`, "");
  const [error, setError] = useState("");
  const row = useRef<HTMLDivElement>(null);
  const live = claimed(item, now);
  /** An open check is settled with the requests. Here nothing has a verdict yet (B60, B63). */
  const finished = !sheet && item.stage === "Review" && !openCheck(project, item);
  const [all, setAll] = useState(false);
  const [ownOpen, setOwnOpen] = useState(!!note || !!candidate);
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
      savedAs(`${id}:note`, note);
      savedAs(`${id}:candidate`, candidate);
    }
  }
  async function accept() {
    if (left) return toQuestion(row.current);
    const reason = note.trim();
    if (await send({ type: "close", id, ...(reason ? { note: reason } : {}) }))
      savedAs(`${id}:note`, note);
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
  const entries = entriesOn(project, id).reverse();
  const shown = all || !sheet ? entries : entries.slice(0, newest);
  const noteOf = useNotes(
    project.id,
    shown.flatMap((e) => ("back" in e ? [] : [{ revision: e.revision, note: e.work.note }])),
  );
  // What the owner says about it goes into Messages, so a note is for how the work itself goes on.
  const notes = live || finished || !!note || !!candidate;
  const button = (label: string, act: () => void) => (
    <button type="button" className="soft" disabled={!note.trim()} onClick={act}>
      {label}
    </button>
  );
  const own = (
    <>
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
        {live && button("Ready for review", () => void record("review"))}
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
    </>
  );
  return (
    <Fold name="History" start={sheet || !!note || !!candidate}>
      {!sheet && own}
      {shown.map((entry) => {
        if ("back" in entry) {
          const { at, revision } = entry.back;
          return (
            <article key={revision}>
              <small>You undid this, {moment(at, { now })}</small>
            </article>
          );
        }
        const { at, work, revision } = entry;
        const { text, names } = entrySaid(entry, (one) => nameOf(project, one));
        const wrote = noteOf({ revision, note: work.note });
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
            {wrote && <Markdown text={wrote} />}
            {work.attachment && (
              <details>
                <summary>{work.attachment.name}</summary>
                <p>{work.attachment.content}</p>
              </details>
            )}
          </article>
        );
      })}
      {sheet && entries.length > newest && (
        <button type="button" className="text-link" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${entries.length}`}
        </button>
      )}
      {sheet && (
        <details
          className="sheet-own"
          open={ownOpen}
          onToggle={(e) => setOwnOpen(e.currentTarget.open)}
        >
          <summary>{notes ? "Add an update" : "Attach a file"}</summary>
          <div>{own}</div>
        </details>
      )}
    </Fold>
  );
}
/** So many of the steps show before the owner asks for all of them. */
const newest = 2;

const roles = [
  ["assignee", "Assignee"],
  ["worker", "Working on it"],
  ["reviewer", "Reviewer"],
] as const;
/** A person or an agent by name, where nothing else says which it is. */
const named = (who: Item["worker"] | undefined) =>
  who && (isYou(who) ? "You" : who.kind === "Agent" ? `${who.name} (agent)` : who.name);

function Details({ project, item, now, send, select }: IssueProps) {
  const prefs = useContext(Config);
  const answers = useAnswerDesk();
  const [copied, setCopied] = useState("");
  const { id } = item;
  const { items } = workspace(project);
  const mark = agentMark(project, item);
  // Who has it goes by the name Assignee further up, also when nobody assigned it to them.
  const who = { ...item, assignee: item.assignee ?? hasNow(project, item) };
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
          Roadmap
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
            <dt>{role === "worker" && !claimed(item, now) ? "Worked on by" : words}</dt>
            <dd>{named(who[role]) ?? (role === "assignee" ? "Unassigned" : "Nobody")}</dd>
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
            Convert to idea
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
