import { type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { textLimits } from "../../packages/contracts/requests";
import type { Draft } from "../../packages/core/answers";
import {
  type Check,
  checkText,
  concernSentence,
  nameOf,
  picturesIn,
  sentBy,
} from "../../packages/core/checks";
import { splitWords } from "../../packages/core/drafts";
import { itemKeys } from "../../packages/core/keys";
import { listed, type Request } from "../../packages/core/requests";
import { type RequirementView, requirementKey } from "../../packages/core/requirements";
import {
  criterionId,
  failing,
  failTitle,
  failWords,
  goingBack,
  mayGoBack,
  needsNote,
  reveal,
  uncover,
  unsaid,
  wasClear,
  wholeFail,
  wholePass,
} from "../../packages/core/wholeAnswer";
import {
  askedApart,
  type Change,
  type Criterion,
  changesSince,
  checkNow,
  criteriaOf,
  doneBefore,
  doubts,
  inShort,
  type Read,
  readOf,
  sameRead,
  sentEarlier,
  type TextChange,
  wholeBugs,
} from "../../packages/core/wholeCheck";
import { workspace } from "../../packages/core/work";
import { aboutOf, useAnswerDesk } from "./Answers";
import { useNow } from "./Now";
import { Pictures } from "./Pictures";
import { Pulls } from "./Pulls";
import {
  Bugs,
  CheckBody,
  FollowUps,
  followUpsIn,
  Meta,
  Open,
  once,
  onlySpace,
  PartOfLines,
  PlainText,
  saving,
  useDraft,
  useGive,
} from "./Requests";
import { Parts, Said } from "./Said";
import { age, ago } from "./time";

/** Work done earlier that a check names before "and 4 more". */
const doneShown = 6;
/** Pieces the owner can check one by one that stand beside the answer. More fold, or they would cover the page. */
const aloneShown = 3;
/** Room that stays between the answer and a control that was scrolled clear of it. */
const spare = 12;
/** Where focus goes when what had it changes: a field that opens, or the button that opened it. */
type Place = "box" | "note" | "ups" | "fail" | "add" | "moved";

/**
 * The answer stays at the bottom of the window, over whatever is below. The page
 * keeps its real height free there, in `--whole-answer`, as AnswerBar does with its
 * own. That isn't enough for a text box: Chromium brings only the line being typed
 * into view, not the box. So a control is scrolled clear when it gets the focus, and
 * again when the answer grows or is lifted over it. One the owner had scrolled away
 * from stays where it is: they are reading, and nothing else moves the page.
 */
function useClearOfAnswer(form: RefObject<HTMLFormElement | null>) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const [page, answer] = [form.current, row.current];
    if (!page || !answer) return;
    const { style } = document.documentElement;
    /** What has the focus, if the answer can be over it: it is in the page, and comes before it. */
    const focused = () => {
      const at = document.activeElement;
      if (!at || !page.contains(at)) return undefined;
      const place = answer.compareDocumentPosition(at);
      // In a very low window the answer scrolls with the rest, and hides nothing.
      return place & Node.DOCUMENT_POSITION_PRECEDING &&
        getComputedStyle(answer).position === "sticky"
        ? at.getBoundingClientRect()
        : undefined;
    };
    const clear = () => {
      // What changed scrolls by itself when there is much of it, and the browser knows only the page's room.
      const news = document.activeElement?.closest(".whole-news");
      if (news && answer.contains(news)) {
        const { top, bottom } = news.getBoundingClientRect();
        const control = document.activeElement?.getBoundingClientRect() ?? { top, bottom };
        news.scrollTop += reveal(control, { top: top + 4, bottom: bottom - 4 });
        return;
      }
      const at = focused();
      if (!at) return;
      const room = { top: spare, bottom: answer.getBoundingClientRect().top - spare };
      const down = uncover(at, room);
      if (down) window.scrollBy({ top: down, behavior: "instant" });
    };
    // After the browser's own scrolling, and before anything is drawn.
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(clear);
    };
    // The page can't move under a pressed pointer, or the press would select text.
    let pressed = false;
    let late = false;
    const press = (e: Event) => {
      pressed = e.type === "pointerdown";
      if (pressed || !late) return;
      late = false;
      soon();
    };
    const settle = () => {
      if (pressed) late = true;
      else soon();
    };
    const presses = ["pointerdown", "pointerup", "pointercancel", "keydown"];
    for (const one of presses) window.addEventListener(one, press, true);
    page.addEventListener("focusin", settle);
    // The bar of answers lifts it, so that growing counts as well.
    const bar = document.querySelector<HTMLElement>(".answers");
    let had: number | undefined;
    const watch = new ResizeObserver(() => {
      style.setProperty("--whole-answer", `${answer.offsetHeight}px`);
      const height = answer.offsetHeight + (bar?.offsetHeight ?? 0);
      const grown = height - (had ?? height);
      had = height;
      const at = grown > 0 ? focused() : undefined;
      if (at && wasClear(at, answer.getBoundingClientRect().top, grown)) settle();
    });
    watch.observe(answer);
    if (bar) watch.observe(bar);
    return () => {
      cancelAnimationFrame(frame);
      for (const one of presses) window.removeEventListener(one, press, true);
      page.removeEventListener("focusin", settle);
      watch.disconnect();
      style.removeProperty("--whole-answer");
    };
  }, [form]);
  return row;
}

/**
 * The owner's check of whole requirements (ADR 0044, B62). `check` is core's,
 * from `checksOf`; with no requests in it, it is **I've checked it** from the
 * project page: all the work is Done and the owner says whether it is met.
 * `done` runs once an answer has been given, which waits out its Undo first.
 *
 * It keeps the check it opened with. When the text moves or work comes or goes,
 * that is said beside the answer, and what is on the page changes only once the
 * owner asks to see it, so nothing moves under their eyes and an answer is
 * always about what they read.
 */
export function WholeCheck({
  project,
  check,
  was,
  looked,
  done,
}: {
  project: Project;
  check: Check;
  /** What the owner had read before they opened it again. */
  was?: Read | undefined;
  /** The owner asked to see it as it is now. */
  looked?: (check: Check) => void;
  done: () => void;
}) {
  const id = useId();
  const now = useNow();
  const answers = useAnswerDesk();
  const form = useRef<HTMLFormElement>(null);
  const row = useClearOfAnswer(form);
  const [shown, show] = useState(() => ({ check, read: readOf(project, check) }));
  const { read } = shown;
  const [draft, change, takeUp] = useDraft(project, shown.check);
  /**
   * What the owner had read before this, so what changed since stands at the top: what they
   * wrote or ticked something about, what a refused answer said, or what they had open.
   */
  const [before, setBefore] = useState<Read | undefined>(() => {
    const had = answers.of(aboutOf(check).request);
    const said = had?.state === "refused" && had.action.type === "verify" ? had.action : undefined;
    return draft.about ?? said ?? was;
  });
  /** Ticks that no longer said what they had were taken out. It stays said while they go on. */
  const [cleared, setCleared] = useState(draft.cleared);
  /** What went to another check when this one split, said in the same way. */
  const [went, setWent] = useState(draft.went);
  const live = useMemo(() => checkNow(project, read), [project, read]);
  const same = sameRead(readOf(project, live), read);
  // What the owner reads is the newest copy while that shows the same, and stays the last such one after.
  const still = useRef({ check, project });
  if (same) still.current = { check: live, project };
  const { check: current, project: then } = still.current;
  const moved = useMemo(() => changesSince(project, read), [project, read]);
  const since = useMemo(() => {
    const all = before ? changesSince(project, before) : [];
    // What still stands is said beside the answer. When nothing else is new, it is said here too.
    const news = all.filter((one) => !includes(moved, one));
    return news.length || (before && sameRead(before, read)) ? news : all;
  }, [project, before, moved, read]);
  const update = (patch: Partial<Draft>) => change({ ...patch, about: read });
  const { under, give, alert } = useGive(project, shown.check);
  // Words that go out with an answer on one of its pieces aren't taken from there. Once the owner
  // takes that back they are free again.
  const { list } = answers;
  const about = aboutOf(shown.check);
  const ahead = answers.before(about);
  const awaited = useRef<string>(undefined);
  useEffect(() => {
    const had = awaited.current;
    awaited.current = ahead && ahead.request !== about.request ? ahead.id : undefined;
    if (!had || ahead || list.some((e) => e.id === had)) return;
    const taken = takeUp(shown.check);
    if (taken.cleared) setCleared(taken.cleared);
  });
  const [to, goTo] = useState<Place>();
  useEffect(() => {
    if (!to) return;
    const place = form.current?.querySelector<HTMLElement>(`[data-place="${to}"]`);
    (place ?? form.current?.querySelector<HTMLElement>("h2"))?.focus();
    goTo(undefined);
  }, [to]);

  const { requests, requirements } = current;
  const [first] = requirements;
  const [oldest] = requests;
  const page = requests.length > 0;
  const senders = [...new Set(requests.map((r) => sentBy(project, r) ?? "An agent"))];
  const fails = failing(current, draft);
  const adding = !fails && draft.form === "followUps";
  const stop = moved.some((one) => one.stops === "any")
    ? "any"
    : moved.some((one) => one.stops === "pass")
      ? "pass"
      : undefined;
  /** What the owner can say isn't met. One requirement without criteria is all there is, and needs no box. */
  const ticks = requirements.flatMap(({ record }) =>
    record.criteria.length ? record.criteria.map((c) => criterionId(record.id, c.n)) : [record.id],
  );
  // An agent's write can stop an answer while its button has the focus, and a browser takes the focus
  // from a disabled button. So what stops one is `aria-disabled`, and the press does nothing.
  const { titles, unfit } = followUpsIn(draft);
  const fail = fails ? wholeFail(project, current, draft) : undefined;
  const goes = goingBack(project, current, draft);
  const maybe = requests.length > 1 && fails ? mayGoBack(current, draft) : [];
  const alone = moved.length ? askedApart(project, current) : [];
  const { first: lines, more } = inShort(moved);
  // With no piece left to check there is nothing to show, and each has its own check.
  const showing = !same && live.requirements.length > 0 && (live.requests.length > 0 || !page);
  const doubt = useMemo(() => doubts(then, current), [then, current]);
  /** What a button that does nothing now is stopped by, and what speaks against a Pass. */
  const why = (stopped: boolean, pass = false) =>
    [stopped && `${id}-moved`, pass && doubt && `${id}-doubt`].filter(Boolean).join(" ") ||
    undefined;

  const single = alone.length > 0 && (
    <div className="actions">
      {alone.map((one) => {
        const [r] = one.requests;
        const needs = one.requirements.map((view) => requirementKey(project, view));
        return (
          r && (
            <button
              key={r.id}
              type="button"
              className="soft"
              data-nav={`alone:${r.id}`}
              onClick={() =>
                answers.open(project.id, { request: r.id, label: "Check it by itself" })
              }
            >
              Check <Said text={needs.length ? listed(needs) : `only ${nameOf(project, r.on)}`} />
            </button>
          )
        );
      })}
    </div>
  );

  const tick = (box: string, on: boolean) => {
    const others = (draft.unmet ?? []).filter((one) => one !== box);
    update({ unmet: on ? [...others, box] : others });
  };
  const box = (what: string, name: string) => (
    <label className="whole-unmet">
      <input
        type="checkbox"
        aria-label={`Not met: ${name}`}
        data-place={what === ticks[0] ? "box" : undefined}
        checked={!!draft.unmet?.includes(what)}
        disabled={under}
        onKeyDown={onlySpace}
        onChange={(e) => tick(what, e.target.checked)}
      />
      Not met
    </label>
  );
  function openFail() {
    if (stop === "any") return;
    const [only] = ticks;
    // With one thing to be met, that is the one.
    update({ form: "fail", ...(only && ticks.length === 1 ? { unmet: [only] } : {}) });
    goTo(ticks.length > 1 ? "box" : "note");
  }
  function cancel() {
    goTo(fails ? "fail" : "add");
    update({ form: undefined, unmet: undefined, back: undefined });
  }
  function look() {
    setBefore(read);
    show({ check: live, read: readOf(project, live) });
    still.current = { check: live, project };
    // What they wrote goes along, and what they ticked while it still says the same.
    const taken = takeUp(live);
    setCleared(taken.cleared);
    setWent(taken.went);
    looked?.(live);
    goTo("moved");
  }
  function answer() {
    if (under) return;
    if (fails ? !fail || stop === "any" : stop || (adding && (!titles.length || !!unfit))) return;
    if (give(fail ?? wholePass(project, current, draft))) done();
  }

  return (
    <form
      className="req req-form whole"
      data-page={page || undefined}
      ref={form}
      onSubmit={(e) => {
        e.preventDefault();
        answer();
      }}
    >
      {page && (
        <>
          <p className="req-kind">
            {requirements.length > 1 ? "Check these requirements" : "Check this requirement"}
          </p>
          <h2 tabIndex={-1}>
            {first && requirements.length === 1 ? (
              <NeedTitle project={project} view={first} />
            ) : (
              `${requirements.length} requirements that share their work`
            )}
          </h2>
          <Meta
            parts={[
              <Parts key="who" parts={senders} />,
              project.title,
              oldest && ago(age(Date.parse(oldest.at), now)),
            ]}
          />
        </>
      )}
      {(since.length > 0 || cleared || went) && (
        <section className="whole-changed" aria-label="Changed since you read it">
          <h3 tabIndex={-1} data-place="moved">
            Changed since you read it
          </h3>
          <Changes list={since} />
          {cleared && (
            <p>
              {cleared === "all" ? "What you ticked" : "Some of what you ticked"} is cleared, since
              it was about something that changed.
              {(draft.wrong || draft.followUps) && " What you wrote is kept."}
            </p>
          )}
          {went && (
            <p>
              <Said text={splitWords(project, went)} />
            </p>
          )}
        </section>
      )}
      {page && <PartOfLines project={project} check={current} />}
      {requests.map((r) => {
        const concerns = concernSentence(project, r);
        return (
          concerns && (
            <p className="req-concerns" key={r.id}>
              {requests.length > 1 && `${nameOf(project, r.on)}: `}
              {concerns}
            </p>
          )
        );
      })}
      {requirements.map((view) => (
        <Need
          key={view.record.id}
          project={then}
          check={current}
          view={view}
          page={page}
          since={since}
          box={box}
          several={requirements.length > 1}
        />
      ))}
      {page && <Pieces project={project} check={current} now={now} />}
      <Earlier project={then} check={current} />
      <Bugs
        project={project}
        bugs={wholeBugs(then, current)}
        draft={draft}
        update={update}
        failing={fails}
      />
      {!under && fails && (
        <>
          <label className="req-field">
            {needsNote(current, draft) ? "What went wrong" : "What went wrong (optional)"}
            <textarea
              data-place="note"
              required={needsNote(current, draft)}
              maxLength={textLimits.note}
              value={draft.wrong ?? ""}
              onChange={(e) => update({ wrong: e.target.value })}
            />
          </label>
          <label className="req-field">
            Bug title
            <input
              maxLength={160}
              value={draft.bug ?? failTitle(project, current, draft)}
              onChange={(e) => update({ bug: e.target.value })}
            />
          </label>
          {maybe.length > 0 && (
            <fieldset className="whole-back">
              <legend>What goes back</legend>
              {maybe.map((r) => (
                <label key={r.id}>
                  <input
                    type="checkbox"
                    checked={goes.has(r.id)}
                    onKeyDown={onlySpace}
                    onChange={(e) => update({ back: { ...draft.back, [r.id]: e.target.checked } })}
                  />
                  <PieceName project={project} request={r} />
                </label>
              ))}
            </fieldset>
          )}
        </>
      )}
      {!under && adding && <FollowUps draft={draft} update={update} />}
      <div className="whole-answer" ref={row}>
        {/* Said once and short, however much changes: what it was stands below, to read. */}
        <p className="sr-only" role="status">
          {under || !moved.length
            ? ""
            : `This check has changed${stop ? `, so it can't be ${stop === "any" ? "answered" : "passed"} now` : ""}.`}
        </p>
        {under ? (
          saving
        ) : (
          <>
            {(moved.length > 0 || showing || fails || doubt) && (
              <div className="whole-news">
                {moved.length > 0 && (
                  <div className="whole-moved" id={`${id}-moved`}>
                    {lines.map((one) => (
                      <p key={one.text}>
                        <Said text={one.text} />
                      </p>
                    ))}
                    {more > 0 && <p>and {more} more</p>}
                  </div>
                )}
                {showing && (
                  <div className="actions">
                    <button type="button" className="soft" onClick={look}>
                      Show what changed
                    </button>
                  </div>
                )}
                {alone.length > aloneShown ? (
                  <details>
                    <summary>Check one of these {alone.length} pieces by itself</summary>
                    {single}
                  </details>
                ) : (
                  single
                )}
                {fails ? (
                  <p className="hint" id={`${id}-does`} aria-live="polite">
                    <Said
                      text={
                        fail
                          ? failWords(project, current, draft)
                          : unsaid(current, draft) === "box"
                            ? "Tick what isn't met."
                            : "Say what went wrong first."
                      }
                    />
                  </p>
                ) : (
                  doubt && (
                    <p className="whole-doubt" id={`${id}-doubt`}>
                      <Said text={doubt} />
                    </p>
                  )
                )}
              </div>
            )}
            <div className="actions">
              {fails ? (
                <>
                  <button
                    type="submit"
                    className="danger"
                    disabled={!fail}
                    aria-disabled={stop === "any"}
                    aria-describedby={`${id}-does${stop === "any" ? ` ${id}-moved` : ""}`}
                    onClick={once}
                  >
                    {goes.size ? "Fail and send back" : "Fail and file a bug"}
                  </button>
                  <button type="button" onClick={cancel}>
                    Cancel
                  </button>
                </>
              ) : adding ? (
                <>
                  <button
                    type="submit"
                    className="primary"
                    disabled={!titles.length || !!unfit}
                    aria-disabled={!!stop}
                    aria-describedby={why(!!stop, true)}
                    onClick={once}
                  >
                    Pass and add {titles.length > 1 ? `${titles.length} follow-ups` : "follow-up"}
                  </button>
                  <button type="button" onClick={cancel}>
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="submit"
                    className="primary"
                    data-answer
                    aria-disabled={!!stop}
                    aria-describedby={why(!!stop, true)}
                    onClick={once}
                  >
                    Pass
                  </button>
                  <button
                    type="button"
                    className="soft"
                    data-place="add"
                    aria-disabled={!!stop}
                    aria-describedby={why(!!stop)}
                    onClick={() => {
                      if (stop) return;
                      update({ form: "followUps" });
                      goTo("ups");
                    }}
                  >
                    Pass with follow-ups…
                  </button>
                  <button
                    type="button"
                    className="soft"
                    data-refuse
                    data-place="fail"
                    aria-disabled={stop === "any"}
                    aria-describedby={why(stop === "any")}
                    onClick={openFail}
                  >
                    Fail…
                  </button>
                </>
              )}
            </div>
          </>
        )}
        {alert}
      </div>
      {page && (
        <div className="whole-open">
          {requirements.map((view) => (
            <Open
              key={view.record.id}
              label={requirementKey(project, view)}
              open={() => answers.open(project.id, { requirement: view.record.id, label: "Open" })}
            />
          ))}
        </div>
      )}
    </form>
  );
}
const includes = (list: Change[], one: Change) => list.some(({ text }) => text === one.text);

function NeedTitle({ project, view }: { project: Project; view: RequirementView }) {
  return (
    <>
      <span className="key">{requirementKey(project, view)}</span> <bdi>{view.record.title}</bdi>
    </>
  );
}
function PieceName({ project, request: r }: { project: Project; request: Request }) {
  const item = workspace(project).items.get(r.on);
  const key = itemKeys(project).get(r.on);
  return (
    <span>
      {key && (
        <>
          <span className="key">{key}</span>{" "}
        </>
      )}
      <bdi>{item?.title}</bdi> · <bdi>{sentBy(project, r) ?? "An agent"}</bdi>
    </span>
  );
}

/** How many changes stand open in the list the owner asked for. More fold. */
const changesOpen = 8;
/** What changed since the owner read it, with the text it was and is. */
function Changes({ list }: { list: Change[] }) {
  const line = (one: Change) => (
    <div key={one.text}>
      <p>
        <Said text={one.text} />
      </p>
      <TextChanges parts={one.parts ?? []} />
    </div>
  );
  const rest = list.slice(changesOpen);
  return (
    <>
      {list.slice(0, changesOpen).map(line)}
      {rest.length > 0 && (
        <details>
          <summary>and {rest.length} more</summary>
          {rest.map(line)}
        </details>
      )}
    </>
  );
}
/** What a requirement's text said and what it says now, part by part. */
function TextChanges({ parts }: { parts: TextChange[] }) {
  return parts.map(({ part, before, after }) => (
    <div className="whole-diff" key={part}>
      <b>{part}</b>
      <div>
        <small>Before</small>
        <p>{before ?? "Nothing"}</p>
      </div>
      <div>
        <small>Now</small>
        <p>{after ?? "Removed"}</p>
      </div>
    </div>
  ));
}

/** One requirement: its text, and each criterion with what the agents say of it. */
function Need({
  project,
  check,
  view,
  page,
  since,
  box,
  several,
}: {
  project: Project;
  check: Check;
  view: RequirementView;
  /** Its title and its statement aren't on the page already. */
  page: boolean;
  /** What the page says above has changed since the owner read it. */
  since: Change[];
  /** The box that says it isn't met. */
  box: (what: string, name: string) => ReactNode;
  several: boolean;
}) {
  const id = useId();
  const answers = useAnswerDesk();
  const { record } = view;
  const criteria = useMemo(() => criteriaOf(project, check, view), [project, check, view]);
  const earlier = useMemo(
    () => sentEarlier(project, check, view, since),
    [project, check, view, since],
  );
  const keyed = view.work.length > 1;
  return (
    <section className="whole-need" aria-labelledby={several ? id : undefined}>
      {several && (
        <h3 id={id}>
          <NeedTitle project={project} view={view} />
        </h3>
      )}
      {page && record.statement && <PlainText text={record.statement} />}
      {page && record.pending && (
        <p className="whole-proposal">
          <bdi>{view.proposal?.by ?? record.pending.by}</bdi> proposes a change to this. You check
          it as it reads here.{" "}
          <button
            type="button"
            className="text-link"
            data-nav={`proposal:${record.id}`}
            onClick={() => answers.open(project.id, { requirement: record.id, label: "Open" })}
          >
            Read the change
          </button>
        </p>
      )}
      {earlier && (
        <div className="whole-earlier">
          <p>
            <Said text={earlier.text} />
          </p>
          {earlier.parts.length > 0 && (
            <details>
              <summary>What you changed</summary>
              <TextChanges parts={earlier.parts} />
            </details>
          )}
        </div>
      )}
      {criteria.length > 0 ? (
        <ol className="whole-criteria">
          {criteria.map((one) => (
            <li key={one.n} value={one.n}>
              <div className="whole-criterion">
                <p>{one.text}</p>
                {box(criterionId(record.id, one.n), one.text)}
                <Reports criterion={one} keyed={keyed} />
              </div>
            </li>
          ))}
        </ol>
      ) : (
        several && box(record.id, record.title)
      )}
    </section>
  );
}

/** What agents say of a criterion. Their word is told as theirs, and never looks like a result. */
function Reports({ criterion, keyed }: { criterion: Criterion; keyed: boolean }) {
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

/**
 * Work for these requirements that was done before this check, so it isn't asked about. What an
 * agent closed before the owner checked it says so here as well.
 */
function Earlier({ project, check }: { project: Project; check: Check }) {
  const answers = useAnswerDesk();
  const before = doneBefore(project, check);
  if (!before.length) return null;
  const page = check.requests.length > 0;
  const [first, ...rest] = before.slice(doneShown);
  // The requirement's own page has all of its work.
  const rests = check.requirements.find((view) => first && view.work.includes(first.item.id));
  const more = `and ${rest.length + 1} more`;
  return (
    <div className="whole-done">
      <b>{page ? "Done earlier" : "The work, all done"}</b>
      <ul>
        {before.slice(0, doneShown).map(({ item, unchecked }) => (
          <li key={item.id}>
            <button
              type="button"
              className="text-link"
              data-nav={`done:${item.id}`}
              onClick={() => answers.open(project.id, { item: item.id, label: "Open" })}
            >
              <WorkName project={project} id={item.id} />
            </button>
            {unchecked && (
              <small>
                <bdi>{unchecked}</bdi>
              </small>
            )}
          </li>
        ))}
        {first && (
          <li>
            {page && rests ? (
              <button
                type="button"
                className="text-link"
                data-nav={`done:${rests.record.id}`}
                onClick={() =>
                  answers.open(project.id, { requirement: rests.record.id, label: "Open" })
                }
              >
                {more}
              </button>
            ) : (
              more
            )}
          </li>
        )}
      </ul>
    </div>
  );
}
function WorkName({ project, id }: { project: Project; id: string }) {
  const key = itemKeys(project).get(id);
  return (
    <>
      {key && <span className="key">{key}</span>}{" "}
      <bdi>{workspace(project).items.get(id)?.title}</bdi>
    </>
  );
}

/**
 * The pieces the agents sent, each credited to its sender. One stands open;
 * several are folded, and their pictures and pull requests are read only once
 * the owner opens them.
 */
function Pieces({ project, check, now }: { project: Project; check: Check; now: number }) {
  const { requests, requirements } = check;
  const [only, ...more] = requests;
  return (
    <section className="whole-pieces" aria-label="The work">
      {only && !more.length ? (
        <>
          <p className="whole-piece-name">
            <PieceName project={project} request={only} />
          </p>
          <Piece project={project} request={only} now={now} />
        </>
      ) : (
        <>
          <h3>{requests.length} pieces of work</h3>
          {requests.map((r) => {
            const on =
              requirements.length > 1
                ? requirements.filter((view) => view.work.includes(r.on))
                : [];
            return (
              <Fold
                key={r.id}
                summary={
                  <>
                    <PieceName project={project} request={r} />
                    <small>
                      <Parts
                        parts={[
                          on.length < requirements.length &&
                            on.length > 0 &&
                            `for ${on.map((view) => requirementKey(project, view)).join(", ")}`,
                          picturesIn([r]),
                        ]}
                      />
                    </small>
                  </>
                }
              >
                <Piece project={project} request={r} now={now} />
              </Fold>
            );
          })}
        </>
      )}
    </section>
  );
}
/** Folded until the owner opens it, and nothing in it is read before that. */
function Fold({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  const [seen, setSeen] = useState(false);
  return (
    <details
      className="whole-piece"
      onToggle={(e) => {
        if (e.currentTarget.open) setSeen(true);
      }}
    >
      <summary>{summary}</summary>
      {seen && <div className="whole-piece-body">{children}</div>}
    </details>
  );
}
function Piece({ project, request: r, now }: { project: Project; request: Request; now: number }) {
  const answers = useAnswerDesk();
  return (
    <>
      <CheckBody
        text={checkText(project, r)}
        who={sentBy(project, r) ?? "An agent"}
        pictures={<Pictures project={project} request={r} />}
        pulls={<Pulls project={project} items={[r.on]} check now={now} />}
      />
      <Open
        label={itemKeys(project).get(r.on) ?? workspace(project).items.get(r.on)?.title ?? "it"}
        open={() => answers.open(project.id, { item: r.on, label: "Open" })}
      />
    </>
  );
}
