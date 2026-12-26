import type { Project, WorkResult } from "../contracts";
import { type WorkInput, workCommand } from "../contracts/work";
import { anywayWords } from "./answerNames";
import { concernsIn, nameOf, needName, reportedSince, wentWords } from "./checks";
import { clip } from "./index";
import { itemKeys } from "./keys";
import type { Names } from "./names";
import { planSaid, planSaved } from "./planPage";
import { isPlan, planChoice } from "./plans";
import {
  forCoordinator,
  isSpot,
  listed,
  openOn,
  optionTitle,
  quoted,
  type Request,
  requests,
} from "./requests";
import { requirements } from "./requirements";
import { blindWords, finishes, type Held } from "./settle";
import type { TalkAsk } from "./topics";
import { askedWords } from "./undo";
import { acceptedLast, changesSince, type Read, shortWords, staysWords } from "./wholeCheck";
import { workspace } from "./work";

export { wentWords } from "./checks";

/**
 * The owner's answers on their way to the catalog (ADR 0044, B60). An answer
 * waits a few seconds so the owner can undo it, and nothing is written until
 * then. It lives only here, in the window's memory: never stored, never logged.
 * Two promises hold whatever happens around it. An answer is never lost
 * without the owner being told, and never written twice: it keeps one write ID
 * for its whole life, and the catalog takes a write once.
 */

/** How long the owner can undo an answer. */
export const undoMs = 5000;
/** How often a stale answer is sent before Hub gives up and says so. */
const tries = 3;

/** What the owner has typed or chosen for a request, kept while they look elsewhere and after Undo. */
export type Draft = {
  /** The form open in the pane. */
  form?: "followUps" | "fail" | "no";
  choice?: number;
  /** They picked none of the options and answer in their own words (B149). */
  other?: true;
  /** Why, or the owner's own answer when they picked no option. What a plan should have different (B63). */
  why?: string;
  /** They wrote that about an earlier plan for the same work, and haven't touched it since. */
  earlier?: true;
  followUps?: string;
  /** What went wrong, and the bug's title once the owner edits it. */
  wrong?: string;
  bug?: string;
  /** What they answer to a question in the agent's text, or that it needs no answer (B144). */
  reply?: string;
  noReply?: true;
  /** The questions that was about, as they stood in the text. Others are asked anew. */
  replyTo?: readonly string[];
  /** Open bugs the owner unticked, which a Pass leaves open. */
  leave?: string[];
  /**
   * What the owner ticked as not met in a check of whole requirements (B62): a criterion as
   * `<requirement>:<number>`, or the requirement's ID for one that has none.
   */
  unmet?: string[];
  /** The pieces they chose to send back, or to accept, by request, in place of what Hub ticked. */
  back?: Record<string, boolean>;
  /** The check of whole requirements all this was about, as the owner read it. */
  about?: Read;
  /** Ticks that no longer said what they had were taken out as the check was opened: some, or all. Never kept. */
  cleared?: "some" | "all";
  /** What went to other checks when the one it was about split. */
  went?: Went;
};
/** The requirements whose ticks went along with them, and the first one of the check that has the words. */
export type Went = { ticks?: { all: boolean; to: readonly string[] }; words?: string };

/** Everything the inert-text rule of a request refuses, except a line break and a tab. */
const hidden = /(?![\t\n])\p{Cc}|\p{Cf}|[\u{E0000}-\u{E007F}]/gu;
/**
 * The owner's own text as Hub stores it: the characters a request can't hold,
 * which come along when text is pasted and in some emoji, are dropped rather
 * than refused.
 */
export function cleaned(text: string) {
  return text.replace(/\r\n?/g, "\n").replace(hidden, "").trim();
}
/** The longest title of an item. */
export const titleMax = 160;
const oneLine = (text: string) => cleaned(text).replace(/\s+/g, " ").trim();
/** A bug's title from what went wrong: its first line that says something. */
export function bugTitle(note: string) {
  return clip(oneLine(cleaned(note).split("\n", 1)[0] ?? ""), titleMax).trim();
}
/**
 * Follow-up titles, one per line. A pasted list loses its bullets. One longer
 * than `titleMax` is not cut, so the pane can say so instead of losing the end.
 */
export function followUpLines(text: string) {
  return cleaned(text)
    .split("\n")
    .map((line) => oneLine(line.trim().replace(/^[-*\u2022]\s+/, "")))
    .filter(Boolean);
}

/** The writes an answer can be: a question's answer or dismissal, a Pass or a Fail, of a piece or of whole requirements. */
export type AnswerInput = Extract<WorkInput, { type: "answer" | "close" | "return" | "verify" }>;
const noted = (note: string | undefined) => {
  const text = cleaned(note ?? "");
  return text ? { note: text } : {};
};
/** `decision` is the ID of the Decision document the answer writes. A plan's answer writes none (B63). */
export function answerAction(
  r: Request,
  { choice, why }: Pick<Draft, "choice" | "why">,
  decision?: string,
): AnswerInput {
  return {
    type: "answer",
    id: r.on,
    request: r.id,
    outcome: "answered",
    ...(choice === undefined ? {} : { choice }),
    ...noted(why),
    ...(decision ? { decision: { id: decision } } : {}),
  };
}
/** The owner's answer to a plan (B63): go ahead, or not like this with what should be different. */
export const goAction = (r: Request) => answerAction(r, { choice: planChoice.go });
export const noAction = (r: Request, why: string) =>
  answerAction(r, { choice: planChoice.no, why });
export const dismissAction = (r: Request): AnswerInput => ({
  type: "answer",
  id: r.on,
  request: r.id,
  outcome: "dismissed",
});
export function passAction(
  r: Request,
  followUps: { id: string; title: string }[],
  closes: string[],
): AnswerInput {
  return {
    type: "close",
    id: r.on,
    request: r.id,
    ...(followUps.length ? { followUps } : {}),
    ...(closes.length ? { closes } : {}),
  };
}
export function failAction(
  r: Request,
  note: string,
  bug: { id: string; title: string },
): AnswerInput {
  return { type: "return", id: r.on, request: r.id, note: cleaned(note), bug };
}
/** The owner accepts what waits for a coordinator, as it is (B63). Follow-ups and bugs come only with a check of their own. */
export const acceptAction = (r: Request) => passAction(r, [], []);
/** Or it goes back with what has to change, and files no bug. */
export const returnAction = (r: Request, note: string): AnswerInput => ({
  type: "return",
  id: r.on,
  request: r.id,
  note: cleaned(note),
});

export type Given = "answered" | "dismissed" | "passed" | "failed";
function givenBy(action: AnswerInput): Given {
  if (action.type === "answer") return action.outcome === "dismissed" ? "dismissed" : "answered";
  if (action.type === "verify")
    return action.requirements.every((one) => one.met) ? "passed" : "failed";
  return action.type === "close" ? "passed" : "failed";
}
/**
 * Why an answer was not saved. `ended` is a request someone else settled or ended first, and
 * `reported` a problem an agent reported on work it would have closed. `asked` is a question about
 * that work. Nobody could say whether there is one for `unread`, and never can for `unreadable`.
 */
export type Refusal = {
  reason:
    | Extract<WorkResult, { ok: false }>["reason"]
    | "ended"
    | "gone"
    | "reported"
    | Held["held"];
  why?: string;
  /** The question an agent asked, by its request, or as it stands in the messages on the issue. */
  question?: string | TalkAsk;
};
export type Entry = {
  /** The write's ID, the same however often it is sent. */
  readonly id: string;
  readonly projectId: string;
  /** What it answers: a request, or the first requirement of a check of whole ones (B62). */
  readonly request: string;
  /** Everything else that one answer is about: the requests it settles, and the other requirements. */
  readonly with?: readonly string[];
  /** The item the request is on. The requirement, for a check of whole ones. */
  readonly on: string;
  /** The project's revision when it was given. */
  readonly since: number;
  readonly given: Given;
  /** The problems reported on that work when it was given, as `concernsIn` has them. */
  readonly concerns: readonly string[];
  readonly action: AnswerInput;
  readonly state: "waiting" | "sending" | "saved" | "refused";
  readonly refusal?: Refusal;
  /** Bugs the Pass was to close that someone else closed first, so it left them out. */
  readonly already?: readonly string[];
  /** What the refused answer says is no longer what its pane does, so this one is not sent again. */
  readonly edited?: true;
  /** The write that saved it, where that was another window's that said the same. Undo goes by that one. */
  readonly as?: string;
  /** The owner pressed Undo while it was being saved, so it goes back as soon as it's known that it was (B166). */
  readonly undoing?: true;
  /**
   * Another answer came after it, or the owner closed its line. Nothing is said of it any more,
   * unless it isn't saved. Its Undo is on what it was about.
   */
  readonly quiet?: true;
};

/** Not written yet. */
const pending = (e: Entry) => e.state === "waiting" || e.state === "sending";
/** Whether an answer is about a request, or about a requirement by its ID. */
const about = (e: Entry, id: string) => e.request === id || !!e.with?.includes(id);
/** Whether an answer about an item or a requirement is on its way, so what was said of the last one is over. */
export const answering = (list: readonly Entry[], p: Project, id: string) =>
  list.some(
    (e) =>
      pending(e) &&
      e.projectId === p.id &&
      (e.on === id || about(e, id) || checks(p, e).includes(id)),
  );
/** The requests it settles. */
const settles = ({ action: a, request }: Pick<Entry, "action" | "request">) =>
  a.type === "verify" ? a.requests : [request];
/** The work it checks. None for a question. */
const checks = (p: Project, e: Entry) =>
  e.action.type === "answer" ? [] : settles(e).flatMap((id) => requests(p).get(id)?.on ?? []);
/** The work whose plan it answers (B63). */
const plans = (p: Project, e: Entry) => {
  const r = requests(p).get(e.request);
  return r && isPlan(r) ? [r.on] : [];
};
/**
 * An agent's question with choices about work this says yes to, or a piece of it, that came after
 * they said it: they'd approve it unseen (B144). One they had read doesn't hold back a no. One in
 * the messages is looked for as it is sent (B150).
 */
const askedFirst = (p: Project, e: Entry) =>
  finishes(p, e.action)
    .flatMap((on) => openOn(p, on))
    .find(
      (one) =>
        one.kind === "decide" && !isPlan(one) && (e.given !== "failed" || one.revision > e.since),
    )?.id;

/**
 * A problem an agent reported on work this answer closes, after the owner gave it, with who it
 * was: they'd close it unread (B60). Work that goes back needs no other look for that.
 */
function reportedFirst(p: Project, e: Entry): string | undefined {
  const { action: a } = e;
  if (a.type !== "close" && a.type !== "verify") return undefined;
  const back = a.type === "verify" ? (a.back ?? []) : [];
  const known = requests(p);
  const news = settles(e).flatMap((id) => {
    const r = back.includes(id) ? undefined : known.get(id);
    const who = r ? reportedSince(p, r, e.concerns) : [];
    return r && who.length ? [{ who, on: nameOf(p, r.on) }] : [];
  });
  const who = [...new Set(news.flatMap((one) => one.who))];
  const what = who.length > 1 || news.length > 1 ? "problems" : "a problem";
  return news.length
    ? `${listed(who)} reported ${what} with ${listed(news.map((one) => one.on))}`
    : undefined;
}

const saidFirst = ({ requirements: all }: Extract<AnswerInput, { type: "verify" }>) =>
  all.find((one) => !one.met) ?? all[0];
/** The entry of the owner that settled a check of whole requirements as this answer does. */
function wholeEntry(p: Project, e: Entry, a: Extract<AnswerInput, { type: "verify" }>) {
  const said = saidFirst(a);
  return p.history.find(
    ({ revision, actor, work: w }) =>
      revision > e.since &&
      actor === "Owner" &&
      w?.type === "requirement" &&
      w.requirement.id === said?.id &&
      w.act === (said.met ? "verify" : "fail") &&
      !!w.check?.requests.every((id) => a.requests.includes(id)),
  );
}
/** The write that settled what an answer is for, by its ID. */
function writeOf(p: Project, e: Entry) {
  if (e.action.type === "verify") return wholeEntry(p, e, e.action)?.part;
  const at = requests(p).get(e.request)?.resolution?.revision;
  return p.history.find(({ revision }) => revision === at)?.part;
}
/**
 * The same for a check of whole requirements, whose entry in the history names what it
 * settled. A bug or a follow-up of its own tells it from another window's; without either
 * both said the same.
 */
function wholeStanding(p: Project, e: Entry, a: Extract<AnswerInput, { type: "verify" }>) {
  const { items } = workspace(p);
  const known = requests(p);
  const asked = a.requests.map((id) => known.get(id));
  const made = [...(a.bug ? [a.bug.id] : []), ...(a.followUps ?? []).map((f) => f.id)];
  const said = saidFirst(a);
  const recorded = !!wholeEntry(p, e, a);
  const others = asked.some((r) => r?.resolution?.followUps?.length);
  if (made.length ? made.every((id) => items.has(id)) : recorded && !others) return "mine";
  if (asked.some((r) => !r) || !said || !requirements(p).has(said.id)) return "gone";
  return recorded || asked.some((r) => r?.resolution) ? "ended" : "open";
}

/**
 * Where the request an answer is for stands: open, settled by this very answer,
 * ended some other way, or gone. An answer that writes a document or a bug
 * names it by an ID of its own, so another window's answer never passes for it.
 * One that writes neither, as to a plan, is this one when it says all the same.
 */
function standing(p: Project | undefined, e: Entry): "open" | "mine" | "ended" | "gone" {
  if (p && e.action.type === "verify") return wholeStanding(p, e, e.action);
  const r = p && requests(p).get(e.request);
  if (!r) return "gone";
  const s = r.resolution;
  if (!s) return "open";
  const a = e.action;
  // On what waits for a coordinator, accepting approves that Review and returning asks for
  // changes. Taking it over approves it too, and opens the owner's own check next (B63).
  const review =
    (a.type === "close" && s.outcome === "approved" && !s.next) ||
    (a.type === "return" && s.outcome === "changes" && s.note === a.note);
  if (s.by.actor !== "Owner" || (s.outcome !== e.given && !review)) return "ended";
  const same =
    a.type === "answer"
      ? a.decision
        ? s.decision === a.decision.id
        : s.choice === a.choice && s.note === a.note
      : a.type === "return"
        ? s.bug === a.bug?.id
        : (s.followUps ?? []).join() === (a.followUps ?? []).map((f) => f.id).join();
  return same ? "mine" : "ended";
}

/**
 * A Pass without the bugs that are already Done, since naming one would have all
 * of it refused, though what the owner asked for is so. Any other answer as it is.
 */
function lighter(e: Entry, p: Project): Entry {
  if ((e.action.type !== "close" && e.action.type !== "verify") || !e.action.closes) return e;
  const { closes, ...pass } = e.action;
  const { items } = workspace(p);
  const done = closes.filter((bug) => items.get(bug)?.stage === "Done");
  if (!done.length) return e;
  const left = closes.filter((bug) => !done.includes(bug));
  const action = { ...pass, ...(left.length ? { closes: left } : {}) };
  return { ...e, action, already: [...(e.already ?? []), ...done] };
}

/** What the window does for the outbox. */
export type Effects = {
  /**
   * Write an answer, after a last look for a question where it finishes work (B150). `anyway` is
   * the owner's word to go on where the messages can't be read. A rejection means the reply was
   * lost, not that nothing was written.
   */
  send(p: Project, action: AnswerInput, id: string, anyway?: boolean): Promise<WorkResult | Held>;
  /** The newest copy of a project the window has. */
  project(id: string): Project | undefined;
  /** Read the catalog again, so `project` gives what is in it now. */
  reload(): Promise<void>;
  /** An answer is written: show the project it left. */
  saved(p: Project): void;
  /** The list changed. */
  changed(): void;
  /** Every answer is saved, so the window that was held may go on. */
  leave(how: "close" | "reload"): void;
  /** One of them couldn't be saved, so it stays. */
  stay?(how: "close" | "reload"): void;
  /** The owner took an answer back before anything of it was written. */
  undone?(e: Entry): void;
};

/**
 * One answer waits at a time, for `undoMs`. Answering another request sends the
 * first at once, and its line gives way to that of the new one. Sends run one after another, each on the project the last one
 * left. A stale answer is sent again on the new revision, since the text of a
 * request never changes under it; every other refusal keeps the answer and
 * waits for the owner to try again.
 */
export class Outbox {
  private entries: readonly Entry[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private tail: Promise<void> = Promise.resolve();
  /** The requests this window answered, with the revision that was saved at, and the writes that did it. */
  private done = new Map<string, { projectId: string; at: number }>();
  /** Those of them it answered in a check of whole requirements (B62). */
  private whole = new Set<string>();
  private written = new Set<string>();
  private held = false;
  /** Saves that are no answers. */
  private readonly others = new Set<Promise<boolean>>();
  /** What the owner asked for last, which is what happens once all is saved. */
  private how: "close" | "reload" = "close";
  constructor(private effects: Effects) {}

  /** The answers under way and the last ones' outcome, the same array until something changes. */
  list() {
    return this.entries;
  }
  /** The answer to a request, or to a requirement by its ID, if there is one. */
  of(request: string) {
    return this.entries.find((e) => about(e, request));
  }
  /**
   * Whether this window answered a request and saw it saved. One that is open again after that was
   * taken back, here or in another window (B166). Until then the window is only a moment behind.
   */
  savedHere(request: string) {
    const saved = this.done.get(request);
    const p = saved && this.effects.project(saved.projectId);
    const r = p && p.revision >= saved.at ? requests(p).get(request) : undefined;
    return !!saved && !(r && !r.resolution);
  }
  /** Whether a check of whole requirements was answered here: all of it at once, and not a piece by itself. */
  wholeHere(all: readonly string[]) {
    return all.length > 0 && all.every((id) => this.whole.has(id) && this.savedHere(id));
  }
  /** The answer on its way that another about any of the same has to wait for. */
  before({ request, with: others = [] }: { request: string; with?: readonly string[] }) {
    return this.entries.find((e) => pending(e) && [request, ...others].some((id) => about(e, id)));
  }
  /** Something is not written yet. */
  get busy() {
    return this.others.size > 0 || this.entries.some(pending);
  }
  /**
   * Another save, which gives whether it went through. The window waits for it as it does for an
   * answer, so closing Hub loses neither (B64).
   */
  waitFor(save: Promise<boolean>) {
    const done = save
      .catch(() => false)
      .then((saved) => {
        this.others.delete(done);
        this.effects.changed();
        return saved;
      });
    this.others.add(done);
    this.effects.changed();
  }

  /**
   * Hold an answer until the owner can no longer undo it. `id` names the write.
   * `busy` means this request has an answer on its way already, or any of what a
   * check of several is about. The whole command is checked here, so an answer
   * that waits can't fail on its shape.
   */
  post(
    p: Project,
    {
      id,
      request,
      with: others = [],
      action,
    }: { id: string; request: string; with?: readonly string[]; action: AnswerInput },
  ): "posted" | "busy" | "invalid" {
    const all = [request, ...others];
    const had = this.entries.filter((e) => all.some((one) => about(e, one)));
    if (had.some(pending)) return "busy";
    const command = workCommand.safeParse({
      requestId: id,
      projectId: p.id,
      expectedRevision: p.revision,
      action,
    });
    if (!command.success) return "invalid";
    const known = requests(p);
    const asked = settles({ action, request }).flatMap((one) => known.get(one) ?? []);
    this.pass();
    this.entries = [
      // A refused answer stays until it is settled.
      ...this.entries.filter((e) => !had.some(({ id }) => id === e.id)),
      {
        id,
        projectId: p.id,
        request,
        ...(others.length ? { with: others } : {}),
        on: action.type === "verify" ? request : action.id,
        since: p.revision,
        given: givenBy(action),
        concerns: concernsIn(p, asked),
        action: command.data.action as AnswerInput,
        state: "waiting",
      },
    ];
    this.timer = setTimeout(() => this.dispatch(id), undoMs);
    this.effects.changed();
    return "posted";
  }
  /**
   * The owner has gone on, to another answer or by closing the line of the last one. What waits is
   * saved at once, and nothing more is said of it unless it isn't.
   */
  pass() {
    if (this.entries.every((e) => e.state === "refused" || e.quiet)) return;
    for (const e of this.entries) if (e.state === "waiting") this.dispatch(e.id);
    this.entries = this.entries
      .filter((e) => e.state !== "saved")
      .map((e) => (pending(e) && !e.quiet ? { ...e, quiet: true } : e));
    this.effects.changed();
  }
  /**
   * Take back an answer that still waits. One that is being saved goes no further, and where it was
   * sent already, the list keeps it for whoever takes back what is saved. False for that.
   */
  undo(request: string) {
    const e = this.of(request);
    if (e?.state === "sending") {
      const { quiet: _quiet, ...rest } = e;
      this.entries = this.entries.map((one) => (one === e ? { ...rest, undoing: true } : one));
      this.effects.changed();
    }
    if (e?.state !== "waiting") return false;
    clearTimeout(this.timer);
    this.unsent(e.id);
    return true;
  }
  /**
   * Send a refused answer again, as the same write and without another wait. `anyway` goes for this
   * once, so whatever else is in the way still counts.
   */
  retry(request: string, anyway = false) {
    const e = this.of(request);
    if (e?.state === "refused" && !e.edited) this.dispatch(e.id, anyway);
  }
  /**
   * The owner changed what they chose or typed for a request. A refused answer
   * is then the old one, which must not go out in place of what the pane shows.
   */
  edited(request: string) {
    const had = this.of(request);
    if (had?.state !== "refused" || had.edited) return;
    this.entries = this.entries.map((e) => (e === had ? { ...e, edited: true } : e));
    this.effects.changed();
  }
  /** Forget a line the owner has read. An answer that is not settled stays. */
  drop(request: string) {
    const e = this.of(request);
    if (e?.state === "saved" || e?.state === "refused") this.remove(e.id);
  }
  /** Send what waits now. True when everything under way has been saved. */
  async flush() {
    const all = this.entries.filter(pending);
    for (const e of all) if (e.state === "waiting") this.dispatch(e.id);
    const others = [...this.others];
    await this.tail;
    const over = (e: Entry) =>
      this.written.has(e.id) || !this.entries.some(({ id }) => id === e.id);
    return (await Promise.all(others)).every(Boolean) && all.every(over);
  }
  /**
   * The window is about to close or reload. True holds it: what waits is sent
   * now, and the window goes on by itself once all of it is saved. If one is
   * refused it stays open, and the refusal says why. A second try always goes
   * through, so a write that never comes back can't trap the owner.
   */
  leaving(how: "close" | "reload") {
    this.how = how;
    if (!this.busy || this.held) return false;
    this.held = true;
    void this.flush().then((saved) => {
      this.held = false;
      if (saved) this.effects.leave(this.how);
      else this.effects.stay?.(this.how);
    });
    return true;
  }

  /** It goes without having been written. */
  private unsent(id: string) {
    const e = this.entries.find((one) => one.id === id);
    this.remove(id);
    if (e) this.effects.undone?.(e);
  }
  private remove(id: string) {
    this.entries = this.entries.filter((e) => e.id !== id);
    this.effects.changed();
  }
  /**
   * A check that is saved is the last word on its work, so what was refused before it has had
   * its time. So is the answer to a plan on the plans before it.
   */
  private outdated(saved: Entry | undefined) {
    const p = saved && this.effects.project(saved.projectId);
    if (!p) return;
    const same = (of: typeof checks) => {
      const work = new Set(of(p, saved));
      return (e: Entry) => of(p, e).some((item) => work.has(item));
    };
    const [checked, planned] = [same(checks), same(plans)];
    this.entries = this.entries.filter(
      (e) => e.state !== "refused" || e.projectId !== p.id || !(checked(e) || planned(e)),
    );
  }
  private set(id: string, state: Entry["state"], refusal?: Refusal, at = 0, as = id) {
    // It wasn't saved, and the owner didn't want it any more.
    if (state === "refused" && this.undoing(id)) return this.unsent(id);
    if (state === "saved") {
      this.outdated(this.entries.find((e) => e.id === id));
      // The bar keeps the last answer, with Undo, until the owner gives another (B166).
      this.entries = this.entries.filter((e) => e.state !== "saved" || e.id === id);
    }
    this.entries = this.entries.map((e) => {
      if (e.id !== id) return e;
      if (state === "saved") {
        this.written.add(e.id);
        const saved = { projectId: e.projectId, at };
        for (const request of settles(e)) {
          this.done.set(request, saved);
          if (e.action.type === "verify") this.whole.add(request);
          else this.whole.delete(request);
        }
      }
      const { refusal: _before, quiet, ...rest } = e;
      return {
        ...{ ...rest, state },
        ...(refusal ? { refusal } : {}),
        ...(as === id ? {} : { as }),
        // Not being saved is news, whatever came after it.
        ...(quiet && state !== "refused" ? { quiet } : {}),
      };
    });
    this.effects.changed();
    if (state === "saved" && this.entries.some((e) => e.id === id && e.quiet)) this.remove(id);
  }
  private undoing(id: string) {
    return !!this.entries.find((e) => e.id === id)?.undoing;
  }
  private dispatch(id: string, anyway = false) {
    if (this.entries.find((e) => e.id === id)?.state === "waiting") clearTimeout(this.timer);
    this.set(id, "sending");
    this.tail = this.tail.then(() => this.run(id, anyway));
  }
  private async run(id: string, anyway: boolean) {
    const found = this.entries.find((e) => e.id === id);
    if (!found) return;
    let entry = found;
    /** Settles an answer whose request is not open any more. False while it is. */
    const settled = () => {
      const p = this.effects.project(entry.projectId);
      const now = standing(p, entry);
      if (now === "open") return false;
      if (now === "mine") this.set(id, "saved", undefined, p?.revision, p && writeOf(p, entry));
      else this.set(id, "refused", { reason: now });
      return true;
    };
    for (let left = tries; left > 0; left--) {
      const p = this.effects.project(entry.projectId);
      if (settled() || !p) return;
      // Nothing of it is written so far.
      if (this.undoing(id)) return this.unsent(id);
      const problem = reportedFirst(p, entry);
      if (problem) {
        this.set(id, "refused", { reason: "reported", why: problem });
        return;
      }
      const question = askedFirst(p, entry);
      if (question) {
        this.set(id, "refused", { reason: "asked", question });
        return;
      }
      entry = lighter(entry, p);
      this.entries = this.entries.map((e) => (e.id === id ? entry : e));
      let result: WorkResult | Held;
      try {
        result = await this.effects.send(p, entry.action, id, anyway);
      } catch {
        result = { ok: false, reason: "storage" };
      }
      if (result.ok) {
        this.effects.saved(result.project);
        this.set(id, "saved", undefined, result.project.revision);
        return;
      }
      // Nobody approves past a question, nor past not knowing whether there is one (B150).
      if ("held" in result) {
        const question = result.held === "asked" ? { question: result.asks } : {};
        this.set(id, "refused", { reason: result.held, ...question });
        return;
      }
      const { reason, why } = result;
      if (reason !== "conflict" && reason !== "storage") {
        this.set(id, "refused", { reason, ...(why ? { why } : {}) });
        return;
      }
      // The project moved on, or nobody can say whether this was written: look before anything else.
      try {
        await this.effects.reload();
      } catch {
        this.set(id, "refused", { reason: "storage" });
        return;
      }
      if (reason === "storage") {
        // Not there, so not written. Sending it again is the owner's choice.
        if (!settled()) this.set(id, "refused", { reason, ...(why ? { why } : {}) });
        return;
      }
    }
    if (!settled()) this.set(id, "refused", { reason: "conflict" });
  }
}

/** A topic on an issue with one message of it, or with the form to reply. Or the box for a question. */
export type TalkAt = { topic: string; message?: string; reply?: true } | { ask: true };
/** Where an answer's line leads: a decision in Docs, an item, a request to answer, or a requirement (B62). */
export type Target = { label: string } & (
  | { doc: string }
  | { item: string }
  | { request: string }
  /** The check that some work in Review waits for, by the work (B133), or a question in its messages. */
  | { check: string; asks?: TalkAsk | undefined }
  | { requirement: string }
  | { entry: string }
  /** The form for a requirement that is made from something in triage (B64). */
  | { requirementFrom: string }
  /** The box on something in triage or an idea, for a question about it, by the item (B153). */
  | { askAbout: string }
  /** What is written on an issue, there, and what of it to show (B150). */
  | { talk: TalkAt; on: string }
  /** An idea that belongs to no project (B65). */
  | { idea: string }
  /** A topic in Messages, or its form for a new one (B135). */
  | { topic: string }
);
export type Words = {
  text: string;
  open?: Target;
  retry: boolean;
  /** What goes on without knowing whether a question waits, for messages Hub can never read. */
  anyway?: string;
};
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * An answer's line in the bar, in the owner's words. An option's title is an
 * agent's, so it stands in quotation marks and never reads as Hub's own words. `names` is what
 * they call the columns.
 */
export function answerWords(e: Entry, p: Project | undefined, names?: Names): Words {
  const items = p ? workspace(p).items : undefined;
  const keys = p ? itemKeys(p) : undefined;
  const key = p ? answered(p, e) : "This issue";
  const r = p && requests(p).get(e.request);
  const a = e.action;
  if (e.undoing) return { text: "Taking it back…", retry: false };
  // A dismissed one is told as any question is.
  const spot = !!r && isSpot(r);
  const plan = p && r && isPlan(r) && a.type === "answer" && e.given === "answered" && { p, r };
  /** What they decided, in the same words from the first moment on, and on what it was about (B166). */
  const said = saidWords(e, p, r, key);
  if (e.state === "waiting" || e.state === "sending")
    return {
      text: `${said} ${e.state === "waiting" ? `Hub saves this in ${undoMs / 1000} seconds.` : "Saving your answer…"}`,
      retry: false,
    };
  if (e.state === "saved") {
    if (a.type === "answer") {
      if (e.given === "dismissed")
        return { text: `${said} ${r?.by.agent ?? "The agent"} will see that.`, retry: false };
      if (plan)
        return { text: `${said} ${planSaved(plan.p, plan.r, a.choice, names)}`, retry: false };
      return {
        text: a.decision ? `${said} You can read it again in Docs.` : said,
        ...(a.decision ? { open: { doc: a.decision.id, label: "Read it" } } : {}),
        retry: false,
      };
    }
    if (a.type === "verify") return wholeWords(a, e, p, said);
    if (a.type === "return") {
      const to = items?.get(e.on)?.worker?.name;
      const bug = a.bug && keys?.get(a.bug.id);
      return {
        text: `${said} It's ${backWith(to)}${bug ? `, with bug ${bug}` : ""}.`,
        ...(a.bug ? { open: { item: a.bug.id, label: "Open the bug" } } : {}),
        retry: false,
      };
    }
    // Work an agent closed was closed already, and the owner has looked at it now (B63).
    const how = spot ? "It stays closed." : "It's closed now.";
    // Closed by itself, the last piece leaves its requirement for the owner to check (B63).
    const last = p && r && !spot ? acceptedLast(p, e.on) : undefined;
    return {
      text: [said, how, ...(last?.text ?? []), ...besides(e)].join(" "),
      ...(last ? { open: last.open } : {}),
      retry: false,
    };
  }
  const { text, ...rest } = refusedWords(e, p, r, key);
  // The pane shows another answer now, so this one is not offered again.
  return e.edited && rest.retry
    ? { ...rest, text: `${text} You changed your answer since, so send it again.`, retry: false }
    : { text, ...rest };
}
/** What the owner decided, and on what: "You approved OS-5." */
function saidWords(e: Entry, p: Project | undefined, r: Request | undefined, key: string): string {
  const { action: a } = e;
  if (a.type === "answer") {
    if (p && r && isPlan(r) && e.given === "answered") return planSaid(p, r, a.choice);
    const what = r ? askedWords(r, key) : "the question";
    const chosen = chosenBy(a, r);
    if (e.given === "dismissed") return `You dismissed ${what}.`;
    return `You answered ${what}${chosen ? ` with ${quoted(chosen, 60)}` : ""}.`;
  }
  if (a.type === "verify") {
    const one = answeredOn(p, a, e.given === "passed").length < 2;
    const met = { passed: one ? "it's" : "they're", failed: one ? "it isn't" : "they aren't" };
    return `You reviewed ${key}, and ${met[e.given === "passed" ? "passed" : "failed"]} met.`;
  }
  if (a.type === "return") return `You sent ${key} back.`;
  return r && isSpot(r) ? `You said ${key} looks good.` : `You approved ${key}.`;
}
/** What a Pass did besides: follow-ups it added, and bugs it closed or found closed. */
function besides(e: Entry): string[] {
  const { action: a, already: done } = e;
  const closes = a.type === "close" || a.type === "verify" ? a.closes : undefined;
  const [ups, bugs, already] = [followUpsOf(a), closes?.length ?? 0, done?.length ?? 0];
  const others = bugs ? `${already}` : count(already, "bug", "bugs");
  return [
    ...(ups ? [`${count(ups, "follow-up", "follow-ups")} added.`] : []),
    ...(bugs ? [`${count(bugs, "bug", "bugs")} closed.`] : []),
    ...(already ? [`${others} ${already === 1 ? "was" : "were"} already closed.`] : []),
  ];
}
type Whole = Extract<AnswerInput, { type: "verify" }>;
/** The requirements an answer says are met, or aren't, in a sentence. */
function needsOf(p: Project, a: Whole, met: boolean) {
  const known = requirements(p);
  return a.requirements
    .filter((one) => one.met === met)
    .map(({ id }) => {
      const view = known.get(id);
      return view ? needName(p, view) : "This requirement";
    });
}
/** Where work is that was sent back, after "It's". */
const backWith = (to: string | undefined) => (to ? `back with ${to}` : "back to be worked on");
/** What an answer is about: its item, or its requirements, of those only the ones that failed when any did. */
const answered = (p: Project, e: Entry) =>
  e.action.type === "verify"
    ? listed(answeredOn(p, e.action, e.given === "passed"))
    : nameOf(p, e.on);
const answeredOn = (p: Project | undefined, a: Whole, met: boolean) =>
  p ? needsOf(p, a, met) : [];
const are = (names: string[], one: string, many: string) =>
  `${listed(names)} ${names.length === 1 ? one : many}`;
/** What a check of whole requirements did, once it is saved (B62). */
function wholeWords(a: Whole, e: Entry, p: Project | undefined, said: string): Words {
  if (!p) return { text: said, retry: false };
  const known = requests(p);
  const { items } = workspace(p);
  const goes = new Set(a.back ?? []);
  const work = (back: boolean) =>
    a.requests.filter((id) => goes.has(id) === back).flatMap((id) => known.get(id)?.on ?? []);
  const closed = work(false).map((id) => nameOf(p, id));
  const shut = closed.length ? [`${are(closed, "is", "are")} closed.`] : [];
  if (e.given === "passed") return { text: [said, ...shut, ...besides(e)].join(" "), retry: false };
  const back = work(true);
  const to = back.length === 1 ? items.get(back[0] ?? "")?.worker?.name : undefined;
  const bug = a.bug && nameOf(p, a.bug.id);
  const returned = are(
    back.map((id) => nameOf(p, id)),
    `is ${backWith(to)}`,
    "are back to be worked on",
  );
  // One that is met with open work left, such as a piece it shares that goes back, is asked again with that.
  const met = a.requirements.filter((one) => one.met).map(({ id }) => id);
  const verified = met.flatMap((id) => {
    const view = requirements(p).get(id);
    return view?.status === "verified" ? [needName(p, view)] : [];
  });
  return {
    text: [
      said,
      ...(back.length
        ? [`${returned}${bug ? `, with bug ${bug}` : ""}.`]
        : bug
          ? [`Hub made bug ${bug} for it.`]
          : []),
      ...shut,
      ...(verified.length ? [`${are(verified, "is", "are")} met.`] : []),
      ...staysWords(p, met),
      ...besides(e),
    ].join(" "),
    ...(a.bug ? { open: { item: a.bug.id, label: "Open the bug" } } : {}),
    retry: false,
  };
}
/**
 * Why a check of whole requirements was not saved: what moved since the owner read
 * it, in the words its page uses as well. What they typed waits there (B62).
 */
function wholeRefused(a: Whole, e: Entry, p: Project): Words | undefined {
  const reason = e.refusal?.reason;
  if (reason === "storage" || reason === "conflict" || reason === "limited") return undefined;
  const moved = changesSince(p, a).filter(
    (one) => one.stops === "any" || (one.stops === "pass" && e.given === "passed"),
  );
  if (!moved.length) return undefined;
  return {
    text: `${shortWords(moved)} Your answer wasn't saved.${wroteWords(e)}`,
    open: readAgain(e, p),
    retry: false,
  };
}
const wroteWords = (e: Entry) =>
  e.given === "failed" || followUpsOf(e.action) > 0 ? " What you wrote is kept." : "";
/** Where the owner reads again what they answered: a check of it that waits still, or else what it is about. */
function readAgain(e: Entry, p: Project): Target {
  const known = requests(p);
  const next = settles(e).find((id) => known.get(id) && !known.get(id)?.resolution);
  if (next) return { request: next, label: "Read it again" };
  const at = e.action.type === "verify" ? { requirement: e.request } : { request: e.request };
  return { ...at, label: "Open" };
}
/** Why an answer was not saved, and what can be done about it. */
function refusedWords(
  e: Entry,
  p: Project | undefined,
  r: Request | undefined,
  key: string,
): Words {
  const reason = e.refusal?.reason;
  const why = e.refusal?.why;
  if (reason === "reported" && p)
    return {
      text: `${why} in the meantime, so your answer wasn't saved.${wroteWords(e)}`,
      open: readAgain(e, p),
      retry: false,
    };
  const asked = reason === "asked" ? e.refusal?.question : undefined;
  if (p && typeof asked === "object")
    return {
      text: `Your answer wasn't saved, because ${asked.who} asked you something about ${nameOf(p, asked.item)} in the meantime. Answer that first.`,
      open: {
        ...{ talk: { topic: asked.topic, reply: true }, on: asked.item },
        label: "Open the question",
      },
      retry: true,
    };
  const question = p && typeof asked === "string" && requests(p).get(asked);
  if (question) {
    const about = nameOf(p, question.on);
    return {
      text:
        workspace(p).items.get(question.on)?.heldFor === question.id
          ? `Your answer wasn't saved, because ${about} waits for your answer to a question. Answer that first.`
          : `Your answer wasn't saved, because ${question.by.agent ?? "an agent"} asked you something about ${about} in the meantime. Answer that first.`,
      open: { request: question.id, label: "Open the question" },
      retry: true,
    };
  }
  const moved = p && e.action.type === "verify" ? wholeRefused(e.action, e, p) : undefined;
  if (moved) return moved;
  const [piece] = settles(e);
  const open = {
    label: "Open",
    ...(piece ? { request: piece } : { requirement: e.request }),
  };
  const again = { open, retry: true };
  if (reason === "unread")
    return {
      text: `Your answer wasn't saved, because Hub couldn't check whether an agent asked you something about ${key}.${wroteWords(e)}`,
      ...again,
    };
  if (reason === "unreadable" && p)
    return {
      text: `Your answer wasn't saved. ${blindWords(p, key)}${wroteWords(e)}`,
      ...{ ...again, anyway: anywayWords.approve(!!r && isSpot(r)) },
    };
  // A Pass that this work, or a bug to close with it, no longer allows won't work next time either.
  const anew = { open, retry: false };
  const stuck =
    (e.action.type === "close" || e.action.type === "verify") &&
    (reason === "invalid" || reason === "blocked");
  if (reason === "ended" && p && r) return endedWords(e, p, r);
  if (reason === "ended" || reason === "gone")
    return {
      text: "What you answered isn't in Hub any more, so your answer wasn't saved.",
      retry: false,
    };
  if (reason === "held") {
    const item = p && workspace(p).items.get(e.on);
    if (item?.heldFor)
      return {
        text: `Your answer wasn't saved, because ${key} waits for your answer to a question. Answer that first.`,
        open: { request: item.heldFor, label: "Open the question" },
        retry: true,
      };
    if (item?.hold)
      return {
        text: `Your answer wasn't saved, because ${key} is on hold. Take it off hold first.`,
        open: { item: e.on, label: "Open" },
        retry: true,
      };
    const { action: a } = e;
    const bugs = a.type === "close" || a.type === "verify" ? (a.closes ?? []) : [];
    if (p && bugs.some((id) => workspace(p).items.get(id)?.hold))
      return {
        text: "Your answer wasn't saved, because a bug you'd close with it is on hold. Open it and answer again.",
        ...anew,
      };
    return {
      text: "It isn't on hold any more, and your answer is still here. Send it again.",
      ...again,
    };
  }
  if (reason === "conflict")
    return {
      text: `Your answer wasn't saved, because ${key} keeps changing. It's still here, so try again.`,
      ...again,
    };
  if (reason === "storage")
    return {
      text: why
        ? `${why} Your answer is still here.`
        : `Hub couldn't confirm that your ${approves(e, r) ? "approval" : "answer"} was saved. It's still here, so try again.`,
      ...again,
    };
  if (reason === "limited")
    return {
      text: "Your answer wasn't saved, because too much is waiting for you in this project already. Answer some of the rest first.",
      ...again,
    };
  const said = `Hub couldn't save this answer.${why ? ` ${why}` : ""}`;
  return stuck ? { text: `${said} Open it and answer again.`, ...anew } : { text: said, ...again };
}

/** Whether it was a yes, so that it goes by that name. */
const approves = (e: Entry, r: Request | undefined) =>
  (e.given === "passed" && !(r && isSpot(r))) ||
  (!!r && isPlan(r) && e.action.type === "answer" && e.action.choice === planChoice.go);
/** Whether it settles what waits for a coordinator: the owner accepts or returns that, and gives no check (B63). */
const took = (r: Request | undefined) => !!r && forCoordinator(r);
/** An answer that a requirement isn't met and that sends no work back, so it only files a bug (B62). */
const onlyBug = (a: AnswerInput): a is Whole => a.type === "verify" && !a.back?.length;
/** The option an answer chose, as the owner read it. */
const chosenBy = (a: AnswerInput, r: Request | undefined) =>
  a.type === "answer" && a.choice !== undefined
    ? optionTitle(r?.raise.decide?.options ?? [], a.choice)
    : undefined;
/**
 * Which answer a refused line is about: its item, and what the owner answered.
 * The line stays while they go on, so two of them have to tell apart. `key` is
 * missing when the catalog no longer has the project.
 */
export function answerAbout(e: Entry, p: Project | undefined): { key?: string; said: string } {
  const r = p && requests(p).get(e.request);
  const a = e.action;
  const asked = r?.raise.decide?.question;
  const to = asked ? ` ${quoted(asked, 60)}` : "";
  const answer = chosenBy(a, r) ?? (a.type === "answer" ? a.note : undefined);
  const ups = followUpsOf(a);
  const said = {
    answered:
      r && isPlan(r) && a.type === "answer"
        ? `${a.choice === planChoice.go ? "Approve the plan" : "Send back the plan"}${to}`
        : `${answer ? quoted(answer, 40) : "Your answer"}${to && ` to${to}`}`,
    dismissed: `Dismiss${to}`,
    passed: ups ? `Approve with ${count(ups, "follow-up", "follow-ups")}` : "Approve",
    failed: onlyBug(a) ? "Not met" : "Send back",
  }[e.given];
  return { ...(p ? { key: answered(p, e) } : {}), said };
}

/** What leads from a check or a plan that has ended to the one that waits now. */
export const nextLabel = (r: Request) => (isPlan(r) ? "Open the new plan" : "Open the new review");
/** Why an answer had nothing left to answer, and where to go from there. */
function endedWords(e: Entry, p: Project, r: Request): Words {
  const { text, next: newer } = wentWords(p, r, true);
  const a = e.action;
  const kept = isCheck(r)
    ? a.type === "return" || !!followUpsOf(a)
    : isPlan(r) && a.type === "answer" && !!a.note;
  // Where their note is, when it doesn't go along: that pane leads on to the new one.
  const next = kept && !(newer && showsIn(p, r, newer, !!followUpsOf(a))) ? undefined : newer;
  // Who did the work, on an agent's word, is a sentence of its own, so this can't join it (B63).
  const lost = r.resolution?.doneBy
    ? `${text} So your answer wasn't saved.`
    : `${text.replace(/\.$/, "")}, so your answer wasn't saved.`;
  return {
    text: `${lost}${kept ? " Your note is kept." : ""}`,
    open: next
      ? { request: next, label: nextLabel(r) }
      : // Where the owner can read what they wrote, and take it along.
        { ...(kept ? { request: e.request } : { item: e.on }), label: "Open" },
    retry: false,
  };
}
const followUpsOf = (a: AnswerInput) =>
  a.type === "close" || a.type === "verify" ? (a.followUps?.length ?? 0) : 0;

/**
 * Whether what the owner had typed for a check or a plan goes along to the next one: only when
 * nobody answered it. After an answer, also one from another window, it stays where it is. A
 * coordinator that left the work to them gave none (B63), and an agent that checked it before them
 * only passed it on (B181).
 */
export const goesAlong = (r: Request) =>
  r.resolution?.outcome === "ended" ||
  (!!r.resolution?.next && (took(r) || (r.kind === "review" && !!r.resolution.by.agent)));
/**
 * What of an issue has ended with something the owner typed for it that went along to nothing since,
 * the latest first. A check or a plan is left out once they answered a later one themselves, and an
 * answer to a question they were asked besides has nothing to do with it (B181).
 */
export function leftBehind(p: Project, item: string, drafted: (request: string) => boolean) {
  const all = [...requests(p).values()].filter((r) => r.on === item);
  const after = (left: Request, r: Request) =>
    isCheck(r) ? isCheck(left) : isPlan(r) && isPlan(left);
  return all
    .filter(
      (left, i) =>
        left.resolution &&
        drafted(left.id) &&
        !all.slice(i + 1).some((r) => after(left, r) && r.resolution?.by.actor === "Owner"),
    )
    .reverse();
}
/**
 * Whether the owner finds what they had typed again in `next`, the check that waits now. Work
 * that waits for an agent has no place for follow-ups, so those stay to be read (B63).
 */
export const showsIn = (p: Project, r: Request, next: string, followUps: boolean) =>
  goesAlong(r) && !(followUps && requests(p).get(next)?.kind === "review");
/** What the owner settles as a check: their own, or what waits for an agent (B63, B138). */
const isCheck = (r: Request) => r.kind !== "decide";
/**
 * The earlier check on the same work whose unsent text belongs in this one:
 * the latest that ended with no verdict and has a draft, so what the owner had
 * typed about the last round is there for the next. The same for a plan, which alone of the
 * questions ends without an answer (B63).
 */
export function carriedFrom(p: Project, r: Request, drafted: (request: string) => boolean) {
  if (!isCheck(r) && !isPlan(r)) return undefined;
  return [...requests(p).values()]
    .filter(
      (one) =>
        // A check can go from the owner to a coordinator and back, with what they'd have changed (B63).
        (isCheck(r) ? isCheck(one) : one.kind === r.kind) &&
        one.on === r.on &&
        one.revision < r.revision &&
        goesAlong(one) &&
        drafted(one.id),
    )
    .at(-1)?.id;
}

/**
 * The projects a read of the catalog gave, except where the window already has
 * a newer copy, so a read that started before a write can't undo it on screen.
 */
export function freshest(read: Project[], had: Project[] | undefined) {
  const byId = new Map((had ?? []).map((p) => [p.id, p]));
  const rows = read.map((p) => {
    const mine = byId.get(p.id);
    return mine && mine.revision > p.revision ? mine : p;
  });
  // The same list when nothing is new, so that nothing is worked out again for it (B141).
  return had?.length === rows.length && rows.every((p, n) => p === had[n]) ? had : rows;
}
