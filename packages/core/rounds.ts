import type { Project } from "../contracts";
import type { Item, WorkEvent } from "../contracts/work";
import { holderSession, withKey } from "./index";
import { agentMade, agentTasks, perProject, setAside, takenIn, taskAmong } from "./tiers";

/**
 * Who delivered some work, read from the history in one go (B138): what `requests.ts` goes by where
 * the owner chose the one agent that closes what others finish. There only what an agent delivered
 * is its own, and not that it filed the work, gave it out or wrote a note on it.
 */

/** Anyone in the history of some work, by what is known of them. */
export type Party = {
  agent?: string | undefined;
  grant?: string | undefined;
  session?: string | undefined;
};
/** The grant in a claim holder, `<grant>/<session>`, or the whole holder (ADR 0043). */
export function grantOf(client: string) {
  return client.split("/")[0] ?? client;
}

/** What happened to some work since it was last Done, or the owner last put it back to To do. */
export type Round = {
  /** The entry it began with. */
  from: number;
  /** Every agent that sent it to review, or moved it there by hand. */
  sent: Party[];
  /** Whoever sent it last with a review, which says what was done. Nobody is known of the owner. */
  last?: Party;
  /** The agents that claimed it, reported on it or handed it over since that review. */
  since: Party[];
  /** Whoever wrote something of the work with one of these, a review not among them. */
  told: Party[];
  /** Whether an edit put it in Review and it is there still, so that nobody said what was done. */
  byHand: boolean;
};
type Kept = {
  /** The entry that made it. */
  made: number;
  now: Round;
  /** The round that ended with it Done, for work that is. */
  done?: Round;
  /** When it was last Done or put away. */
  settled?: string;
  /** When it last left Review to be worked on again. */
  back?: string;
};
/** A step of an agent's own that someone finished, and when. */
export type Finish = { step: string; by: Party; revision: number };

const begin = (from: number): Round => ({ from, sent: [], since: [], told: [], byHand: false });
const reports = new Set(["progress", "handoff"]);
/**
 * Whether an agent says with this entry what it did, short of sending the work to review. Letting go
 * of it with a note says so as much as a note before.
 */
export const saysWork = (w: WorkEvent) => reports.has(w.type) || (w.type === "release" && !!w.note);
/**
 * The same, and what somebody writes as they claim it or says that it waits for as they let go. That
 * can say as much, and with a key for the cloud all of it counts (B105).
 */
const tells = (w: WorkEvent) =>
  saysWork(w) ||
  (w.type === "claim" && !!w.note) ||
  (w.type === "release" && w.item.wait?.kind === "wake");
/**
 * The key an entry came with, by the claim that it gives up (B105). An entry itself doesn't say
 * which grant or key wrote it, and one that lets go of the work has no claim any longer.
 */
export const keyOver = (was: Item | undefined) => {
  const client = was?.lease?.client ?? "";
  return withKey(client) ? grantOf(client) : undefined;
};
/** Whether what someone did came with a key for the cloud, as far as an entry shows it (B105). */
export const keyed = ({ grant = "" }: Party) => withKey(grant);

const delivered = perProject((p) => {
  const made = agentMade(p);
  const items = new Map<string, Item>();
  const kept = new Map<string, Kept>();
  // For each piece of work, the steps that agents finished, and every subtask they had a part in.
  const [steps, parts] = [new Map<string, Set<Finish>>(), new Map<string, Set<Finish>>()];
  const isStep = (item: Item) => taskAmong(item, items, made);
  /** The owner's work a step is for, as things stand at that point in the history. */
  const workOf = (step: Item) => {
    const seen = new Set<string>();
    let at = step;
    while (isStep(at) && !seen.has(at.id)) {
      seen.add(at.id);
      const above = at.parent ? items.get(at.parent) : undefined;
      if (!above) break;
      at = above;
    }
    return at.id;
  };
  /** The work a subtask is in, whoever made it, up to the first that is no subtask itself. */
  const within = (piece: Item) => {
    const above = new Set<string>();
    let at = piece;
    while (at.kind === "Subtask" && at.parent && !above.has(at.parent)) {
      above.add(at.parent);
      const next = items.get(at.parent);
      if (!next) break;
      at = next;
    }
    return above;
  };
  const [finished, shared] = [new Map<string, Set<Finish>>(), new Map<string, Set<Finish>>()];
  const add = (to: Map<string, Set<Finish>>, id: string, all: Iterable<Finish>) => {
    const known = to.get(id) ?? new Set();
    for (const one of all) known.add(one);
    to.set(id, known);
  };
  for (const { work: w, actor, agent, session, revision, at } of p.history) {
    if (!w || !("item" in w)) continue;
    const { item, type } = w;
    const was = items.get(item.id);
    items.set(item.id, item);
    const one = kept.get(item.id) ?? { made: revision, now: begin(revision) };
    kept.set(item.id, one);
    const { now } = one;
    const holder = item.lease?.client;
    const by: Party = {
      agent,
      // From before B55 only the lease says which session it was.
      session: session ?? (holder ? holderSession(holder) : undefined),
      grant: w.raise?.grant ?? (holder ? grantOf(holder) : keyOver(was)),
    };
    const came = (stage: Item["stage"]) => !!was && was.stage !== stage && item.stage === stage;
    /** Whoever sent it with this entry, or finished it. */
    let sent: Party[] = [];
    if (type === "review") {
      now.last = agent ? by : {};
      now.since = [];
      if (agent) sent = [by];
    } else if (agent && (type === "claim" || tells(w))) {
      if (type === "claim" || saysWork(w)) now.since.push(by);
      if (tells(w)) now.told.push(by);
    }
    // An edit doesn't say which grant made it.
    else if (agent && came("Review")) sent = [{ agent, session }];
    // A step can be marked Done by hand. Whoever worked on it did it, or else whoever marked it.
    else if (agent && came("Done") && isStep(item) && !now.sent.length)
      sent = now.since.length ? now.since : [{ agent, session }];
    now.byHand = item.stage === "Review" && type !== "review" && (now.byHand || came("Review"));
    now.sent.push(...sent);
    if (sent.length && isStep(item)) {
      const all = sent.map((one) => ({ step: item.id, by: one, revision }));
      add(finished, item.id, all);
      add(steps, workOf(item), all);
    }
    if (agent && item.kind === "Subtask" && (sent.length || tells(w))) {
      const all = [...sent, by].map((one) => ({ step: item.id, by: one, revision }));
      add(shared, item.id, all);
      for (const id of within(item)) add(parts, id, all);
    }
    if (came("Done")) one.done = now;
    if (came("Done") || (setAside(item) && was && !setAside(was))) one.settled = at;
    if (was?.stage === "Review" && item.stage !== "Review") one.back = at;
    const undone = actor !== "Agent" && item.stage === "To do" && was && was.stage !== "To do";
    if (item.stage === "Done" || undone) one.now = begin(revision);
  }
  // One that was moved since counts where it was at that time, and where it is now.
  for (const [id, all] of finished) {
    const step = items.get(id);
    if (step && isStep(step)) add(steps, workOf(step), all);
  }
  for (const [id, all] of shared) {
    const piece = items.get(id);
    if (piece) for (const above of within(piece)) add(parts, above, all);
  }
  const under = new Map<string, Item[]>();
  for (const item of items.values())
    for (const above of new Set([item.parent, item.milestone])) {
      if (!above) continue;
      const all = under.get(above);
      if (all) all.push(item);
      else under.set(above, [item]);
    }
  return { kept, steps, parts, under };
});

/** The round some work is in now. */
export const roundOf = (p: Project, id: string): Round =>
  delivered(p).kept.get(id)?.now ?? begin(0);
/** The steps for some work that agents finished in the round it is in now. */
export function stepsDone(p: Project, id: string) {
  const { from } = roundOf(p, id);
  return [...(delivered(p).steps.get(id) ?? [])].filter(({ revision }) => revision > from);
}
/**
 * Every subtask of it that agents finished or reported something of in that round, the owner's among
 * them. Work that was never done yet has all of what was moved to it since, also from before it was
 * made. Only a key for the cloud goes by that (B105).
 */
export function partsOf(p: Project, id: string) {
  const { from } = roundOf(p, id);
  const all = [...(delivered(p).parts.get(id) ?? [])];
  return from === delivered(p).kept.get(id)?.made
    ? all
    : all.filter(({ revision }) => revision > from);
}

/** What is in an epic or a milestone: what is still open, and what is Done. */
export type Whole = {
  open: Item[];
  /** Each piece that is Done, and who sent the review that led to it, if one did. */
  done: { item: Item; by?: Party }[];
  /** When the last of it was Done or put away. */
  settled: string;
  /** It was sent back itself, and nothing in it has been finished since. */
  back: boolean;
};
/**
 * How it stands with everything under an epic or a milestone, or undefined for anything else, and
 * where nothing is under it. What was put away counts for nothing, nor does what is in it, and
 * neither do the agents' own steps. What waits in triage is still open.
 */
export function wholeOf(p: Project, item: Item): Whole | undefined {
  if (item.kind !== "Epic" && item.kind !== "Milestone") return undefined;
  const { kept, under } = delivered(p);
  const steps = agentTasks(p);
  const whole: Whole = { open: [], done: [], settled: "", back: false };
  const seen = new Set([item.id]);
  const look = [...(under.get(item.id) ?? [])];
  for (let one = look.pop(); one; one = look.pop()) {
    if (seen.has(one.id) || steps.has(one.id)) continue;
    seen.add(one.id);
    const { done, settled = "" } = kept.get(one.id) ?? {};
    if (settled > whole.settled) whole.settled = settled;
    if (setAside(one)) continue;
    if (one.stage === "Done" && takenIn(one))
      whole.done.push({ item: one, ...(done?.last ? { by: done.last } : {}) });
    else whole.open.push(one);
    look.push(...(under.get(one.id) ?? []));
  }
  if (!whole.done.length && !whole.open.length) return undefined;
  const back = item.stage === "Review" ? undefined : kept.get(item.id)?.back;
  return { ...whole, back: !!back && whole.settled <= back };
}
