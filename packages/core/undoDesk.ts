import type { Project } from "../contracts";
import type { DiscussionsWaiting } from "../contracts/discussions";
import type { Item } from "../contracts/work";
import { fixWords } from "./answerNames";
import { nameOf, needName, requestRowId, rowOf } from "./checks";
import { agentName, openOn } from "./requests";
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
import { undoneText } from "./undoNews";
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

/** What still works once an answer can't be taken back any more. */
export type Offer = { does: "take" | "fix" | "open"; item: string; label: string };
export type Now = {
  /** What agents wrote on issues, as far as the window has it. */
  wrote?: readonly Wrote[];
  talk?: DiscussionsWaiting;
  now?: number;
  /** The priorities there are in Settings. */
  priorities?: readonly { id: string }[];
};
/** What the owner reads of an answer beside it: nothing more while Undo is there. */
export type Way = { undo: true } | { undo?: undefined; ended: Ended; offers: Offer[] };

const thingIn = ({ entries }: Answer) => {
  const work = entries.at(-1)?.work;
  if (work?.type === "requirement") return work.requirement.id;
  return work && "item" in work ? work.item.id : undefined;
};
/** Only what the owner can do at this moment, so that no button leads nowhere. */
function offersFor(p: Project, on: string | undefined, ended: Ended, { talk, now }: Now): Offer[] {
  const { items } = workspace(p);
  const held = (id: string | undefined) => {
    const item = id === undefined ? undefined : items.get(id);
    return !!item && heldBy(item, now ?? Date.now()) !== undefined;
  };
  const out: Offer[] = [];
  const taken = [on, ended.on].find(held);
  if (taken)
    out.push({
      ...{ does: "take", item: taken },
      label: taken === on ? "Take the work back" : `Take ${nameOf(p, taken)} back`,
    });
  const item = on === undefined ? undefined : items.get(on);
  if (!item || !takenIn(item)) return out;
  const asks = asking(p, item, talk);
  if (item.stage === "Review" && asks?.is === "check" && !openOn(p, item).some((r) => r.for))
    out.push({ does: "fix", item: item.id, label: fixWords });
  if (item.stage === "Done")
    out.push({
      ...{ does: "open", item: item.id },
      label: `Open the ${item.kind === "Epic" ? "epic" : "issue"} again`,
    });
  return out;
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
  return ended ? { ended, offers: offersFor(p, at, ended, state) } : { undo: true };
}

/** How long the page of something says why the last answer on it can't be taken back any more. */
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
  const since = p.history.some(
    ({ actor, work, revision }) =>
      actor === "Owner" &&
      revision > ended.revision &&
      !!work &&
      (("item" in work && work.item.id === id) ||
        (work.type === "requirement" && work.requirement.id === id)),
  );
  return since && !ended.owner ? undefined : line;
}

/**
 * The rows of the Inbox where what an answer was about can wait again now that it was taken back,
 * the likeliest first: a request, something in triage, or a project whose day has come.
 */
export function waitsAgain(p: Project, event: number): string[] {
  const { answer, takes } = undoOf(p, event) ?? {};
  const work = p.history.flatMap(({ revision, work, undone }) =>
    takes?.includes(revision) || revision === answer ? [undone?.work ?? work] : [],
  );
  const asked = work.flatMap((w) => (w && "resolve" in w ? (w.resolve ?? []) : []));
  const things = work.flatMap((w) =>
    w && "item" in w ? [w.item.id] : w?.type === "requirement" ? [w.requirement.id] : [],
  );
  return [
    ...asked.map(({ id }) => rowOf(p, id)),
    ...things.flatMap((id) => [triageId(p, id), requestRowId(p, id)]),
    p.id,
  ];
}
/** The entry that took back the answer another entry is part of. */
function undoOf(p: Project, event: number) {
  const by = p.history.find(({ revision }) => revision === event)?.undone?.by;
  const { work } = p.history.find(({ revision }) => revision === by) ?? {};
  return work?.type === "undo" ? work : undefined;
}

/**
 * Takes work back from the agent that has it, once an answer about it can't be (B151). Nothing is
 * written when nobody has it any more.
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
      ? `Nobody is working on ${name} any more.`
      : sent.ok
        ? `You took ${name} back from ${agentName(who)}. Nobody is working on it now.`
        : sent.text;
  return { ok: sent.ok, project: sent.project, text };
}

export type TakenBack = {
  ok: boolean;
  project: Project;
  text: string;
  /** Nobody could say whether it was saved, or it wasn't, so Undo is worth another try. */
  again?: true;
};
/**
 * Takes an answer back, on the newest state of its project. An agent that wrote something else
 * meanwhile is no reason to refuse it. One that acted on the answer is, and the text says what it did.
 */
export async function takeBack(
  sends: Sends,
  project: Project,
  event: number,
  status: (item: Item) => string,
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
    const text = sent.ok && !sent.part ? undoWords.already : undoneText(now, entry, status);
    return { ok: true, project: now, text };
  }
  if (sent.ok) return { ok: false, project: now, text: undoWords.none };
  const found = undoable(now, event);
  if ("why" in found) return { ok: false, project: now, text: found.why };
  return {
    ...{ ok: false, project: now, text: sent.why ?? sent.text },
    // The store saw a message that this window hasn't read yet, which stays in the way.
    ...(sent.reason === "invalid" ? {} : { again: true as const }),
  };
}
