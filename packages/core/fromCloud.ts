import type { Project } from "../contracts";
import type { DiscussionEntry } from "../contracts/discussions";
import type { Requirement } from "../contracts/requirements";
import type { Item, WorkEvent } from "../contracts/work";
import { startAssignment } from "./assignments";
import { landing } from "./blockers";
import { upFrom } from "./computerOnly";
import { checked, keyIn, withKey } from "./index";
import { type Entry, same } from "./light";
import { otherReading, perObject } from "./tiers";
import { workspace } from "./work";

/*
 * What counts as given by the owner, on a computer (B106, PH-23, ADR 0098). This is the one place
 * that says so before an agent here acts. What another computer signed counts as written there, and
 * what fits no computer that counts never gets into this copy (arriving.ts). So the rest is what was
 * written in the cloud with a key, or by a server that says so.
 *
 * An entry has the whole item in it, also what somebody else put there. So only what an entry
 * changed counts as its writer's, field by field: a note of the owner's on an issue says nothing of
 * the words that are in it. Where the cloud changed last what is to be done, agents here leave that
 * work until the owner allows it. It can make work count for less, and never for more: a hold that
 * was lifted there, work that was finished there or a check that was passed there opens nothing here.
 */

export const fromCloudWords = {
  closed: (key: string) =>
    `${key} was handed out in the cloud, and the owner hasn't allowed agents on this computer to take that. Leave it, and don't do it under another name. The owner can allow it on the issue in Hub.`,
  /** Of what waits, or waited, for something, to an agent on a computer that can't go on with it. */
  wait: "This was handed out in the cloud, so you can't continue it before the owner allows that. If you know that what it waits for is over, say so with endWait.",
  over: (ended: string) =>
    `The wait ${ended}. This was handed out in the cloud, so leave it until the owner allows agents here to take it.`,
  /** For `next`, about what it leaves out. */
  left: (n: number) =>
    `${n} more ${n === 1 ? "was" : "were"} handed out in the cloud, and only the owner can open ${n === 1 ? "it" : "them"} to agents on this computer.`,
  /** To an agent here that already had it as somebody changed it there. */
  changed: (key: string) =>
    `Someone changed ${key} in the cloud after you took it, and the owner hasn't allowed that here. You still read it as it was. Finish what you were given, and leave the rest.`,
  /** In place of words from there, to an agent here that doesn't hand out work. */
  words: "Written in the cloud. The owner hasn't opened that to agents on this computer.",
} as const;

type Items = ReadonlyMap<string, Item>;
type OnItem = Extract<WorkEvent, { item: Item }>;
/**
 * What changes as an agent works on something and says how it goes. Everything else of an item says
 * what to do, so a field that is added later does as well until somebody puts it here.
 */
const working = new Set<string>([
  ...(["revision", "stage", "stageId", "lease", "worker", "assignee", "reviewer"] as const),
  ...(["hold", "heldFor", "wait", "candidate", "check", "unreserved"] as const),
] satisfies (keyof Item)[]);
/** What an agent reads as words, also as the name of a file or a version. The rest is IDs and dates. */
const texts = [
  ...(["title", "description", "hold", "wait", "assignment"] as const),
  ...(["resources", "candidate", "retests"] as const),
] satisfies (keyof Item)[];
/** The writes in which whoever does the work says what it touches, and nobody what is to be done. */
const saying: ReadonlySet<WorkEvent["type"]> = new Set(["claim", "writes"] as const);
/** The writes whose words tell somebody else what to do, whatever they change. */
const telling: ReadonlySet<WorkEvent["type"]> = new Set(["return", "answer", "handoff"] as const);

/** What stands of an item, by who changed each part of it last. */
type View = {
  /** Its fields as they were left on the owner's computers. Nothing for one made in the cloud. */
  mine: Partial<Item> | undefined;
  /** The fields that were changed in the cloud after that, each with the newest entry that did. */
  cloud: Map<string, number>;
  /** Those of them that only say what somebody there does. */
  does: Set<string>;
  /** What was said there to go on with: a return, an answer or a handoff. */
  told: number;
  /** Which entry there handed it in for a check, and which finished it. */
  delivered: number;
  finished: number;
};
const newView = (): View => ({
  ...{ mine: undefined, cloud: new Map(), does: new Set<string>() },
  ...{ told: 0, delivered: 0, finished: 0 },
});
/** A requirement as the owner's computers left it, and what made it in the cloud. */
type Need = { mine: Requirement | undefined; cloud: number };
type Reading = {
  views: Map<string, View>;
  needs: Map<string, Need>;
  /** The same history with none of the cloud's words in it. */
  history: Entry[];
};

/** Reads a history, and counts what the owner opened as if it were theirs. */
class Reader {
  readonly views = new Map<string, View>();
  readonly needs = new Map<string, Need>();
  readonly #last = new Map<string, Item>();
  /** Up to which entry the owner opened an item to the agents here. */
  readonly #opened: (id: string) => number;
  constructor(opened: (id: string) => number) {
    this.#opened = opened;
  }
  /** Counts an entry, and gives it back as an agent here may read it. */
  reads(entry: Entry): Entry {
    const work = entry.work ?? entry.undone?.work;
    if (!work) return entry;
    const said = this.#reads(entry, work, !!entry.work);
    if (said === work) return entry;
    if (entry.work) return { ...entry, work: said };
    return entry.undone ? { ...entry, undone: { ...entry.undone, work: said } } : entry;
  }
  #reads(entry: Entry, work: WorkEvent, counts: boolean): WorkEvent {
    const { revision, key, actor } = entry;
    if (work.type === "requirement") {
      const { requirement } = work;
      const { id } = requirement;
      const had = this.needs.get(id) ?? { mine: undefined, cloud: 0 };
      if (!key) {
        // The owner answers all of its words at once.
        const cloud = actor === "Owner" ? 0 : had.cloud;
        if (counts) this.needs.set(id, { mine: cloud ? had.mine : requirement, cloud });
        return cloud ? { ...work, requirement: worded(requirement, had.mine) } : work;
      }
      // What is only suggested for one that is there waits beside it, and changes nothing.
      if (counts && !had.mine) this.needs.set(id, { ...had, cloud: revision });
      return { ...hushed(work), requirement: worded(requirement, had.mine) };
    }
    if (!("item" in work)) return key ? hushed(work) : work;
    const { item: is } = work;
    const open = this.#opened(is.id) >= revision;
    if (counts) this.#counts(work, entry, open);
    const item = this.#shows(is);
    const theirs = !!key && !open;
    if (item === is && !theirs) return work;
    return { ...(theirs ? hushed(work) : work), item } as WorkEvent;
  }
  #counts(work: OnItem, { key, actor, agent, revision }: Entry, open: boolean) {
    const { type, item: is, resolve } = work;
    const was = this.#last.get(is.id);
    this.#last.set(is.id, is);
    const view = this.views.get(is.id) ?? newView();
    this.views.set(is.id, view);
    const names = new Set([...Object.keys(was ?? {}), ...Object.keys(is)]) as Set<keyof Item>;
    const changed = [...names].filter(
      (name) => name !== "revision" && !same(was?.[name], is[name]),
    );
    const delivers = is.stage === "Review" && (was?.stage !== "Review" || type === "review");
    const finishes = is.stage === "Done" && was?.stage !== "Done";
    if (is.stage !== "Done") view.finished = 0;
    if (key && !open) {
      const has = (item: Item | undefined) => !!item?.lease && keyIn(item.lease.client) === key;
      const by = has(is) || has(was) ? agent : undefined;
      for (const name of changed) {
        // The first claim starts its time, and says nothing else of what it is to deliver.
        if (name === "assignment" && begins(was, is)) {
          if (view.mine && !view.cloud.has(name)) Object.assign(view.mine, { [name]: is[name] });
          continue;
        }
        if (!this.#moves(name, is, was, view, by)) continue;
        view.cloud.set(name, revision);
        if (saying.has(type)) view.does.add(name);
        else view.does.delete(name);
      }
      // With a handoff to its own name it only lets go.
      const lets = type === "handoff" && (is.worker?.name ?? agent) === by;
      if ((telling.has(type) && !lets) || resolve?.length) view.told = revision;
      if (delivers) view.delivered = revision;
      if (finishes) view.finished = revision;
      return;
    }
    // An agent here can't open it, so what it changes of the cloud's words is still the cloud's.
    const owner = actor === "Owner" || !!key;
    const mine = view.mine ?? {};
    for (const name of changed) {
      if (owner) view.cloud.delete(name);
      if (!view.cloud.has(name)) Object.assign(mine, { [name]: is[name] });
    }
    if (view.mine || owner || !was) view.mine = mine;
    const moves = owner && !!was && was.stage !== is.stage;
    if (owner && (telling.has(type) || moves)) view.told = 0;
    if (moves) view.cloud.delete("wait");
    // Work that came from the cloud isn't checked by the owner because an agent here closed it.
    if (finishes) view.finished = owner ? 0 : view.delivered;
    if (delivers || moves) view.delivered = 0;
  }
  /**
   * Whether a change of one field in the cloud says anything to others. `by` is the agent that does
   * it, where it has the work with its key. A name alone says nothing, as one here can have the same.
   */
  #moves(name: keyof Item, is: Item, was: Item | undefined, view: View, by?: string): boolean {
    if (name === "stage") {
      // Work that was let go of to wait is taken up again by moving it as well.
      const waits = view.mine?.wait?.kind === "wake" && !view.mine.wait.over;
      if (waits && is.stage !== "Done" && is.stage !== "Review") return true;
      // To begin with something, hand it in or finish it opens nothing. To take it up again does,
      // but for an agent that takes back what was handed in there.
      if (is.stage === "Done" || is.stage === "Review") return was?.stage === "Done";
      return was?.stage === "Done" || (was?.stage === "Review" && !view.delivered);
    }
    if (name !== "worker" && name !== "assignee") return true;
    const to = is[name];
    // Whoever had it by the owner's word doesn't have it now, so others could take it. An agent may
    // give back what it had itself.
    const had = view.mine?.assignee;
    const freed = !to && name === "assignee" && !!had && had.name !== by;
    if (freed || (to && (name === "assignee" || to.kind !== "Agent" || to.name !== by)))
      return true;
    view.cloud.delete(name);
    return false;
  }
  /** An item with the words that count here. */
  #shows(is: Item): Item {
    const { mine, cloud } = this.views.get(is.id) ?? newView();
    const theirs = texts.filter((name) => cloud.has(name) && !same(is[name], mine?.[name]));
    if (!theirs.length) return is;
    const next: Record<string, unknown> = { ...is };
    for (const name of theirs) {
      const had = mine?.[name];
      // The name of something new stays, so that nobody makes it twice.
      if (had !== undefined) next[name] = had;
      else if (name === "resources" || name === "candidate") delete next[name];
      else if (name === "retests") next[name] = [];
      else if (name !== "title") next[name] = hushed(is[name], name);
    }
    return next as Item;
  }
}
const begins = (was: Item | undefined, { assignment: is }: Item): boolean =>
  !!was?.assignment &&
  !!is?.started &&
  same(is, startAssignment(was.assignment, new Date(is.started)));
/** A requirement with the words that count here, or without them. */
function worded(is: Requirement, mine: Requirement | undefined): Requirement {
  if (mine) return { ...mine, revision: is.revision, state: is.state };
  const { statement, criteria, pending: _, ...rest } = is;
  return {
    ...rest,
    ...(statement === undefined ? {} : { statement: fromCloudWords.words }),
    criteria: criteria.map(({ n }) => ({ n, text: fromCloudWords.words })),
  };
}

/** Who or what something is by name. */
const naming = new Set([
  "name",
  "agent",
  "by",
  "doneBy",
  "coordinator",
  "session",
  "client",
  "grant",
]);
/** What takes only a few values that Hub knows, so that nothing can be said with it. */
const fixed = new Set([
  ...["act", "action", "actor", "audience", "chosen", "computer", "concerns", "handed", "kind"],
  ...["lane", "level", "met", "origin", "outcome", "priority", "side", "stage", "state", "status"],
  ...["suggestion", "type"],
]);
/** Why a request is gone, which has the name of a field for words. */
const gone = new Set(["superseded", "closed", "returned", "moved"]);
/** An ID, a hash, a key or a time. */
const form =
  /^(?:(?:key-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{64}|\d{4}-\d\d-\d\d(?:T[\d:.]+Z)?)$/i;
/**
 * The same without its words. Everything is taken for words that isn't known to be something else,
 * so that a field that is added later doesn't get by.
 */
function hushed<T>(value: T, name = ""): T {
  if (typeof value === "string") {
    const isNone =
      naming.has(name) ||
      fixed.has(name) ||
      form.test(value) ||
      (name === "why" && gone.has(value));
    return (isNone ? value : fromCloudWords.words) as T;
  }
  if (Array.isArray(value)) return value.map((one) => hushed(one, name)) as T;
  if (!value || typeof value !== "object") return value;
  // Of a note that was cut only the start is there.
  if (name === "note") return fromCloudWords.words as T;
  return Object.fromEntries(
    Object.entries(value).map(([key, one]) => [key, hushed(one, key)]),
  ) as T;
}

/** Whether there is anything to read in a field. */
const says = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== "";

/** A copy without the cloud's words, and the project it was made of. */
const madeOf = new WeakMap<Project, Project>();
const nobody = () => 0;
function read(p: Project, opened: (id: string) => number): Reading | undefined {
  if (!p.history.some(({ key }) => key)) return undefined;
  const reader = new Reader(opened);
  const history = p.history.map((entry) => reader.reads(entry));
  return { views: reader.views, needs: reader.needs, history };
}
/** Up to which entry the owner opened an item to the agents here. */
const openedIn = (p: Project) => (id: string) => p.cloudWork?.items?.[id] ?? 0;
/**
 * What the owner opened here once they open this one too: it and all that is in it, as it was at that
 * entry, which is the last one they had before them. What came later they haven't seen (B106).
 */
export function openedWith(
  p: Project,
  id: string,
  seen = p.revision,
): NonNullable<Project["cloudWork"]> {
  const until = Math.min(seen, p.revision);
  const { items } = workspace(p);
  const within = [...items.values()].filter((item) =>
    [...upFrom(item, items)].some((one) => one.id === id),
  );
  const had = Object.entries(p.cloudWork?.items ?? {}).filter(([one]) => items.has(one));
  const now = within.map((item) => {
    const before = p.cloudWork?.items?.[item.id] ?? 0;
    return [item.id, Math.max(before, until)] as const;
  });
  return { ...p.cloudWork, items: Object.fromEntries([...had, ...now]) };
}

/** Which entry in the cloud lifted a hold of the owner's, or 0. */
const freedIn = ({ hold }: Item, { cloud, mine }: Pick<View, "cloud" | "mine">) =>
  !hold && mine?.hold ? (cloud.get("hold") ?? 0) : 0;
/** The newest entry in the cloud that says what to do of one item, whatever is around it. */
function saysOf(item: Item, { cloud, does, mine, told }: View, whole = true): number {
  const words = [...cloud].flatMap(([name, at]) =>
    working.has(name) || does.has(name) ? [] : [at],
  );
  const at = (name: string, counts: boolean) => (counts ? (cloud.get(name) ?? 0) : 0);
  const { assignee, worker, reviewer, wait } = item;
  const freed = freedIn(item, { cloud, mine });
  const waits = mine?.wait?.kind === "wake" && !mine.wait.over;
  if (!whole) return Math.max(0, ...words, freed);
  return Math.max(
    ...[0, told, freed, at("stage", true), at("worker", !!worker), at("reviewer", !!reviewer)],
    at("assignee", !!assignee || !!mine?.assignee),
    at("wait", waits && (!wait || (wait.kind === "wake" && !!wait.over))),
    ...words,
  );
}
/** What was handed out in the cloud. */
type Handed = {
  /** The items that count as that, each with the newest entry that made it so. */
  all: Map<string, number>;
  /** The same for what is said in an item and around it, but for what is above it. */
  itself: Map<string, number>;
  /** What is said of an item to all that is in it. */
  within: Map<string, number>;
  /** Which words of an item were written there last, whether or not they hand anything out. */
  words: Map<string, readonly (keyof Item)[]>;
};
/**
 * The items that count as handed out in the cloud. What is above an item belongs to it, and so do
 * its steps, the requirements it serves and what it waits for. In review it's what was handed in
 * there as well, since to check that is to run it, and not what it had waited for.
 */
function handedIn(
  p: Project,
  reading: Reading | undefined,
  opened: (id: string) => number,
): Handed {
  const out: Handed = { all: new Map(), itself: new Map(), within: new Map(), words: new Map() };
  if (!reading) return out;
  const { views, needs } = reading;
  const { items } = workspace(p);
  const none = newView();
  const viewOf = (id: string) => views.get(id) ?? none;
  const isWhole = ({ kind }: Item) => kind !== "Epic" && kind !== "Milestone";
  const below = new Map<string, number>();
  // What is only suggested, or was put away, is nothing that anybody does.
  const isTaken = ({ suggestion }: Item) => suggestion === undefined || suggestion === "accepted";
  for (const item of items.values()) {
    const view = viewOf(item.id);
    const said = saysOf(item, view, false);
    if (said) out.within.set(item.id, said);
    const words = texts.filter((name) => view.cloud.has(name) && says(item[name]));
    if (words.length) out.words.set(item.id, words);
    const { finished, delivered } = view;
    const review = item.stage === "Review" ? delivered : 0;
    const since = item.stage === "Done" ? finished : Math.max(saysOf(item, view), review);
    // An epic isn't done as one piece, so what is new in it says nothing of the rest.
    if (since)
      for (const one of upFrom(item, items)) {
        if (one !== item && isWhole(one))
          below.set(one.id, Math.max(since, below.get(one.id) ?? 0));
        if (!isTaken(one)) break;
      }
  }
  /** What something that this one waits for was made to say there. */
  const waited = (item: Item, id: string) => {
    const all = landing(id, items);
    const at = all.at(-1) ?? id;
    const [one, view] = [items.get(at), viewOf(at)];
    const merged = all.slice(0, -1).map((from) => viewOf(from).cloud.get("into") ?? 0);
    const tested = item.retests.some(({ dependency }) => dependency === id);
    if (one?.stage === "Done") return Math.max(...merged, view.finished);
    // A hold on it kept back whoever tests it, too.
    if (one?.stage === "Review" && tested)
      return Math.max(...merged, view.delivered, freedIn(one, view));
    return Math.max(0, ...merged);
  };
  for (const item of items.values()) {
    if (item.stage === "Done") continue;
    const view = viewOf(item.id);
    const review = item.stage === "Review";
    const milestone = item.milestone ? (out.within.get(item.milestone) ?? 0) : 0;
    const itself = Math.max(
      ...[saysOf(item, view, !review), milestone],
      ...(item.cites ?? []).map((id) => needs.get(id)?.cloud ?? 0),
      ...(review
        ? [view.delivered, view.cloud.get("reviewer") ?? 0]
        : [below.get(item.id) ?? 0, ...item.dependencies.map((id) => waited(item, id))]),
    );
    const over = [...upFrom(item, items)].slice(1).map(({ id }) => out.within.get(id) ?? 0);
    const since = Math.max(itself, ...over);
    if (itself) out.itself.set(item.id, itself);
    if (since > opened(item.id)) out.all.set(item.id, since);
  }
  return out;
}
/** What was handed out in the cloud, whether or not the owner opened it here. */
const handed = perObject((p: Project) => handedIn(p, read(p, nobody), nobody));
/** What of it is closed to the agents here, and the history as they may read it. */
const closed = perObject((p: Project) => {
  const reading = p.cloudWork?.all ? undefined : read(p, openedIn(p));
  return { shut: handedIn(p, reading, openedIn(p)), reading };
});
const whole = (p: Project) => madeOf.get(p) ?? p;

/** Since which entry this counts as handed out in the cloud, or undefined. */
export const handedAt = (p: Project, { id }: Item) => handed(whole(p)).all.get(id);
/** The same for as long as the owner hasn't opened it to the agents on this computer. */
export const shutAt = (p: Project, { id }: Item) => closed(whole(p)).shut.all.get(id);
/**
 * Which words of an item were written in the cloud, by the names of its fields, for whoever hands out
 * work and so reads them all. A hold counts where the one that it's under has it from there.
 */
export function wordsAt(p: Project, item: Item, items: Items): readonly (keyof Item)[] {
  const { words } = handed(whole(p));
  const own = words.get(item.id) ?? [];
  if (item.hold || !words.size) return own;
  const over = [...upFrom(item, items)].find((one) => one.hold);
  return over && words.get(over.id)?.includes("hold") ? [...own, "hold"] : own;
}
/** Whether an entry was written in the cloud, for whoever reads its words. */
export const isFromCloud = ({ history }: Pick<Project, "history">, revision: number): boolean =>
  !!history[revision - 1]?.key;
const isHere = (client: string | undefined): client is string =>
  client !== undefined && !withKey(client);
/**
 * Whether somebody finishes this although it's closed here: they have it, or they have what it's in
 * and nothing was said in the cloud of this part of it. A step that was added there is a new one.
 */
function goesOn(p: Project, client: string, item: Item, items: Items, now: number): boolean {
  const { itself, within } = closed(whole(p)).shut;
  const opened = openedIn(whole(p))(item.id);
  for (const one of upFrom(item, items)) {
    if (one.lease?.client === client && Date.parse(one.lease.until) > now) return true;
    const said = (one.id === item.id ? itself : within).get(one.id) ?? 0;
    if (said > opened) return false;
  }
  return false;
}
/**
 * Whether whoever asks is on a computer and this isn't open to them. One that holds a part of it
 * finishes that part.
 */
export const shutTo = (
  p: Project,
  client: string | undefined,
  item: Item,
  items: Items,
  now: number,
): boolean =>
  isHere(client) && shutAt(p, item) !== undefined && !goesOn(p, client, item, items, now);
/** Whether an agent here has this, and somebody in the cloud changed since what it is to do. */
export const changedUnder = (
  p: Project,
  client: string,
  item: Item,
  items: Items,
  now: number,
): boolean =>
  isHere(client) && shutAt(p, item) !== undefined && goesOn(p, client, item, items, now);

/**
 * A project as an agent here reads it that doesn't hand out work: with the words that count here in
 * place of those that were written in the cloud and that the owner hasn't opened. What the work is
 * doing is as it is. Whoever writes gives the store the project's own revision, never this one.
 */
export const asHere: (p: Project) => Project = perObject((p: Project) => {
  const { reading } = closed(whole(p));
  if (!reading || madeOf.has(p)) return p;
  const here = checked(otherReading({ ...p, history: reading.history }));
  madeOf.set(here, p);
  return here;
});
/** Why something is on hold, for whoever reads a project like that. */
export const heldHere = (p: Project | undefined, hold: string): string =>
  !p || !madeOf.has(p) || [...workspace(p).items.values()].some((item) => item.hold === hold)
    ? hold
    : fromCloudWords.words;
/** The same for an entry of a topic. */
export const saidHere = (entry: DiscussionEntry): DiscussionEntry =>
  entry.by.kind === "Agent" && withKey(entry.by.grant) ? { ...hushed(entry), by: entry.by } : entry;
