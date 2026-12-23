import {
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { Project } from "../../packages/contracts";
import { requestLimits, textLimits } from "../../packages/contracts/requests";
import type { Item } from "../../packages/contracts/work";
import {
  acceptAction,
  answerAbout,
  answerAction,
  bugTitle,
  cleaned,
  type Draft,
  dismissAction,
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
  type AgentReviewRow,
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
  helperLine,
  reportedSince,
  sentBy,
  settledWords,
  wholeText,
} from "../../packages/core/checks";
import { handedWords, type LeftWhy } from "../../packages/core/coordinatorPage";
import { keptWords } from "../../packages/core/drafts";
import { coordinatorWait, decisionWords, holdWords } from "../../packages/core/focus";
import { itemKeys } from "../../packages/core/keys";
import { heldLine, waitWords } from "../../packages/core/levelPage";
import { isPlan } from "../../packages/core/plans";
import {
  doneByWords,
  forCoordinator,
  heldQuestion,
  isSpot,
  openOn,
  optionTitle,
  quoted,
  type Request,
  requests,
} from "../../packages/core/requests";
import { requirementKey } from "../../packages/core/requirements";
import { type AlsoRow, alsoOpen } from "../../packages/core/triagePage";
import {
  type Criterion,
  endedCheck,
  lastPieceWords,
  mergedFor,
  partsOf,
  reportedIn,
  shares,
} from "../../packages/core/wholeCheck";
import { workspace } from "../../packages/core/work";
import { aboutOf, useAnswerDesk } from "./Answers";
import { copyText } from "./copy";
import { BugPictures, FoldedPictures, Pictures } from "./Pictures";
import { Pulls } from "./Pulls";
import { Named, Parts, Said } from "./Said";
import { SentBack } from "./SentBack";
import { Config } from "./Settings";
import { age, ago } from "./time";

/**
 * The owner's request pages (ADR 0044, B60): a question to answer, delivered
 * work to check, an agent's review to look in on, and a request that ended.
 * Everything an agent wrote is plain text in a marked block or in quotation
 * marks, never Markdown, a link or a button, so it can't pass for Hub's own
 * words. What the owner needs to decide stands out; the rest is folded.
 */

/** How much of an agent's text shows before Show all: characters and lines. */
const shown = [600, 12] as const;
/** The same for an option's case, which has to be read beside the others. */
const caseShown = [220, 5] as const;

/** An agent's text as it was written: no Markdown, links or images. */
export function PlainText({
  text,
  max = shown,
}: {
  text: string;
  max?: readonly [chars: number, lines: number];
}) {
  const [all, setAll] = useState(false);
  const cut = cutText(text, ...max);
  return (
    <span className="req-said">
      <span className="req-text">{all ? text : (cut ?? text)}</span>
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
      <PlainText text={text} />
    </div>
  );
}
/** A plan in full. Nothing of it is behind a button, since a go-ahead is for all of it (B63). */
export function PlanText({ text }: { text: string }) {
  return (
    <span className="req-said">
      <span className="req-text">{wholeText(text)}</span>
    </span>
  );
}

/** Where to get a build, as text to copy. Hub never opens or runs it, and never links it. */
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
  return [
    draft,
    (patch: Partial<Draft>) => {
      const next = { ...draft, ...patch };
      set(next);
      answers.keep(aboutOf(check).request, next);
    },
    (next: Check, kept = false) => {
      const now = kept ? undefined : { request: aboutOf(check).request, draft };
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
    ? `Your answer on ${answerAbout(first, p).key ?? "part of this"} is being saved first.`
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
 * take the focus from the field that opened. So it moves the focus only within that field.
 */
export const onePress = (act: () => void) => (e: MouseEvent) => {
  if (e.detail > 1) return;
  const second = (next: globalThis.MouseEvent) => {
    if (next.detail > 1 && next.target !== document.activeElement) next.preventDefault();
  };
  addEventListener("mousedown", second, { capture: true, once: true });
  act();
};
export const saving = <p className="req-saving">Your answer is being saved.</p>;
/** Focus follows a form: its first field as it opens, and the button that opened it on Cancel. */
export function useOpened(open: boolean) {
  const field = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const before = useRef(open);
  useEffect(() => {
    if (open !== before.current) (open ? field : opener).current?.focus();
    before.current = open;
  }, [open]);
  return { field, opener };
}

export function Meta({ parts }: { parts: ReactNode[] }) {
  return (
    <p className="req-meta">
      <Parts parts={parts} />
    </p>
  );
}
export type PaneProps = {
  project: Project;
  request: Request;
  item: Item;
  /** How long it has waited, such as "10 min". */
  when: string;
  now: number;
  open: () => void;
};

/** A question: what is asked, the choices, what happens otherwise, and the answer. */
export function DecidePane({ project, request: r, item, when, open }: PaneProps) {
  const id = useId();
  const [draft, update] = useDraft(project, alone(r));
  const { under, give, alert } = useGive(project, alone(r));
  const dismissing = draft.form === "dismiss";
  const dismissal = useOpened(dismissing);
  const d = r.raise.decide;
  if (!d) return null;
  const who = r.by.agent ?? "An agent";
  const key = itemKeys(project).get(item.id) ?? "";
  const why = cleaned(draft.why ?? "");
  const ready = d.options.length ? draft.choice !== undefined : !!why;
  return (
    <div className="req">
      <p className="req-kind">
        <bdi>{who}</bdi> asks
      </p>
      <h2 tabIndex={-1}>{d.question}</h2>
      <Meta
        parts={[
          <>
            {key} <bdi>{item.title}</bdi>
          </>,
          project.title,
          ago(when),
        ]}
      />
      {item.heldFor === r.id && (
        <p className="req-stopped">{key || "This work"} is stopped until you answer.</p>
      )}
      {d.why && (
        <Section title={`${who}'s reason`}>
          <PlainText text={d.why} />
        </Section>
      )}
      <Pictures project={project} request={r} />
      {under ? (
        saving
      ) : (
        <form
          className="req-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (dismissing) give(dismissAction(r, draft.dismissal));
            else if (ready) give(answerAction(r, draft, crypto.randomUUID()));
          }}
        >
          {d.options.length > 0 && (
            <fieldset className="req-options">
              <legend>Your choice</legend>
              {d.options.map((o, i) => (
                <label key={o.title + String(i)} className="req-option">
                  <input
                    type="radio"
                    name={`${id}-choice`}
                    data-answer={i === (draft.choice ?? 0) || undefined}
                    checked={draft.choice === i}
                    onChange={() => update({ choice: i })}
                    aria-labelledby={`${id}-${i}`}
                    aria-describedby={`${id}-${i}-pick ${id}-${i}-case`}
                  />
                  <span className="req-option-head">
                    <bdi className="req-option-title" id={`${id}-${i}`}>
                      {optionTitle(d.options, i)}
                    </bdi>
                    {d.recommend === i && (
                      <em className="req-pick" id={`${id}-${i}-pick`}>
                        <bdi>{who}</bdi> suggests this
                      </em>
                    )}
                  </span>
                  <span className="req-case" id={`${id}-${i}-case`}>
                    {(["for", "against", "effort"] as const).map(
                      (side) =>
                        o[side] && (
                          <span key={side} className="req-side">
                            <b>{{ for: "For", against: "Against", effort: "Effort" }[side]}</b>
                            <PlainText text={o[side]} max={caseShown} />
                          </span>
                        ),
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          <div className="req-default">
            <b>If you don't answer</b>
            <PlainText text={d.fallback} />
          </div>
          {dismissing ? (
            <>
              <label className="req-field">
                <span>
                  Note for <bdi>{who}</bdi> (optional)
                </span>
                <textarea
                  ref={dismissal.field}
                  maxLength={textLimits.note}
                  value={draft.dismissal ?? ""}
                  onChange={(e) => update({ dismissal: e.target.value })}
                />
              </label>
              <div className="actions">
                <button type="submit" className="primary" onClick={once}>
                  Dismiss question
                </button>
                <button type="button" onClick={onePress(() => update({ form: undefined }))}>
                  Cancel
                </button>
              </div>
            </>
          ) : (
            <>
              <label className="req-field">
                {d.options.length ? "Why (optional)" : "Your answer"}
                <textarea
                  data-answer={!d.options.length || undefined}
                  maxLength={textLimits.note}
                  value={draft.why ?? ""}
                  onChange={(e) => update({ why: e.target.value })}
                />
              </label>
              <div className="actions">
                <button type="submit" className="primary" disabled={!ready} onClick={once}>
                  Answer
                </button>
                <button
                  type="button"
                  className="soft"
                  data-refuse
                  ref={dismissal.opener}
                  onClick={onePress(() => update({ form: "dismiss" }))}
                >
                  Dismiss…
                </button>
              </div>
              {d.options.length > 0 && (
                <p className="hint">None of these? Dismiss it with a note.</p>
              )}
            </>
          )}
          {alert}
        </form>
      )}
      <Open label={key || item.title} open={open} />
    </div>
  );
}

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
                {" · "}
                <Said text={one.key} />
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
function Reported({
  project,
  request: r,
  who,
}: {
  project: Project;
  request: Request;
  who: string;
}) {
  return reportedIn(project, r).map(({ view, criteria }) => (
    <Section key={view.record.id} title={`What ${who} says of ${requirementKey(project, view)}`}>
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
  text,
  who,
  pictures,
  pulls,
}: {
  text: CheckText;
  who: string;
  pictures?: ReactNode;
  pulls?: ReactNode;
}) {
  const more = (
    [
      ["Evidence", text.evidence],
      ["Checks run", text.checks],
      ["What's left", text.remaining],
      ["Version", text.candidate],
    ] as const
  ).filter(([, said]) => said);
  const note = text.reviewed?.note;
  const bare = !text.changed && !text.test && !text.expected && !text.build;
  return (
    <>
      {bare && <p className="req-meta">Nobody said what changed or how to test it.</p>}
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
        <Section title="What you should see">
          <PlainText text={text.expected} />
        </Section>
      )}
      {text.build && (
        <Section title="Where to get it">
          <CopyText text={text.build} label="where to get it" />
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

const wholeLabel = "Check it whole";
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
  const whole = wholeWith(project, check);
  const [first] = whole?.requests ?? [];
  const lines = partsOf(project, check).map(({ id, key, title, text }) => {
    const ready = first && whole?.requirements.some((view) => view.record.id === id);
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
  });
  return (
    <>
      {lines}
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
/** What agents have reported since, beside the answer it stops: the work can't be passed or accepted. */
function NewsLine({ news, id, what }: { news: News | undefined; id: string; what: string }) {
  return (
    <>
      <p className="sr-only" role="status">
        {news && `This check has changed, so it can't be ${what} now.`}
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
function useConcerns(project: Project, r: Request) {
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
          <section className="whole-changed" aria-label="Changed since you read it">
            <h3 tabIndex={-1} ref={title}>
              Changed since you read it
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
      {r.note && (
        <Section title={`${by}'s note`}>
          <PlainText text={r.note} />
        </Section>
      )}
    </>
  );
}

/**
 * Work to check: what an agent delivered, how to try it, and Pass or Fail. A spot check is the
 * same for work an agent closed, and says first that it can be left (B63).
 */
export function VerifyPane({ project, request: r, item, when, now, open }: PaneProps) {
  const who = sentBy(project, r) ?? "An agent";
  const text = bodyText(project, r);
  const key = itemKeys(project).get(item.id);
  const { concerns, news } = useConcerns(project, r);
  return (
    <div className="req">
      <p className="req-kind">{text.closed ? "Spot check" : "Check this work"}</p>
      <h2 tabIndex={-1}>
        {key && <span className="key">{key}</span>} <bdi>{item.title}</bdi>
      </h2>
      <Meta parts={[who, project.title, ago(when)]} />
      {text.closed && (
        <p className="req-spot">
          <bdi>{r.by.agent ?? "An agent"}</bdi> closed this without your check.{" "}
          {text.closed.doneBy && <Said text={`${helperLine(text.closed.doneBy)} `} />}Hub picked it
          for you to look at. If you leave it, it stays closed.
        </p>
      )}
      <Handed project={project} request={r} />
      <SentBack project={project} item={item} />
      {text.closed?.note && (
        <Section title={`${text.closed.by}'s note`}>
          <PlainText text={text.closed.note} />
        </Section>
      )}
      <PartOfLines project={project} check={alone(r)} />
      {concerns}
      {text.closed && <Reported project={project} request={r} who={who} />}
      <CheckBody
        text={text}
        who={who}
        pictures={<Pictures project={project} request={r} />}
        pulls={<Pulls project={project} items={[item.id]} check now={now} />}
      />
      <Also project={project} rows={mergedFor(project, item.id, foundBugs(project, r))} />
      <VerifyAnswer project={project} request={r} item={item} news={news} />
      <Open label={key ?? item.title} open={open} />
    </div>
  );
}

/** The follow-ups as typed, a title a line, and why they can't be saved so. */
export function followUpsIn(draft: Draft) {
  const titles = followUpLines(draft.followUps ?? "");
  // A title Hub can't store whole is said, not cut: the end of it would be lost without a word.
  const long = titles.find((t) => t.length > titleMax);
  const unfit =
    titles.length > requestLimits.followUps
      ? `Up to ${requestLimits.followUps} at a time. You have ${titles.length}.`
      : long
        ? `Up to ${titleMax} characters each. ${quoted(long, 40)} has ${long.length}.`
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
        <Said text={followUpsIn(draft).unfit ?? "Each becomes a new item beside this one."} />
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
      <span className="key">{keys.get(b.id)}</span> <bdi>{b.title}</bdi> · {what}
    </p>
  );
  if (!bugs.fixed.length && (failing || !(needed.length + bugs.open.length + bugs.stays.length)))
    return null;
  return (
    <fieldset className="req-bugs">
      <legend>Bugs from your last check</legend>
      {bugs.fixed.map((b) => line(b, "Fixed"))}
      {!failing && (
        <>
          {needed.map((b) => line(b, "Closes with a Pass"))}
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
                Close {keys.get(b.id)} too · <bdi>{b.title}</bdi>
              </span>
            </label>
          ))}
          {bugs.stays.map(({ item: b, why }) => line(b, why))}
          {bugs.more > 0 && (
            <p>
              {bugs.more} more {bugs.more === 1 ? "stays" : "stay"} open.
              {bugs.open.length > 0 && ` One Pass closes up to ${requestLimits.closes}.`}
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}

/** Pass, Pass with follow-ups or Fail, with the bugs earlier checks found. */
export function VerifyAnswer({
  project,
  request: r,
  item,
  news,
  aside = false,
}: Pick<PaneProps, "project" | "request" | "item"> & {
  /** What an agent reported since they read it, which they have to see before a Pass. */
  news: News | undefined;
  /** Another button is the main one here, so Pass is an ordinary one. */
  aside?: boolean;
}) {
  const id = useId();
  const [draft, update] = useDraft(project, alone(r));
  const { under, give, alert } = useGive(project, alone(r));
  // A browser takes the focus from a disabled button, and an agent's write must not. So the press does nothing.
  const wait = { "aria-disabled": !!news, "aria-describedby": news && id };
  const failing = draft.form === "fail";
  const adding = draft.form === "followUps";
  const wrong = useOpened(failing);
  const ups = useOpened(adding);
  const keys = itemKeys(project);
  const key = keys.get(item.id) ?? "this work";
  const bugs = foundBugs(project, r);
  const left = new Set(draft.leave);
  const { titles, unfit } = followUpsIn(draft);
  const bug = cleaned(draft.bug ?? "") || bugTitle(draft.wrong ?? "");
  const worker = item.worker?.name;
  const cancel = (
    <button type="button" onClick={onePress(() => update({ form: undefined }))}>
      Cancel
    </button>
  );
  if (under) return saving;
  const pass = (followUps: string[]) =>
    give(
      passAction(
        r,
        followUps.map((title) => ({ id: crypto.randomUUID(), title })),
        bugs.open.filter((b) => !left.has(b.id)).map((b) => b.id),
      ),
    );
  return (
    <form
      className="req-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (failing) {
          const note = cleaned(draft.wrong ?? "");
          if (note) give(failAction(r, note, { id: crypto.randomUUID(), title: bugTitle(bug) }));
        } else if (!item.hold && !news && !(adding && unfit)) pass(adding ? titles : []);
      }}
    >
      <Bugs project={project} bugs={bugs} draft={draft} update={update} failing={failing} />
      {item.hold && (
        <p className="req-stopped">
          {item.heldFor
            ? `${key} waits for your decision, so it can't be passed yet. Answer the question first.`
            : `${key} is on hold, so it can't be passed. Lift the hold first.`}
        </p>
      )}
      <NewsLine news={news} id={id} what="passed" />
      {failing ? (
        <>
          <label className="req-field">
            What went wrong
            <textarea
              ref={wrong.field}
              required
              maxLength={textLimits.note}
              value={draft.wrong ?? ""}
              onChange={(e) => update({ wrong: e.target.value })}
            />
          </label>
          <label className="req-field">
            Bug title
            <input
              maxLength={160}
              value={draft.bug ?? bugTitle(draft.wrong ?? "")}
              onChange={(e) => update({ bug: e.target.value })}
            />
          </label>
          <p className="hint">
            Sends {key} back
            {worker && (
              <>
                {" "}
                to <bdi>{worker}</bdi>
              </>
            )}{" "}
            and files a bug.
          </p>
          <div className="actions">
            <button
              type="submit"
              className="danger"
              disabled={!cleaned(draft.wrong ?? "")}
              onClick={once}
            >
              Fail and send back
            </button>
            {cancel}
          </div>
        </>
      ) : adding ? (
        <>
          <FollowUps draft={draft} update={update} field={ups.field} />
          <div className="actions">
            <button
              type="submit"
              className={aside ? "soft" : "primary"}
              disabled={!titles.length || !!unfit || !!item.hold}
              {...wait}
              onClick={once}
            >
              Pass and add {titles.length > 1 ? `${titles.length} follow-ups` : "follow-up"}
            </button>
            {cancel}
          </div>
        </>
      ) : (
        <div className="actions">
          <button
            type="submit"
            className={aside ? "soft" : "primary"}
            data-answer
            disabled={!!item.hold}
            {...wait}
            onClick={once}
          >
            Pass
          </button>
          <button
            type="button"
            className="soft"
            disabled={!!item.hold}
            {...wait}
            ref={ups.opener}
            onClick={onePress(() => {
              if (!news) update({ form: "followUps" });
            })}
          >
            Pass with follow-ups…
          </button>
          <button
            type="button"
            className="soft"
            data-refuse
            ref={wrong.opener}
            onClick={onePress(() => update({ form: "fail" }))}
          >
            Fail…
          </button>
        </div>
      )}
      {alert}
    </form>
  );
}

/**
 * The owner settles work that waits for a coordinator (B63): accepted as Done, or back with what
 * has to change. Nobody asks them to, so neither is the main button.
 */
function WaitAnswer({
  project,
  request: r,
  item,
  news,
}: Pick<PaneProps, "project" | "request" | "item"> & {
  /** What an agent reported since they read it, which they have to see before they accept it. */
  news: News | undefined;
}) {
  const id = useId();
  const [draft, update] = useDraft(project, alone(r));
  const { under, give, alert } = useGive(project, alone(r));
  const back = draft.form === "fail";
  const wrong = useOpened(back);
  const key = itemKeys(project).get(item.id) ?? "this work";
  const worker = item.worker?.name;
  const note = cleaned(draft.wrong ?? "");
  // On hold it can't be accepted, so what that would leave waits as well.
  const last = item.hold ? undefined : lastPieceWords(project, item.id);
  if (under) return saving;
  return (
    <form
      className="req-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (back) {
          if (note) give(returnAction(r, note));
        } else if (!item.hold && !news) give(acceptAction(r));
      }}
    >
      <Bugs
        project={project}
        bugs={bugsLeft(project, r)}
        draft={draft}
        update={update}
        failing={back}
      />
      {item.hold && (
        <p className="req-stopped">
          {item.heldFor
            ? `${key} waits for your decision, so it can't be accepted yet. Answer the question first.`
            : `${key} is on hold, so it can't be accepted. Lift the hold first.`}
        </p>
      )}
      <NewsLine news={news} id={id} what="accepted" />
      {last && !back && (
        <p className="req-spot" id={`${id}-last`}>
          <Said text={last} />
        </p>
      )}
      {back ? (
        <>
          <label className="req-field">
            What has to change
            <textarea
              ref={wrong.field}
              required
              maxLength={textLimits.note}
              value={draft.wrong ?? ""}
              onChange={(e) => update({ wrong: e.target.value })}
            />
          </label>
          <p className="hint">
            Sends {key} back
            {worker && (
              <>
                {" "}
                to <bdi>{worker}</bdi>
              </>
            )}
            .
          </p>
          <div className="actions">
            <button type="submit" className="primary" disabled={!note} onClick={once}>
              Return for corrections
            </button>
            <button type="button" onClick={onePress(() => update({ form: undefined }))}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="actions">
          <button
            type="submit"
            className="soft"
            data-answer
            disabled={!!item.hold}
            aria-disabled={!!news}
            aria-describedby={
              [news && id, last && `${id}-last`].filter(Boolean).join(" ") || undefined
            }
            onClick={once}
          >
            Accept as Done
          </button>
          <button
            type="button"
            className="soft"
            data-refuse
            ref={wrong.opener}
            onClick={onePress(() => update({ form: "fail" }))}
          >
            Return for corrections…
          </button>
        </div>
      )}
      {alert}
    </form>
  );
}
/** Work that waits for a coordinator: what was sent, why it shows, and a way to settle it right here (B63). */
function WaitPane({
  project,
  request: r,
  item,
  why,
  when,
  now,
  open,
}: PaneProps & { why: LeftWhy | undefined }) {
  const { review } = useContext(Config);
  const { concerns, news } = useConcerns(project, r);
  const who = sentBy(project, r);
  const key = itemKeys(project).get(item.id);
  return (
    <div className="req">
      <p className="req-kind">{coordinatorWait}</p>
      <h2 tabIndex={-1}>
        {key && <span className="key">{key}</span>} <bdi>{item.title}</bdi>
      </h2>
      <Meta parts={[who, project.title, waited(when)]} />
      {item.hold && (
        <p className="req-stopped">
          {item.heldFor ? (
            <Said text={heldLine(project, item) ?? ""} />
          ) : (
            <>
              {holdWords}: <bdi>{item.hold}</bdi>
            </>
          )}
        </p>
      )}
      <p className="req-stopped">{waitWords(project, item, review, why)}</p>
      <p className="req-spot">
        You can {item.hold ? "" : "accept it or "}return it yourself at any time.
      </p>
      <PartOfLines project={project} check={alone(r)} />
      {concerns}
      <CheckBody
        text={checkText(project, r)}
        who={who ?? "the agent"}
        pictures={<Pictures project={project} request={r} />}
        pulls={<Pulls project={project} items={[item.id]} check now={now} />}
      />
      <Also project={project} rows={mergedFor(project, item.id, bugsLeft(project, r))} />
      <WaitAnswer project={project} request={r} item={item} news={news} />
      <Open label={key ?? item.title} open={open} />
    </div>
  );
}
const waited = (when: string) => when && `Waiting ${when === "just now" ? "since just now" : when}`;

/** Work an agent is reviewing: the same text, with nothing to answer unless it waits for any that comes. */
export function AgentReviewPane({
  row,
  why,
  when,
  now,
  open,
}: {
  row: AgentReviewRow;
  /** Why the owner may want to look, on work no coordinator has come for (B63). */
  why?: LeftWhy | undefined;
  when: string;
  now: number;
  open: () => void;
}) {
  const { project, item, key, request, reviewer, requester } = row;
  if (request && forCoordinator(request))
    return <WaitPane {...{ project, request, item, why, when, now, open }} />;
  return (
    <div className="req">
      <p className="req-kind">
        In review by <bdi>{reviewer}</bdi>
      </p>
      <h2 tabIndex={-1}>
        {key && <span className="key">{key}</span>} <bdi>{item.title}</bdi>
      </h2>
      <Meta parts={[requester, project.title, waited(when)]} />
      <p className="req-stopped">{reviewer} is reviewing this. Nothing for you to do.</p>
      {request && (
        <CheckBody
          text={checkText(project, request)}
          who={requester ?? "the agent"}
          pictures={<Pictures project={project} request={request} />}
          pulls={<Pulls project={project} items={[item.id]} check now={now} />}
        />
      )}
      <p className="hint">
        If {reviewer} never gets to it, open it and accept or return it yourself.
      </p>
      <Open label={key ?? item.title} open={open} />
    </div>
  );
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
  open,
}: {
  project: Project;
  request: Request;
  /** The check of whole requirements it was in, as the owner had it open (B62). */
  check?: Check | undefined;
  now: number;
  open: () => void;
}) {
  const answers = useAnswerDesk();
  const item = workspace(project).items.get(r.on);
  const whole = check?.requirements.length ? check : undefined;
  const [view] = whole?.requirements ?? [];
  const key = view ? requirementKey(project, view) : itemKeys(project).get(r.on);
  const { text, next } = whole ? endedCheck(project, whole) : wentWords(project, r, false, now);
  const draft = answers.peek(whole ? aboutOf(whole).request : r.id);
  const kept = keptWords(draft ?? {});
  // It is in the new one too, or it stands here to read and copy.
  const ups = !!cleaned(draft?.followUps ?? "");
  const along = !!next && (!!whole || showsIn(project, r, next, ups));
  const state = answers.of(r.id)?.state;
  // Settled by the owner's own answer, perhaps: the window finds out in a moment.
  const under = state === "waiting" || state === "sending";
  const heading = useRef<HTMLHeadingElement>(null);
  // The field that had focus is gone with its request.
  useEffect(() => {
    if (under) return;
    if (!document.activeElement || document.activeElement === document.body)
      heading.current?.focus({ preventScroll: true });
  }, [under]);
  return (
    <div className="req">
      <p className="req-kind">{kindName(r)}</p>
      <h2 tabIndex={-1} ref={heading}>
        {r.raise.decide?.question ?? (
          <>
            {key && <span className="key">{key}</span>}{" "}
            <bdi>{view?.record.title ?? item?.title}</bdi>
          </>
        )}
      </h2>
      {under ? (
        saving
      ) : (
        <p className="req-stopped">
          <Said text={text} />
          {kept && along ? " Your note is kept." : ""}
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
      {!under && kept && !along && (
        <Section title="Your note">
          <CopyText text={kept} label="your note" />
        </Section>
      )}
      <Open label={key ?? item?.title ?? "the work"} open={open} />
    </div>
  );
}

/** Settled requests shown in an item's panel before Show all. */
const settledShown = 5;
const kindWords = { decide: "Question", verify: "Check", review: "Agent review" } as const;
/** A spot check has its own name, since it asks for nothing, and so has a plan (B63). */
const kindName = (r: Request) =>
  isSpot(r) ? "Spot check" : isPlan(r) ? "Plan" : kindWords[r.kind];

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

/** A question that holds work: said in amber, asked in the agent's words, with a way to answer. */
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
  const answers = useAnswerDesk();
  const question = heldQuestion(project, item);
  if (!question || !item.heldFor) return null;
  const request = item.heldFor;
  return (
    <div className="decision-hold">
      <p data-tone="wait">{decisionWords}</p>
      <PlainText text={question} />
      <div className="actions">
        <button
          type="button"
          className="primary"
          data-nav={`answer:${item.id}`}
          onClick={() => answers.open(project.id, { request, label: "Answer" })}
        >
          Answer
        </button>
        <button type="button" disabled={busy} onClick={lift}>
          Lift hold
        </button>
      </div>
    </div>
  );
}

/** As on its own page: why it came to the owner, before the buttons that settle it. */
function ItemCheck({ project, request: r, item }: Pick<PaneProps, "project" | "request" | "item">) {
  const { concerns, news } = useConcerns(project, r);
  const spot = isSpot(r);
  if (forCoordinator(r))
    return (
      <>
        {concerns}
        <PartOfLines project={project} check={alone(r)} />
        <WaitAnswer project={project} request={r} item={item} news={news} />
      </>
    );
  return (
    <>
      <Handed project={project} request={r} />
      {concerns}
      <PartOfLines project={project} check={alone(r)} main={!spot} />
      <VerifyAnswer
        project={project}
        request={r}
        item={item}
        news={news}
        aside={!spot && !!wholeWith(project, alone(r))}
      />
    </>
  );
}

/**
 * The requests on an item, in its panel: the open ones, with a way to answer
 * each, then how the last ones went. An open check is passed or failed right
 * here, by the same buttons and with the same Undo as on its own page. The
 * question that holds the work has its place above, in `DecisionHold`.
 */
export function ItemRequests({
  project,
  item,
  now,
}: {
  project: Project;
  item: Item;
  now: number;
}) {
  const answers = useAnswerDesk();
  const [all, setAll] = useState(false);
  const here = [...requests(project).values()].filter((r) => r.on === item.id);
  const open = here.filter((r) => !r.resolution && r.id !== item.heldFor);
  const settled = here
    .filter((r) => r.resolution)
    .sort((a, b) => (b.resolution?.revision ?? 0) - (a.resolution?.revision ?? 0));
  if (!open.length && !settled.length) return null;
  const row = (r: Request) => {
    const spot = !r.resolution && isSpot(r);
    const who = spot
      ? `Closed by ${r.by.agent ?? "an agent"}${doneByWords(r.doneBy)}`
      : r.kind === "decide"
        ? r.by.agent
        : sentBy(project, r);
    const when = ago(age(Date.parse(r.resolution?.at ?? r.at), now));
    return (
      <li key={r.id}>
        <div className="item-request">
          <div>
            <span className="req-kind">{kindName(r)}</span>
            {r.raise.decide && <PlainText text={r.raise.decide.question} />}
            <small>
              <Parts parts={[who, when]} /> ·{" "}
              <span data-tone={!r.resolution && !r.for && !spot ? "wait" : undefined}>
                <Said text={settledWords(r, project)} />
              </span>
            </small>
          </div>
          {!r.resolution && (
            <button
              type="button"
              className="soft"
              data-nav={`request:${r.id}`}
              aria-label={`Open the ${kindName(r).toLowerCase()}`}
              onClick={() => answers.open(project.id, { request: r.id, label: "Open" })}
            >
              Open
            </button>
          )}
        </div>
        {r.resolution && isPlan(r) && <FoldedPlan request={r} />}
        <FoldedPictures project={project} request={r} />
        {!r.resolution && (r.kind === "verify" || forCoordinator(r)) && (
          <ItemCheck project={project} request={r} item={item} />
        )}
      </li>
    );
  };
  return (
    <section className="item-requests" aria-label="Requests on this item">
      <h3>Requests</h3>
      <ul>
        {open.map(row)}
        {(all ? settled : settled.slice(0, settledShown)).map(row)}
      </ul>
      {settled.length > settledShown && (
        <button type="button" className="text-link" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${settled.length} settled`}
        </button>
      )}
    </section>
  );
}

/** The open check on an item that the owner settles among its requests: their own, or one that waits for a coordinator. */
export const openCheck = (project: Project, item: Item) =>
  openOn(project, item).find((r) => r.kind === "verify" || forCoordinator(r));
