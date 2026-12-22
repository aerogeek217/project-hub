import { type ReactNode, type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { textLimits } from "../../packages/contracts/requests";
import type { Item } from "../../packages/contracts/work";
import {
  type Check,
  checkText,
  concernSentence,
  nameOf,
  picturesIn,
  sentBy,
} from "../../packages/core/checks";
import { itemKeys } from "../../packages/core/keys";
import type { Request } from "../../packages/core/requests";
import { type RequirementView, requirementKey } from "../../packages/core/requirements";
import {
  criterionId,
  failing,
  failTitle,
  failWords,
  goingBack,
  mayGoBack,
  needsNote,
  uncover,
  unsaid,
  wholeFail,
  wholePass,
} from "../../packages/core/wholeAnswer";
import {
  type Change,
  type Criterion,
  changesSince,
  checkNow,
  criteriaOf,
  doneBefore,
  onTheirOwn,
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
 * into view, not the box. So a control that has the focus is scrolled clear when it
 * gets it, and when the answer grows or is lifted under the owner's hands. Nothing
 * else moves the page.
 */
function useClearOfAnswer(form: RefObject<HTMLFormElement | null>) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const [page, answer] = [form.current, row.current];
    if (!page || !answer) return;
    const { style } = document.documentElement;
    const clear = () => {
      const at = document.activeElement;
      if (!at || !page.contains(at) || answer.contains(at)) return;
      // In a very low window it scrolls with the rest, and hides nothing.
      if (getComputedStyle(answer).position !== "sticky") return;
      const room = { top: spare, bottom: answer.getBoundingClientRect().top - spare };
      const down = uncover(at.getBoundingClientRect(), room);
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
      if (had !== undefined && height > had) settle();
      had = height;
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
  done,
}: {
  project: Project;
  check: Check;
  done: () => void;
}) {
  const id = useId();
  const now = useNow();
  const answers = useAnswerDesk();
  const form = useRef<HTMLFormElement>(null);
  const row = useClearOfAnswer(form);
  const [shown, show] = useState(check);
  /** What the owner had read before this, so what changed since stands at the top. */
  const [before, setBefore] = useState<Read | undefined>(() => {
    const had = answers.of(aboutOf(check).request);
    return had?.state === "refused" && had.action.type === "verify" ? had.action : undefined;
  });
  const live = useMemo(() => checkNow(project, readOf(shown)), [project, shown]);
  const same = sameRead(readOf(live), readOf(shown));
  // The same pieces and the same text: only what comes with them may be newer, such as a bug to close.
  const current = same ? live : shown;
  const moved = useMemo(() => changesSince(project, readOf(shown)), [project, shown]);
  const since = useMemo(
    () => (before ? changesSince(project, before) : []).filter((one) => !includes(moved, one)),
    [project, before, moved],
  );
  const [draft, update] = useDraft(project, shown);
  const { under, give, alert } = useGive(project, shown);
  const [to, goTo] = useState<Place>();
  useEffect(() => {
    if (!to) return;
    form.current?.querySelector<HTMLElement>(`[data-place="${to}"]`)?.focus();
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
  const boxes = requirements.flatMap(({ record }) =>
    record.criteria.length
      ? record.criteria.map((c) => criterionId(record.id, c.n))
      : requirements.length > 1
        ? [record.id]
        : [],
  );
  // An agent's write can stop an answer while its button has the focus, and a browser takes the focus
  // from a disabled button. So what stops one is `aria-disabled`, and the press does nothing.
  const { titles, unfit } = followUpsIn(draft);
  const fail = fails ? wholeFail(project, current, draft) : undefined;
  const goes = goingBack(project, current, draft);
  const maybe = requests.length > 1 && fails ? mayGoBack(current, draft) : [];
  const alone = moved.length ? onTheirOwn(project, current) : [];

  const single = alone.length > 0 && (
    <div className="actions">
      {alone.map((r) => (
        <button
          key={r.id}
          type="button"
          className="soft"
          data-nav={`alone:${r.id}`}
          onClick={() => answers.open(project.id, { request: r.id, label: "Check it by itself" })}
        >
          Check only <Said text={nameOf(project, r.on)} />
        </button>
      ))}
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
        data-place={what === boxes[0] ? "box" : undefined}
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
    const [only] = boxes;
    // With one thing to be met, that is the one. With none, the note says it all.
    update({ form: "fail", ...(only && boxes.length === 1 ? { unmet: [only] } : {}) });
    goTo(boxes.length > 1 ? "box" : "note");
  }
  function cancel() {
    goTo(fails ? "fail" : "add");
    update({ form: undefined, unmet: undefined, back: undefined });
  }
  function look() {
    const [old, next] = [aboutOf(shown).request, aboutOf(live).request];
    // What they typed goes along when the requirement it was kept under is no longer asked.
    if (old !== next) {
      answers.keep(old, {});
      answers.keep(next, draft);
    }
    setBefore(readOf(shown));
    show(live);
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
      {since.length > 0 && (
        <section className="whole-changed" aria-label="Changed since you read it">
          <h3 tabIndex={-1} data-place="moved">
            Changed since you read it
          </h3>
          {since.map((one) => (
            <div key={one.text}>
              <p>
                <Said text={one.text} />
              </p>
              <TextChanges parts={one.parts ?? []} />
            </div>
          ))}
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
          project={project}
          check={current}
          view={view}
          page={page}
          since={since}
          box={box}
          several={requirements.length > 1}
        />
      ))}
      {page && <Pieces project={project} check={current} now={now} />}
      <Earlier project={project} check={current} />
      <Bugs
        project={project}
        bugs={wholeBugs(project, current)}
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
        <div className="whole-moved" role="status">
          {!under && moved.length > 0 && (
            <>
              {moved.map((one) => (
                <p key={one.text}>
                  <Said text={one.text} />
                </p>
              ))}
              {!same && live.requirements.length > 0 && (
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
            </>
          )}
        </div>
        {under ? (
          saving
        ) : (
          <>
            {fails && (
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
            )}
            <div className="actions">
              {fails ? (
                <>
                  <button
                    type="submit"
                    className="danger"
                    disabled={!fail}
                    aria-disabled={stop === "any"}
                    aria-describedby={`${id}-does`}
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
                  >
                    Pass and add {titles.length > 1 ? `${titles.length} follow-ups` : "follow-up"}
                  </button>
                  <button type="button" onClick={cancel}>
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button type="submit" className="primary" data-answer aria-disabled={!!stop}>
                    Pass
                  </button>
                  <button
                    type="button"
                    className="soft"
                    data-place="add"
                    aria-disabled={!!stop}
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
        <small>
          <bdi>{untested}</bdi>
        </small>
      )}
      {reports.map((one) => (
        <div key={`${one.key}:${one.who}`}>
          <small>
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

/** Work for these requirements that was done before this check, so it isn't asked about. */
function Earlier({ project, check }: { project: Project; check: Check }) {
  const answers = useAnswerDesk();
  const before = doneBefore(project, check);
  if (!before.length) return null;
  const rest = before.length - doneShown;
  return (
    <div className="whole-done">
      <b>{check.requests.length ? "Done earlier" : "The work, all done"}</b>
      <ul>
        {before.slice(0, doneShown).map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="text-link"
              data-nav={`done:${item.id}`}
              onClick={() => answers.open(project.id, { item: item.id, label: "Open" })}
            >
              <ItemName project={project} item={item} />
            </button>
          </li>
        ))}
        {rest > 0 && <li>and {rest} more</li>}
      </ul>
    </div>
  );
}
function ItemName({ project, item }: { project: Project; item: Item }) {
  const key = itemKeys(project).get(item.id);
  return (
    <>
      {key && <span className="key">{key}</span>} <bdi>{item.title}</bdi>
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
