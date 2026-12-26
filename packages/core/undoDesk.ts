import type { Project } from "../contracts";
import type { DiscussionsWaiting } from "../contracts/discussions";
import { fixWords } from "./answerNames";
import { nameOf, needName, requestRowId, rowOf } from "./checks";
import { isPlan } from "./plans";
import { agentName, openOn, requests, whoDid } from "./requests";
import { requirements } from "./requirements";
import type { Sends } from "./sends";
import { asking, heldBy } from "./settle";
import { takenIn } from "./tiers";
import { triageId } from "./triagePage";
import {
  type Answer,
  answerAt,
  answerWords,
  type Ended,
  endedBy,
  eventOf,
  lastAnswerOn,
  lostPriority,
  takenBack,
  undoable,
  undoWords,
  type Wrote,
} from "./undo";
import { type HowMany, type OwnersView, undoFailed, undoneMany, undoneText } from "./undoNews";
import { workspace } from "./work";

/*
 * What the owner sees of an answer of theirs once it is saved (B166, W26, ADR 0082): Undo, for as
 * long as nobody has acted on it, and after that what happened and what still works. The bar, the
 * page of what it was about and the Inbox all ask here, and all take it back in one way. Pure.
 */

/**
 * An answer by what it was in: a project, and the revision of one of its entries. `row` is where it
 * stood in the Inbox, for what the project itself knows nothing of.
 */
export type Given = { projectId: string; event: number; row?: string };
/** An answer by the ID its writes share, for a line in the bar. Nothing while none of them is there. */
export function givenBy(p: Project, part: string): { given?: Given[] } {
  const event = eventOf(p, part);
  return event === undefined ? {} : { given: [{ projectId: p.id, event }] };
}
/** What the bar says of an answer that is saved, such as an approval on the issue. */
export function saidOf(p: Project, event: number): { text: string; given: Given[] } | undefined {
  const answer = answerAt(p, event);
  const on = answer && thingIn(answer);
  const need = on === undefined ? undefined : requirements(p).get(on);
  const name = need ? needName(p, need) : nameOf(p, on ?? "");
  const words = answer && on && answerWords(p, answer, name);
  return words
    ? { text: `You ${words}.`, given: [{ projectId: p.id, event: answer.event }] }
    : undefined;
}
/** The same by the ID its writes share. Nothing for a write that was no answer. */
export function toldOf(p: Project, part: string) {
  const event = eventOf(p, part);
  return event === undefined ? undefined : saidOf(p, event);
}

/** The button that ends somebody's work without anybody else taking it over. */
export const endsWork = (name: string) => `Stop ${name}'s work`;

/** What still works once an answer can no longer be taken back. */
export type Offer = { does: "take" | "fix" | "open"; item: string; label: string };
export type Now = {
  /** What agents wrote on issues, as far as the window has it. */
  wrote?: readonly Wrote[];
  talk?: DiscussionsWaiting;
  now?: number;
  /** The priorities there are in Settings. */
  priorities?: readonly { id: string }[];
};
/**
 * What the owner reads of an answer beside it: nothing more while Undo is there. `open` leads to
 * what waits for them again.
 */
export type Way =
  | { undo: true }
  | { undo?: undefined; ended: Ended; offers: Offer[]; open?: { request: string; label: string } };

const thingIn = ({ entries }: Answer) => {
  const work = entries.at(-1)?.work;
  if (work?.type === "requirement") return work.requirement.id;
  return work && "item" in work ? work.item.id : undefined;
};
/** Only what the owner can do at this moment, so that no button leads nowhere. */
function offersFor(p: Project, on: string | undefined, ended: Ended, { talk, now }: Now): Offer[] {
  const { items } = workspace(p);
  const holder = (id: string | undefined) => {
    const item = id === undefined ? undefined : items.get(id);
    return item && heldBy(item, now ?? Date.now());
  };
  const out: Offer[] = [];
  const taken = [on, ended.on].find((id) => holder(id) !== undefined);
  if (taken) {
    const stops = endsWork(agentName(holder(taken) ?? ""));
    out.push({
      ...{ does: "take", item: taken },
      label: taken === on ? stops : `${stops} on ${nameOf(p, taken)}`,
    });
  }
  const item = on === undefined ? undefined : items.get(on);
  if (!item || !takenIn(item)) return out;
  const asks = asking(p, item, talk);
  if (item.stage === "Review" && asks?.is === "check" && !openOn(p, item).some((r) => r.for))
    out.push({ does: "fix", item: item.id, label: fixWords });
  if (item.stage === "Done")
    out.push({
      ...{ does: "open", item: item.id },
      label: "Reopen",
    });
  return out;
}
/**
 * How things stand once an answer can no longer go back. What ended that is old news as soon as
 * the work is with the owner again, so then this says that, with the way there.
 */
function sinceThen(p: Project, answer: Answer, on: string | undefined, ended: Ended) {
  const mine = on === undefined ? [] : openOn(p, on).filter((r) => !r.for);
  const r = mine.filter(({ revision }) => revision > answer.event).at(-1);
  if (!r) return { ended };
  const by = whoDid(r.by);
  const plan = isPlan(r);
  const like = [...requests(p).values()].filter(
    (one) => one.on === r.on && one.kind === r.kind && isPlan(one) === plan,
  );
  const again = like.some(({ revision }) => revision < r.revision);
  const [did, label] = plan
    ? [again ? "sent a newer plan" : "sent a plan", "Open the plan"]
    : r.kind === "decide"
      ? ["asked you something", "Open the question"]
      : [`handed it in${again ? " again" : ""}`, "Open the review"];
  const text = `${by} has ${did}.`;
  return { ended: { ...ended, text, by, owner: false }, open: { request: r.id, label } };
}
/**
 * Whether an answer can be taken back now, or what ended that and what still works. `on` is what
 * the reader looks at. Undefined once it was taken back, and for what isn't an answer.
 */
export function wayBack(p: Project, event: number, on?: string, state: Now = {}): Way | undefined {
  if (takenBack(p, event)) return undefined;
  const answer = answerAt(p, event);
  if (!answer) return undefined;
  const at = on ?? thingIn(answer);
  const lost = !!state.priorities && lostPriority(answer, state.priorities);
  const ended =
    endedBy(p, answer, at, state.wrote) ??
    (lost
      ? { text: undoWords.priority, revision: answer.event, owner: true, at: answer.at }
      : undefined);
  return ended
    ? { ...sinceThen(p, answer, at, ended), offers: offersFor(p, at, ended, state) }
    : { undo: true };
}

/**
 * What the bar says of answers that are saved. One of several can go back for as long as any can.
 * After that `text` is the whole sentence, or `more` what follows on the one that is there already.
 */
export type Since = {
  undo?: true;
  text?: string;
  more?: string;
  by?: string | undefined;
  offers?: readonly Offer[];
  open?: { request: string; label: string };
  /** It went back, in another window. */
  back?: true;
  /** There is nothing left to say, so the bar goes. */
  over?: true;
};
export function sinceThat(
  all: readonly { p: Project | undefined; event: number }[],
  stateOf: (p: Project) => Now,
  view: (p: Project) => OwnersView,
): Since {
  const ways = all.map(({ p, event }) => p && wayBack(p, event, undefined, stateOf(p)));
  if (ways.some((way) => way?.undo)) return { undo: true };
  if (all.length > 1) return { more: "They can no longer be undone." };
  const [{ p, event } = { p: undefined, event: 0 }] = all;
  const [way] = ways;
  if (!p) return { over: true };
  if (!way || way.undo) {
    const by = p.history.find(({ revision }) => revision === event)?.undone?.by;
    const entry = p.history.find(({ revision }) => revision === by);
    // Else it was no answer, so there is nothing to add to what is said of it.
    return entry ? { text: undoneText(p, entry, view(p)), back: true } : {};
  }
  const { ended, offers, open } = way;
  // They went on themselves, and the bar said so then.
  const answer = answerAt(p, event);
  const on = answer && thingIn(answer);
  if (
    ended.text !== undoWords.priority &&
    (ended.owner ? !offers.length : on && wentOn(p, on, ended))
  )
    return { over: true };
  const said = saidOf(p, event)?.text;
  return {
    ...(said ? { text: `${said} ${ended.text}` } : { more: ended.text }),
    ...{ by: ended.by, offers },
    ...(open ? { open } : {}),
  };
}

/** How long the page of something says why the last answer on it can no longer be taken back. */
const endedMs = 24 * 60 * 60_000;
/** The owner's last answer on something, for the page of that. `words` follow "You". */
export type AnswerLine = { event: number; words: string; at: string; way: Way };
/**
 * The line about it: with Undo for as long as that works, and for a day with what ended that. Not
 * once something newer waits for them there, or once they have gone on themselves.
 */
export function answerLine(p: Project, id: string, state: Now = {}): AnswerLine | undefined {
  const last = lastAnswerOn(p, id);
  const way = last && wayBack(p, last.answer.event, id, state);
  if (!last || !way) return undefined;
  const line = { event: last.answer.event, words: last.words, at: last.answer.at, way };
  if (way.undo) return line;
  const { ended } = way;
  if ((state.now ?? Date.now()) - Date.parse(ended.at) > endedMs) return undefined;
  if (openOn(p, id).some((r) => !r.for)) return undefined;
  return !ended.owner && wentOn(p, id, ended) ? undefined : line;
}
/** Whether the owner did something with it themselves after what ended their answer. */
const wentOn = (p: Project, id: string, ended: Ended) =>
  p.history.some(
    ({ actor, work, revision }) =>
      actor === "Owner" &&
      revision > ended.revision &&
      !!work &&
      (("item" in work && work.item.id === id) ||
        (work.type === "requirement" && work.requirement.id === id)),
  );

/**
 * The rows of the Inbox where what an answer was about can wait again now that it was taken back,
 * the likeliest first: a request, something in triage, or a project that the owner had put off.
 */
export function waitsAgain(p: Project, event: number): string[] {
  const work = wasPart(p, event);
  const asked = work.flatMap((w) => ("resolve" in w ? (w.resolve ?? []) : []));
  return [
    ...asked.map(({ id }) => rowOf(p, id)),
    ...gaveBack(p, event).flatMap((id) => [triageId(p, id), requestRowId(p, id)]),
    ...(work.some((w) => w.type === "snooze") ? [p.id] : []),
  ];
}
/** What an answer that was taken back was about, by its ID, the last that it wrote on first. */
export const gaveBack = (p: Project, event: number): string[] => [
  ...new Set(
    wasPart(p, event)
      .flatMap((w) =>
        "item" in w ? [w.item.id] : w.type === "requirement" ? [w.requirement.id] : [],
      )
      .reverse(),
  ),
];
/** What it had written, as it was before it was taken back. */
function wasPart(p: Project, event: number) {
  const { answer, takes } = undoOf(p, event) ?? {};
  return p.history.flatMap(
    ({ revision, work, undone }) =>
      (takes?.includes(revision) || revision === answer ? (undone?.work ?? work) : undefined) ?? [],
  );
}
/** The entry that took back the answer another entry is part of. */
function undoOf(p: Project, event: number) {
  const by = p.history.find(({ revision }) => revision === event)?.undone?.by;
  const { work } = p.history.find(({ revision }) => revision === by) ?? {};
  return work?.type === "undo" ? work : undefined;
}

/**
 * Takes work back from the agent that has it, once an answer about it can't be (B151). Nothing is
 * written when nobody has it now.
 */
export async function takeWork(sends: Sends, project: Project, id: string, now = Date.now()) {
  const name = nameOf(project, id);
  let who: string | undefined;
  const sent = await sends.send((p) => {
    const item = workspace(p).items.get(id);
    who = item && heldBy(item, now);
    return who === undefined ? undefined : { action: { type: "release", id } };
  });
  const text =
    who === undefined
      ? `Nobody is working on ${name} now.`
      : sent.ok
        ? `You stopped ${agentName(who)}'s work on ${name}. Nobody is working on it now.`
        : sent.text;
  return { ok: sent.ok, project: sent.project, text };
}

export type TakenBack = {
  ok: boolean;
  project: Project;
  text: string;
  /** Nobody could say whether it was saved, or it wasn't, so Undo is worth another try. */
  again?: true;
  /** How what it gave back stands, to say of several at once. */
  many?: HowMany;
};
/** The answer to a note goes back with the file it came in, or without that. */
const noteWords = {
  back: "Undone. The note is waiting for you again.",
  left: "Undone. Hub couldn't restore the note's file, so the note doesn't come up in the Inbox again.",
};
/**
 * Takes an answer back, on the newest state of its project. An agent that wrote something else
 * meanwhile is no reason to refuse it. One that acted on the answer is, and the text says what it did.
 */
export async function takeBack(
  sends: Sends,
  project: Project,
  event: number,
  view: OwnersView,
): Promise<TakenBack> {
  const sent = await sends.send(
    (p) => (takenBack(p, event) ? undefined : { action: { type: "undo", event } }),
    (p) => takenBack(p, event) || "answer" in undoable(p, event),
  );
  const { project: now } = sent;
  const last = answerAt(project, event)?.event ?? event;
  const by = now.history.find(({ revision }) => revision === event)?.undone?.by;
  const entry = now.history.find(
    ({ work, revision }) => work?.type === "undo" && (revision === by || work.answer === last),
  );
  if (entry) {
    // Nothing was left to write when another window did it, and much can have happened since.
    const text =
      sent.ok && !sent.part
        ? undoWords.already
        : sent.ok && sent.note
          ? noteWords[sent.note]
          : undoneText(now, entry, view);
    return { ok: true, project: now, text, many: undoneMany(now, entry, view) };
  }
  if (sent.ok) return { ok: false, project: now, text: undoWords.none };
  const found = undoable(now, event);
  if ("why" in found) return { ok: false, project: now, text: found.why };
  return {
    ...{ ok: false, project: now },
    text: sent.why ?? undoFailed(sent).text,
    // The store saw a message that this window hasn't read yet, which stays in the way.
    ...(sent.reason === "invalid" ? {} : { again: true as const }),
  };
}
