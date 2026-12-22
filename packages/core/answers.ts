import type { Project, WorkResult } from "../contracts";
import { type WorkInput, workCommand } from "../contracts/work";
import { sentBy } from "./checks";
import { clip } from "./index";
import { itemKeys } from "./keys";
import { openOn, optionTitle, quoted, type Request, requests, uncheckedWords } from "./requests";
import { workspace } from "./work";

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
  form?: "dismiss" | "followUps" | "fail";
  choice?: number;
  /** Why, or the owner's own answer when a question has no options. */
  why?: string;
  /** The note with a dismissal. */
  dismissal?: string;
  followUps?: string;
  /** What went wrong, and the bug's title once the owner edits it. */
  wrong?: string;
  bug?: string;
  /** Open bugs the owner unticked, which a Pass leaves open. */
  leave?: string[];
};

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

/** The writes an answer can be: a question's answer or dismissal, a Pass or a Fail. */
export type AnswerInput = Extract<WorkInput, { type: "answer" | "close" | "return" }>;
const noted = (note: string | undefined) => {
  const text = cleaned(note ?? "");
  return text ? { note: text } : {};
};
/** `decision` is the ID of the Decision document the answer writes. */
export function answerAction(
  r: Request,
  { choice, why }: Pick<Draft, "choice" | "why">,
  decision: string,
): AnswerInput {
  return {
    type: "answer",
    id: r.on,
    request: r.id,
    outcome: "answered",
    ...(choice === undefined ? {} : { choice }),
    ...noted(why),
    decision: { id: decision },
  };
}
export function dismissAction(r: Request, note?: string): AnswerInput {
  return { type: "answer", id: r.on, request: r.id, outcome: "dismissed", ...noted(note) };
}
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

export type Given = "answered" | "dismissed" | "passed" | "failed";
function givenBy(action: AnswerInput): Given {
  if (action.type === "answer") return action.outcome === "dismissed" ? "dismissed" : "answered";
  return action.type === "close" ? "passed" : "failed";
}
/** Why an answer was not saved. `ended` is a request someone else settled or ended first. */
export type Refusal = {
  reason: Extract<WorkResult, { ok: false }>["reason"] | "ended" | "gone";
  why?: string;
};
export type Entry = {
  /** The write's ID, the same however often it is sent. */
  readonly id: string;
  readonly projectId: string;
  readonly request: string;
  /** The item the request is on. */
  readonly on: string;
  readonly given: Given;
  readonly action: AnswerInput;
  readonly state: "waiting" | "sending" | "saved" | "refused";
  readonly refusal?: Refusal;
  /** Bugs the Pass was to close that someone else closed first, so it left them out. */
  readonly already?: readonly string[];
  /** The owner changed the refused answer since, so this one is not sent again. */
  readonly edited?: true;
};

/**
 * Where the request an answer is for stands: open, settled by this very answer,
 * ended some other way, or gone. An answer that writes a document or a bug
 * names it by an ID of its own, so another window's answer never passes for it.
 */
function standing(p: Project | undefined, e: Entry): "open" | "mine" | "ended" | "gone" {
  const r = p && requests(p).get(e.request);
  if (!r) return "gone";
  const s = r.resolution;
  if (!s) return "open";
  if (s.by.actor !== "Owner" || s.outcome !== e.given) return "ended";
  const a = e.action;
  const same =
    a.type === "answer"
      ? s.decision === a.decision?.id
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
  if (e.action.type !== "close" || !e.action.closes) return e;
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
  /** Write an answer. A rejection means the reply was lost, not that nothing was written. */
  send(p: Project, action: AnswerInput, id: string): Promise<WorkResult>;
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
};

/**
 * One answer waits at a time, for `undoMs`. Answering another request sends the
 * first at once. Sends run one after another, each on the project the last one
 * left. A stale answer is sent again on the new revision, since the text of a
 * request never changes under it; every other refusal keeps the answer and
 * waits for the owner to try again.
 */
export class Outbox {
  private entries: readonly Entry[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private tail: Promise<void> = Promise.resolve();
  private done = new Set<string>();
  private held = false;
  /** What the owner asked for last, which is what happens once all is saved. */
  private how: "close" | "reload" = "close";
  constructor(private effects: Effects) {}

  /** The answers under way and the last ones' outcome, the same array until something changes. */
  list() {
    return this.entries;
  }
  /** The answer to a request, if there is one. */
  of(request: string) {
    return this.entries.find((e) => e.request === request);
  }
  /** Whether this window answered a request and saw it saved. */
  savedHere(request: string) {
    return this.done.has(request);
  }
  /** Something is not written yet. */
  get busy() {
    return this.entries.some((e) => e.state === "waiting" || e.state === "sending");
  }

  /**
   * Hold an answer until the owner can no longer undo it. `id` names the write.
   * `busy` means this request has an answer on its way already. The whole
   * command is checked here, so an answer that waits can't fail on its shape.
   */
  post(
    p: Project,
    { id, request, action }: { id: string; request: string; action: AnswerInput },
  ): "posted" | "busy" | "invalid" {
    const had = this.of(request);
    if (had?.state === "waiting" || had?.state === "sending") return "busy";
    const command = workCommand.safeParse({
      requestId: id,
      projectId: p.id,
      expectedRevision: p.revision,
      action,
    });
    if (!command.success) return "invalid";
    for (const e of this.entries) if (e.state === "waiting") this.dispatch(e.id);
    this.entries = [
      // A saved line has been read, or has had its time. A refused answer stays until it is settled.
      ...this.entries.filter((e) => e.state !== "saved" && e.request !== request),
      {
        id,
        projectId: p.id,
        request,
        on: action.id,
        given: givenBy(action),
        action: command.data.action as AnswerInput,
        state: "waiting",
      },
    ];
    this.timer = setTimeout(() => this.dispatch(id), undoMs);
    this.effects.changed();
    return "posted";
  }
  /** Take back an answer that still waits. False once it is on its way. */
  undo(request: string) {
    const e = this.of(request);
    if (e?.state !== "waiting") return false;
    clearTimeout(this.timer);
    this.remove(e.id);
    return true;
  }
  /** Send a refused answer again, as the same write and without another wait. */
  retry(request: string) {
    const e = this.of(request);
    if (e?.state === "refused" && !e.edited) this.dispatch(e.id);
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
    const pending = this.entries.filter((e) => e.state === "waiting" || e.state === "sending");
    for (const e of pending) if (e.state === "waiting") this.dispatch(e.id);
    await this.tail;
    return pending.every((e) => this.done.has(e.request));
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
    });
    return true;
  }

  private remove(id: string) {
    this.entries = this.entries.filter((e) => e.id !== id);
    this.effects.changed();
  }
  private set(id: string, state: Entry["state"], refusal?: Refusal) {
    this.entries = this.entries.map((e) => {
      if (e.id !== id) return e;
      if (state === "saved") this.done.add(e.request);
      const { refusal: _before, ...rest } = e;
      return { ...rest, state, ...(refusal ? { refusal } : {}) };
    });
    this.effects.changed();
  }
  private dispatch(id: string) {
    if (this.entries.find((e) => e.id === id)?.state === "waiting") clearTimeout(this.timer);
    this.set(id, "sending");
    this.tail = this.tail.then(() => this.run(id));
  }
  private async run(id: string) {
    const found = this.entries.find((e) => e.id === id);
    if (!found) return;
    let entry = found;
    /** Settles an answer whose request is not open any more. False while it is. */
    const settled = () => {
      const now = standing(this.effects.project(entry.projectId), entry);
      if (now === "open") return false;
      if (now === "mine") this.set(id, "saved");
      else this.set(id, "refused", { reason: now });
      return true;
    };
    for (let left = tries; left > 0; left--) {
      const p = this.effects.project(entry.projectId);
      if (settled() || !p) return;
      entry = lighter(entry, p);
      this.entries = this.entries.map((e) => (e.id === id ? entry : e));
      let result: WorkResult;
      try {
        result = await this.effects.send(p, entry.action, id);
      } catch {
        result = { ok: false, reason: "storage" };
      }
      if (result.ok) {
        this.effects.saved(result.project);
        this.set(id, "saved");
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
        if (!settled()) this.set(id, "refused", { reason });
        return;
      }
    }
    if (!settled()) this.set(id, "refused", { reason: "conflict" });
  }
}

/** Where an answer's line leads: a decision in Docs, an item, or a request to answer. */
export type Target = { label: string } & ({ doc: string } | { item: string } | { request: string });
export type Words = { text: string; open?: Target; retry: boolean };
/** An item inside a sentence: its key, or its title in quotation marks. */
function nameOf(p: Project, id: string) {
  const item = workspace(p).items.get(id);
  return itemKeys(p).get(id) ?? (item ? quoted(item.title, 60) : "This item");
}
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * An answer's line in the bar, in the owner's words. An option's title is an
 * agent's, so it stands in quotation marks and never reads as Hub's own words.
 */
export function answerWords(e: Entry, p: Project | undefined): Words {
  const items = p ? workspace(p).items : undefined;
  const keys = p ? itemKeys(p) : undefined;
  const key = p ? nameOf(p, e.on) : "This item";
  const r = p && requests(p).get(e.request);
  const a = e.action;
  if (e.state === "sending") return { text: "Saving your answer…", retry: false };
  if (e.state === "waiting") {
    const chosen = chosenBy(a, r);
    const said = {
      answered: chosen ? `Answered ${quoted(chosen)}.` : "Answered.",
      dismissed: "Question dismissed.",
      passed: `${key} passed.`,
      failed: `${key} failed.`,
    }[e.given];
    return { text: `${said} Saving in ${undoMs / 1000} seconds.`, retry: false };
  }
  if (e.state === "saved") {
    if (a.type === "answer") {
      if (e.given === "dismissed")
        return {
          text: `Question dismissed. ${r?.by.agent ?? "The agent"} will see it.`,
          retry: false,
        };
      return {
        text: "Answer saved. The decision is in Docs.",
        ...(a.decision ? { open: { doc: a.decision.id, label: "Open it" } } : {}),
        retry: false,
      };
    }
    if (a.type === "return") {
      const to = items?.get(e.on)?.worker?.name;
      const bug = a.bug && keys?.get(a.bug.id);
      return {
        text: `${key} is back ${to ? `with ${to}` : "in Doing"}${bug ? `, with bug ${bug}` : ""}.`,
        ...(a.bug ? { open: { item: a.bug.id, label: "Open the bug" } } : {}),
        retry: false,
      };
    }
    const [ups, bugs, already] = [followUpsOf(a), a.closes?.length ?? 0, e.already?.length ?? 0];
    const others = bugs ? `${already}` : count(already, "bug", "bugs");
    return {
      text: [
        `${key} passed and closed.`,
        ...(ups ? [`${count(ups, "follow-up", "follow-ups")} added.`] : []),
        ...(bugs ? [`${count(bugs, "bug", "bugs")} closed.`] : []),
        ...(already ? [`${others} ${already === 1 ? "was" : "were"} already closed.`] : []),
      ].join(" "),
      retry: false,
    };
  }
  const { text, ...rest } = refusedWords(e, p, r, key);
  // The pane shows another answer now, so this one is not offered again.
  return e.edited && rest.retry
    ? { ...rest, text: `${text} You've changed it since, so answer again.`, retry: false }
    : { text, ...rest };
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
  const open = { request: e.request, label: "Open" };
  const again = { open, retry: true };
  // A Pass that this work, or a bug to close with it, no longer allows won't work next time either.
  const anew = { open, retry: false };
  const stuck = e.action.type === "close" && (reason === "invalid" || reason === "blocked");
  if (reason === "ended" && p && r) return endedWords(e, p, r);
  if (reason === "ended" || reason === "gone")
    return {
      text: "This request is no longer in the catalog, so your answer wasn't saved.",
      retry: false,
    };
  if (reason === "held") {
    const item = p && workspace(p).items.get(e.on);
    if (item?.heldFor)
      return {
        text: `${key} waits for your decision, so it can't be passed. Answer the question first.`,
        open: { request: item.heldFor, label: "Open the question" },
        retry: true,
      };
    if (item?.hold)
      return {
        text: `${key} is on hold, so it can't be passed. Lift the hold first.`,
        open: { item: e.on, label: "Open" },
        retry: true,
      };
    const { action: a } = e;
    const bugs = a.type === "close" ? (a.closes ?? []) : [];
    if (p && bugs.some((id) => workspace(p).items.get(id)?.hold))
      return {
        text: "A bug to close with it is on hold. Nothing was saved. Open it and answer again.",
        ...anew,
      };
    return { text: "The hold is lifted, and your answer is still here.", ...again };
  }
  if (reason === "conflict")
    return { text: `${key} keeps changing. Your answer is still here.`, ...again };
  if (reason === "storage") return { text: "Couldn't confirm your answer was saved.", ...again };
  if (reason === "limited")
    return {
      text: "Too many requests are open in this project. Nothing was saved.",
      ...again,
    };
  const said = `Hub wouldn't accept this answer. Nothing was saved.${why ? ` ${why}` : ""}`;
  return stuck ? { text: `${said} Open it and answer again.`, ...anew } : { text: said, ...again };
}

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
    answered: `${quoted(answer ?? "", 40)}${to && ` to${to}`}`,
    dismissed: `Dismiss${to}`,
    passed: ups ? `Pass with ${count(ups, "follow-up", "follow-ups")}` : "Pass",
    failed: "Fail",
  }[e.given];
  return { ...(p ? { key: nameOf(p, e.on) } : {}), said };
}

/**
 * What became of a request the owner was on or had answered: who ended it and
 * how. `next` is a newer check of the same work, which is what to answer now.
 */
export function wentWords(p: Project, r: Request, first = false): { text: string; next?: string } {
  const item = workspace(p).items.get(r.on);
  const key = nameOf(p, r.on);
  const s = r.resolution;
  if (!s)
    return {
      text: item?.heldFor
        ? `${key} waits for your decision first. This check comes back after it.`
        : `${key} is on hold. This check comes back when the hold is lifted.`,
    };
  const by = s.by.agent ?? "You";
  // Sent again, by a new review or after taking the work back, there is a new check to answer.
  const newer = openOn(p, r.on).find((one) => one.kind === "verify" && one.id !== r.id);
  const to = newer && r.kind !== "decide" ? { next: newer.id } : {};
  // An agent's close is never told as a check, whichever request it settled.
  if (s.unchecked) return { text: `${uncheckedWords(by)}.`, ...to };
  if (r.kind === "decide") return { text: "This question was already settled." };
  if (s.outcome === "changes") return { text: `${by} sent ${key} back.`, ...to };
  if (s.outcome === "approved") return { text: `${by} approved ${key}.`, ...to };
  if (newer)
    return { text: `${sentBy(p, newer) ?? "The agent"} sent ${key} for review again.`, ...to };
  if (s.outcome !== "ended") return { text: `${key} was already checked.` };
  const soon = first ? " first" : "";
  const text = {
    superseded: `${by} sent ${key} for review again.`,
    closed: `${by} closed ${key}${soon}.`,
    returned: `${by} sent ${key} back${soon}.`,
    moved: `${by} took ${key} out of review${soon}.`,
  }[s.why ?? "moved"];
  return { text };
}
/** Why an answer had nothing left to answer, and where to go from there. */
function endedWords(e: Entry, p: Project, r: Request): Words {
  const { text, next } = wentWords(p, r, true);
  const a = e.action;
  const kept = r.kind === "verify" && (a.type === "return" || !!followUpsOf(a));
  return {
    text: `${text.replace(/\.$/, "")}, so your answer wasn't saved.${kept ? " Your note is kept." : ""}`,
    open: next ? { request: next, label: "Open the new check" } : { item: e.on, label: "Open" },
    retry: false,
  };
}
const followUpsOf = (a: AnswerInput) => (a.type === "close" ? (a.followUps?.length ?? 0) : 0);

/**
 * The earlier check on the same work whose unsent text belongs in this one:
 * the latest that ended with no verdict and has a draft, so what the owner had
 * typed about the last round is there for the next.
 */
export function carriedFrom(p: Project, r: Request, drafted: (request: string) => boolean) {
  if (r.kind !== "verify") return undefined;
  return [...requests(p).values()]
    .filter(
      (one) =>
        one.kind === "verify" &&
        one.on === r.on &&
        one.revision < r.revision &&
        one.resolution?.outcome === "ended" &&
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
  return read.map((p) => {
    const mine = byId.get(p.id);
    return mine && mine.revision > p.revision ? mine : p;
  });
}
