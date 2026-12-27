import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { holderSession } from "./index";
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
};
type Kept = {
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

const begin = (from: number): Round => ({ from, sent: [], since: [] });
const works = new Set(["claim", "progress", "handoff"]);

const delivered = perProject((p) => {
  const made = agentMade(p);
  const items = new Map<string, Item>();
  const kept = new Map<string, Kept>();
  // For each piece of work, the steps that were finished and those that were noted on.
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
  const [finished, noted] = [new Map<string, Set<Finish>>(), new Map<string, Set<Finish>>()];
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
    const one = kept.get(item.id) ?? { now: begin(revision) };
    kept.set(item.id, one);
    const { now } = one;
    const holder = item.lease?.client;
    const by: Party = {
      agent,
      // From before B55 only the lease says which session it was.
      session: session ?? (holder ? holderSession(holder) : undefined),
      grant: w.raise?.grant ?? (holder ? grantOf(holder) : undefined),
    };
    const came = (stage: Item["stage"]) => !!was && was.stage !== stage && item.stage === stage;
    /** Whoever sent it with this entry, or finished it. */
    let sent: Party[] = [];
    if (type === "review") {
      now.last = agent ? by : {};
      now.since = [];
      if (agent) sent = [by];
    } else if (agent && works.has(type)) now.since.push(by);
    // An edit doesn't say which grant made it.
    else if (agent && came("Review")) sent = [{ agent, session }];
    // A step can be marked Done by hand. Whoever worked on it did it, or else whoever marked it.
    else if (agent && came("Done") && isStep(item) && !now.sent.length)
      sent = now.since.length ? now.since : [{ agent, session }];
    now.sent.push(...sent);
    if (sent.length && isStep(item)) {
      const all = sent.map((one) => ({ step: item.id, by: one, revision }));
      add(finished, item.id, all);
      add(steps, workOf(item), all);
    }
    if (agent && type !== "claim" && works.has(type) && isStep(item)) {
      const one = [{ step: item.id, by, revision }];
      add(noted, item.id, one);
      add(parts, workOf(item), one);
    }
    if (came("Done")) one.done = now;
    if (came("Done") || (setAside(item) && was && !setAside(was))) one.settled = at;
    if (was?.stage === "Review" && item.stage !== "Review") one.back = at;
    const undone = actor !== "Agent" && item.stage === "To do" && was && was.stage !== "To do";
    if (item.stage === "Done" || undone) one.now = begin(revision);
  }
  // A step that was moved since counts where it was finished, and where it is now.
  for (const [from, to] of [[finished, steps] as const, [noted, parts] as const])
    for (const [id, all] of from) {
      const step = items.get(id);
      if (step && isStep(step)) add(to, workOf(step), all);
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
/** Those that agents reported on or handed over in that round, whoever finished them. */
export function stepsNoted(p: Project, id: string) {
  const { from } = roundOf(p, id);
  return [...(delivered(p).parts.get(id) ?? [])].filter(({ revision }) => revision > from);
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
