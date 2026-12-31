import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { closingEvent, type Project } from "../../packages/contracts";
import type { Item } from "../../packages/contracts/work";
import {
  type AnswerInput,
  answerWords,
  type Draft,
  type Entry,
  Outbox,
  type Target,
} from "../../packages/core/answers";
import { type Check, needName, requestRowId, rowOf } from "../../packages/core/checks";
import { Drafts } from "../../packages/core/drafts";
import type { Names } from "../../packages/core/names";
import { type TheLine, type ToldLine, toldWith, wentOn } from "../../packages/core/report";
import { requirements } from "../../packages/core/requirements";
import type { Sends } from "../../packages/core/sends";
import { readOfEntry, TriageDrafts, triageId, undoneWords } from "../../packages/core/triagePage";
import { eventOf, takenBack } from "../../packages/core/undo";
import {
  answerLine,
  type Given,
  gaveBack,
  type AnswerLine as LineOf,
  type Now,
  type Offer,
  type Since,
  saidOf,
  sinceThat,
  takeBack,
  waitsAgain,
  wayBack,
} from "../../packages/core/undoDesk";
import { asBefore, type HowMany, undoneNow, undoUnsure } from "../../packages/core/undoNews";
import { typedIn } from "../../packages/core/undoTyped";
import { aboutWhole } from "../../packages/core/wholeAnswer";
import { workspace } from "../../packages/core/work";
import { atThing } from "./answerFocus";
import { demo, submitWork } from "./catalog";
import { hear, keep as keepTyped, noteOf } from "./DiscussionForm";
import { type Typed, typedIdeas } from "./ideaTyping";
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
  /** Another object with each message, since one can end the time for an Undo. */
  heard: object | undefined;
  /** What still works once it can't. */
  offer: (p: Project, offer: Offer) => void;
  /** Whether something in triage waits for the owner in the Inbox. */
  sorts: (p: Project, item: Item) => boolean;
  /** Who has a check by now that names an agent: the owner, that agent, or another one by name. */
  checker: (p: Project, item: Item) => { mine: boolean; name?: string | undefined };
};
/** Something the bar says besides the answers, until the owner closes it. */
export type Notice = {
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
 * added (B64). It has the bar until the next one, until they close it, or until its time is over (B215).
 */
export type Told = ToldLine & {
  text: string;
  projectId: string;
  open?: Target;
  /** Something went back or is on its way there, so there is nothing to press any more. */
  undone?: true;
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
/** What came of taking something back. With `again` it can be tried again, from where it stopped. */
export type WentBack = {
  ok: boolean;
  text: string;
  again?: true | (() => Promise<WentBack>) | undefined;
};
/** Takes back something that is no answer, such as a card that was moved, and says what came of it. */
export type GoBack = (
  line: Pick<Told, "id" | "projectId" | "open">,
  run: () => Promise<WentBack>,
  /** What it was about, where the focus goes, and what is ticked again where that was several. */
  about?: readonly string[],
) => void;
/** The line about what was answered together in triage. */
export const manyId = "triage";
/** What was taken back last, for the pages. A new object each time. */
export type Back = {
  /** The rows it can have in the Inbox now, the likeliest first. */
  rows: readonly string[];
  /** What was ticked when it was answered with others, by its item or its row in the Inbox. */
  ticks?: readonly string[];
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
  /** The one line there is of anything but an answer on its way (B166). */
  told: Told | undefined;
  /** How many lines there have been. One more is another thing that the owner did. */
  turn: number;
  /** Says something new, or what came of something the bar has a line about. */
  say: (told: Told) => void;
  /** The same for what ended by itself. It waits until the bar is empty, so no Undo goes for it. */
  sayAfter: (told: Told) => void;
  /** The owner has gone on, or closed the line. What still waits is saved at once. */
  pass: () => void;
  goBack: GoBack;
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
  /** What the bar says of answers that are saved: whether they can go back, and why not (B166). */
  since: (given: readonly Given[]) => Since;
  /** The answer that an entry of the list was saved as. */
  givenAs: (e: Entry) => Given | undefined;
  /** The owner's last answer on something, for the page of that. */
  line: (p: Project, id: string) => LineOf | undefined;
  /** Takes answers back that are saved, and says in the bar what came of it. `line` is the line it has there. */
  takeBack: (given: readonly Given[], line: Pick<Told, "id" | "projectId" | "open">) => void;
  /** What still works for one that can't be. */
  offer: (projectId: string, offer: Offer) => void;
  /** What was taken back last. */
  back: Back | undefined;
  /** Says that something waits in the Inbox again, for what isn't in a project, or is ticked again. */
  reopen: (rows: readonly string[], ticks?: readonly string[]) => void;
  /** Whether an answer is on its way back. */
  takes: (given: Given) => boolean;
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
        // Before it was saved, or while it was and then wasn't.
        undone: (e) => saidUndone(e),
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
  const [{ line: told, turn }, setBar] = useState<TheLine<Told>>({ passed: [], turn: 0 });
  const bar = useRef<TheLine<Told>>({ passed: [], turn: 0 });
  const [back, setBack] = useState<Back>();
  /** The answers on their way back, by their project and event. */
  const [taken, setTaken] = useState<ReadonlySet<string>>(new Set());
  const keyOf = ({ projectId, event }: Given) => `${projectId}:${event}`;
  /** What the owner had typed for each answer, by its write, so that taking it back brings it all back. */
  const given = useRef(new Map<string, { request: string; draft: Draft }>());
  /** What is being taken back. */
  const taking = useRef(new Set<string>());
  const setLine = useCallback((next: TheLine<Told>) => {
    bar.current = next;
    setBar(next);
  }, []);
  /** Says something. It is the last thing the owner did, so an answer before it is saved at once. */
  const say = useCallback(
    (line: Told) => {
      const { late, ...next } = toldWith(bar.current, line);
      // With an Undo it is on its own page. Something that didn't work is told all the same.
      if (late && !late.given && !late.undo && !late.undone) {
        const { text, projectId, open } = late;
        const item = open && "item" in open ? { item: open.item } : {};
        setNotices((all) => [
          ...all,
          { id: crypto.randomUUID(), about: "", text, projectId, ...item },
        ]);
      }
      if (!late) outbox.pass();
      setLine(next);
    },
    [outbox, setLine],
  );
  /** What waits until the bar is empty. */
  const later = useRef<Told[]>([]);
  const sayNext = useCallback(() => {
    if (bar.current.line || outbox.list().some((e) => e.state !== "refused" && !e.quiet)) return;
    const next = later.current.shift();
    if (next) say(next);
  }, [outbox, say]);
  // What stands there goes by itself, so its turn comes.
  useEffect(sayNext, [told, list, sayNext]);
  const sayAfter = useCallback(
    (line: Told) => {
      later.current.push(line);
      sayNext();
    },
    [sayNext],
  );
  const pass = useCallback(() => {
    outbox.pass();
    setLine(wentOn(bar.current));
  }, [outbox, setLine]);
  /** What the owner calls things, and what is in their Inbox, for what is said after Undo. */
  const viewOf = (p: Project) => {
    const names = latest.current.names();
    return {
      status: ({ stage }: Item) => names[stage],
      sorts: (item: Item) => latest.current.sorts(p, item),
      checker: (item: Item) => latest.current.checker(p, item),
    };
  };
  /** Takes back something that is no answer. */
  function goBack(...[line, run, about = [line.id]]: Parameters<GoBack>) {
    const { id, projectId } = line;
    say({ id, projectId, text: "Undoing…", busy: true, undone: true });
    const going = run().catch((): WentBack => ({ ok: false, text: undoUnsure, again: run }));
    outbox.waitFor(going.then(({ ok }) => ok));
    void going.then(({ ok, text, again }) => {
      say({
        ...(ok ? { id, projectId, undone: true } : line),
        text,
        ...(again ? { again: () => goBack(line, again === true ? run : again, about) } : {}),
      });
      if (ok && about.length > 1) setBack({ rows: [], ticks: about });
      atThing(projectId, about);
    });
  }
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
    const event = p && eventOf(p, e.as ?? e.id);
    return p && event !== undefined ? { p, event } : undefined;
  }
  /** Takes answers back, one after another, and says in the bar what came of it (B166). */
  async function takeBackAll(all: readonly Given[], line: Pick<Told, "id" | "projectId" | "open">) {
    const key = all.map(keyOf).join();
    if (!all.length || taking.current.has(key)) return;
    taking.current.add(key);
    const many = all.length > 1;
    const { id, projectId } = line;
    const mark = (one: Given, on: boolean) =>
      setTaken((had) => {
        const next = new Set(had);
        on ? next.add(keyOf(one)) : next.delete(keyOf(one));
        return next;
      });
    const left: { one: Given; text: string; again: boolean }[] = [];
    const gone: { text: string; many: HowMany; rows: string[]; ids: string[] }[] = [];
    const run = async () => {
      for (const [i, one] of all.entries()) {
        const text = many ? `Undoing ${i + 1} of ${all.length}…` : "Undoing…";
        say({ id, projectId, text, busy: true, undone: true });
        mark(one, true);
        const p = latest.current.project(one.projectId);
        const went =
          p &&
          (await takeBack(latest.current.sends(p), p, one.event, viewOf(p)).catch(() => undefined));
        if (went?.ok) latest.current.saved(went.project);
        mark(one, false);
        if (!went?.ok) {
          left.push({ one, text: went?.text ?? undoUnsure, again: !went || !!went.again });
          continue;
        }
        retype(went.project, one.event);
        const rows = waitsAgain(went.project, one.event);
        gone.push({
          ...{ text: went.text, many: went.many ?? asBefore },
          ...{ rows: one.row === undefined ? rows : [one.row, ...rows] },
          ids: gaveBack(went.project, one.event),
        });
      }
      return !left.length;
    };
    const going = run();
    outbox.waitFor(going);
    await going.catch(() => undefined);
    taking.current.delete(key);
    if (gone.length)
      setBack({
        rows: gone[0]?.rows ?? [],
        ...(many || id === manyId
          ? { ticks: gone.flatMap(({ rows, ids }) => [...rows, ...ids]) }
          : {}),
      });
    say(whatCame(all, line, gone, left));
    atThing(
      projectId,
      gone.flatMap(({ ids, rows }) => [...rows, ...ids]),
    );
  }
  /** What the bar says once these were taken back, or couldn't be. */
  function whatCame(
    all: readonly Given[],
    line: Pick<Told, "id" | "projectId" | "open">,
    gone: readonly { text: string; many: HowMany }[],
    left: readonly { one: Given; text: string; again: boolean }[],
  ): Told {
    const again = left.filter((one) => one.again).map(({ one }) => one);
    const retry = again.length ? { again: () => void takeBackAll(again, line) } : {};
    const { id, projectId } = line;
    const [first] = left;
    if (all.length > 1) {
      const reasons = left.map((one) => one.text);
      const text = undoneWords(
        gone.map(({ many }) => many),
        all.length,
        reasons,
      );
      return { id, projectId, text, ...(gone.length ? { undone: true } : {}), ...retry };
    }
    if (!first) return { id, projectId, text: gone[0]?.text ?? "", undone: true };
    // Someone was a moment faster, and the bar says so by itself, with what still works.
    const p = latest.current.project(first.one.projectId);
    const way = p && wayBack(p, first.one.event, undefined, latest.current.now(p));
    if (p && way && !way.undo)
      return { ...line, text: saidOf(p, first.one.event)?.text ?? "", given: [first.one] };
    return { ...line, text: first.text, ...retry };
  }
  /** What is said of an answer that went back before anything was written. */
  function saidUndone(e: Entry) {
    const p = latest.current.project(e.projectId);
    if (!p) return;
    const whole = e.action.type === "verify" ? e.action : undefined;
    const ids = whole?.requirements.map(({ id }) => id) ?? [e.on];
    say({ id: e.on, projectId: p.id, text: undoneNow(p, ids, viewOf(p)), undone: true });
    const asked = whole?.requests ?? [e.request];
    atThing(p.id, [
      ...asked.map((id) => rowOf(p, id)),
      ...ids.flatMap((id) => [requestRowId(p, id), id]),
    ]);
  }
  function undoSaved(e: Entry) {
    if (!outbox.list().some(({ id }) => id === e.id)) return;
    const { p, event } = eventFor(e) ?? {};
    if (!p || event === undefined) return;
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
      turn,
      back,
      say,
      sayAfter,
      pass,
      goBack,
      takes: (one) => taken.has(keyOf(one)),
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
        const { passed, turn } = wentOn(bar.current);
        setLine({ passed, turn: turn + 1 });
        return said;
      },
      before: (about) => outbox.before(about),
      undo(request) {
        const e = outbox.of(request);
        if (e?.state === "saved") undoSaved(e);
        else outbox.undo(request);
      },
      since: (all) =>
        sinceThat(
          all.map((one) => ({ ...one, p: latest.current.project(one.projectId) })),
          latest.current.now,
          viewOf,
        ),
      givenAs(e) {
        const { p, event } = eventFor(e) ?? {};
        return p && event !== undefined ? { projectId: p.id, event } : undefined;
      },
      line: (p, id) => answerLine(p, id, latest.current.now(p)),
      takeBack: (all, line) => void takeBackAll(all, line),
      reopen: (rows, ticks) => setBack({ rows, ...(ticks ? { ticks } : {}) }),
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
    [
      ...[list, asks, notices, told, turn, back, taken, outbox, drafts, triage, app.heard],
      ...[answered, say, sayAfter, pass, setLine],
    ],
  );
}

/** The line in the bar about an answer: an issue, or a requirement. */
export function lineFor(p: Project, id: string) {
  const need = requirements(p).get(id);
  if (!need) return lineOf(p, id);
  const label = `Open ${needName(p, need)}`;
  return { id, projectId: p.id, open: { requirement: id, label } };
}
