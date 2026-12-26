import { type ReactNode, useContext, useEffect, useId, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import type { DroppedNote } from "../../packages/contracts/context";
import type { PendingRequest } from "../../packages/contracts/inbox";
import { display } from "../../packages/contracts/preferences";
import { textLimits } from "../../packages/contracts/requests";
import type { Item } from "../../packages/contracts/work";
import {
  approveWords,
  fixWords,
  needNo,
  needYes,
  planNo,
  planYes,
} from "../../packages/core/answerNames";
import {
  answerAction,
  cleaned,
  dismissAction,
  goAction,
  noAction,
} from "../../packages/core/answers";
import type { OwnerRow } from "../../packages/core/attention";
import {
  type AgentReviewRow,
  bugsLeft,
  checkText,
  foundBugs,
  helperLine,
  sentBy,
} from "../../packages/core/checks";
import type { LeftWhy } from "../../packages/core/coordinatorPage";
import { holdWords } from "../../packages/core/focus";
import { type SessionRow, wantsWords } from "../../packages/core/harness";
import { itemKeys } from "../../packages/core/keys";
import { heldLine, waitWords } from "../../packages/core/levelPage";
import { levelOf } from "../../packages/core/levels";
import { namesOf } from "../../packages/core/names";
import { agentWrote, changedBy } from "../../packages/core/newer";
import { replied, replyIn, stillAsked } from "../../packages/core/ownerAsks";
import { planChanges } from "../../packages/core/planChanges";
import { planPane } from "../../packages/core/planPage";
import { servedBy } from "../../packages/core/project";
import {
  drawsNothing,
  forCoordinator,
  optionTitle,
  quoted,
  type Request,
} from "../../packages/core/requests";
import {
  acceptedWords,
  asksSame,
  type Difference,
  kindWords,
  proposedDifferences,
} from "../../packages/core/requirementPage";
import { requirementKey, withChange } from "../../packages/core/requirements";
import type { Sends } from "../../packages/core/sends";
import { nameOf, type ProposalRow } from "../../packages/core/triagePage";
import { givenBy } from "../../packages/core/undoDesk";
import type { WaitsOn } from "../../packages/core/waits";
import {
  allowNext,
  backNext,
  checkNext,
  decideNext,
  handoffNext,
  noteNext,
  proposalNext,
  reviewerNext,
  revisitNext,
  sessionNext,
  type Told,
  wholeSelf,
} from "../../packages/core/whatNext";
import { mergedFor } from "../../packages/core/wholeCheck";
import { workspace } from "../../packages/core/work";
import { AnswerForm, InBar, More, useInSheet } from "./AnswerForm";
import { type Told as BarLine, lineFor, useAnswerDesk } from "./Answers";
import { type Asked, AskFirst, askedWords, canAsk } from "./AskFirst";
import { NewMark, StopLine, useAsRead } from "./asRead";
import { AlsoShown, CheckShown, Lead } from "./CheckShown";
import { noteOf, useKept } from "./DiscussionForm";
import { KeyText } from "./KeyText";
import { Markdown } from "./Markdown";
import {
  AnswerFirst,
  AsksFirst,
  AsksOf,
  Needed,
  OpenAsks,
  toQuestion,
  useOwnerAsks,
} from "./OwnerAsks";
import { Pictures } from "./Pictures";
import { useOpenPulls } from "./Pulls";
import { firstClick } from "./press";
import {
  alone,
  bodyText,
  OwnText,
  once,
  onePress,
  PartOfLines,
  PlainText,
  PlanText,
  Reported,
  Section,
  saving,
  useConcerns,
  useDraft,
  useGive,
  useOpened,
  VerifyAnswer,
  WaitAnswer,
} from "./Requests";
import { Differences, tellFailed } from "./Requirements";
import { Named, Said } from "./Said";
import { SentBack } from "./SentBack";
import { Config } from "./Settings";
import { useStands } from "./useNow";
import { Checked } from "./Waiting";
import { NextStep, whatId } from "./WhatNext";

/**
 * What is open on the Inbox (B126, W22), one pane for each kind of thing that can wait: its title,
 * a sentence or two, and what the owner needs to answer it. The answer is in the bar below, and
 * the rest is in one fold. What an agent wrote is plain text, never Markdown, a link or a button.
 */

/** How much of an option's case shows before Show all. */
const caseShown = [220, 5] as const;

/** `own` is for the title of the issue itself, which its sheet has above already (B181). */
export function Title({ own = false, children }: { own?: boolean; children: ReactNode }) {
  if (!useInSheet())
    return (
      <h2 tabIndex={-1} aria-describedby={whatId}>
        {children}
      </h2>
    );
  return own ? null : (
    <h3 className="sheet-ask" tabIndex={-1}>
      {children}
    </h3>
  );
}
/** Something someone else named, in its own direction. */
export const Name = ({ text }: { text: string }) => (
  <bdi>
    <KeyText text={text} />
  </bdi>
);

export type AskProps = {
  asked: Asked | undefined;
  now: number;
  /** Opens a topic on its own page. */
  openDiscussion: (projectId: string, discussion: string, message?: string) => void;
};
/** What the owner asked the agent already, above everything else. */
function AskedLine({ asked, now, openDiscussion }: AskProps) {
  if (!asked) return null;
  return (
    <p className="ip-asked">
      {askedWords(asked, now)}.{" "}
      <button
        type="button"
        className="text-link"
        onClick={() => openDiscussion(asked.project, asked.discussion)}
      >
        Read it
      </button>
    </p>
  );
}
function useAsking(r: Request) {
  const [asking, ask] = useKept(`asking:${r.id}`, false);
  const opener = useRef<HTMLButtonElement>(null);
  const had = useRef(asking);
  // The field goes with its form, so the button that opened it takes the focus again.
  useEffect(() => {
    if (had.current && !asking) opener.current?.focus({ preventScroll: true });
    had.current = asking;
  }, [asking]);
  const button = canAsk(r) && (
    <button type="button" className="soft" ref={opener} onClick={onePress(() => ask(true))}>
      Ask something first
    </button>
  );
  return { asking: asking && canAsk(r), close: () => ask(false), button };
}

/** A question: the choices as cards, none of them chosen. */
export function DecideOpen({
  project,
  request: r,
  item,
  ...ask
}: { project: Project; request: Request; item: Item } & AskProps) {
  const id = useId();
  const [draft, update] = useDraft(project, alone(r));
  const { under, give, alert } = useGive(project, alone(r));
  const { asking, close, button } = useAsking(r);
  const d = r.raise.decide;
  if (!d) return null;
  const who = r.by.agent ?? "An agent";
  const choices = d.options.length > 0;
  // Their own words where there is nothing to pick, or where nothing of it fits (B149).
  const own = !choices || !!draft.other;
  const ready = own ? !!cleaned(draft.why ?? "") : draft.choice !== undefined;
  const form = `${id}-form`;
  const reason = (label: ReactNode) => (
    <label className="req-field">
      {label}
      <textarea
        form={form}
        data-answer={own || undefined}
        rows={2}
        maxLength={textLimits.note}
        value={draft.why ?? ""}
        onChange={(e) => update({ why: e.target.value })}
      />
    </label>
  );
  const answer = reason(
    <span>
      Your answer <Needed />
    </span>,
  );
  const key = itemKeys(project).get(item.id);
  return (
    <>
      <Title>
        <Name text={d.question} />
      </Title>
      {d.why && <Lead text={d.why} />}
      <AskedLine {...ask} />
      <Pictures project={project} request={r} />
      {choices && (
        <fieldset className="ip-options" disabled={under}>
          <legend className="sr-only">Your choice</legend>
          {d.options.map((o, i) => (
            <label key={o.title + String(i)} className="ip-option">
              <input
                type="radio"
                form={form}
                name={`${id}-choice`}
                data-answer={(!draft.other && i === (draft.choice ?? 0)) || undefined}
                checked={draft.choice === i}
                onChange={() => update({ choice: i, other: undefined })}
                aria-labelledby={`${id}-${i}`}
                aria-describedby={`${id}-${i}-pick ${id}-${i}-case`}
              />
              <span className="ip-option-head">
                <bdi id={`${id}-${i}`}>{optionTitle(d.options, i)}</bdi>
                {d.recommend === i && (
                  <em id={`${id}-${i}-pick`}>
                    <bdi>{who}</bdi> suggests this
                  </em>
                )}
              </span>
              <span className="ip-case" id={`${id}-${i}-case`}>
                {o.effort && (
                  <span className="ip-effort">
                    <span className="sr-only">Effort: </span>
                    <PlainText text={o.effort} max={[60, 2]} />
                  </span>
                )}
                {(["for", "against"] as const).map(
                  (side) =>
                    o[side] && (
                      <span key={side} className="ip-side">
                        <b>{side === "for" ? "For" : "Against"}</b>
                        <PlainText text={o[side]} max={caseShown} />
                      </span>
                    ),
                )}
              </span>
            </label>
          ))}
          <label className="ip-option">
            <input
              type="radio"
              form={form}
              name={`${id}-choice`}
              checked={!!draft.other}
              onChange={() => update({ choice: undefined, other: true })}
            />
            <span className="ip-option-head">Something else</span>
          </label>
        </fieldset>
      )}
      {choices &&
        !under &&
        (draft.other ? answer : draft.choice !== undefined && reason("Why (optional)"))}
      <More>
        <Section title="If you don't answer">
          <PlainText text={d.fallback} />
        </Section>
        <p>
          <Said text={`About ${key ? `${key}, ` : ""}${quoted(item.title)}`} />
        </p>
      </More>
      {under ? (
        <InBar>{saving}</InBar>
      ) : asking ? (
        <InBar>
          <AskFirst
            project={project}
            request={r}
            about={`${key ? `${key}: ` : ""}${d.question}`}
            close={close}
          />
        </InBar>
      ) : (
        <AnswerForm
          id={form}
          submit={() => {
            if (ready) give(answerAction(r, draft, crypto.randomUUID()));
          }}
        >
          {!choices && answer}
          {choices && (
            <p className="ip-choice" data-picked={ready || undefined}>
              {draft.other ? (
                ready ? (
                  "Your choice: your own answer"
                ) : (
                  "Write your answer first."
                )
              ) : draft.choice === undefined ? (
                "You haven't picked anything yet."
              ) : (
                <>
                  Your choice:{" "}
                  <b>
                    <bdi>{optionTitle(d.options, draft.choice)}</bdi>
                  </b>
                </>
              )}
            </p>
          )}
          <NextStep next={decideNext(r)} id={`${id}-next`} />
          <div className="actions">
            <button
              type="submit"
              className="primary"
              disabled={!ready}
              aria-describedby={`${id}-next`}
              onClick={once}
            >
              Answer
            </button>
            {button}
            <button
              type="button"
              className="soft"
              // It answers at once, so a single key only leads to it.
              data-refuse="focus"
              onClick={firstClick(() => give(dismissAction(r)))}
            >
              Dismiss
            </button>
          </div>
          {alert}
        </AnswerForm>
      )}
    </>
  );
}

/** A plan in full, with what is different since the owner answered the last one for this work. */
export function PlanOpen({
  project,
  request: r,
  item,
  ...ask
}: { project: Project; request: Request; item: Item } & AskProps) {
  const id = useId();
  const { review, ...lists } = useContext(Config);
  const answers = useAnswerDesk();
  const [draft, update] = useDraft(project, alone(r));
  const { under, give, alert } = useGive(project, alone(r));
  const refusing = draft.form === "no";
  const { field, opener } = useOpened(refusing);
  const { asking, close, button } = useAsking(r);
  const [marked, mark] = useKept("inbox:marks", true);
  const asked = useOwnerAsks(project, [r]);
  const buttons = useRef<HTMLDivElement>(null);
  const live = {
    plan: planPane(project, r, { review, now: ask.now, names: namesOf(lists) }),
    changes: planChanges(project, r),
  };
  // The plan itself never changes, but what is approved with it can (B141).
  const covers = [live.plan?.also, ...(live.changes?.around ?? [])];
  const asRead = useAsRead(live, JSON.stringify(covers));
  const { plan, changes } = asRead.value;
  if (!plan) return null;
  const show = marked && !!changes?.changes;
  const note = cleaned(draft.why ?? "");
  const said = !drawsNothing(note);
  const left = stillAsked(asked, draft);
  const reply = replyIn(asked, draft);
  const above = item.parent ? workspace(project).items.get(item.parent) : undefined;
  const to = (label: string, target: { item: string } | { requirement: string }) => (
    <button
      type="button"
      className="text-link"
      onClick={() => answers.open(project.id, { ...target, label: "Open" })}
    >
      <Said text={label} />
    </button>
  );
  return (
    <>
      <Title own>
        <Name text={item.title} />
      </Title>
      <Lead text={plan.brief} />
      {show && changes.brief !== undefined && (
        <p className="ip-was">
          <span className="sr-only">Before: </span>
          <del>{changes.brief}</del>
        </p>
      )}
      <AskedLine {...ask} />
      {!under && <AsksFirst project={project} asked={asked} draft={draft} update={update} />}
      <InBar>
        <StopLine
          stop={
            asRead.newer
              ? { text: "What you approve with this plan has changed.", show: asRead.show }
              : undefined
          }
        />
      </InBar>
      {(plan.also || !!changes?.around.length) && (
        <ul className="ip-lines" aria-label="What else you approve with this">
          {changes?.around.map((words) => (
            <li key={words} data-told>
              <Said text={words} />
            </li>
          ))}
          {plan.also && (
            <li id={`${id}-also`}>
              <Said text={plan.also} />
            </li>
          )}
        </ul>
      )}
      <section className="ip-plan" aria-labelledby={`${id}-plan`}>
        <div className="ip-plan-head">
          <h3 id={`${id}-plan`}>The plan</h3>
          {changes && (
            <span className="ip-dim">
              {changes.changes === 0
                ? changes.around.length
                  ? "The plan reads the same as last time"
                  : "Nothing changed since your last answer"
                : `${changes.changes} ${changes.changes === 1 ? "change" : "changes"} since your last answer`}
            </span>
          )}
          {!!changes?.changes && (
            <label>
              <input type="checkbox" checked={marked} onChange={(e) => mark(e.target.checked)} />
              Mark changes
            </label>
          )}
        </div>
        {show ? (
          <div className="ip-plan-text">
            {changes.lines.map(({ mark, text }, i) =>
              mark === "taken" ? (
                <p key={i} data-mark={mark}>
                  <span className="sr-only">Taken out: </span>
                  <del>{text || " "}</del>
                </p>
              ) : (
                <p key={i} data-mark={mark} data-blank={!text.trim() || undefined}>
                  {mark === "added" && <span className="sr-only">New: </span>}
                  <KeyText text={text || " "} />
                </p>
              ),
            )}
          </div>
        ) : (
          <div className="ip-plan-text">
            <PlanText text={plan.plan} />
          </div>
        )}
      </section>
      <Pictures project={project} request={r} />
      <More>
        {plan.before.map((one) => (
          <div key={one.said}>
            <p>
              <Said text={one.said} />
            </p>
            {one.note && <OwnText text={one.note} />}
          </div>
        ))}
        {plan.wrote && (
          <Section title={<Said text={plan.wrote.said} />}>
            {drawsNothing(item.description) ? (
              <p>{nameOf(project, item.id)} has only a title, no description.</p>
            ) : plan.wrote.own ? (
              <OwnText text={item.description} />
            ) : (
              <PlainText text={item.description} />
            )}
          </Section>
        )}
        {above && (
          <p>
            Part of {to(`${nameOf(project, above.id)} ${quoted(above.title)}`, { item: above.id })}
          </p>
        )}
        {servedBy(project, item).map((view) => (
          <p key={view.record.id}>
            Needed for{" "}
            {to(`${requirementKey(project, view)} ${quoted(view.record.title)}`, {
              requirement: view.record.id,
            })}
          </p>
        ))}
        {plan.under && (
          <p>
            <Said text={plan.under} />
          </p>
        )}
      </More>
      {under ? (
        <InBar>{saving}</InBar>
      ) : asking ? (
        <InBar>
          <AskFirst
            project={project}
            request={r}
            about={`Plan for ${nameOf(project, item.id)}: ${item.title}`}
            close={close}
          />
        </InBar>
      ) : (
        <AnswerForm
          submit={() => {
            if (refusing) {
              if (said) give(replied(noAction(r, note), reply));
            } else if (left) toQuestion(buttons.current);
            else give(replied(goAction(r), reply));
          }}
        >
          {refusing ? (
            <>
              <label className="req-field">
                <span>
                  What should be different? <Needed />
                </span>
                <textarea
                  ref={field}
                  rows={3}
                  required
                  maxLength={textLimits.note}
                  aria-describedby={draft.earlier && `${id}-earlier`}
                  value={draft.why ?? ""}
                  onChange={(e) => update({ why: e.target.value, earlier: undefined })}
                />
              </label>
              {draft.earlier && (
                <p className="hint" id={`${id}-earlier`}>
                  You wrote this about the last plan.
                </p>
              )}
              <NextStep next={{ text: plan.afterNo, names: [] }} id={`${id}-next`} />
              <div className="actions" key="no">
                <button
                  type="submit"
                  className="primary"
                  disabled={!said}
                  aria-describedby={`${id}-next`}
                  onClick={once}
                >
                  Send back
                </button>
                <button
                  type="button"
                  className="soft"
                  onClick={onePress(() => update({ form: undefined }))}
                >
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              {left ? (
                <AnswerFirst asked={asked} left={left} draft={draft} id={`${id}-next`} />
              ) : (
                <NextStep next={{ text: plan.next, names: [plan.who] }} id={`${id}-next`} />
              )}
              <div className="actions" key="answer" ref={buttons}>
                <button
                  type="submit"
                  className="primary"
                  data-answer={!left || undefined}
                  aria-disabled={!!left}
                  aria-describedby={`${id}-next ${id}-also`}
                  onClick={once}
                >
                  {planYes(plan.starts)}
                </button>
                <button
                  type="button"
                  className="soft"
                  data-refuse
                  ref={opener}
                  onClick={onePress(() => update({ form: "no" }))}
                >
                  {planNo}
                </button>
                {button}
              </div>
            </>
          )}
          {alert}
        </AnswerForm>
      )}
    </>
  );
}

/** Work to check, and a spot check of work that an agent closed. */
export function VerifyOpen({
  project,
  request: r,
  item,
  now,
}: {
  project: Project;
  request: Request;
  item: Item;
  now: number;
}) {
  const who = sentBy(project, r) ?? "An agent";
  const text = bodyText(project, r);
  const { concerns, news } = useConcerns(project, r);
  const { closed } = text;
  return (
    <>
      <Title own>
        <Name text={item.title} />
      </Title>
      <AsksOf project={project} request={r} />
      <CheckShown
        project={project}
        request={r}
        text={text}
        who={who}
        now={now}
        alerts={
          <>
            {concerns}
            <PartOfLines project={project} check={alone(r)} />
            {closed?.doneBy && (
              <p className="ip-dim">
                <Said text={helperLine(closed.doneBy, r.by.agent)} />
              </p>
            )}
            <AlsoShown
              project={project}
              rows={mergedFor(project, item.id, foundBugs(project, r))}
              on={item.id}
            />
          </>
        }
      />
      <More>
        <SentBack project={project} item={item} />
        {closed?.note && (
          <Section title={`${closed.by}'s note`}>
            <PlainText text={closed.note} />
          </Section>
        )}
        {closed && <Reported project={project} request={r} who={who} />}
      </More>
      {/* Only to look at, so nothing here stands out as if it had to be approved. */}
      <VerifyAnswer project={project} request={r} item={item} news={news} aside={!!closed} />
    </>
  );
}

/**
 * Work an agent reviews, or that waits for one that coordinates, which the owner can settle. With
 * `waits` it is theirs by now, and that says why, or that other work comes first (B138).
 */
export function AgentsOpen({
  row,
  why,
  waits,
  now,
  open,
  settle,
  ended = false,
}: {
  row: AgentReviewRow;
  why: LeftWhy | undefined;
  waits: WaitsOn | undefined;
  now: number;
  open: () => void;
  /** Settles it right here, where nobody asked the owner. Else the issue is where they do that. */
  settle?: Settles | undefined;
  /** Somebody has settled it since, so that it waits for nobody. */
  ended?: boolean;
}) {
  const { review } = useContext(Config);
  const there = useContext(Checked);
  const { project, item, request, reviewer, requester } = row;
  const standard = { review, now };
  const { coordinator } = levelOf(project, item, workspace(project).items, standard);
  // Where the owner chose who checks it, the line above the title and the one by the buttons say all,
  // and so does the sentence at the top of the page of an issue.
  const inSheet = useInSheet();
  const led = inSheet || waits || (!item.hold && coordinator !== undefined);
  const forAny = !!request && forCoordinator(request);
  // There one form answers it, whoever is to check it. So what they typed stays when that changes.
  const asked = waits?.kind !== "work" && (waits || forAny || inSheet) ? request : undefined;
  return (
    <>
      <Title own>
        <Name text={item.title} />
      </Title>
      {asked ? (
        <WaitOpen
          {...{ project, item, request: asked, now }}
          yours={!!waits || why === "yours"}
          says={
            led || ended || !forAny ? undefined : waitWords(project, item, standard, why, there)
          }
        />
      ) : (
        <>
          {request && (
            <CheckShown
              project={project}
              request={request}
              text={checkText(project, request)}
              who={requester ?? "the agent"}
              now={now}
              said
            />
          )}
          {settle ? (
            <ReviewOpen row={ownRow(row)} {...settle} />
          ) : (
            <InBar>
              <div className="req-form">
                <NextStep
                  next={
                    waits
                      ? wholeSelf(project, item.id, waits.kind === "work")
                      : reviewerNext(project, item.id, reviewer)
                  }
                />
                <div className="actions">
                  <button type="button" className="soft" data-answer onClick={open}>
                    Open <Said text={nameOf(project, item.id)} />
                  </button>
                </div>
              </div>
            </InBar>
          )}
        </>
      )}
    </>
  );
}
function WaitOpen({
  project,
  request: r,
  item,
  yours,
  says,
  now,
}: {
  project: Project;
  request: Request;
  item: Item;
  yours: boolean;
  /** Whom it waits for, and what the owner can do, where that isn't said elsewhere. */
  says: string | undefined;
  now: number;
}) {
  const { concerns, news } = useConcerns(project, r);
  const inSheet = useInSheet();
  return (
    <>
      {says && (
        <p className="ip-dim">
          <Said text={says} />
        </p>
      )}
      <AsksOf project={project} request={r} />
      <CheckShown
        project={project}
        request={r}
        text={checkText(project, r)}
        who={sentBy(project, r) ?? "the agent"}
        now={now}
        said
        alerts={
          <>
            {concerns}
            <PartOfLines project={project} check={alone(r)} />
            {item.hold && !inSheet && (
              <p className="ip-dim">
                {item.heldFor ? (
                  <Said text={heldLine(project, item) ?? ""} />
                ) : (
                  <>
                    {holdWords}: <bdi>{item.hold}</bdi>
                  </>
                )}
              </p>
            )}
            <AlsoShown
              project={project}
              rows={mergedFor(project, item.id, bugsLeft(project, r))}
              on={item.id}
            />
          </>
        }
      />
      <More>
        <SentBack project={project} item={item} />
      </More>
      <WaitAnswer {...{ project, item, news, yours }} request={r} />
    </>
  );
}

/** Whether the pane still shows, for what comes of an answer once the owner has gone on. */
export function useIsHere() {
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  return here;
}
/** A new requirement or a change to one, read whole: its wording, now and proposed, and why. */
export function ProposalOpen({
  row,
  now,
  sends,
  edit,
  done,
}: {
  row: ProposalRow;
  now: number;
  sends: Sends;
  /** To its form, in the project's Details. */
  edit: () => void;
  /** It was answered. Says what came of it, with the answer that it was. */
  done: (told: BarLine) => void;
}) {
  const id = useId();
  const { project } = row;
  const asRead = useAsRead(
    row.view,
    JSON.stringify([row.view.record.revision, row.view.proposal?.revision]),
  );
  const view = asRead.value;
  const { record, proposal } = view;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const answers = useAnswerDesk();
  const here = useIsHere();
  /** The proposal the owner ticked "only the wording" for. */
  const [same, setSame] = useState<number>();
  if (!proposal) return null;
  const key = requirementKey(project, view);
  const isNew = record.state === "proposed";
  const changes: Difference[] = isNew ? [] : proposedDifferences(project, view);
  const asks = !isNew && asksSame(view, withChange(view));
  const nothing = !isNew && !changes.length;
  const epic = record.capability
    ? workspace(project).items.get(record.capability)?.title
    : undefined;
  async function settle(outcome: "accept" | "drop" | "keep") {
    if (busy) return;
    setBusy(true);
    const more =
      outcome === "accept"
        ? {
            read: record.revision,
            ...(asks && same === proposal?.revision ? { same: true as const } : {}),
          }
        : {};
    const base = { type: "settle" as const, id: record.id, proposal: proposal?.revision ?? 1 };
    const sent = await sends.send(() => ({ action: { ...base, outcome, ...more } }));
    setBusy(false);
    if (!sent.ok) {
      if (here.current) return setError(sent.text);
      return tellFailed(answers, sent.project, view, sent, `${key}, ${record.title}`);
    }
    setError("");
    const say = (text: string) =>
      done({
        ...lineFor(sent.project, record.id),
        text,
        ...givenBy(sent.project, sent.requestId),
      });
    if (outcome === "drop") return say(`You dropped ${key}.`);
    if (outcome === "keep") return say(`You kept the old text of ${key}.`);
    say(acceptedWords(sent.project, record.id, isNew ? "accepted" : "changed"));
  }
  return (
    <>
      <Title>
        <Name text={record.title} />
      </Title>
      {asRead.again && <NewMark by={proposal.by} at={proposal.at} now={now} />}
      <Lead text={proposal.why} />
      {isNew ? (
        <section className="ip-wording" aria-labelledby={`${id}-wording`}>
          <h3 id={`${id}-wording`}>The wording</h3>
          {record.statement && <PlainText text={record.statement} />}
          {record.criteria.length > 0 && (
            <ol>
              {record.criteria.map((one) => (
                <li key={one.n} value={one.n}>
                  <KeyText text={one.text} />
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : nothing ? (
        <p>{key} already says this.</p>
      ) : (
        <div className="ip-wording">
          <Differences list={changes} sides={["Now", "Suggested"]} />
        </div>
      )}
      {asks && (
        <label className="ip-check">
          <input
            type="checkbox"
            checked={same === proposal.revision}
            onChange={(e) => setSame(e.target.checked ? proposal.revision : undefined)}
          />
          Only the wording changed, so my review still counts
        </label>
      )}
      <More>
        <p>
          {kindWords[record.for].name} requirement. {kindWords[record.for].means}
          {epic && (
            <>
              {" "}
              Epic: <bdi>{epic}</bdi>.
            </>
          )}
        </p>
      </More>
      <InBar>
        <StopLine
          stop={
            asRead.newer
              ? {
                  text: (
                    <Named
                      text={`${row.view.proposal?.by ?? "An agent"} sent a newer version.`}
                      name={row.view.proposal?.by}
                    />
                  ),
                  show: () => {
                    asRead.show();
                    setError("");
                  },
                }
              : undefined
          }
        />
        <div className="req-form">
          {error && <p role="alert">{error}</p>}
          <NextStep
            next={proposalNext(project, view, { same: same === proposal.revision, nothing })}
            id={`${id}-next`}
          />
          <div className="actions">
            {!nothing && (
              <>
                <button
                  type="button"
                  className="primary"
                  data-answer
                  aria-disabled={busy}
                  aria-describedby={`${id}-next`}
                  onClick={firstClick(() => void settle("accept"))}
                >
                  {needYes(isNew)}
                </button>
                <button type="button" className="soft" onClick={firstClick(edit)}>
                  Edit…
                </button>
              </>
            )}
            <button
              type="button"
              className={nothing ? "primary" : "soft"}
              data-answer={nothing || undefined}
              data-refuse="focus"
              aria-disabled={busy}
              aria-describedby={nothing ? `${id}-next` : undefined}
              onClick={firstClick(() => void settle(isNew ? "drop" : "keep"))}
            >
              {needNo(isNew)}
            </button>
          </div>
        </div>
      </InBar>
    </>
  );
}

/** Facts with their names, in two columns. */
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="ip-facts">
      {rows
        .filter(([, value]) => !!value)
        .map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>
              <bdi>{value}</bdi>
            </dd>
          </div>
        ))}
    </dl>
  );
}
/** A refusal in words, kept for as long as the window is open. */
function Refuse({
  id,
  label,
  button,
  required = false,
  next,
  busy,
  send,
  close,
}: {
  id: string;
  label: string;
  button: string;
  required?: boolean;
  /** What it does. */
  next: Told | undefined;
  busy: boolean;
  send: (comment: string) => void;
  close: () => void;
}) {
  const says = useId();
  const [comment, setComment] = useKept(noteOf(id), "");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  return (
    <form
      className="req-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy && (comment.trim() || !required)) send(comment.trim());
      }}
    >
      <label className="req-field">
        {label}
        <textarea
          ref={field}
          rows={2}
          maxLength={1000}
          required={required}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            close();
          }}
        />
      </label>
      {next && <NextStep next={next} id={says} />}
      <div className="actions">
        <button
          type="submit"
          className="danger"
          disabled={busy || (required && !comment.trim())}
          aria-describedby={next && says}
        >
          {button}
        </button>
        <button type="button" className="soft" onClick={onePress(close)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
/** Something an agent may only do once the owner allows it. The window of the desktop decides, and shows the same. */
export function ApproveOpen({
  request: r,
  now,
  busy,
  approve,
  deny,
}: {
  request: PendingRequest;
  now: number;
  busy: boolean;
  approve: () => void;
  deny: (comment: string) => void;
}) {
  const id = useId();
  const [denying, setDenying] = useKept(`denying:${r.id}`, false);
  const { opener } = useOpened(denying);
  const left = Math.max(0, Math.ceil((r.expires - now) / 60_000));
  return (
    <>
      <Title>
        <Name text={r.message} />
      </Title>
      <Facts
        rows={[
          [
            "Runs out",
            left < 1 ? "in less than a minute" : `in ${left} ${left === 1 ? "minute" : "minutes"}`,
          ],
        ]}
      />
      <section className="ip-wording" aria-labelledby={id}>
        <h3 id={id}>What it would do</h3>
        <pre className="ip-pre">{r.detail || "No details."}</pre>
      </section>
      <InBar>
        {denying ? (
          <Refuse
            id={r.id}
            label="Comment for the agent (optional)"
            button="Deny"
            next={allowNext(r.agent, true)}
            busy={busy}
            send={deny}
            close={() => setDenying(false)}
          />
        ) : (
          <div className="req-form">
            <NextStep next={allowNext(r.agent)} id={`${id}-next`} />
            <div className="actions">
              <button
                type="button"
                className="primary"
                data-answer
                disabled={busy || r.confirming}
                aria-describedby={`${id}-next`}
                onClick={firstClick(approve)}
              >
                Allow…
              </button>
              <button
                ref={opener}
                type="button"
                className="soft"
                data-refuse
                disabled={busy}
                onClick={onePress(() => setDenying(true))}
              >
                Deny…
              </button>
            </div>
          </div>
        )}
      </InBar>
    </>
  );
}

/** A session that says it waits. Hub can't answer in it, so this says where to. */
export function SessionOpen({ row, openSessions }: { row: SessionRow; openSessions: () => void }) {
  const { session: s } = row;
  return (
    <>
      <Title>
        <Name text={s.name} />
      </Title>
      {s.waitingText ? (
        <Lead text={s.waitingText} />
      ) : (
        <p>
          <bdi>{s.name}</bdi> is waiting for {wantsWords(s.waitingReason)}.
        </p>
      )}
      <Facts
        rows={[
          [
            "Waiting for",
            s.waitingText && s.waitingReason !== "other" && wantsWords(s.waitingReason),
          ],
          ["Folder", s.cwd],
          ["Branch", s.branch],
        ]}
      />
      <InBar>
        <div className="req-form">
          <NextStep next={sessionNext(row)} />
          <div className="actions">
            <button type="button" className="soft" data-answer onClick={openSessions}>
              See all sessions
            </button>
          </div>
        </div>
      </InBar>
    </>
  );
}

/** A note that someone left in the folder of notes. */
export function NoteOpen({
  note,
  busy,
  answer,
}: {
  note: DroppedNote;
  busy: boolean;
  answer: (accept: boolean) => void;
}) {
  const id = useId();
  return (
    <>
      <Title>
        <Name text={note.file} />
      </Title>
      {note.text ? <PlainText text={note.text} /> : <p>This note is empty.</p>}
      <More>
        <p>Whatever you choose, the file moves to the folder “done”.</p>
      </More>
      <InBar>
        <div className="req-form">
          <NextStep next={noteNext(note)} id={id} />
          <div className="actions">
            <button
              type="button"
              className="primary"
              data-answer
              disabled={busy}
              aria-describedby={id}
              onClick={firstClick(() => answer(true))}
            >
              {note.key ? `Add it to ${note.key}` : "Make it an issue"}
            </button>
            <button
              type="button"
              className="soft"
              data-refuse="focus"
              disabled={busy}
              onClick={firstClick(() => answer(false))}
            >
              Dismiss
            </button>
          </div>
        </div>
      </InBar>
    </>
  );
}

/** What approves work that has no request for the owner, or sends it back. */
export type Settles = { busy: boolean; close: () => void; back: (why: string) => void };
/** Work in review that an agent is to check, as what the owner checks in its place (B181). */
export const ownRow = ({
  id,
  project,
  item,
  requester = null,
  since = null,
}: Pick<OwnerRow, "id" | "project"> &
  Partial<Pick<AgentReviewRow, "requester" | "since">> & { item: Item }): OwnerRow => ({
  ...{ kind: "review", id, project, item, title: item.title, requester, since, line: "" },
});
/** Work in review that no check was asked for: moved there by hand, or from before there were any. */
export function ReviewOpen({ row, busy, close, back }: { row: OwnerRow } & Settles) {
  const id = useId();
  // It has no request to go by, so what an agent wrote or changed since says that there is more.
  // What the owner did to it here themselves they have seen.
  const asRead = useAsRead(row, `at ${agentWrote(row.project, row.item?.id) ?? 0}`);
  const r = asRead.value;
  const { item } = r;
  const changed = changedBy(row.project, row.item?.id, r.project.revision);
  const pulls = useOpenPulls(r.project, item ? [item.id] : []);
  const stands = useStands(r.project);
  const asked = useOwnerAsks(row.project, [], item ? [item.id] : []);
  const left = stillAsked(asked, {});
  const [refusing, setRefusing] = useKept(`denying:${r.id}`, false);
  const { opener } = useOpened(refusing);
  // Nobody approves what is on hold, and Hub would refuse it.
  const held = !!row.item?.hold;
  return (
    <>
      <Title own>
        <Name text={r.title} />
      </Title>
      {r.line && !r.waits && <Lead text={r.line} />}
      <OpenAsks project={row.project} asked={asked} />
      <InBar>
        <StopLine
          stop={
            asRead.newer
              ? { text: <Named text={changed.text} name={changed.by} />, show: asRead.show }
              : undefined
          }
        />
        {refusing ? (
          <Refuse
            id={r.id}
            label="What has to change"
            button="Send back"
            required
            next={item && backNext(r.project, item, false, stands)}
            busy={busy}
            send={back}
            close={() => setRefusing(false)}
          />
        ) : (
          <div className="req-form">
            {held ? undefined : left ? (
              <AnswerFirst asked={asked} left={left} id={id} />
            ) : (
              item && <NextStep next={checkNext(r.project, item.id, [], pulls, stands)} id={id} />
            )}
            <div className="actions">
              {!held && (
                <button
                  type="button"
                  className="primary"
                  data-answer={!left || undefined}
                  disabled={busy}
                  aria-disabled={!!left}
                  aria-describedby={item && id}
                  onClick={firstClick((e) => (left ? toQuestion(e.currentTarget) : close()))}
                >
                  {approveWords()}
                </button>
              )}
              <button
                ref={opener}
                type="button"
                className="soft"
                data-refuse
                disabled={busy}
                onClick={onePress(() => setRefusing(true))}
              >
                {fixWords}
              </button>
            </div>
          </div>
        )}
      </InBar>
    </>
  );
}
/** Work an agent let go of. Hub asks nothing about it, so there is only the way to it. */
export function HandoffOpen({ row: r, open }: { row: OwnerRow; open: () => void }) {
  const inSheet = useInSheet();
  return (
    <>
      <Title own>
        <Name text={r.title} />
      </Title>
      {r.line && <Lead text={r.line} />}
      <InBar>
        <div className="req-form">
          {r.item && <NextStep next={handoffNext(r.project, r.item.id)} />}
          {!inSheet && (
            <div className="actions">
              <button type="button" className="primary" data-answer onClick={open}>
                Open {r.key ?? "it"}
              </button>
            </div>
          )}
        </div>
      </InBar>
    </>
  );
}
/** A project whose date to look at it again has come. */
export function RevisitOpen({
  project: p,
  busy,
  snooze,
  open,
}: {
  project: Project;
  busy: boolean;
  snooze: () => void;
  open: () => void;
}) {
  const prefs = useContext(Config);
  return (
    <>
      <Title>
        Look at <bdi>{p.title}</bdi> again
      </Title>
      <Facts
        rows={[
          ["Status", display(prefs.statuses, p.status)],
          ["Next action", p.nextAction && <Markdown inline text={p.nextAction} />],
          ["Resume when", p.resumeConditions],
        ]}
      />
      <InBar>
        <div className="req-form">
          <NextStep next={revisitNext(p)} />
          <div className="actions">
            <button type="button" className="primary" data-answer onClick={open}>
              Open the project
            </button>
            <button
              type="button"
              className="soft"
              data-refuse="focus"
              disabled={busy}
              onClick={firstClick(snooze)}
            >
              Ask me again in 7 days
            </button>
          </div>
        </div>
      </InBar>
    </>
  );
}
