import { X } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { closingEvent, type Project } from "../../packages/contracts";
import {
  type AnswerInput,
  answerAbout,
  answerWords,
  type Draft,
  type Entry,
  Outbox,
  type Target,
} from "../../packages/core/answers";
import type { Check } from "../../packages/core/checks";
import { Drafts } from "../../packages/core/drafts";
import { type Names, namesOf } from "../../packages/core/names";
import { type ToldLine, toldWith } from "../../packages/core/report";
import { TriageDrafts } from "../../packages/core/triagePage";
import { aboutWhole } from "../../packages/core/wholeAnswer";
import { demo, submitWork } from "./catalog";
import { hear } from "./DiscussionForm";
import { endWords, type Typed, typedIdeas } from "./ideaTyping";
import { Said } from "./Said";
import { Config } from "./Settings";
import { SureDialog } from "./SureDialog";
import type { After } from "./Triage";

/** How long a saved line stays, unless the owner is on it. */
const savedMs = 8000;

/** What the app does for the answers: its catalog, its pages and starting afresh. */
export type AnswersApp = {
  /** What the owner calls the columns and the statuses. */
  names: () => Names;
  project: (id: string) => Project | undefined;
  reload: () => Promise<void>;
  saved: (p: Project) => void;
  open: (projectId: string, target: Target) => void;
  restart: () => void;
};
/** Something the bar says besides the answers, until the owner closes it. */
type Notice = {
  id: string;
  about: string;
  text: string;
  projectId: string;
  /** What opens from there, if anything does. */
  item?: string;
  /** Whether the item is an entry in triage, which opens there (B64). */
  entry?: true;
  /** Whether it is a topic in Messages (B135). */
  topic?: true;
};
/**
 * What the bar says of something else that was saved, a bug the owner reported or an idea they
 * added (B64). It stays until the next one, or until they close it, so Undo is there all the time.
 */
export type Told = ToldLine & {
  text: string;
  projectId: string;
  open?: Target;
  undo?: () => void;
  /** It wasn't done, and can be tried again. */
  again?: () => void;
  /** It can be done all the same, by a button that says what (B150). */
  anyway?: { label: string; go: () => void };
};
/** What an answer or a draft is for: a request, or the first requirement of a check with all else in it (B62). */
export type About = { request: string; with?: readonly string[] };
export const aboutOf = (check: Check): About =>
  check.requirements.length ? aboutWhole(check) : { request: check.requests[0]?.id ?? "" };
export type AnswersApi = {
  list: readonly Entry[];
  /** What the owner typed and would lose, once Hub asks before it ends (B91). */
  asks: readonly Typed[] | undefined;
  /** What the owner said to that. */
  close: (sure: boolean) => void;
  /** An answer's line, in the owner's words. */
  words: (e: Entry) => ReturnType<typeof answerWords>;
  notices: readonly Notice[];
  /** Says in the bar what went wrong somewhere the owner no longer is (B61). */
  tell: (notice: Omit<Notice, "id">) => void;
  hush: (id: string) => void;
  told: readonly Told[];
  /** Says something new, or what came of something the bar has a line about. */
  say: (told: Told) => void;
  unsay: (id: string) => void;
  /** Holds the window while something else is saved, as for an answer. It gives whether that went well. */
  waitFor: (save: Promise<boolean>) => void;
  /**
   * Saves what still waits at once, before a project goes out of Hub (B145). False while an answer
   * about that project isn't saved, which stands here until the owner has seen to it.
   */
  saveNow: (projectId: string) => Promise<boolean>;
  /** The answer to a request, if there is one. */
  of: (request: string) => Entry | undefined;
  /** Whether this window answered a request, so its row may simply go. */
  savedHere: (request: string) => boolean;
  /** Whether it answered these in one check of whole requirements (B62). */
  wholeHere: (requests: readonly string[]) => boolean;
  give: (p: Project, about: About, action: AnswerInput) => ReturnType<Outbox["post"]>;
  /** The answer on its way that one about any of the same waits for. */
  before: (about: About) => Entry | undefined;
  undo: (request: string) => void;
  /** `anyway` goes on where Hub can't read the messages of the project (B150). */
  retry: (request: string, anyway?: boolean) => void;
  drop: (request: string) => void;
  /**
   * What the owner typed for a question or a check, taken over from an earlier check on the same
   * work, or from how that work was asked before, whole or piece by piece (B62). It moves.
   * `now` is the draft of a pane that goes on with this check, as it is there.
   */
  draft: (p: Project, check: Check, now?: { request: string; draft: Draft }) => Draft;
  /** The same without taking anything over. */
  peek: (request: string) => Draft | undefined;
  keep: (request: string, draft: Draft, from?: (draft: Draft) => void) => void;
  /** Hears what is typed for the same request in another pane. */
  follow: (request: string, hear: (draft: Draft) => void) => () => void;
  /** What the owner typed and ticked in triage, and what the last answer there did (B64). */
  triage: TriageDrafts<After>;
  open: (projectId: string, target: Target) => void;
  /** Shows a project another part of a request saved, such as a picture kept (B61). */
  show: (p: Project) => void;
};
export const Answers = createContext<AnswersApi | null>(null);
export function useAnswerDesk() {
  const answers = useContext(Answers);
  if (!answers) throw Error("Answers are not provided");
  return answers;
}

/**
 * The owner's answers for the whole window (B60): the outbox with its five
 * seconds, and what has been typed but not sent, by request. Both live in
 * memory only. Drafts change as the owner types and redraw nothing here, so
 * the pane that shows them keeps its own copy.
 */
export function useAnswers(app: AnswersApp): AnswersApi {
  const latest = useRef(app);
  latest.current = app;
  const [drafts] = useState(
    () =>
      new Drafts(
        (id) => outbox.before({ request: id }) !== undefined,
        // Heard while a pane is being drawn, which is no time to change the bar.
        (id) => queueMicrotask(() => outbox.edited(id)),
      ),
  );
  const [triage] = useState(() => new TriageDrafts<After>());
  const listeners = useRef(new Set<() => void>());
  const [outbox] = useState(
    () =>
      new Outbox({
        send: (p, action, id, anyway) => submitWork(p, action, id, anyway),
        project: (id) => latest.current.project(id),
        reload: () => latest.current.reload(),
        saved: (p) => latest.current.saved(p),
        changed: () => {
          // What is saved is no draft any more, and must not turn up in a later check.
          for (const e of outbox.list())
            if (e.state === "saved") drafts.drop([e.request, ...(e.with ?? [])]);
          for (const tell of listeners.current) tell();
          hold();
        },
        leave: (how) => {
          if (how === "reload") latest.current.restart();
          // Not while Hub asks, which goes on once the owner has said so.
          else if (!asking.current) leave();
        },
        // Hub stays open and says why, so there is nothing to ask any more.
        stay: () => answered(false),
      }),
  );
  const [asks, ask] = useState<readonly Typed[]>();
  const asking = useRef(false);
  const held = useRef("");
  /**
   * Tells main what would be lost, before anything else can happen, so it knows by the time the
   * owner closes the window. `close` ends a close it told of. Main closes the window then, because
   * a page that closes itself takes the window with it, also when Hub should stay open (B118).
   */
  const hold = useCallback(
    (close?: boolean) => {
      const what = { saving: outbox.busy, typed: typedIdeas().length > 0, asks: asking.current };
      const said = JSON.stringify(what);
      if (close === undefined && held.current === said) return;
      held.current = said;
      const desktop = window.portfolio;
      if (desktop?.holding) void desktop.holding(what, close);
      else if (close) window.close();
    },
    [outbox],
  );
  useEffect(() => {
    // Whatever the page before this one was asked, this one stays.
    hold(false);
    return hear(hold);
  }, [hold]);
  const leave = useCallback(() => {
    if (!outbox.busy) return hold(true);
    hold();
    outbox.leaving("close");
  }, [outbox, hold]);
  /** What came of the question before Hub ends. */
  const answered = useCallback(
    (sure: boolean) => {
      ask(undefined);
      asking.current = false;
      if (sure) leave();
      else hold(false);
    },
    [leave, hold],
  );
  const subscribe = useCallback((tell: () => void) => {
    listeners.current.add(tell);
    return () => void listeners.current.delete(tell);
  }, []);
  const list = useSyncExternalStore(subscribe, () => outbox.list());
  const [notices, setNotices] = useState<readonly Notice[]>([]);
  const [told, setTold] = useState<readonly Told[]>([]);
  useEffect(() => {
    // Closing the desktop window: main holds it while something would be lost, and tells this.
    // What is typed stays in a window that is only hidden, so then nothing is asked.
    function close(event: Event) {
      // Told once more while Hub asks: the owner has quit again, which is an answer.
      if (asking.current) return answered(true);
      const typed = (event as CustomEvent<boolean>).detail ? typedIdeas() : [];
      if (!typed.length) return leave();
      asking.current = true;
      // Main shows the window for it.
      hold();
      ask(typed);
      // An answer that waits doesn't wait for theirs.
      outbox.leaving("close");
    }
    // So the page unloading while that goes on is a reload, on the desktop.
    function before(e: BeforeUnloadEvent) {
      // The demo writes to the browser's storage, which is done before the page goes.
      if (demo) {
        void outbox.flush();
        return;
      }
      if (!outbox.leaving("reload")) return;
      e.preventDefault();
      // Electron asks for a value as well, to hold the window without a prompt.
      e.returnValue = "An answer is being saved.";
    }
    function gone() {
      if (demo) void outbox.flush();
    }
    window.addEventListener(closingEvent, close);
    window.addEventListener("beforeunload", before);
    window.addEventListener("pagehide", gone);
    return () => {
      window.removeEventListener(closingEvent, close);
      window.removeEventListener("beforeunload", before);
      window.removeEventListener("pagehide", gone);
    };
  }, [outbox, leave, hold, answered]);
  return useMemo(
    () => ({
      list,
      asks,
      close: answered,
      words: (e) => answerWords(e, latest.current.project(e.projectId), latest.current.names()),
      notices,
      tell: (notice) => setNotices((all) => [...all, { ...notice, id: crypto.randomUUID() }]),
      hush: (id) => setNotices((all) => all.filter((one) => one.id !== id)),
      told,
      say: (line) => setTold((all) => toldWith(all, line)),
      unsay: (id) => setTold((all) => all.filter((one) => one.id !== id)),
      waitFor: (save) => outbox.waitFor(save),
      async saveNow(projectId) {
        await outbox.flush();
        return !outbox.list().some((e) => e.projectId === projectId && e.state === "refused");
      },
      of: (request) => outbox.of(request),
      savedHere: (request) => outbox.savedHere(request),
      wholeHere: (all) => outbox.wholeHere(all),
      give: (p, about, action) => outbox.post(p, { id: crypto.randomUUID(), ...about, action }),
      before: (about) => outbox.before(about),
      undo: (request) => void outbox.undo(request),
      retry: (request, anyway) => outbox.retry(request, anyway),
      drop: (request) => outbox.drop(request),
      draft: (p, check, now) => drafts.of(p, check, now),
      peek: (request) => drafts.peek(request),
      follow: (request, hear) => drafts.follow(request, hear),
      keep: (request, draft, from) => {
        drafts.keep(request, draft, from);
        // What was refused is no longer what the pane shows.
        outbox.edited(request);
      },
      triage,
      open: (projectId, target) => latest.current.open(projectId, target),
      show: (p) => latest.current.saved(p),
    }),
    [list, asks, notices, told, outbox, drafts, triage, answered],
  );
}

/** The second click of a double-click. The bar comes up where the first one was, so it never means Undo. */
const again = (e: { detail: number }) => e.detail > 1;

/**
 * The answer that waits, for a dialog that covers the bar (B61): what becomes of
 * it, with Undo while there is time. It is there from the start or not at all,
 * and stays until the dialog closes, so nothing under it moves.
 */
export function AnswerLine() {
  const { list, words, undo } = useAnswerDesk();
  const [id] = useState(() => list.find((e) => e.state === "waiting" || e.state === "sending")?.id);
  const said = useRef("");
  const waited = useRef(false);
  const entry = list.find((e) => e.id === id);
  const waiting = entry?.state === "waiting";
  // Taken back, it leaves the list. Saved, it leaves too, once the bar has shown it a while.
  if (entry) said.current = words(entry).text;
  else if (waited.current) said.current = "Undone. Nothing was saved.";
  waited.current = waiting;
  if (!id) return null;
  return (
    <div className="answer">
      <span role="status">
        <Said text={said.current} />
      </span>
      {waiting && (
        <button
          type="button"
          className="answer-undo"
          onClick={(event) => {
            if (!again(event)) undo(entry.request);
          }}
        >
          Undo
        </button>
      )}
    </div>
  );
}

/** The request the owner is on, else the page's heading: where focus goes when its place is gone. */
export function focusPlace() {
  const places = [
    '.inbox-row[aria-current="true"]',
    ".inbox-detail h2, .issue-panel h2",
    "[data-page-focus]",
  ].map((place) => document.querySelector<HTMLElement>(place));
  // The page takes no focus while the issue panel covers it.
  places.find((place) => place && !place.closest("[inert]"))?.focus({ preventScroll: true });
}

/**
 * The bar at the bottom of every page: the answer that waits, with Undo, then
 * what became of it. It stays while the owner moves around, so an answer can be
 * undone from anywhere and a refusal is never missed.
 */
export function AnswerBar({ projects }: { projects: Project[] }) {
  const answers = useAnswerDesk();
  const names = namesOf(useContext(Config));
  const { list } = answers;
  const id = useId();
  const box = useRef<HTMLElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  /** Undo had focus, so its place has to be found when it goes. */
  const onUndo = useRef(false);
  const waiting = list.find((e) => e.state === "waiting")?.id;
  const saved = list.find((e) => e.state === "saved")?.request;
  const { drop } = answers;
  useEffect(() => {
    if (waiting) undo.current?.focus({ preventScroll: true });
    else if (onUndo.current) {
      onUndo.current = false;
      if (!document.activeElement || document.activeElement === document.body) focusPlace();
    }
  }, [waiting]);
  // The bar lies over the page, and its lines can pile up, so the page keeps room for its real height.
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
  // A saved line has said what it had to. It waits while the pointer or focus is on it.
  useEffect(() => {
    if (!saved) return;
    let timer: ReturnType<typeof setTimeout>;
    const leave = () => {
      if (box.current?.matches(":hover, :focus-within")) timer = setTimeout(leave, savedMs / 4);
      else drop(saved);
    };
    timer = setTimeout(leave, savedMs);
    return () => clearTimeout(timer);
  }, [saved, drop]);
  const line = (e: Entry) => {
    const p = projects.find((one) => one.id === e.projectId);
    const words = answerWords(e, p, names);
    const { open } = words;
    // A refused answer stays while the owner goes on, so it says which one it is.
    const about = e.state === "refused" ? answerAbout(e, p) : undefined;
    return (
      <div
        className="answer"
        data-state={e.state}
        data-wide={words.anyway ? "" : undefined}
        key={e.id}
      >
        <span id={`${id}-${e.id}`}>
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
        {e.state === "waiting" && (
          <button
            ref={undo}
            type="button"
            className="answer-undo"
            aria-describedby={`${id}-${e.id}`}
            onFocus={() => {
              onUndo.current = true;
            }}
            onBlur={() => {
              onUndo.current = false;
            }}
            onKeyDown={(event) => {
              // The key that answered may still be down, and Undo has just taken focus from it.
              if (event.repeat && (event.key === "Enter" || event.key === " "))
                event.preventDefault();
            }}
            onClick={(event) => {
              if (!again(event)) answers.undo(e.request);
            }}
          >
            Undo
          </button>
        )}
        {open && (
          <button type="button" onClick={() => answers.open(e.projectId, open)}>
            {open.label}
          </button>
        )}
        {words.retry && (
          <button
            type="button"
            onClick={() => {
              answers.retry(e.request);
              // The button goes while the answer is on its way.
              focusPlace();
            }}
          >
            Try again
          </button>
        )}
        {words.anyway && words.retry && (
          <button
            type="button"
            onClick={() => {
              answers.retry(e.request, true);
              focusPlace();
            }}
          >
            {words.anyway}
          </button>
        )}
        {(e.state === "saved" || e.state === "refused") && (
          <button
            type="button"
            className="answer-close"
            aria-label="Close this message"
            onClick={() => {
              drop(e.request);
              focusPlace();
            }}
          >
            <X size={15} />
          </button>
        )}
      </div>
    );
  };
  const { notices, hush, told, unsay, asks } = answers;
  const refused = list.filter((e) => e.state === "refused");
  const rest = list.filter((e) => e.state !== "refused");
  // Empty, it is no place on the page, only a region that waits for something to say.
  const place =
    list.length || notices.length || told.length
      ? { "aria-label": "Your answers" }
      : { role: "presentation" };
  return (
    <aside className="answers" ref={box} {...place}>
      {asks && (
        <SureDialog {...endWords(asks)} yes="Close Hub" no="Keep Hub open" answer={answers.close} />
      )}
      {refused.length + notices.length > 0 && (
        <div role="alert">
          {refused.map(line)}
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
              <button
                type="button"
                className="answer-close"
                aria-label="Close this message"
                onClick={() => {
                  hush(id);
                  focusPlace();
                }}
              >
                <X size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
      {/* Always there, so a screen reader says the first line put in it, and each change after. */}
      <div role="status">
        {rest.map(line)}
        {told.map(
          ({ id: about, busy, text, projectId, open, undo: back, again: retry, anyway }) => (
            <div
              className="answer"
              data-state="saved"
              data-wide={anyway ? "" : undefined}
              key={about}
            >
              <span>
                <Said text={text} />
              </span>
              {open && (
                <button type="button" onClick={() => answers.open(projectId, open)}>
                  <Said text={open.label} />
                </button>
              )}
              {[
                ...(retry ? [{ label: "Try again", go: retry }] : []),
                ...(anyway ? [anyway] : []),
              ].map(({ label, go }) => (
                <button
                  type="button"
                  key={label}
                  onClick={() => {
                    // What comes of it is said anew, or shows on the page.
                    unsay(about);
                    go();
                    focusPlace();
                  }}
                >
                  {label}
                </button>
              ))}
              {back && (
                <button
                  type="button"
                  className="answer-undo"
                  onClick={(event) => {
                    if (again(event)) return;
                    back();
                    focusPlace();
                  }}
                >
                  Undo
                </button>
              )}
              {/* Not while there is more to come, which would have nowhere to stand. */}
              {!busy && (
                <button
                  type="button"
                  className="answer-close"
                  aria-label="Close this message"
                  onClick={() => {
                    unsay(about);
                    focusPlace();
                  }}
                >
                  <X size={15} />
                </button>
              )}
            </div>
          ),
        )}
      </div>
    </aside>
  );
}
