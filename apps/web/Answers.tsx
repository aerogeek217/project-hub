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
import { type Check, needName, requestRowId } from "../../packages/core/checks";
import { Drafts } from "../../packages/core/drafts";
import { type Names, namesOf } from "../../packages/core/names";
import { type ToldLine, toldWith } from "../../packages/core/report";
import { requirements } from "../../packages/core/requirements";
import type { Sends } from "../../packages/core/sends";
import { readOfEntry, TriageDrafts, triageId, undoneWords } from "../../packages/core/triagePage";
import { eventOf, takenBack } from "../../packages/core/undo";
import {
  answerLine,
  type Given,
  type AnswerLine as LineOf,
  type Now,
  type Offer,
  saidOf,
  takeBack,
  type Way,
  waitsAgain,
  wayBack,
} from "../../packages/core/undoDesk";
import { typedIn } from "../../packages/core/undoTyped";
import { aboutWhole } from "../../packages/core/wholeAnswer";
import { workspace } from "../../packages/core/work";
import { demo, submitWork } from "./catalog";
import { hear, keep as keepTyped, noteOf } from "./DiscussionForm";
import { endWords, type Typed, typedIdeas } from "./ideaTyping";
import { Named, Said } from "./Said";
import { Config } from "./Settings";
import { SureDialog } from "./SureDialog";
import type { After } from "./Triage";
import { lineOf } from "./useSaving";

/** What the app does for the answers: its catalog, its pages and starting afresh. */
export type AnswersApp = {
  /** What the owner calls the columns and the statuses. */
  names: () => Names;
  project: (id: string) => Project | undefined;
  reload: () => Promise<void>;
  saved: (p: Project) => void;
  open: (projectId: string, target: Target) => void;
  restart: () => void;
  /** The line of writes for a project. */
  sends: (p: Project) => Sends;
  /** What goes into whether an answer can be taken back: what agents wrote, and what waits in messages. */
  now: (p: Project) => Now;
  /** What still works once it can't. */
  offer: (p: Project, offer: Offer) => void;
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
  /**
   * The answers it tells of. The bar has Undo for them for as long as that works, and says why once
   * it doesn't (B166). `undo` is for what isn't an answer, such as a card that was moved.
   */
  given?: readonly Given[];
  undo?: () => void;
  /** One more thing the owner can do with it, and what the line says after that. */
  more?: { label: string; go: () => Promise<Pick<Told, "text" | "given" | "more">> };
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
  /** The answer to a request, if there is one. None once it was taken back, wherever that was. */
  of: (request: string) => Entry | undefined;
  /** Whether Undo works on an answer now: before it is saved, and after that as `way` says. */
  undoes: (e: Entry) => boolean;
  /** Whether this window answered a request, so its row may simply go. */
  savedHere: (request: string) => boolean;
  /** Whether it answered these in one check of whole requirements (B62). */
  wholeHere: (requests: readonly string[]) => boolean;
  give: (p: Project, about: About, action: AnswerInput) => ReturnType<Outbox["post"]>;
  /** The answer on its way that one about any of the same waits for. */
  before: (about: About) => Entry | undefined;
  /** Takes back the answer to a request, whether it is saved or not. */
  undo: (request: string) => void;
  /** Whether an answer that is saved can be taken back, and why not (B166). */
  way: (given: Given) => Way | undefined;
  /** The owner's last answer on something, for the page of that. */
  line: (p: Project, id: string) => LineOf | undefined;
  /** Takes answers back that are saved, and says in the bar what came of it. `line` is the line it has there. */
  takeBack: (given: readonly Given[], line: Pick<Told, "id" | "projectId" | "open">) => void;
  /** What still works for one that can't be. */
  offer: (projectId: string, offer: Offer) => void;
  /** What was taken back last, as the rows it can have in the Inbox now. A new object each time. */
  back: { rows: readonly string[] } | undefined;
  /** Says that something waits in the Inbox again, for what isn't in a project. */
  reopen: (rows: readonly string[]) => void;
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
          for (const e of outbox.list()) {
            if (e.state !== "saved") continue;
            // What is saved is no draft any more, and must not turn up in a later check.
            drafts.drop([e.request, ...(e.with ?? [])]);
            if (e.undoing) queueMicrotask(() => undoSaved(e));
          }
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
  const [back, setBack] = useState<AnswersApi["back"]>();
  /** What the owner had typed for each answer, by its write, so that taking it back brings it all back. */
  const given = useRef(new Map<string, { request: string; draft: Draft }>());
  /** What is being taken back. */
  const taking = useRef(new Set<string>());
  /** Says something, which is newer than the last answer that was saved. */
  const say = useCallback(
    (line: Told) => {
      for (const e of outbox.list()) if (e.state === "saved") outbox.drop(e.request);
      setTold((all) => toldWith(all, line));
    },
    [outbox],
  );
  /** Puts what the owner had written back in its form. */
  function retype(p: Project, event: number) {
    const { drafts: found, notes } = typedIn(p, event);
    const { part = "" } = p.history.find(({ revision }) => revision === event) ?? {};
    const own = given.current.get(part);
    if (own) drafts.keep(own.request, own.draft);
    else for (const { key, draft } of found) if (!drafts.peek(key)) drafts.keep(key, draft);
    for (const { item, text } of notes) {
      if (workspace(p).items.get(item)?.suggestion === "open")
        triage.note(triageId(p, item), { text, read: readOfEntry(p, item, true) });
      else {
        keepTyped(noteOf(requestRowId(p, item)), text);
        keepTyped(`${item}:note`, text);
      }
    }
  }
  /** The entry in the log that an answer of this window was saved as. */
  function eventFor(e: Entry) {
    const p = e.state === "saved" ? latest.current.project(e.projectId) : undefined;
    const event = p && eventOf(p, e.id);
    return p && event !== undefined ? { p, event } : undefined;
  }
  /** Takes answers back, one after another, and says in the bar what came of it (B166). */
  async function takeBackAll(all: readonly Given[], line: Pick<Told, "id" | "projectId" | "open">) {
    const key = all.map((one) => `${one.projectId}:${one.event}`).join();
    if (!all.length || taking.current.has(key)) return;
    taking.current.add(key);
    const many = all.length > 1;
    const step = (n: number) =>
      say({
        ...line,
        text: many ? `Taking them back, ${n} of ${all.length}…` : "Taking it back…",
        busy: true,
      });
    const left: { one: Given; text: string; again: boolean }[] = [];
    let text = "";
    const run = async () => {
      for (const [i, one] of all.entries()) {
        step(i + 1);
        const p = latest.current.project(one.projectId);
        if (!p) continue;
        const names = latest.current.names();
        const went = await takeBack(
          latest.current.sends(p),
          p,
          one.event,
          ({ stage }) => names[stage],
        );
        if (!went.ok) {
          left.push({ one, text: went.text, again: !!went.again });
          continue;
        }
        text = went.text;
        latest.current.saved(went.project);
        retype(went.project, one.event);
        if (!many || left.length === i) {
          const rows = waitsAgain(went.project, one.event);
          setBack({ rows: one.row === undefined ? rows : [one.row, ...rows] });
        }
      }
      return !left.length;
    };
    const going = run();
    outbox.waitFor(going);
    await going.catch(() => undefined);
    taking.current.delete(key);
    // The button that had focus is gone with its line.
    requestAnimationFrame(() => {
      const at = document.activeElement;
      if (!at || at === document.body) focusPlace();
    });
    const [first] = left;
    if (many) {
      const again = left.filter((one) => one.again).map(({ one }) => one);
      const words = left.map((one) => one.text);
      return say({
        ...line,
        text: undoneWords(all.length - left.length, all.length, words),
        ...(again.length ? { given: again } : {}),
      });
    }
    if (!first) return say({ ...line, text });
    // Somebody was a moment faster, and the bar says so by itself, with what still works.
    const p = latest.current.project(first.one.projectId);
    const way = p && wayBack(p, first.one.event, undefined, latest.current.now(p));
    if (p && way && !way.undo)
      return say({ ...line, text: saidOf(p, first.one.event)?.text ?? "", given: [first.one] });
    say({ ...line, text: first.text, ...(first.again ? { given: [first.one] } : {}) });
  }
  function undoSaved(e: Entry) {
    if (!outbox.list().some(({ id }) => id === e.id)) return;
    const { p, event } = eventFor(e) ?? {};
    if (!p || event === undefined) return;
    outbox.drop(e.request);
    void takeBackAll([{ projectId: p.id, event }], lineFor(p, e.on));
  }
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
      back,
      say,
      unsay: (id) => setTold((all) => all.filter((one) => one.id !== id)),
      waitFor: (save) => outbox.waitFor(save),
      async saveNow(projectId) {
        await outbox.flush();
        return !outbox.list().some((e) => e.projectId === projectId && e.state === "refused");
      },
      of(request) {
        const e = outbox.of(request);
        const saved = e && eventFor(e);
        return saved && takenBack(saved.p, saved.event) ? undefined : e;
      },
      undoes(e) {
        const { p, event } = eventFor(e) ?? {};
        if (p && event !== undefined)
          return !!wayBack(p, event, undefined, latest.current.now(p))?.undo;
        return e.state === "waiting" || (e.state === "sending" && !e.undoing);
      },
      savedHere: (request) => outbox.savedHere(request),
      wholeHere: (all) => outbox.wholeHere(all),
      give(p, about, action) {
        const id = crypto.randomUUID();
        const draft = drafts.peek(about.request);
        const said = outbox.post(p, { id, ...about, action });
        if (said !== "posted") return said;
        if (draft) given.current.set(id, { request: about.request, draft });
        // It is the last answer from now on.
        setTold((all) => all.filter(({ busy }) => busy));
        return said;
      },
      before: (about) => outbox.before(about),
      undo(request) {
        const e = outbox.of(request);
        if (e?.state === "saved") undoSaved(e);
        else outbox.undo(request);
      },
      way(one) {
        const p = latest.current.project(one.projectId);
        return p && wayBack(p, one.event, undefined, latest.current.now(p));
      },
      line: (p, id) => answerLine(p, id, latest.current.now(p)),
      takeBack: (all, line) => void takeBackAll(all, line),
      reopen: (rows) => setBack({ rows }),
      offer(projectId, offer) {
        const p = latest.current.project(projectId);
        if (p) latest.current.offer(p, offer);
      },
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
    [list, asks, notices, told, back, outbox, drafts, triage, answered, say],
  );
}

/** The line in the bar about an answer: an issue, or a requirement. */
export function lineFor(p: Project, id: string) {
  const need = requirements(p).get(id);
  if (!need) return lineOf(p, id);
  const label = `Open ${needName(p, need)}`;
  return { id, projectId: p.id, open: { requirement: id, label } };
}
/** The second click of a double-click. The bar comes up where the first one was, so it never means Undo. */
const again = (e: { detail: number }) => e.detail > 1;

/**
 * The answer that waits, for a dialog that covers the bar (B61): what becomes of
 * it, with Undo while there is time. It is there from the start or not at all,
 * and stays until the dialog closes, so nothing under it moves.
 */
export function AnswerLine() {
  const { list, told, words, undo, undoes } = useAnswerDesk();
  const [first] = useState(() => list.find((e) => e.state === "waiting" || e.state === "sending"));
  const said = useRef("");
  const waited = useRef(false);
  const entry = list.find((e) => e.id === first?.id);
  // Taken back, it leaves the list. What came of one that was saved is said in the bar as well.
  if (entry) said.current = words(entry).text;
  else if (waited.current) said.current = "Undone. Nothing was saved.";
  else said.current = told.find((one) => one.id === first?.on)?.text || said.current;
  waited.current = entry ? entry.state === "waiting" : waited.current;
  if (!first) return null;
  return (
    <div className="answer">
      <span role="status">
        <Said text={said.current} />
      </span>
      {entry && undoes(entry) && (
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
  const { drop } = answers;
  useEffect(() => {
    if (waiting) undo.current?.focus({ preventScroll: true });
    else if (onUndo.current) {
      onUndo.current = false;
      // The answer is saved, so the owner goes on. Undo is there still.
      const at = document.activeElement;
      if (!at || at === document.body || at === undo.current) focusPlace();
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
  /**
   * What stands beside an answer that is saved (B166): Undo while it can be taken back, and after
   * that who did what and what still works. One of several can go back for as long as any can.
   */
  function still(given: readonly Given[] = []) {
    const ways = given.map((one) => answers.way(one));
    if (ways.some((way) => way?.undo)) return { undo: true };
    const [one] = given;
    const way = ways[0];
    // They pressed Undo somewhere else, on the page of it or in another window.
    if (one && !way) return { undo: false, text: " You've taken that back since." };
    if (!one || !way || way.undo) return { undo: false };
    const { text, by } = way.ended;
    return {
      undo: false,
      text: <Named text={` ${text}`} name={by} />,
      offers: way.offers.map((offer) => (
        <button
          type="button"
          key={offer.does}
          onClick={(event) => {
            if (!again(event)) answers.offer(one.projectId, offer);
          }}
        >
          <Said text={offer.label} />
        </button>
      )),
    };
  }
  const line = (e: Entry) => {
    const p = projects.find((one) => one.id === e.projectId);
    const words = answerWords(e, p, names);
    const { open } = words;
    // A refused answer stays while the owner goes on, so it says which one it is.
    const about = e.state === "refused" ? answerAbout(e, p) : undefined;
    const event = p && e.state === "saved" ? eventOf(p, e.id) : undefined;
    const rest = still(event === undefined ? [] : [{ projectId: e.projectId, event }]);
    return (
      <div
        className="answer"
        data-state={e.state}
        data-wide={words.anyway || rest.offers?.length ? "" : undefined}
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
          {rest.text}
        </span>
        {answers.undoes(e) && (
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
              if (again(event)) return;
              answers.undo(e.request);
              if (e.state !== "waiting") focusPlace();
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
        {rest.offers}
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
        {told.map((one) => {
          const { id: about, busy, text, projectId, open, given, more, again: retry, anyway } = one;
          const at = { id: about, projectId, ...(open ? { open } : {}) };
          const rest = still(given);
          const back = given && rest.undo ? () => answers.takeBack(given, at) : one.undo;
          return (
            <div
              className="answer"
              data-state="saved"
              data-wide={anyway || more || rest.offers?.length ? "" : undefined}
              key={about}
            >
              <span>
                <Said text={text} />
                {rest.text}
              </span>
              {open && (
                <button type="button" onClick={() => answers.open(projectId, open)}>
                  <Said text={open.label} />
                </button>
              )}
              {rest.offers}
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
              {more && (
                <button
                  type="button"
                  onClick={(event) => {
                    if (again(event)) return;
                    answers.say({ ...at, text, busy: true });
                    const going = more.go().then((next) => answers.say({ ...at, ...next }));
                    answers.waitFor(going.then(() => true));
                    focusPlace();
                  }}
                >
                  {more.label}
                </button>
              )}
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
                  {given && given.length > 1 ? `Undo all ${given.length}` : "Undo"}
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
          );
        })}
      </div>
    </aside>
  );
}
