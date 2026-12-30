import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import { requestLimits, textLimits } from "../../packages/contracts/requests";
import type { Item } from "../../packages/contracts/work";
import { besideAdvice } from "../../packages/core/advice";
import {
  addMoreWords,
  approveWords,
  fixWords,
  withMoreWords,
} from "../../packages/core/answerNames";
import {
  acceptAction,
  answerAbout,
  bugTitle,
  cleaned,
  type Draft,
  failAction,
  followUpLines,
  nextLabel,
  passAction,
  returnAction,
  showsIn,
  titleMax,
  wentWords,
} from "../../packages/core/answers";
import {
  bugsLeft,
  type Check,
  type CheckText,
  checksOf,
  checkText,
  concernSentence,
  concernsIn,
  cutText,
  type FoundBugs,
  foundBugs,
  reportedSince,
  sentBy,
  settledWords,
  wholeText,
} from "../../packages/core/checks";
import { handedWords } from "../../packages/core/coordinatorPage";
import { keptWords } from "../../packages/core/drafts";
import { itemKeys } from "../../packages/core/keys";
import { stoppedBy } from "../../packages/core/newer";
import { replied, replyIn, stillAsked } from "../../packages/core/ownerAsks";
import { plainWords } from "../../packages/core/plainWords";
import { isPlan } from "../../packages/core/plans";
import {
  doneByWords,
  forCoordinator,
  heldQuestion,
  isSpot,
  openOn,
  quoted,
  type Request,
  requests,
} from "../../packages/core/requests";
import { requirementKey } from "../../packages/core/requirements";
import { isQuestion } from "../../packages/core/talkHere";
import { type AlsoRow, alsoOpen } from "../../packages/core/triagePage";
import { backNext, checkNext, spotNext } from "../../packages/core/whatNext";
import {
  type Criterion,
  endedCheck,
  partsOf,
  reportedIn,
  shares,
} from "../../packages/core/wholeCheck";
import { workspace } from "../../packages/core/work";
import { Against, useAgainst } from "./Against";
import { AnswerForm, InBar, More, useInSheet, useSlots } from "./AnswerForm";
import { aboutOf, useAnswerDesk } from "./Answers";
import { NewLine, openedAsNew, StopLine } from "./asRead";
import { copyText } from "./copy";
import { KeyText } from "./KeyText";
import { AnswerFirst, AsksOf, Needed, toQuestion, useOwnerAsks } from "./OwnerAsks";
import { BugPictures, FoldedPictures } from "./Pictures";
import { useOpenPulls } from "./Pulls";
import { Named, Parts, Said } from "./Said";
import { SuggestTitle } from "./SuggestTitle";
import { age, ago } from "./time";
import { useStands } from "./useNow";
import { NextStep } from "./WhatNext";
import { WhereToGet } from "./WhereToGet";

/**
 * The owner's request pages (ADR 0044, B60): a question to answer, delivered
 * work to check, an agent's review to look in on, and a request that ended.
 * Everything an agent wrote is plain text in a marked block or in quotation
 * marks, never Markdown, a link or a button, so it can't pass for Hub's own
 * words. What the owner needs to decide stands out; the rest is folded.
 */

/** How much of an agent's text shows before Show all: characters and lines. */
const shown = [600, 12] as const;

/** An agent's text as it was written: no Markdown, links or images. */
export function PlainText({
  text: written,
  max = shown,
  own = false,
}: {
  text: string;
  max?: readonly [chars: number, lines: number];
  /** The owner wrote it, or it is a wording they approve, so it stays the way it was typed. */
  own?: boolean;
}) {
  const [all, setAll] = useState(false);
  const text = useMemo(() => (own ? written : plainWords(written)), [own, written]);
  const cut = cutText(text, ...max);
  return (
    <span className="req-said">
      <span className="req-text">
        <KeyText text={all ? text : (cut ?? text)} />
      </span>
      {cut !== undefined && (
        <button
          type="button"
          className="text-link"
          aria-expanded={all}
          onClick={(e) => {
            // Inside an option's label, showing more must not choose it.
            e.preventDefault();
            setAll(!all);
          }}
        >
          {all ? "Show less" : "Show all"}
        </button>
      )}
    </span>
  );
}

/** The owner's own words, without the mark an agent's text has. */
export function OwnText({ text }: { text: string }) {
  return (
    <div className="req-own">
      <PlainText own text={text} />
    </div>
  );
}
/** A plan in full. Nothing of it is behind a button, since a go-ahead is for all of it (B63). */
export function PlanText({ text }: { text: string }) {
  return (
    <span className="req-said">
      <span className="req-text">
        <KeyText text={wholeText(plainWords(text))} />
      </span>
    </span>
  );
}

/** Text to select or to copy with a button. It is never a link. */
export function CopyText({ text, label }: { text: string; label: string }) {
  const [said, say] = useState("");
  return (
    <div className="req-copy">
      <code>{text}</code>
      <button
        type="button"
        className="soft"
        aria-label={`Copy ${label}`}
        onClick={() => say(copyText(text) ? "Copied" : "Couldn't copy. Select the text instead.")}
      >
        Copy
      </button>
      <small role="status">{said}</small>
    </div>
  );
}

/** What the owner wrote for something that has ended, to read and copy until they discard it. */
export function OwnNote({
  title = "Your note",
  text,
  drop,
}: {
  title?: string;
  text: string;
  drop: () => void;
}) {
  if (!text.trim()) return null;
  return (
    <Section title={title}>
      <CopyText text={text} label={title === "Your note" ? "your note" : "what you wrote"} />
      <button type="button" className="text-link" onClick={drop}>
        Discard
      </button>
    </Section>
  );
}

/** One request asked by itself: a question, or a piece of work on its own. */
export const alone = (r: Request): Check => ({ requests: [r], requirements: [], closes: [] });
/**
 * The draft for a question or a check: this pane's copy, kept by the window as it changes. The
 * last function takes up what there is for another check, for a pane that goes on with that.
 * With `kept` it reads what the window kept again, and not this copy, which can be only a part.
 */
export function useDraft(p: Project, check: Check) {
  const answers = useAnswerDesk();
  const [draft, set] = useState<Draft>(() => answers.draft(p, check));
  // What comes late, such as a title that was asked for, adds to what is typed by then.
  const newest = useRef(draft);
  newest.current = draft;
  const about = aboutOf(check).request;
  const { follow } = answers;
  // The Inbox and the issue's panel can both have it open. They show the same text.
  useEffect(() => follow(about, set), [follow, about]);
  return [
    draft,
    (patch: Partial<Draft>) => {
      const next = { ...newest.current, ...patch };
      newest.current = next;
      set(next);
      answers.keep(about, next, set);
    },
    (next: Check, kept = false) => {
      const now = kept ? undefined : { request: about, draft };
      const taken = answers.draft(p, next, now);
      set(taken);
      return taken;
    },
  ] as const;
}
/** Send an answer, or say why it can't go. */
export function useGive(p: Project, check: Check) {
  const answers = useAnswerDesk();
  const [error, setError] = useState("");
  /** The answer that has to be saved before this one, by its ID. */
  const [behind, setBehind] = useState<string>();
  const about = aboutOf(check);
  const state = answers.of(about.request)?.state;
  const asked = check.requests.map((r) => r.id);
  // A piece passed by itself is no answer to the whole it is part of.
  const answered = !asked.length
    ? state === "saved"
    : check.requirements.length
      ? answers.wholeHere(asked)
      : asked.some((id) => answers.savedHere(id));
  const first = answers.list.find(
    (e) => e.id === behind && (e.state === "waiting" || e.state === "sending"),
  );
  const said = first
    ? `Your answer on ${answerAbout(first, p).key ?? "part of this"} is still being saved, so try again in a moment.`
    : error;
  return {
    under: state === "waiting" || state === "sending" || answered,
    /** True once it waits to be sent. */
    give(action: Parameters<typeof answers.give>[2]) {
      const said = answers.give(p, about, action);
      setError(
        said === "invalid" ? "This answer is too long to save. Shorten it and try again." : "",
      );
      setBehind(said === "busy" ? answers.before(about)?.id : undefined);
      return said === "posted";
    },
    alert: said ? (
      <p role="alert">
        <Said text={said} />
      </p>
    ) : null,
  };
}
/** Keeps the second click of a double-click from answering what the first one opened. */
export const once = (e: MouseEvent) => {
  if (e.detail > 1) e.preventDefault();
};
/**
 * A form opens and closes under the pointer, so the second click of a double-click does neither.
 * Its press lands on whatever the first one brought there, in the form or below it, and would
 * take the focus from the field that opened. So it moves the focus only within that field. On a
 * label it is the click that would, not the press.
 */
export const onePress = (act: () => void) => (e: MouseEvent) => {
  if (e.detail > 1) return;
  const second = (next: globalThis.MouseEvent) => {
    if (next.detail > 1 && next.target !== document.activeElement) next.preventDefault();
  };
  for (const type of ["mousedown", "click"] as const)
    addEventListener(type, second, { capture: true, once: true });
  act();
};
export const saving = <p className="req-saving">Saving your answer…</p>;
/** The two places that can show one request, and which of them had the focus last. */
const places = ".inbox-detail, .issue-panel";
let lastIn: Element | null = null;
// Unit tests load this file without a page.
globalThis.addEventListener?.("focusin", ({ target }) => {
  lastIn = target instanceof Element ? target.closest(places) : null;
});
/**
 * Whether the owner is in the other place. What they pressed there may be gone by now, since the
 * form took its place, so what has the focus doesn't say it.
 */
function typesBeside(to: HTMLElement | null) {
  const mine = to?.closest(places);
  return !!mine && !!lastIn?.isConnected && mine !== lastIn;
}
/** Focus follows a form: its first field as it opens, and the button that opened it on Cancel. */
export function useOpened(open: boolean) {
  const field = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const before = useRef(open);
  useEffect(() => {
    const to = (open ? field : opener).current;
    if (open !== before.current && !typesBeside(to)) to?.focus();
    before.current = open;
  }, [open]);
  return { field, opener };
}

type Asked = { project: Project; request: Request; item: Item };
export function Open({ label, open }: { label: ReactNode; open: () => void }) {
  return (
    <button type="button" className="text-link req-open" onClick={open}>
      Open {label}
    </button>
  );
}
export function Section({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="req-section">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/**
 * What else some work is to settle, since it was merged into it (B64): each with its text and
 * the pictures the owner added. It stands open, but for what agents reported when there is much
 * of it. Whoever reads or checks the work wouldn't know otherwise.
 */
export function Also({ project, rows }: { project: Project; rows: AlsoRow[] }) {
  const one = ({ item, words, names, mine }: AlsoRow) => (
    <section className="req-section req-also" key={item.id} data-also={item.id}>
      <h3>
        <Named text={words} name={names} />
      </h3>
      {item.description &&
        (mine ? <OwnText text={item.description} /> : <PlainText text={item.description} />)}
      <BugPictures project={project} item={item.id} />
    </section>
  );
  const open = alsoOpen(rows);
  const more = rows.slice(open);
  return (
    <>
      {rows.slice(0, open).map(one)}
      {more.length > 0 && (
        <details className="req-more">
          <summary>{more.length} more that agents reported</summary>
          {more.map(one)}
        </details>
      )}
    </>
  );
}

/** What agents say of a criterion. Their word is told as theirs, and never looks like a result. */
export function Reports({ criterion, keyed }: { criterion: Criterion; keyed: boolean }) {
  const { reports, untested } = criterion;
  if (!reports.length && !untested) return null;
  return (
    <div className="whole-reports">
      {untested && (
        <small data-said="untested">
          <bdi>{untested}</bdi>
        </small>
      )}
      {reports.map((one) => (
        <div key={`${one.key}:${one.who}`}>
          <small data-said={one.said}>
            <bdi>{one.who}</bdi>
            {one.text.slice(one.who.length)}
            {keyed && (
              <>
                {" ("}
                <Said text={one.key} />)
              </>
            )}
          </small>
          {one.evidence && <PlainText text={one.evidence} max={[220, 4]} />}
        </div>
      ))}
    </div>
  );
}

/** What the worker says of each criterion its work is for, in a spot check. In a whole one they are the check itself. */
export function Reported({
  project,
  request: r,
  who,
}: {
  project: Project;
  request: Request;
  who: string;
}) {
  return reportedIn(project, r).map(({ view, criteria }) => (
    <Section key={view.record.id} title={`What ${who} says about ${requirementKey(project, view)}`}>
      <ol className="whole-criteria">
        {criteria.map((one) => (
          <li key={one.n} value={one.n}>
            <div className="whole-criterion">
              <p>{one.text}</p>
              <Reports criterion={one} keyed={false} />
            </div>
          </li>
        ))}
      </ol>
    </Section>
  ));
}

/**
 * What a check says: what changed, how to try it and what to expect. Then what
 * Hub can show of the work itself, always in this order: its `pictures` (B61),
 * then its pull requests (`pulls`, B67). Then the rest, folded.
 */
export function CheckBody({
  project,
  request,
  text,
  who,
  pictures,
  pulls,
}: {
  project: Project;
  request: Request;
  text: CheckText;
  who: string;
  pictures?: ReactNode;
  pulls?: ReactNode;
}) {
  const more = (
    [
      ["Evidence", text.evidence],
      ["What was tested", text.checks],
      ["Remaining work", text.remaining],
      ["Version", text.candidate],
    ] as const
  ).filter(([, said]) => said);
  const note = text.reviewed?.note;
  const bare = !text.changed && !text.test && !text.expected && !text.build;
  return (
    <>
      {bare && <p className="req-meta">There's no note on what changed or how to test it.</p>}
      {text.changed && (
        <Section title="What changed">
          <PlainText text={text.changed} />
        </Section>
      )}
      {text.test && (
        <Section title="How to test">
          <PlainText text={text.test} />
        </Section>
      )}
      {text.expected && (
        <Section title="Expected result">
          <PlainText text={text.expected} />
        </Section>
      )}
      {text.build && (
        <Section title="Where to get it">
          <WhereToGet project={project} request={request} text={text.build} />
        </Section>
      )}
      {pictures}
      {pulls}
      {(more.length > 0 || note) && (
        <details className="req-more">
          <summary>More from {more.length ? who : text.reviewed?.by}</summary>
          {more.map(([title, said]) => (
            <Section key={title} title={title}>
              <PlainText text={said ?? ""} />
            </Section>
          ))}
          {note && (
            <Section
              title={`${text.reviewed?.by === "you" ? "Your" : `${text.reviewed?.by}'s`} note`}
            >
              <PlainText text={note} />
            </Section>
          )}
        </details>
      )}
    </>
  );
}

const wholeLabel = "Review all";
/**
 * The check of whole requirements that has this work in it, once one is ready (B62). Work with
 * a spot check is Done, so the whole only counts it (B63).
 */
const wholeWith = (p: Project, check: Check) => {
  const done = check.requests.filter(isSpot).map((r) => r.on);
  const counts = (one: Check) =>
    one.requirements.some((view) => view.work.some((id) => done.includes(id)));
  return checksOf(p).find(
    (one) => one.requirements.length > 0 && (shares(one, check) || counts(one)),
  );
};
/**
 * What the work of a check is part of and the check doesn't ask about (B62), each
 * with a way there: to the whole of it once all its pieces are ready. That can
 * happen while the owner is on one, and then only this line changes. With `main`
 * the way to the whole is the main button, once under all of them.
 */
export function PartOfLines({
  project,
  check,
  main = false,
}: {
  project: Project;
  check: Check;
  main?: boolean;
}) {
  const answers = useAnswerDesk();
  const slots = useSlots();
  const whole = wholeWith(project, check);
  const [first] = whole?.requests ?? [];
  const canWhole = (id: string) =>
    !!first && !!whole?.requirements.some((view) => view.record.id === id);
  const line = ({ id, key, title, text }: ReturnType<typeof partsOf>[number]) => {
    const ready = first && canWhole(id);
    const label = ready ? wholeLabel : `Open ${key}`;
    return (
      <p className="req-part-of" key={id} title={title}>
        {text}.{" "}
        {!(ready && main) && (
          <button
            type="button"
            className="text-link"
            data-nav={`part-of:${id}`}
            onClick={() =>
              answers.open(project.id, {
                label,
                ...(ready ? { request: first.id } : { requirement: id }),
              })
            }
          >
            {label}
          </button>
        )}
      </p>
    );
  };
  const lines = partsOf(project, check);
  return (
    <>
      {/* On the Inbox it is only worth a line once there is something to do about it. */}
      {slots ? (
        <>
          {lines.filter(({ id }) => canWhole(id)).map(line)}
          <More>{lines.filter(({ id }) => !canWhole(id)).map(line)}</More>
        </>
      ) : (
        lines.map(line)
      )}
      {main && first && (
        <div className="actions">
          <button
            type="button"
            className="primary"
            data-nav={`whole:${first.id}`}
            onClick={() => answers.open(project.id, { label: wholeLabel, request: first.id })}
          >
            {wholeLabel}
          </button>
        </div>
      )}
    </>
  );
}

type News = { said: string | undefined; look: () => void };
/** What agents have reported since, beside the answer it stops: the work can't be approved. */
function NewsLine({ news, id }: { news: News | undefined; id: string }) {
  return (
    <>
      <p className="sr-only" role="status">
        {news && "An agent just reported a problem with this. Read about it before you approve."}
      </p>
      {news && (
        <div className="req-news">
          <p id={id}>{news.said}</p>
          <div className="actions">
            <button type="button" className="soft" onClick={news.look}>
              Show what changed
            </button>
          </div>
        </div>
      )}
    </>
  );
}
/**
 * What agents report about a check while the owner has it open (B60). What they read stays as it
 * is: a new problem is said beside the answer and stops a Pass until they ask to see it, as on a
 * check of whole requirements. One that came first when an answer wasn't saved is marked as well.
 */
export function useConcerns(project: Project, r: Request) {
  const answers = useAnswerDesk();
  const live = { said: concernSentence(project, r), all: concernsIn(project, [r]) };
  const [read, setRead] = useState(live);
  const [before, setBefore] = useState<readonly string[] | undefined>(() => {
    const had = answers.of(r.id);
    return had?.state === "refused" ? had.concerns : undefined;
  });
  const fresh = reportedSince(project, r, read.all).length > 0;
  const shown = fresh ? read : live;
  const title = useRef<HTMLHeadingElement>(null);
  const [to, goTo] = useState(false);
  useEffect(() => {
    if (!to) return;
    title.current?.focus();
    goTo(false);
  }, [to]);
  const look = () => {
    setBefore(read.all);
    setRead(live);
    goTo(true);
  };
  const changed = !!before && shown.all.some((one) => !before.includes(one));
  return {
    concerns: shown.said && (
      <>
        {changed && (
          <section className="whole-changed" aria-label="What changed since you read this">
            <h3 tabIndex={-1} ref={title}>
              What changed since you read this
            </h3>
            <p>{shown.said}</p>
          </section>
        )}
        {!changed && <p className="req-concerns">{shown.said}</p>}
      </>
    ),
    news: fresh ? { said: live.said, look } : undefined,
  };
}

/** The text of a check, without what `Handed` says of it already. */
export function bodyText(p: Project, r: Request): CheckText {
  const text = checkText(p, r);
  if (!handedWords(p, r)) return text;
  const { reviewed: _said, ...rest } = text;
  return rest;
}
/** That a coordinator had this check before it came to the owner, and why it left it to them (B63). */
export function Handed({ project, request: r }: { project: Project; request: Request }) {
  const words = handedWords(project, r);
  const by = r.by.agent ?? "";
  if (!words) return null;
  return (
    <>
      <p className="req-spot">
        <bdi>{by}</bdi>
        {words.slice(by.length)}
      </p>
      {besideAdvice(r.note) && (
        <Section title={`${by}'s note`}>
          <PlainText text={besideAdvice(r.note) ?? ""} />
        </Section>
      )}
    </>
  );
}

/** The follow-ups as typed, a title a line, and why they can't be saved so. */
export function followUpsIn(draft: Draft) {
  const titles = followUpLines(draft.followUps ?? "");
  // A title Hub can't store whole is said, not cut: the end of it would be lost without a word.
  const long = titles.find((t) => t.length > titleMax);
  const unfit =
    titles.length > requestLimits.followUps
      ? `You can add up to ${requestLimits.followUps} at a time, and you have ${titles.length}.`
      : long
        ? `A title can have up to ${titleMax} characters. ${quoted(long, 40)} has ${long.length}.`
        : undefined;
  return { titles, unfit };
}
type DraftProps = { draft: Draft; update: (patch: Partial<Draft>) => void };
export function FollowUps({
  draft,
  update,
  field,
}: DraftProps & { field?: RefObject<HTMLTextAreaElement | null> }) {
  const id = useId();
  return (
    <>
      <label className="req-field">
        Follow-ups, one per line
        <textarea
          ref={field}
          data-place="ups"
          aria-describedby={id}
          value={draft.followUps ?? ""}
          onChange={(e) => update({ followUps: e.target.value })}
        />
      </label>
      <p className="hint" id={id} aria-live="polite">
        <Said text={followUpsIn(draft).unfit ?? "Each line becomes a new issue."} />
      </p>
    </>
  );
}
/** Enter in a form sends it, and on a box that would be an answer. Space ticks the box. */
export function onlySpace(e: KeyboardEvent) {
  if (e.key === "Enter") e.preventDefault();
}
/** The bugs earlier checks found: what is fixed, what a Pass closes too, and what stays open. */
export function Bugs({
  project,
  bugs,
  draft,
  update,
  failing,
}: DraftProps & {
  project: Project;
  bugs: FoundBugs & { needed?: Item[] };
  failing: boolean;
}) {
  const keys = itemKeys(project);
  const left = new Set(draft.leave);
  const { needed = [] } = bugs;
  const line = (b: Item, what: string) => (
    <p key={b.id}>
      <span className="key">{keys.get(b.id)}</span> <bdi>{b.title}</bdi>: {what}
    </p>
  );
  if (!bugs.fixed.length && (failing || !(needed.length + bugs.open.length + bugs.stays.length)))
    return null;
  return (
    <fieldset className="req-bugs">
      <legend>Bugs from your last review</legend>
      {bugs.fixed.map((b) => line(b, "fixed"))}
      {!failing && (
        <>
          {needed.map((b) => line(b, "closes when you approve"))}
          {bugs.open.map((b) => (
            <label key={b.id}>
              <input
                type="checkbox"
                checked={!left.has(b.id)}
                onKeyDown={onlySpace}
                onChange={(e) =>
                  update({
                    leave: e.target.checked
                      ? [...left].filter((one) => one !== b.id)
                      : [...left, b.id],
                  })
                }
              />
              <span>
                Close {keys.get(b.id)} too: <bdi>{b.title}</bdi>
              </span>
            </label>
          ))}
          {bugs.stays.map(({ item: b, why }) => line(b, why))}
          {bugs.more > 0 && (
            <p>
              {bugs.more} more {bugs.more === 1 ? "stays" : "stay"} open.
              {bugs.open.length > 0 && ` You can close up to ${requestLimits.closes} at once.`}
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}

/** Approve, also with follow-ups, or Send back, with the bugs earlier checks found. */
export function VerifyAnswer({
  project,
  request: r,
  item,
  news,
  aside = false,
}: Asked & {
  /** What an agent reported since they read it, which they have to see before a Pass. */
  news: News | undefined;
  /** Another button is the main one here, or there is only something to look at, so Approve is an ordinary one. */
  aside?: boolean;
}) {
  const id = useId();
  const [draft, update] = useDraft(project, alone(r));
  const { under, give, alert } = useGive(project, alone(r));
  const asked = useOwnerAsks(project, [r]);
  const left = item.hold ? undefined : stillAsked(asked, draft);
  const reply = replyIn(asked, draft);
  const form = useRef<HTMLDivElement>(null);
  // The sentence at the top says that it's on hold, so a button to approve it would only be in the way.
  const inSheet = useInSheet();
  const held = inSheet && !!item.hold;
  // A browser takes the focus from a disabled button, and an agent's write must not. So the press does nothing.
  const stopped = news ? id : left && `${id}-asked`;
  const wait = { "aria-disabled": !!stopped, "aria-describedby": stopped };
  const failing = draft.form === "fail";
  const adding = draft.form === "followUps";
  const wrong = useOpened(failing);
  const ups = useOpened(adding);
  const keys = itemKeys(project);
  const key = keys.get(item.id) ?? "this issue";
  const bugs = foundBugs(project, r);
  const leaves = new Set(draft.leave);
  const { titles, unfit } = followUpsIn(draft);
  const bug = cleaned(draft.bug ?? "") || bugTitle(draft.wrong ?? "");
  // A look at closed work approves nothing, so it asks nothing more.
  const against = useAgainst(project, isSpot(r) ? [] : [item.id]);
  const closes = bugs.open.filter((b) => !leaves.has(b.id));
  const pulls = useOpenPulls(project, [item.id]);
  const stands = useStands(project);
  const returned = useMemo(
    () => failing && backNext(project, item, true, stands),
    [failing, project, item, stands],
  );
  const next = isSpot(r)
    ? spotNext(project, item.id, closes)
    : checkNext(project, item.id, closes, pulls, stands);
  // On hold, or with news to read first, they can't approve it, so what that would do waits too.
  const says = !item.hold && !stopped && `${id}-next`;
  const cancel = (
    <button type="button" onClick={onePress(() => update({ form: undefined }))}>
      Cancel
    </button>
  );
  if (under) return <InBar>{saving}</InBar>;
  const pass = (followUps: string[]) =>
    give(
      replied(
        passAction(
          r,
          followUps.map((title) => ({ id: crypto.randomUUID(), title })),
          closes.map((b) => b.id),
        ),
        reply,
      ),
    );
  return (
    <AnswerForm
      above={<Bugs project={project} bugs={bugs} draft={draft} update={update} failing={failing} />}
      submit={() => {
        if (failing) {
          const note = cleaned(draft.wrong ?? "");
          const bugged = { id: crypto.randomUUID(), title: bugTitle(bug) };
          if (note) give(replied(failAction(r, note, bugged), reply));
        } else if (left && !news) toQuestion(form.current);
        else if (!item.hold && !news && !(adding && unfit))
          against.first(() => pass(adding ? titles : []));
      }}
    >
      {against.asking}
      {item.hold && !inSheet && (
        <p className="req-stopped">
          {item.heldFor
            ? `You need to answer a question about ${key} before you can approve it.`
            : `${key} is on hold, so you can't approve it. Take it off hold first.`}
        </p>
      )}
      <NewsLine news={news} id={id} />
      {left && !news && !failing && (
        <AnswerFirst asked={asked} left={left} draft={draft} id={`${id}-asked`} />
      )}
      {failing ? (
        <>
          <label className="req-field">
            <span>
              What went wrong <Needed />
            </span>
            <textarea
              ref={wrong.field}
              required
              maxLength={textLimits.note}
              value={draft.wrong ?? ""}
              onChange={(e) => update({ wrong: e.target.value })}
            />
          </label>
          <label className="req-field">
            Title of the bug
            <input
              maxLength={160}
              value={draft.bug ?? bugTitle(draft.wrong ?? "")}
              onChange={(e) => update({ bug: e.target.value })}
            />
          </label>
          <SuggestTitle
            of="bug"
            text={draft.wrong ?? ""}
            about={{ of: "issue", title: item.title }}
            value={draft.bug}
            take={(title) => update({ bug: title })}
          />
          {returned && <NextStep next={returned} id={`${id}-back`} />}
          <div className="actions" ref={form}>
            <button
              type="submit"
              className="danger"
              disabled={!cleaned(draft.wrong ?? "")}
              aria-describedby={`${id}-back`}
              onClick={once}
            >
              Send back
            </button>
            {cancel}
          </div>
        </>
      ) : adding ? (
        <>
          <FollowUps draft={draft} update={update} field={ups.field} />
          {says && <NextStep next={next} id={says} />}
          <div className="actions" ref={form}>
            <button
              type="submit"
              className={aside ? "soft" : "primary"}
              disabled={!titles.length || !!unfit || !!item.hold}
              aria-disabled={!!stopped}
              aria-describedby={stopped || says || undefined}
              onClick={once}
            >
              {addMoreWords(titles.length, { spot: isSpot(r) })}
            </button>
            {cancel}
          </div>
        </>
      ) : (
        <>
          {says && <NextStep next={next} id={says} />}
          <div className="actions" ref={form}>
            {!held && (
              <>
                <button
                  type="submit"
                  className={aside ? "soft" : "primary"}
                  data-answer={!left || undefined}
                  disabled={!!item.hold}
                  aria-disabled={!!stopped}
                  aria-describedby={stopped || says || undefined}
                  onClick={once}
                >
                  {approveWords({ spot: isSpot(r) })}
                </button>
                <button
                  type="button"
                  className="soft"
                  disabled={!!item.hold}
                  {...wait}
                  ref={ups.opener}
                  onClick={onePress(() => {
                    if (left && !news) toQuestion(form.current);
                    else if (!news) update({ form: "followUps" });
                  })}
                >
                  {withMoreWords({ spot: isSpot(r) })}
                </button>
              </>
            )}
            <button
              type="button"
              className="soft"
              data-refuse
              ref={wrong.opener}
              onClick={onePress(() => update({ form: "fail" }))}
            >
              {fixWords}
            </button>
          </div>
        </>
      )}
      {alert}
    </AnswerForm>
  );
}

/**
 * The owner settles work that waits for a coordinator (B63): approved, or back with what
 * has to change. While nobody asks them to, neither is the main button.
 */
export function WaitAnswer({
  project,
  request: r,
  item,
  news,
  yours = false,
}: Asked & {
  /** What an agent reported since they read it, which they have to see before they approve it. */
  news: News | undefined;
  /** It is the owner's to check by now (B138). */
  yours?: boolean;
}) {
  const id = useId();
  const [draft, update] = useDraft(project, alone(r));
  const { under, give, alert } = useGive(project, alone(r));
  const back = draft.form === "fail";
  const wrong = useOpened(back);
  const key = itemKeys(project).get(item.id) ?? "this issue";
  const note = cleaned(draft.wrong ?? "");
  const pulls = useOpenPulls(project, [item.id]);
  const stands = useStands(project);
  const returned = useMemo(
    () => back && backNext(project, item, false, stands),
    [back, project, item, stands],
  );
  const asked = useOwnerAsks(project, [r]);
  const left = item.hold ? undefined : stillAsked(asked, draft);
  const reply = replyIn(asked, draft);
  const form = useRef<HTMLDivElement>(null);
  // As in the owner's own check, and on hold as well.
  const inSheet = useInSheet();
  const held = inSheet && !!item.hold;
  const stopped = news ? id : left && `${id}-asked`;
  const says = !item.hold && !stopped && `${id}-next`;
  const against = useAgainst(project, [item.id]);
  // From a check of the owner's before this one, and an agent's has no fields for it.
  const more = keptWords({ bug: draft.bug, followUps: draft.followUps });
  if (under) return <InBar>{saving}</InBar>;
  return (
    <AnswerForm
      above={
        <>
          <Bugs
            project={project}
            bugs={bugsLeft(project, r)}
            draft={draft}
            update={update}
            failing={back}
          />
          {more && (
            <Section title="Your note">
              <CopyText text={more} label="your note" />
            </Section>
          )}
        </>
      }
      submit={() => {
        if (back) {
          if (note) give(replied(returnAction(r, note), reply));
        } else if (left && !news) toQuestion(form.current);
        else if (!item.hold && !news)
          against.first(() => void give(replied(acceptAction(r), reply)));
      }}
    >
      {against.asking}
      {item.hold && !inSheet && (
        <p className="req-stopped">
          {item.heldFor
            ? `You need to answer a question about ${key} before you can approve it.`
            : `${key} is on hold, so you can't approve it. Take it off hold first.`}
        </p>
      )}
      <NewsLine news={news} id={id} />
      {left && !news && !back && (
        <AnswerFirst asked={asked} left={left} draft={draft} id={`${id}-asked`} />
      )}
      {says && !back && (
        <NextStep next={checkNext(project, item.id, [], pulls, stands)} id={says} />
      )}
      {back ? (
        <>
          <label className="req-field">
            <span>
              What has to change <Needed />
            </span>
            <textarea
              ref={wrong.field}
              required
              maxLength={textLimits.note}
              value={draft.wrong ?? ""}
              onChange={(e) => update({ wrong: e.target.value })}
            />
          </label>
          {returned && <NextStep next={returned} id={`${id}-back`} />}
          <div className="actions" ref={form}>
            <button
              type="submit"
              className="primary"
              disabled={!note}
              aria-describedby={`${id}-back`}
              onClick={once}
            >
              Send back
            </button>
            <button type="button" onClick={onePress(() => update({ form: undefined }))}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="actions" ref={form}>
          {!held && (
            <button
              type="submit"
              className={yours ? "primary" : "soft"}
              data-answer={!left || undefined}
              disabled={!!item.hold}
              aria-disabled={!!stopped}
              aria-describedby={stopped || says || undefined}
              onClick={once}
            >
              {approveWords()}
            </button>
          )}
          <button
            type="button"
            className="soft"
            data-refuse
            ref={wrong.opener}
            onClick={onePress(() => update({ form: "fail" }))}
          >
            {fixWords}
          </button>
        </div>
      )}
      {alert}
    </AnswerForm>
  );
}
/** What the owner wrote for a request that ended. It is in the new one too, or it stands here to copy. */
export function keptOf(
  answers: ReturnType<typeof useAnswerDesk>,
  p: Project,
  r: Request,
  whole: Check | undefined,
  next: string | undefined,
) {
  const draft = answers.peek(whole ? aboutOf(whole).request : r.id);
  const ups = !!cleaned(draft?.followUps ?? "");
  return {
    kept: keptWords(draft ?? {}),
    drop: () => answers.keep(whole ? aboutOf(whole).request : r.id, {}),
    along: !!next && (!!whole || showsIn(p, r, next, ups)),
  };
}
/** Whether what they typed shows in its form: a question has the field for it once they picked something. */
function formShows({ raise: { decide }, kind }: Request, draft: Draft | undefined) {
  if (kind !== "decide" || !draft || draft.form) return !!draft?.form;
  return !decide?.options.length || !!draft.other || draft.choice !== undefined;
}
/**
 * The same below a request that ended while the owner read it, and that stays as they read it. Beside
 * an empty Inbox also below one that an agent has now.
 */
export function KeptNote({
  project,
  request,
  check,
  idle = false,
}: {
  project: Project;
  request: Request;
  check: Check | undefined;
  /** It stands beside an empty Inbox because of what they typed, so that is always there to discard (B211). */
  idle?: boolean;
}) {
  const whole = check?.requirements.length ? check : undefined;
  const over = !!request.resolution;
  const next = over ? stoppedBy(project, request, whole).next : undefined;
  const answers = useAnswerDesk();
  const { kept, along, drop } = keptOf(answers, project, request, whole, next);
  // The page of an issue still has the form that it stands in.
  const inForm = useInSheet() && formShows(request, answers.peek(request.id));
  // Along with the new one it is there to go on with.
  if (!kept || (along && !idle) || (inForm && !(idle && over))) return null;
  return <OwnNote text={kept} drop={drop} />;
}
/**
 * The request the owner had open, when it ended or left the list while they
 * were on it. Saying so beats putting another request under their hands.
 */
export function EndedPane({
  project,
  request: r,
  check,
  now,
  idle = false,
}: {
  project: Project;
  request: Request;
  /** The check of whole requirements it was in, as the owner had it open (B62). */
  check?: Check | undefined;
  /** It stands beside an empty Inbox, so it shows also what goes along (B211). */
  idle?: boolean;
  now: number;
}) {
  const answers = useAnswerDesk();
  const item = workspace(project).items.get(r.on);
  const whole = check?.requirements.length ? check : undefined;
  const [view] = whole?.requirements ?? [];
  const { text, next } = whole ? endedCheck(project, whole) : wentWords(project, r, false, now);
  const { kept, drop, ...note } = keptOf(answers, project, r, whole, next);
  const along = note.along && !idle;
  const state = answers.of(r.id)?.state;
  // Settled by the owner's own answer, perhaps: the window finds out in a moment.
  const under = state === "waiting" || state === "sending";
  const heading = useRef<HTMLHeadingElement>(null);
  const inSheet = useInSheet();
  const question = r.raise.decide?.question;
  // The field that had focus is gone with its request.
  useEffect(() => {
    if (under) return;
    if (!document.activeElement || document.activeElement === document.body)
      heading.current?.focus({ preventScroll: true });
  }, [under]);
  return (
    <div className="req">
      {!inSheet ? (
        <h2 tabIndex={-1} ref={heading}>
          <bdi>{question ?? view?.record.title ?? item?.title}</bdi>
        </h2>
      ) : (
        question && (
          <h3 className="sheet-ask">
            <bdi>{question}</bdi>
          </h3>
        )
      )}
      {under
        ? saving
        : // Who closed the issue and when stands at its top.
          !(inSheet && r.resolution?.why === "closed") && (
            <p className="req-stopped">
              <Said text={text} />
              {kept && along ? " Hub kept your note." : ""}
            </p>
          )}
      {!under && next && (
        <div className="actions">
          <button
            type="button"
            className="primary"
            onClick={() => answers.open(project.id, { request: next, label: nextLabel(r) })}
          >
            {nextLabel(r)}
          </button>
        </div>
      )}
      {/* The page of an issue has it below. */}
      {!under && !along && (!inSheet || whole) && <OwnNote text={kept} drop={drop} />}
    </div>
  );
}

/** Settled requests shown in an item's panel before Show all. */
const settledShown = 5;
const kindWords = { decide: "Question", verify: "Review", review: "Review by an agent" } as const;
/** A spot check has its own name, since it asks for nothing, and so has a plan (B63). */
const kindName = (r: Request) =>
  isSpot(r) ? "Worth a look" : isPlan(r) ? "Plan" : kindWords[r.kind];

/** A settled plan and the owner's note to it, to read again on the work: Hub writes no document for one. */
function FoldedPlan({ request: { raise, resolution } }: { request: Request }) {
  const note = resolution?.note;
  return (
    <details className="req-fold">
      <summary>{note ? "The plan and your note" : "The plan"}</summary>
      <PlanText text={raise.decide?.why ?? ""} />
      {note && (
        <Section title="What you wanted different">
          <OwnText text={note} />
        </Section>
      )}
    </details>
  );
}

/** What holds work from before questions had a record of their own. The way on stands above the title. */
export function DecisionHold({
  project,
  item,
  lift,
  busy,
}: {
  project: Project;
  item: Item;
  lift: () => void;
  busy?: boolean;
}) {
  const question = heldQuestion(project, item);
  if (!question) return null;
  return (
    <div className="decision-hold">
      <PlainText text={question} />
      <div className="actions">
        <button type="button" disabled={busy} onClick={lift}>
          Take off hold
        </button>
      </div>
    </div>
  );
}

/** The owner answers it right here, on the work. */
const hasAnswer = (r: Request) => r.kind === "verify" || forCoordinator(r);
/** As on its own page: why it came to the owner, before the buttons that settle it. */
function ItemCheck({ project, request: r, item }: Asked) {
  // A page about this issue has its answer first, also where it could be checked with others (B181).
  const alongside = !useInSheet();
  const { concerns, news } = useConcerns(project, r);
  const spot = isSpot(r);
  if (forCoordinator(r))
    return (
      <>
        <AsksOf project={project} request={r} />
        <Against project={project} items={[r.on]} />
        {concerns}
        <PartOfLines project={project} check={alone(r)} />
        <WaitAnswer project={project} request={r} item={item} news={news} />
      </>
    );
  return (
    <>
      <AsksOf project={project} request={r} />
      <Against project={project} items={[r.on]} />
      <Handed project={project} request={r} />
      {concerns}
      <PartOfLines project={project} check={alone(r)} main={alongside && !spot} />
      <VerifyAnswer
        project={project}
        request={r}
        item={item}
        news={news}
        aside={spot || (alongside && !!wholeWith(project, alone(r)))}
      />
    </>
  );
}

/**
 * The plans and checks on an item, in its panel: the open ones, with a way to
 * answer each, then how the last ones went. An open check is passed or failed
 * right here, by the same buttons and with the same Undo as on its own page. In
 * the Details of an issue it isn't, since the top has those buttons (B181). The
 * questions with choices are among the messages on the item (B150).
 */
export function ItemRequests({
  project,
  item,
  now,
  told,
  sheet = false,
}: {
  project: Project;
  item: Item;
  now: number;
  /** That the issue waits for the owner stands above the title, with the way to its page. */
  told: boolean;
  /** It is what an issue's Details show, below the answers. */
  sheet?: boolean;
}) {
  const answers = useAnswerDesk();
  const [all, setAll] = useState(false);
  const here = [...requests(project).values()].filter((r) => r.on === item.id && !isQuestion(r));
  /** The checks as the owner read them last, each with the project it was open in. */
  const read = useRef(new Map<string, Asked>());
  /** Those that an agent ended since and that the owner has put away, and the one they went on to. */
  const [away, putAway] = useState<ReadonlySet<string>>(new Set());
  const [shown, show] = useState<string>();
  /**
   * Why the buttons of a check stop, while the owner reads one that an agent took back, sent again
   * or settled (B141). It stays where it is, and a newer one waits until they ask for it.
   */
  const stopped = (r: Request) => {
    const had = read.current.get(r.id);
    if (!had || !r.resolution?.by.agent || answers.savedHere(r.id) || away.has(r.id))
      return undefined;
    const state = answers.of(r.id)?.state;
    // The row says itself that their answer is on its way, and Undo gives it back.
    const under = state === "waiting" || state === "sending";
    return { had, under, ...stoppedBy(project, r) };
  };
  const stops = new Map(here.flatMap((r) => [[r.id, stopped(r)] as const]));
  const waits = new Set([...stops.values()].map((stop) => stop?.next));
  const open = here.filter((r) => (!r.resolution || stops.get(r.id)) && !waits.has(r.id));
  const settled = here
    .filter((r) => r.resolution && !stops.get(r.id))
    .sort((a, b) => (b.resolution?.revision ?? 0) - (a.resolution?.revision ?? 0));
  useEffect(() => {
    for (const r of open)
      if (!r.resolution && hasAnswer(r)) read.current.set(r.id, { project, request: r, item });
  });
  // The only one for them says no more of that, also not once it is answered or an agent ended it.
  const [first, more] = open.filter((r) => !r.for && (stops.get(r.id) || !isSpot(r)));
  const said =
    first && !more && (told || stops.get(first.id) || answers.of(first.id)) ? first.id : undefined;
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (shown) list.current?.querySelector<HTMLElement>("[data-shown]")?.focus();
  }, [shown]);
  if (!open.length && !settled.length) return null;
  const row = (r: Request) => {
    const stop = stops.get(r.id);
    // One that ended while they read it still says what it said.
    const says = stop?.had.request ?? r;
    const spot = !says.resolution && isSpot(says);
    const who = spot
      ? `Closed by ${r.by.agent ?? "an agent"}${doneByWords(r.doneBy, r.by.agent)}`
      : r.kind === "decide"
        ? r.by.agent
        : sentBy(project, r);
    const when = ago(age(Date.parse(says.resolution?.at ?? r.at), now));
    return (
      <li
        key={r.id}
        data-stops
        data-shown={shown === r.id || undefined}
        tabIndex={shown === r.id ? -1 : undefined}
      >
        <NewLine project={project} id={r.id} now={now} />
        <div className="item-request">
          <div>
            <span className="req-kind">{kindName(r)}</span>
            {r.raise.decide && <PlainText text={r.raise.decide.question} />}
            <small>
              <Parts parts={[who, when]} />
              {said !== r.id && (
                <>
                  ,{" "}
                  <span
                    data-tone={
                      (!r.resolution || stop?.next) && !r.for && !spot ? "wait" : undefined
                    }
                  >
                    <Said text={settledWords(says, stop?.had.project ?? project)} />
                  </span>
                </>
              )}
            </small>
          </div>
          {!says.resolution && said !== r.id && (
            <button
              type="button"
              className="soft"
              data-nav={`request:${r.id}`}
              aria-label={`Open the ${isSpot(r) ? "check" : kindName(r).toLowerCase()}`}
              onClick={() => answers.open(project.id, { request: r.id, label: "Open" })}
            >
              Open
            </button>
          )}
        </div>
        {r.resolution && isPlan(r) && <FoldedPlan request={r} />}
        <FoldedPictures project={project} request={r} />
        {!sheet && (!r.resolution || stop) && hasAnswer(r) && (
          <>
            <ItemCheck {...(stop?.had ?? { project, request: r, item })} />
            <StopLine
              stop={
                !stop || stop.under
                  ? undefined
                  : {
                      text: <Said text={stop.text} />,
                      ...(!stop.next && { label: "Close" }),
                      show: () => {
                        if (stop.next) openedAsNew(project.id, stop.next);
                        putAway(new Set(away).add(r.id));
                        show(stop.next);
                      },
                    }
              }
            />
          </>
        )}
      </li>
    );
  };
  return (
    <section className="item-requests" aria-label="Questions and reviews">
      <h3>Questions and reviews</h3>
      <ul ref={list}>
        {open.map(row)}
        {(all ? settled : settled.slice(0, settledShown)).map(row)}
      </ul>
      {settled.length > settledShown && (
        <button type="button" className="text-link" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${settled.length}`}
        </button>
      )}
    </section>
  );
}

/** The open check on an item that the owner settles among its requests: their own, or one that waits for a coordinator. */
export const openCheck = (project: Project, item: Item) =>
  openOn(project, item).find((r) => r.kind === "verify" || forCoordinator(r));
