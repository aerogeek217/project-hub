import type { Project } from "../contracts";
import type { Raise, Resolution } from "../contracts/requests";
import type { Requirement, RequirementEvent } from "../contracts/requirements";
import type { Item, WorkEvent } from "../contracts/work";
import { startAssignment } from "./assignments";
import { markedAt } from "./computerOnly";
import { type Entry, same } from "./light";
import { requests } from "./requests";
import { requirements } from "./requirements";
import { agentMade, taskAmong } from "./tiers";
import { cutWait } from "./wakeUps";
import { workspace } from "./work";

/*
 * What an agent in the cloud can have written (B106, ADR 0098). No computer signs its entries, so
 * the server alone says that there was one. The server runs all rules before it writes such an
 * entry. These here are those that a server which was taken over could break to its use: what the
 * owner alone does, what belongs to a computer, and an entry that says one thing and does another.
 */

type OnItem = Extract<WorkEvent, { item: Item }>;
const onItem = (work: WorkEvent): work is OnItem => "item" in work;
type Field = Exclude<keyof Item, "id" | "revision" | "stage">;
type May = {
  /** What it changes. */
  sets?: readonly Field[];
  /** What it takes off. */
  clears?: readonly Field[];
  /** Where it moves the work to. */
  to?: readonly Item["stage"][];
  /** Whether it can settle what waited for an answer. */
  ends?: true;
};
/** Goes whenever the work moves or somebody lets go of it. */
const left = ["wait", "check", "stageId", "unreserved", "worker", "assignee"] as const;
const planned = [
  ...(["kindId", "stageId", "priority", "title", "description", "parent", "milestone"] as const),
  ...(["dependencies", "retests", "resources", "computerOnly", "lane", "start", "due"] as const),
  ...(["assignee", "worker", "reviewer"] as const),
];
const sorted = ["suggestion", "into", "lane", "kind", "kindId", "parent", "priority"] as const;
/** What each entry of a key changes of an item that was there. One that isn't here is from no key. */
const entries: { readonly [type in WorkEvent["type"]]?: May } = {
  claim: {
    ...{ sets: ["worker", "lease", "resources", "assignment"], clears: [...left, "reviewer"] },
    ...{ to: ["Doing"], ends: true },
  },
  progress: { sets: ["lease", "wait"], clears: left, to: ["Doing"], ends: true },
  review: {
    ...{ sets: ["lease", "candidate", "check", "cites", "ownerCheck"] },
    ...{ clears: [...left, "candidate", "reviewer"], to: ["Review", "Done"], ends: true },
  },
  handoff: { sets: ["worker"], clears: left, ends: true },
  release: { sets: ["wait"], clears: left, ends: true },
  return: { clears: left, to: ["Doing"], ends: true },
  close: { clears: left, to: ["Done"], ends: true },
  edit: {
    ...{ sets: planned, clears: [...left, "candidate"] },
    ...{ to: ["To do", "Doing", "Review", "Done"], ends: true },
  },
  comment: {},
  hold: { sets: ["hold"] },
  unhold: { clears: ["hold"] },
  endWait: { sets: ["wait"] },
  unreserve: { sets: ["unreserved"] },
  ask: { sets: ["hold", "heldFor", "check"] },
  answer: { sets: ["check"], clears: ["hold", "heldFor"], ends: true },
  retest: { sets: ["retests"] },
  writes: { sets: ["resources"], clears: ["resources"] },
  assign: { sets: ["assignee", "assignment"], clears: ["assignee", "assignment"] },
  cite: { sets: ["cites"] },
  triage: { sets: sorted, clears: [...sorted, ...left], to: ["To do"], ends: true },
  accept: { sets: sorted, clears: [...sorted, ...left], to: ["To do"], ends: true },
  dismiss: { sets: sorted, clears: [...sorted, ...left], to: ["To do"], ends: true },
};
/** The access or the key in what an agent came with, without its session. */
const partOf = (grant: string) => grant.split("/")[0];
const gone = (value: unknown) => value === undefined || value === null;

/** A question or a check that was asked for, and the item that it's on. */
type Asked = { raise: Raise; on: string };
/**
 * A part of what is here as it went to others, where a computer has it in other words (outside.ts).
 * `its` is how somebody has it who took it from there.
 */
export type AsSent = <T extends object>(part: T, its?: unknown) => T;
/** What the entries so far say, as far as it takes to judge the next one. */
export class Known {
  readonly #p: Project | undefined;
  readonly #asSent: AsSent;
  readonly #items = new Map<string, Item>();
  readonly #asked = new Map<string, Asked>();
  readonly #settled = new Set<string>();
  readonly #made = new Set<string>();
  readonly #requirements = new Map<string, Requirement>();
  last: Entry | undefined;
  /** `latest` is when the last of them can have been written, whatever it says itself. */
  constructor(
    p: Project | undefined,
    asSent: AsSent = (part) => part,
    readonly latest = Number.POSITIVE_INFINITY,
  ) {
    this.#p = p;
    this.#asSent = asSent;
    this.last = p?.history.at(-1);
  }
  add(entry: Entry) {
    this.last = entry;
    const { work } = entry;
    if (work?.type === "requirement") this.#requirements.set(work.requirement.id, work.requirement);
    if (!work || !onItem(work)) return;
    const { item, raise, resolve = [] } = work;
    this.#items.set(item.id, item);
    if (raise) this.#asked.set(raise.id, { raise, on: item.id });
    for (const { id } of resolve) this.#settled.add(id);
    if (work.type === "create" && (entry.actor === "Agent" || item.creator?.kind === "Agent"))
      this.#made.add(item.id);
  }
  /** An item by its ID. */
  get = (id: string): Item | undefined => this.#item(id);
  /** The same item before that, in the words of whoever changed it. */
  before = (item: Item): Item | undefined => this.#item(item.id, item);
  #item(id: string, its?: Item): Item | undefined {
    const [came, had] = [this.#items.get(id), this.#p && workspace(this.#p).items.get(id)];
    return came ?? (had && this.#asSent(had, its));
  }
  /** Whether it's an agent's own step, which it finishes itself. */
  isStep = (item: Item): boolean => {
    const has = (id: string) => this.#made.has(id) || (!!this.#p && agentMade(this.#p).has(id));
    return taskAmong(item, this, { has });
  };
  asked(id: string): (Asked & { open: boolean }) | undefined {
    const had = this.#p && requests(this.#p).get(id);
    const one = this.#asked.get(id) ?? (had && { ...had, raise: this.#asSent(had.raise) });
    return one && { ...one, open: !this.#settled.has(id) && !had?.resolution };
  }
  requirement(id: string): Requirement | undefined {
    return this.#requirements.get(id) ?? (this.#p && requirements(this.#p).get(id)?.record);
  }
}

/** Whether a key can have settled that. What waits for the owner only they answer. */
function settles(known: Known, item: Item, { id, outcome }: Resolution, key: string): boolean {
  const asked = known.asked(id);
  if (!asked?.open || asked.on !== item.id) return false;
  const { kind, decide, grant } = asked.raise;
  // A check ends when the work moves on, and a plan when it's no longer what the owner was asked.
  if (outcome === "ended") return kind !== "decide" || !!decide?.plan;
  if (kind === "decide") return outcome === "dismissed" && partOf(grant) === key;
  return kind === "review" && (outcome === "approved" || outcome === "changes");
}
/** Whether a key can only have proposed that, and left all the owner has as it was. */
function proposes(known: Known, work: RequirementEvent, { agent, revision }: Entry): boolean {
  const { act, requirement: is, same: only, check } = work;
  if (act !== "propose" || only || check || is.revision !== revision) return false;
  const was = known.requirement(is.id);
  if (!was) return is.state === "proposed" && !is.from && !is.pending;
  const { pending, revision: _is, ...now } = is;
  const { revision: _was, ...had } = was;
  if (was.pending || was.state !== "accepted" || !pending) return false;
  return same(now, had) && pending.by === agent && pending.revision === revision;
}
/** Whether something new can be from a key: nothing in it is the owner's, or done already. */
function files(known: Known, item: Item): boolean {
  if (item.creator?.kind === "Human" || item.lease || item.check || item.hold || item.heldFor)
    return false;
  if (item.ownerCheck || item.found || item.candidate || item.wait || item.into) return false;
  if (item.suggestion && item.suggestion !== "open") return false;
  const parent = item.parent ? known.get(item.parent) : undefined;
  const step =
    item.kind === "Subtask" &&
    !item.suggestion &&
    (parent?.kind === "Issue" || parent?.kind === "Subtask");
  return step || (item.stage !== "Review" && item.stage !== "Done");
}
/** The kinds of entries that put away what came in, whoever has it. */
const puts: ReadonlySet<WorkEvent["type"]> = new Set(["triage", "accept", "dismiss"] as const);
/**
 * Whether somebody's claim stands as it did, or goes as it can: with work that is sent back,
 * finished or put away, or once it ran out. Nobody else takes it from them before that.
 */
function leaves(was: Item, is: Item, type: WorkEvent["type"], at: number): boolean {
  if (!was.lease || same(was.lease, is.lease) || Date.parse(was.lease.until) <= at) return true;
  const back = was.stage === "Review" || was.stage === "Done";
  return !is.lease && (is.stage === "Done" || back || puts.has(type));
}
/**
 * The same item once a wait in it is over that kept a claim for longer, or `was` where that isn't so.
 * A hold and time that is over end it with whatever is written, and time that ends sooner shortens
 * it. What any claim has since the last word of whoever has it stays (B182).
 */
function waited(was: Item, is: Item, at: number): Item {
  const [{ wait, lease }, now] = [was, is.wait];
  if (wait?.kind !== "claim" || !lease || !is.lease || is.lease.client !== lease.client) return was;
  if (now && (now.kind !== "claim" || !same({ ...now, until: wait.until }, wait))) return was;
  const least = cutWait(was, new Date(at)).lease?.until ?? lease.until;
  const until = is.lease.until;
  const sooner = !now || Date.parse(now.until) <= Date.parse(wait.until);
  if (
    !sooner ||
    Date.parse(until) < Date.parse(least) ||
    Date.parse(until) > Date.parse(lease.until)
  )
    return was;
  const { wait: _over, ...rest } = was;
  return { ...rest, lease: is.lease, ...(now ? { wait: now } : {}) };
}
/** Whether a claim changes nothing of what the work is to deliver but that its time begins. */
const begins = ({ assignment: was }: Item, { assignment: is }: Item): boolean =>
  same(was, is) || (!!was && !!is?.started && same(is, startAssignment(was, new Date(is.started))));
/** Whether an entry of that kind changes nothing else of an item than it says that it does. */
function changesOnly(may: May, was: Item, is: Item): boolean {
  if (is.stage !== was.stage && !may.to?.includes(is.stage)) return false;
  const fields = new Set([...Object.keys(was), ...Object.keys(is)] as (keyof Item)[]);
  for (const field of fields) {
    if (field === "revision" || field === "stage" || same(was[field], is[field])) continue;
    if (gone(was[field]) && gone(is[field])) continue;
    // A claim that ran out goes with whatever is written next.
    if (field === "lease" && !is.lease) continue;
    const list: readonly string[] = (gone(is[field]) ? may.clears : undefined) ?? may.sets ?? [];
    if (!list.includes(field) && !(gone(is[field]) && may.sets?.includes(field as Field)))
      return false;
  }
  return true;
}
/** Whether an entry that no computer signed is none that a key can have written. */
export function isStrange(entry: Entry, known: Known): boolean {
  const { key, work } = entry;
  const { last } = known;
  if (entry.actor !== "Agent" || !key || !work || !last) return true;
  if (entry.github !== undefined || entry.computer || entry.part) return true;
  if (!same(entry.before, last.after) || !same(entry.after, last.after)) return true;
  if (work.type === "order") return false;
  if (work.type === "requirement") return !proposes(known, work, entry);
  if (!onItem(work)) return true;
  const { item, resolve = [], raise, type } = work;
  if (work.attachment || work.kept || work.images || work.confirms) return true;
  if (item.revision !== entry.revision) return true;
  const was = known.before(item);
  const may = entries[type];
  // Something new is new. Otherwise it could take the place of what the owner wrote.
  if (type === "create") return !!was || !!raise || !!resolve.length || !files(known, item);
  if (!may || !was) return true;
  const at = Math.min(Date.parse(entry.at), known.latest);
  const had = waited(was, item, at);
  if (!changesOnly(may, had, item)) return true;
  if (partOf(was.lease?.client ?? "") !== key && !leaves(had, item, type, at)) return true;
  if (type === "claim" && !begins(was, item)) return true;
  // The owner's marks can come from a rule, and only go with the owner.
  if (was.ownerCheck && !item.ownerCheck) return true;
  if (was.computerOnly && !item.computerOnly) return true;
  if (type === "claim" && (was.hold || markedAt(was, known))) return true;
  // No key takes off what the owner linked, nor lifts a hold that waits for the owner's answer.
  if (was.cites?.some((id) => !item.cites?.includes(id))) return true;
  if (was.heldFor && !item.heldFor && !resolve.some(({ id }) => id === was.heldFor)) return true;
  // Whoever finishes what isn't their own step says that the owner hasn't looked at it.
  if (item.stage === "Done" && was.stage !== "Done") {
    if (was.ownerCheck) return true;
    const itself = known.isStep(was) || (type === "review" && !!was.found);
    if (!work.unchecked && !itself) return true;
  }
  // Nobody claims work for somebody else, and what somebody has stays as they left it, or goes.
  const holds = item.lease?.client;
  if (holds && !same(item.lease, had.lease) && partOf(holds) !== key) return true;
  // What it asks for is its own, or for whoever delivered what it checked.
  const asked = [key, ...resolve.flatMap(({ id }) => known.asked(id)?.raise.grant ?? [])];
  // Pictures lie in a folder on a computer, so nobody in the cloud can name or keep one.
  if (raise?.images || resolve.some(({ artifacts }) => artifacts)) return true;
  if (raise && (known.asked(raise.id) || !asked.some((by) => partOf(by) === partOf(raise.grant))))
    return true;
  if (resolve.length && !may.ends) return true;
  return !resolve.every((one) => settles(known, item, one, key));
}
/**
 * The first of these entries that no key can have written, where they come after a project's own. The
 * server asks this of what it writes itself, since one of them would stop the project everywhere.
 */
export function strangeIn(
  p: Project | undefined,
  added: readonly Entry[],
  latest?: number,
): Entry | undefined {
  const known = new Known(p, undefined, latest);
  return added.find((entry) => {
    const strange = isStrange(entry, known);
    known.add(entry);
    return strange;
  });
}
