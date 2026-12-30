import { X } from "lucide-react";
import { type ReactNode, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Project } from "../../packages/contracts";
import { answerAbout, answerWords, type Entry, type Target } from "../../packages/core/answers";
import { namesOf } from "../../packages/core/names";
import type { Since } from "../../packages/core/undoDesk";
import { useAnswerDesk } from "./Answers";
import {
  focusPlace,
  inBar,
  lastPressed,
  onlyOnce,
  secondPress,
  useLastPressed,
  type Where,
} from "./answerFocus";
import { endWords } from "./ideaTyping";
import { Named, Said } from "./Said";
import { Config } from "./Settings";
import { SureDialog } from "./SureDialog";
import { barAnew } from "./useFoot";

/** The second click of a double-click. The bar comes up where the first one was, so it never means Undo. */
const again = (e: { detail: number }) => e.detail > 1;

/**
 * The answer that waits, for a dialog that covers the bar (B61): what becomes of
 * it, with Undo while there is time. It is there from the start or not at all,
 * and stays until the dialog closes, so nothing under it moves.
 */
export function AnswerLine() {
  const { list, told, words, undo, undoes } = useAnswerDesk();
  const [first] = useState(() =>
    list.find((e) => (e.state === "waiting" || e.state === "sending") && !e.quiet),
  );
  const text = useRef<HTMLSpanElement>(null);
  const said = useRef("");
  const entry = list.find((e) => e.id === first?.id);
  // Taken back, it leaves the list, and the bar says what came of that.
  if (entry) said.current = words(entry).text;
  else if (told && told.id === first?.on) said.current = told.text;
  if (!first) return null;
  return (
    <div className="answer">
      <span role="status" className="answer-text" tabIndex={-1} ref={text}>
        <Said text={said.current} />
      </span>
      <UndoPlace
        label="Undo"
        press={
          entry &&
          undoes(entry) &&
          (() => {
            undo(entry.request);
            text.current?.focus();
          })
        }
      />
    </div>
  );
}

/** Undo, or the place where it stood, which stays empty: nothing else is ever pressed there. */
function UndoPlace({
  label,
  press,
  ...rest
}: { label: string; press: (() => void) | false | undefined } & Omit<
  Parameters<typeof UndoButton>[0],
  "press"
>) {
  if (press) return <UndoButton {...rest} {...{ label, press }} />;
  return (
    <span className="answer-undo" aria-hidden="true">
      {label}
    </span>
  );
}
function UndoButton({
  label,
  press,
  button,
  says,
}: {
  label: string;
  press: () => void;
  button?: React.Ref<HTMLButtonElement>;
  says?: string;
}) {
  return (
    <button
      ref={button}
      type="button"
      className="answer-undo"
      aria-describedby={says}
      onKeyDown={(event) => {
        // The key that answered took the focus here, and may be down still or pressed twice.
        if (secondPress()) event.preventDefault();
      }}
      onClick={(event) => {
        if (again(event)) return;
        onlyOnce();
        press();
      }}
    >
      {label}
    </button>
  );
}

/** What the one line has: its sentence, one link, Undo or the place of it, and what stands on a line of its own. */
type Latest = {
  /** Nothing of it is written yet. */
  waits?: boolean;
  text: ReactNode;
  link?: { label: string; go: () => void } | undefined;
  /** Undefined for something that never had it, false once it is gone. */
  undo?: (() => void) | false | undefined;
  /** How many it takes back. */
  many?: number;
  more: { label: string; go: () => void }[];
  /**
   * What it says, once it has nothing more to wait for: it goes by itself then. Undefined while
   * something is on its way, and for what wasn't done and can be tried again.
   */
  goes?: string | undefined;
};
/** How long the line stays then, and how long it waits again while the owner is on it. */
const [staysMs, againMs] = [10_000, 3_000];
const latestId = "last-answer-says";

/**
 * The bar at the bottom of every page: the owner's last answer, with Undo, then what became of it.
 * It stays while the owner moves around, so an answer can be undone from anywhere, and goes by
 * itself after a while (B215). Undo is on the issue then. There is one line, and each part of it has
 * a place that it keeps (B166). What wasn't saved stands above it until the owner closes it, so that
 * is never missed.
 */
export function AnswerBar({ projects }: { projects: Project[] }) {
  const answers = useAnswerDesk();
  const names = namesOf(useContext(Config));
  const { list, notices, hush, told, asks, turn } = answers;
  const box = useRef<HTMLElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const refused = list.filter((e) => e.state === "refused");
  const entry = list.find((e) => e.state !== "refused" && !e.quiet);
  const latest = entry?.undoing || !told ? entry && ofEntry(entry) : ofTold();

  // It stays where it came up. After Undo, that is where Undo was.
  useLastPressed();
  const place = useRef<{ turn: number; where: Where }>({ turn: -1, where: "page" });
  if (place.current.turn !== turn) place.current = { turn, where: lastPressed() };
  const { pass } = answers;
  const goes = latest?.goes;
  useEffect(() => {
    if (goes === undefined) return;
    const look = () => {
      const line = box.current?.querySelector(".answer-one");
      // Under a dialog nobody has seen it, and that can have an Undo of its own.
      const isUsed = line?.matches(":hover, :has(button:focus-visible)");
      if (isUsed || document.querySelector("dialog[open]")) timer = setTimeout(look, againMs);
      else pass();
    };
    let timer = setTimeout(look, staysMs);
    return () => clearTimeout(timer);
  }, [goes, pass]);

  const taken = !!told?.undone;
  const there = !!latest;
  useLayoutEffect(() => {
    if (!there || !taken) barAnew();
  }, [turn, taken, there]);

  const waiting = entry?.state === "waiting" ? entry.id : undefined;
  /** The line had the focus, so that has to go somewhere once what had it is gone. */
  const within = useRef(false);
  const saves = useRef(waiting);
  useEffect(() => {
    if (waiting) undo.current?.focus({ preventScroll: true });
    // The answer is saved, so the owner goes on. Undo is there still.
    else if (saves.current && document.activeElement === undo.current) focusPlace();
    saves.current = waiting;
  }, [waiting]);
  useLayoutEffect(() => {
    const lost = !document.activeElement || document.activeElement === document.body;
    // As when an agent acted while the owner was on Undo.
    if (within.current && lost && !inBar()) focusPlace();
  });
  useEffect(() => {
    const heard = () => {
      const on = document.activeElement;
      if (on && on !== document.body) within.current = !!on.closest(".answer-one");
    };
    document.addEventListener("focusin", heard);
    // The owner pressed somewhere that takes no focus, so nothing was lost.
    const left = () => {
      within.current = false;
    };
    document.addEventListener("pointerdown", left);
    return () => {
      document.removeEventListener("focusin", heard);
      document.removeEventListener("pointerdown", left);
    };
  }, []);
  // The bar lies over the page, so the page keeps room for its real height.
  useEffect(() => {
    const bar = box.current;
    if (!bar) return;
    const { style } = document.documentElement;
    const watch = new ResizeObserver(() => style.setProperty("--answers", `${bar.offsetHeight}px`));
    watch.observe(bar);
    return () => {
      watch.disconnect();
      style.removeProperty("--answers");
    };
  }, []);

  /** What stands beside an answer that is saved: what happened to it, and what still works. */
  function beside({ text, more, by, offers = [], open, undo: can }: Since, projectId: string) {
    return {
      ...(text ? { text: <Named text={text} name={by} /> } : {}),
      after: more && <Named text={` ${more}`} name={by} />,
      can: !!can,
      ...(open
        ? {
            link: {
              label: open.label,
              go: () => answers.open(projectId, { request: open.request, label: open.label }),
            },
          }
        : {}),
      offers: offers.map((offer) => ({
        label: offer.label,
        go: () => answers.offer(projectId, offer),
      })),
    };
  }
  function linkTo(projectId: string, open: Target | undefined) {
    return open && { label: open.label, go: () => answers.open(projectId, open) };
  }
  function ofEntry(e: Entry): Latest | undefined {
    const p = projects.find((one) => one.id === e.projectId);
    const words = answerWords(e, p, names);
    const given = answers.givenAs(e);
    const since = given && answers.since([given]);
    if (since?.over) return undefined;
    const { text, after, link, offers = [] } = since ? beside(since, e.projectId) : {};
    return {
      text: text ?? (
        <>
          <Said text={words.text} />
          {after}
        </>
      ),
      link: since?.back
        ? undefined
        : (link ?? (text ? undefined : linkTo(e.projectId, words.open))),
      undo: answers.undoes(e) && (() => answers.undo(e.request)),
      more: offers,
      waits: e.state === "waiting",
      goes: e.state === "saved" ? JSON.stringify([e.id, words.text, since]) : undefined,
    };
  }
  function ofTold(): Latest | undefined {
    if (!told) return undefined;
    const { id, busy, text: said, projectId, open, given, more, again: retry, anyway } = told;
    const at = { id, projectId, ...(open ? { open } : {}) };
    /** Tries it again, or all the same. The line is over then, and what comes of it is said anew. */
    const anew = (go: () => void) => () => {
      answers.pass();
      go();
    };
    const since = given?.length ? answers.since(given) : undefined;
    if (since?.over) return undefined;
    const { text, after, link, offers = [], can } = since ? beside(since, projectId) : {};
    const answer = since && Object.keys(since).length > 0;
    const back = given && can ? () => answers.takeBack(given, at) : answer ? undefined : told.undo;
    const places = !!(given || told.undo || told.undone || busy);
    return {
      text: text ?? (
        <>
          <Said text={said} />
          {after}
        </>
      ),
      link: told.undone || since?.back ? undefined : (link ?? linkTo(projectId, open)),
      undo: back ?? (places ? false : undefined),
      many: given?.length ?? 1,
      goes: busy || retry || anyway ? undefined : JSON.stringify([turn, said, since]),
      more: [
        ...offers,
        ...(retry ? [{ label: "Try again", go: anew(retry) }] : []),
        ...(anyway ? [{ label: anyway.label, go: anew(anyway.go) }] : []),
        ...(more
          ? [
              {
                label: more.label,
                go: () => {
                  answers.say({ ...at, text: said, busy: true });
                  const going = more.go().then((next) => answers.say({ ...at, ...next }));
                  answers.waitFor(going.then(() => true));
                },
              },
            ]
          : []),
      ],
    };
  }

  /** The words that Undo had last, so that its place stays as wide as it was. */
  const wide = useRef("Undo");
  if (latest?.undo) wide.current = (latest.many ?? 1) > 1 ? `Undo all ${latest.many}` : "Undo";
  else if (latest && !taken && latest.undo === undefined) wide.current = "Undo";

  const closing = (go: () => void) => (
    <button
      type="button"
      className="answer-close"
      aria-label="Close this message"
      onClick={(event) => {
        if (again(event)) return;
        onlyOnce();
        go();
        focusPlace();
      }}
    >
      <X size={15} />
    </button>
  );
  const refusal = (e: Entry) => {
    const p = projects.find((one) => one.id === e.projectId);
    const words = answerWords(e, p, names);
    const { open, retry, anyway } = words;
    // It stays while the owner goes on, so it says which one it is.
    const about = answerAbout(e, p);
    const send = (all?: boolean) => () => {
      answers.retry(e.request, all);
      // The button goes while the answer is on its way.
      focusPlace();
    };
    return (
      <div className="answer" data-state="refused" data-wide={anyway ? "" : undefined} key={e.id}>
        <span>
          {about && (
            <b>
              {about.key && (
                <>
                  <Said text={about.key} />:{" "}
                </>
              )}
              <Said text={about.said} />
            </b>
          )}{" "}
          <Said text={words.text} />
        </span>
        {open && (
          <button type="button" onClick={() => answers.open(e.projectId, open)}>
            {open.label}
          </button>
        )}
        {retry && (
          <button type="button" onClick={send()}>
            Try again
          </button>
        )}
        {anyway && retry && (
          <button type="button" onClick={send(true)}>
            {anyway}
          </button>
        )}
        {closing(() => answers.drop(e.request))}
      </div>
    );
  };
  // Empty, it is no place on the page, only a region that waits for something to say.
  const region =
    latest || refused.length || notices.length
      ? { "aria-label": "Your answers" }
      : { role: "presentation" };
  return (
    <aside className="answers" ref={box} data-in={place.current.where} {...region}>
      {asks && (
        <SureDialog {...endWords(asks)} yes="Close Hub" no="Keep Hub open" answer={answers.close} />
      )}
      {refused.length + notices.length > 0 && (
        <div role="alert">
          {refused.map(refusal)}
          {notices.map(({ id, about, text, projectId, item, entry, topic }) => (
            <div className="answer" data-state="refused" key={id}>
              <span>
                <b>
                  <Said text={about} />
                </b>{" "}
                <Said text={text} />
              </span>
              {item && (
                <button
                  type="button"
                  onClick={() =>
                    answers.open(projectId, {
                      ...(entry ? { entry: item } : topic ? { topic: item } : { item }),
                      label: "Open",
                    })
                  }
                >
                  Open
                </button>
              )}
              {closing(() => hush(id))}
            </div>
          ))}
        </div>
      )}
      {/* Always there, so a screen reader says the first line put in it, and each change after. */}
      <div className="answer-latest" role="status">
        {latest && (
          <div
            className="answer answer-one"
            data-state={latest.waits ? "waiting" : undefined}
            data-more={latest.more.length || undefined}
          >
            <span className="answer-text" id={latestId} tabIndex={-1}>
              {latest.text}
            </span>
            {latest.more.length > 0 && (
              <span className="answer-more">
                {latest.more.map(({ label, go }) => (
                  <button
                    type="button"
                    key={label}
                    onClick={(event) => {
                      if (again(event)) return;
                      go();
                      // What comes of it is said here, or shows on the page.
                      inBar();
                    }}
                  >
                    <Said text={label} />
                  </button>
                ))}
              </span>
            )}
            {latest.link && (
              <button type="button" className="answer-link" onClick={latest.link.go}>
                <Said text={latest.link.label} />
              </button>
            )}
            {latest.undo !== undefined && (
              <UndoPlace
                label={wide.current}
                button={undo}
                says={latestId}
                press={
                  latest.undo &&
                  (() => {
                    if (latest.undo) latest.undo();
                    inBar();
                  })
                }
              />
            )}
            {closing(answers.pass)}
          </div>
        )}
      </div>
    </aside>
  );
}
