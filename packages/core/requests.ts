import type { Project } from "../contracts";
import type { Concern, Raise, RequestKind, Resolution } from "../contracts/requests";
import { agentNamed, drawsNothing, helperLimit, requestLimits } from "../contracts/requests";
import { commentMost, type Item, type ReviewLevel } from "../contracts/work";
import { clip, holderSession, isNamed, withKey } from "./index";
import { itemKeys } from "./keys";
import { uncut } from "./notes";
import { lastPieceOf, requirementKey } from "./requirements";
import {
  grantOf,
  keyed,
  keyOver,
  type Party,
  partsOf,
  roundOf,
  saysWork,
  stepsDone,
  wholeOf,
} from "./rounds";
import { agentMade, agentTasks, ownerOf, perProject, setAside, taskAmong } from "./tiers";

/**
 * Typed requests (ADR 0044, B60), derived from the work history: a `raise` on
 * an item event opens a request and a `resolve` on a later one settles it.
 * Nothing is stored apart from the history. Pure, and free of work.ts, which
 * applies these rules inside its writes.
 */

/** Who wrote a history entry (B47, B55). */
export type Author = {
  actor: "Owner" | "Migration" | "Agent";
  agent?: string;
  session?: string;
  /** An agent in the cloud, which writes with a key (B106). */
  key?: string;
};
/** A settled request: the resolution, the entry that settled it, and the owner's note. */
export type Settled = Resolution & {
  revision: number;
  at: string;
  by: Author;
  note?: string;
  /** Closed by the entry's agent, not checked by the owner (decision 2). */
  unchecked?: true;
  /** The helper that did the work, on the word of the agent that closed it (B63). */
  doneBy?: string;
};
export type Request = {
  id: string;
  kind: RequestKind;
  /** The item it is on. */
  on: string;
  /** Who a Review waits on: the agent it names or any that coordinates. Null for the owner. */
  for: Raise["for"];
  raise: Raise;
  /** The entry that raised it: its type, such as `review`, revision, time and author. */
  via: string;
  revision: number;
  at: string;
  by: Author;
  /** The raising entry's note: what a review delivered, or why a Review was asked. */
  note?: string;
  /** For a spot check, the helper the agent that closed the work says did it (B63). */
  doneBy?: string;
  /** The Review whose approval opened this check. */
  from?: string;
  resolution?: Settled;
};

const author = (e: Author): Author => ({
  actor: e.actor,
  ...(e.agent ? { agent: e.agent } : {}),
  ...(e.session ? { session: e.session } : {}),
  ...(e.key ? { key: e.key } : {}),
});

/** Every request in a project by ID, in the order raised. Cached per project. */
export const requests = perProject((p): ReadonlyMap<string, Request> => {
  const out = new Map<string, Request>();
  for (const entry of p.history) {
    const w = entry.work;
    if (!w || !("item" in w)) continue;
    if (w.raise)
      out.set(w.raise.id, {
        id: w.raise.id,
        kind: w.raise.kind,
        on: w.item.id,
        for: w.raise.for,
        raise: w.raise,
        via: w.type,
        revision: entry.revision,
        at: entry.at,
        by: author(entry),
        ...(w.note ? { note: uncut(w.note) } : {}),
        ...(w.doneBy ? { doneBy: w.doneBy } : {}),
      });
    for (const r of w.resolve ?? []) {
      const request = out.get(r.id);
      if (!request) continue;
      request.resolution = {
        ...r,
        revision: entry.revision,
        at: entry.at,
        by: author(entry),
        ...(w.note && r.outcome !== "ended" ? { note: uncut(w.note) } : {}),
        ...(w.unchecked ? { unchecked: true as const } : {}),
        ...(w.doneBy ? { doneBy: w.doneBy } : {}),
      };
      const next = r.next ? out.get(r.next) : undefined;
      if (next) next.from = r.id;
    }
  }
  return out;
});

/** Those of each item, and its entries, so that nothing about one item reads all of the history. */
const byItem = perProject((p) => {
  const all = new Map<string, { asked: Request[]; entries: ItemEntry[] }>();
  const of = (id: string) => {
    const one = all.get(id) ?? { asked: [], entries: [] };
    all.set(id, one);
    return one;
  };
  for (const r of requests(p).values()) of(r.on).asked.push(r);
  // The entry itself and no copy: this runs over all of the history after every write (B190).
  for (const entry of p.history)
    if (entry.work && "item" in entry.work) of(entry.work.item.id).entries.push(entry as ItemEntry);
  return all;
});
type Entry = Project["history"][number];
type ItemEntry = Entry & { work: Extract<Entry["work"], { item: unknown }> };
const requestsOn = (p: Project, id: string) => byItem(p).get(id)?.asked ?? [];
const entriesOf = (p: Project, id: string) => byItem(p).get(id)?.entries ?? [];

/**
 * The open requests on an item, oldest first. A spot check is none of them: they
 * say that work waits, and it is on work that is Done and waits on nobody (B63).
 */
export function openOn(p: Project, item: Item | string) {
  const id = typeof item === "string" ? item : item.id;
  return requestsOn(p, id).filter((r) => !r.resolution && !isSpot(r));
}
/** A spot check: Hub picked an agent's close for the owner to look at, if they want to (B63). */
export const isSpot = (r: Pick<Request, "raise">) => r.raise.spot === true;
/** The spot check open on an item. Work has one at most, and only while it is Done. */
export function spotOn(p: Project, id: string) {
  return requestsOn(p, id).find((r) => !r.resolution && isSpot(r));
}
/** How long a spot check that nobody answers stays in the owner's list. */
export const spotDays = 14;
/** When it leaves that list. Worked out from when it was raised, so nothing is written for it. */
export const spotUntil = (r: Pick<Request, "at">) => Date.parse(r.at) + spotDays * 86_400_000;
/** A Verify or a Review: a check on work in Review, as against a question. */
export const isCheck = (r: Request) => r.kind !== "decide";
/** A Review that waits for any agent that coordinates, as against one that names its agent (B63). */
export const forCoordinator = (r: Pick<Request, "for">) => r.for?.kind === "Coordinator";
/** The agent a Review names, as a list that is empty for any other request. */
const named = (r: Request) => (r.for?.kind === "Agent" ? [r.for.name] : []);
/** The agents open Reviews name, for the item's own word on what is open. None waits for any coordinator. */
export const reviewersIn = (open: Request[]) => open.flatMap(named);
/** Whether an item waits for any coordinator and no named agent, by the check it carries. */
export const waitsForCoordinator = ({ stage, check }: Item) =>
  stage === "Review" && check?.kind === "review" && !check.for.length;
/** A request as rows name it: its ID, its kind and who it waits on, the owner, an agent or a coordinator. */
export function requestRef(r: Pick<Request, "id" | "kind" | "for">) {
  const who = r.for?.kind === "Agent" ? r.for.name : r.for ? "coordinator" : "owner";
  return { id: r.id, kind: r.kind, for: who };
}

export { drawsNothing };
/** An option as the owner reads it: its title, or its place when the title draws nothing (B60). */
export function optionTitle(options: readonly { title: string }[], i: number) {
  const title = options[i]?.title;
  return title !== undefined && drawsNothing(title) ? `Option ${i + 1}` : title;
}
/**
 * An agent's or an item's text inside Hub's own sentence: on one line, cut
 * short, and in quotation marks that nothing in it can close (B60).
 */
export function quoted(text: string, max = 120) {
  const line = text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\u201c\u201d]/g, '"');
  return `\u201c${line.length > max ? `${clip(line, max).trimEnd()}\u2026` : line}\u201d`;
}

export { grantOf };

/** The hold a blocking Decide puts on the work: its question (B70). */
export function heldWords(question: string) {
  return `Waiting for your decision: ${question}`;
}
/** The question that holds an item, or undefined when none does: the owner's own hold is not one (B60). */
export function heldQuestion(p: Project, item: Item) {
  if (!item.hold || !item.heldFor) return undefined;
  return requests(p).get(item.heldFor)?.raise.decide?.question ?? item.hold;
}

/**
 * Whether one more open request of this kind would pass a limit: the
 * project's, the agent's Decides, or the item's Decides or Reviews. Spot checks
 * the owner ignores take no room, or they would stop agents from asking (B63).
 */
export function crowded(p: Project, kind: "decide" | "review", agent: string, on: string) {
  const open = [...requests(p).values()].filter((r) => !r.resolution && !isSpot(r));
  const count = (f: (r: Request) => boolean) => open.filter(f).length;
  if (open.length >= requestLimits.open) return true;
  if (kind === "review")
    return count((r) => r.kind === "review" && r.on === on) >= requestLimits.reviewsPerItem;
  return (
    count((r) => r.kind === "decide" && r.by.agent === agent) >= requestLimits.decidesPerAgent ||
    count((r) => r.kind === "decide" && r.on === on) >= requestLimits.decidesPerItem
  );
}

/**
 * An agent, as the rules on who did some work see it: its name, its claim holder and how much the
 * owner checks where that work is, which nobody can leave out, because it decides what makes two
 * agents one: see `sessionsCount`. `closer` is the name of the one agent the owner chose for that
 * work, as `levelOf` gives it, or undefined where they chose none (B138): see `closesHere`.
 */
export type Who = {
  agent: string;
  client: string;
  level: ReviewLevel;
  closer: string | undefined;
  /**
   * Whether it waited for the owner when a session ended that it was in, and they haven't answered
   * since, as `keptSince` in waits.ts gives it (B138).
   */
  kept: boolean;
};
/** What of that makes two agents one. */
type Where = Pick<Who, "level" | "client">;
/**
 * Whether an agent may close what others finish at all, as far as the owner's choice goes (B138):
 * by its name, exactly, or where they chose nobody. What it may close is for `agentMayClose`.
 */
export const closesHere = ({ agent, closer }: Pick<Who, "agent" | "closer">) =>
  closer === undefined || closer === agent;
/**
 * Whether sessions tell agents apart on some work (B63). This is the only place that says
 * so. In Delegated each session of a grant is an agent of its own, so that sessions on one
 * connection can check each other. At the other levels, and for epics and milestones, it goes
 * by grant and by name (B60, ADR 0043). With a key for the cloud it always does: an agent there says
 * itself which session it is, so another ID would be all it takes to pass its own work (B105).
 */
export function sessionsCount({ kind }: Item, { level, client }: Pick<Who, "level" | "client">) {
  return level === "delegated" && (kind === "Issue" || kind === "Subtask") && !withKey(client);
}
/**
 * Whether an agent looks at what others finish before the owner does (B63, B155). In Delegated that
 * is any that didn't do it, or the one the owner chose. At Checkpoints it is only the one they
 * chose, which closes what is small and internal and passes the rest on to them. Where they chose
 * nobody there, only an agent that the work names comes before them.
 */
export const agentsFirst = ({ level, closer }: Pick<Who, "level" | "closer">) =>
  level === "delegated" || (level === "checkpoints" && closer !== undefined);
/** The same for some work: an agent checks issues and subtasks, and a whole epic goes its own way. */
export const looksFirst = (item: Item, who: Pick<Who, "level" | "closer">) =>
  agentsFirst(who) && (item.kind === "Issue" || item.kind === "Subtask");
/**
 * Whether everyone who worked on it in this round counts, and not only the last, whether one
 * session is one agent under any grant, and whether an agent's close needs a note (B63). At every
 * level since B155, or an agent could hand on what it built and close it. An epic or a milestone
 * goes its own way: see `readyWhole`.
 */
export const roundCounts = ({ kind }: Pick<Item, "kind">) => kind === "Issue" || kind === "Subtask";
/** The same for an agent, for which it counts with a key for the cloud whatever the work is (B105). */
const allCount = (item: Item, { client }: Pick<Who, "client">) =>
  roundCounts(item) || withKey(client);
/** How two agents are told apart: see `sameAgent`. */
type Apart = "session" | "any" | "grant";
/**
 * Where the owner chose who closes the work, an agent is itself in every session and under every
 * grant: a second session of the coordinator doesn't check what the first one did (B138). So is one
 * with a key for the cloud, whatever the work is (B105).
 */
const apart = (item: Item, where: Where & Pick<Who, "closer">): Apart =>
  where.closer !== undefined || withKey(where.client)
    ? "any"
    : sessionsCount(item, where)
      ? "session"
      : roundCounts(item)
        ? "any"
        : "grant";
/**
 * Whether two are the same agent, the second as it is known now: by grant or by name, and where
 * sessions count by their session alone. One session is one agent, whatever grant or name it comes
 * with, since the owner may give it another while it works. A write without a session, such as a
 * one-shot call or a lease from before sessions, may have been any session's, so it counts as all
 * of them. With `any` one of the three is enough: outside Delegated, in a project with such a part.
 * What was done with a key goes by the session as well, also for an epic: a session on a computer
 * can have a key beside its access there, and is one agent with both (B105).
 */
function sameAgent(a: Party, b: Party, how: Apart) {
  const byName = isNamed(a.agent, b);
  const byGrant = !!a.grant && a.grant === b.grant;
  const byGrants = how === "grant" && !withKey(a.grant ?? "");
  if (byGrants || !a.session || !b.session) return byName || byGrant;
  const bySession = a.session === b.session;
  return how === "session" ? bySession : byName || byGrant || bySession;
}
const party = ({ agent, client }: Pick<Who, "agent" | "client">): Party => ({
  agent,
  grant: grantOf(client),
  session: holderSession(client),
});

/**
 * Whether someone named in the history of an item is the agent that asks, for what it reported
 * and not only for what it did (B64). A `create` entry has no grant, so there it goes by name.
 * Who closes work has no part in triage, so it isn't asked for (B138).
 */
export const isAgent = (item: Item, one: Party, who: Omit<Who, "closer" | "kept">) =>
  sameAgent(one, party(who), apart(item, { ...who, closer: undefined }));

/**
 * Whether someone in the history of some work is the agent that asks, told apart there as whoever
 * did it is, for who named the agent that checks it (B155).
 */
export const isItself = (item: Item, one: Party, who: Who) =>
  sameAgent(one, party(who), apart(item, who));

/** Whether the owner chose the one agent that closes what others finish there (B138). */
const led = ({ closer }: Pick<Who, "closer">) => closer !== undefined;
/** Whether another agent than this one delivered a piece of an epic or a milestone. */
export function othersPart(p: Project, item: Item, who: Pick<Who, "agent" | "client">) {
  const pieces = wholeOf(p, item)?.done ?? [];
  return pieces.some(
    ({ item: { kind }, by }) =>
      (kind === "Issue" || kind === "Subtask") && !!by?.agent && !sameAgent(by, party(who), "any"),
  );
}
/**
 * What an agent did of some work where the owner chose who closes it, or undefined (B138). There
 * that agent files the work, gives it out and writes notes on it all day, and none of that is doing
 * it. It `sent` the work to review in this round, or did a `step` of it. Short of that it has only
 * `begun`, which counts until another agent has delivered the work, or for an epic a piece of it.
 * With `passed`, someone else delivers it right now. With a key for the cloud whatever it
 * reported of the work in this round counts as doing it: nobody there can say which of its sessions
 * did it, so no key ever closes what was done with it (B105). A comment is no report. To be given work is not to do it.
 */
function didHere(
  p: Project,
  item: Item,
  who: Pick<Who, "agent" | "client">,
  passed = false,
): { how: "sent" | "begun" } | { how: "step"; step: string } | undefined {
  const mine = (one: Party) => sameAgent(one, party(who), "any");
  const { sent, last, since, told } = roundOf(p, item.id);
  if (sent.some(mine)) return { how: "sent" };
  const done = stepsDone(p, item.id).find(({ by }) => mine(by));
  if (done) return { how: "step", step: done.step };
  const counts = (one: Party) => mine(one) && (withKey(who.client) || keyed(one));
  const noted = partsOf(p, item.id).find(({ by }) => counts(by));
  if (noted) return { how: "step", step: noted.step };
  if (told.some(counts)) return { how: "sent" };
  if (passed || othersPart(p, item, who)) return undefined;
  const begun = last ? since : workedBy(p, item, true);
  return begun.some(mine) ? { how: "begun" } : undefined;
}

/**
 * Who did an item's work: whoever sent it to review last, holds its claim or held it
 * last, and its worker. The worker never grades its own work. With `all` so does everyone else
 * who sent it to review, reported on it or handed it over in this round: someone else's
 * delivery on top doesn't make it another's work. An agent that moves it to Review by hand
 * delivers it just the same, whoever claimed it before. A round ends once the work is Done or
 * the owner moves it back to To do. An agent that does that ends nothing, or it could clear
 * its own name. While the work is To do nobody holds it, so nothing is said of it (B63).
 */
function workedBy(p: Project, item: Item, all: boolean): Party[] {
  let review: Party | undefined;
  let claim: Party | undefined;
  let round: Party[] = [];
  let was: Item | undefined;
  for (const entry of p.history) {
    const w = entry.work;
    if (!w || !("item" in w) || w.item.id !== item.id) continue;
    const { stage } = w.item;
    const before = was?.stage;
    const moved = before !== undefined && before !== "Review" && stage === "Review";
    const { agent } = entry;
    const says = w.type === "review" || saysWork(w);
    if (says || w.type === "claim") {
      const held = w.item.lease?.client;
      // From before B55 only the lease says which session it was.
      const session = entry.session ?? (held ? holderSession(held) : undefined);
      const grant = held ? grantOf(held) : keyOver(was);
      const by = { agent, session, grant };
      if (w.type === "review") review = { ...by, grant: w.raise?.grant ?? grant };
      else if (w.type === "claim") claim = by;
      if (all && says && agent) round.push(by);
    } else if (all && moved && agent) {
      // An edit doesn't say which grant made it.
      round.push({ agent, session: entry.session });
    }
    const undone = entry.actor !== "Agent" && stage === "To do" && before !== "To do";
    if (stage === "Done" || undone) round = [];
    was = w.item;
  }
  const { worker, lease } = item;
  const did = [review, claim].flatMap((one) => one ?? []);
  if (lease) did.push({ grant: grantOf(lease.client), session: holderSession(lease.client) });
  // Its name alone, as after a handoff: of a worker that is there already more is known.
  if (worker && !did.some(({ agent }) => agent === worker.name)) did.push({ agent: worker.name });
  return [...did, ...round];
}
/**
 * Whether anyone of this name did an item's work, for a Review that would name them. `who` is
 * the agent that writes, for how much the owner checks there.
 */
export const workedAs = (p: Project, item: Item, name: string, who: Pick<Who, "closer">) =>
  led(who)
    ? !!didHere(p, item, { agent: name, client: "" })
    : workedBy(p, item, roundCounts(item)).some(({ agent }) => agent === name);

/**
 * Whether an agent did an item's work, or part of it. With a key for the cloud a step that it
 * finished or reported on is such a part, since nothing else tells what it did (B105).
 */
export function didWork(p: Project, item: Item, who: Who) {
  if (led(who)) return !!didHere(p, item, who);
  const how = apart(item, who);
  const mine = (one: Party) => sameAgent(one, party(who), how);
  if (withKey(who.client)) {
    const steps = [...stepsDone(p, item.id), ...partsOf(p, item.id)].map(({ by }) => by);
    if ([...steps, ...roundOf(p, item.id).told].some(mine)) return true;
  }
  return workedBy(p, item, allCount(item, who)).some(mine);
}

/**
 * Whether the agent the owner chose did some work itself, or a part of it, as things are once
 * another agent sends it (B138). It goes by name alone, which is all that is known of that agent.
 * Work that an edit put in Review isn't sent any more, so there a claim before that counts too.
 */
export const ledItself = (p: Project, item: Item, closer: string) =>
  !!didHere(p, item, { agent: closer, client: "" }, !roundOf(p, item.id).byHand);

/** Whether a Review was asked for by this session, under another grant where that is one agent. */
function askedItself(r: Request, item: Item, who: Who) {
  const { session } = r.by;
  return allCount(item, who) && !!session && session === holderSession(who.client);
}
/**
 * Whether an agent may settle a Review: the agent it names, or any when it waits for a
 * coordinator, and never the one that raised it or did the work. The one the owner chose to
 * close the work may settle any of them there, whomever it names, and nobody else one that waits
 * for a coordinator (B138). In the place of one that isn't there others may too: see `standsIn`.
 */
export function mayReview(p: Project, r: Request, item: Item, who: Who) {
  if (r.kind !== "review") return false;
  if (who.closer === who.agent) return !ownWork(p, item, who);
  if (forCoordinator(r) && !closesHere(who)) return false;
  if (forCoordinator(r)) return !ownWork(p, item, who);
  if (!named(r).includes(who.agent)) return false;
  if (r.raise.grant === grantOf(who.client)) return false;
  if (isNamed(r.by.agent, party(who))) return false;
  if (askedItself(r, item, who)) return false;
  return !didWork(p, item, who);
}
/**
 * Whether an open Review names an agent that can't settle it, since the work or the Review is
 * its own: the name may belong to another grant of the session that did it. Only where a
 * session is one agent under every grant (B63).
 */
export const namesItsOwn = (p: Project, r: Request, item: Item, who: Who) =>
  (led(who) || allCount(item, who)) &&
  r.kind === "review" &&
  !r.resolution &&
  named(r).includes(who.agent) &&
  !mayReview(p, r, item, who);
/** What that agent is told, with the ways out there are. */
export const itsOwnWords =
  "This names you to review it, but it is your own work or your own request. Take your name off with edit, claim it and send it with review again, or leave it to the owner to close.";

/** The writes that count as working on an item, as against filing or moving it by hand. */
const working = new Set(["claim", "progress", "review"]);
/**
 * Whether an agent filed an item, or started it by hand with an edit from To do
 * to Doing or Review, while nobody else has worked on it since. An agent's
 * create entry names it, and so does an item that names an agent as creator.
 */
function aloneOn(p: Project, item: Item, who: Who) {
  const how = apart(item, who);
  // Everyone is held against this agent and not against each other: of a write without a
  // session it can only be said whether this agent may have made it.
  const mine = (by: Party) => sameAgent(by, party(who), how);
  let alone: "filed" | "started" | undefined;
  let stage: Item["stage"] | undefined;
  for (const { work: w, agent, session } of entriesOf(p, item.id)) {
    const before = stage;
    stage = w.item.stage;
    const by: Party = { agent, session };
    const { creator } = w.item;
    if (w.type === "create") {
      const names = creator?.kind === "Agent" && creator.name !== agent;
      if (mine(by) || (names && mine({ agent: creator.name }))) alone = "filed";
    } else if (w.type === "edit" && before === "To do") {
      if ((stage === "Doing" || stage === "Review") && mine(by)) alone ??= "started";
    } else if (working.has(w.type) && !mine(by)) alone = undefined;
  }
  return alone;
}

/**
 * Whether work is an agent's own, so that it can't close it: it did the work, or it filed
 * or started it and nobody else has worked on it since.
 */
export function ownWork(p: Project, item: Item, who: Who) {
  return didWork(p, item, who) || filedAlone(p, item, who) !== undefined;
}
/** The same as `aloneOn`, but for work someone has delivered where the owner chose who closes it. */
export const filedAlone = (p: Project, item: Item, who: Who) =>
  led(who) && (roundOf(p, item.id).last || othersPart(p, item, who))
    ? undefined
    : aloneOn(p, item, who);
/** Whether an agent sent some work itself, or did a step of it, and not only filed it or gave it out. */
export const deliveredHere = (p: Project, item: Item, who: Who) => !!didHere(p, item, who, true);

/** Whether an item has only ever been To do: nobody claimed it, or started it by hand. */
function untouched(p: Project, id: string) {
  return entriesOf(p, id).every(({ work: w }) => w.item.stage === "To do");
}

/**
 * The review that delivered what is in Review now: the latest request a
 * `review` raised on the item since it last moved into Review. None when it
 * was moved there by hand and nobody has reviewed it since, so an approval
 * never hands the owner an earlier round's build or worker (B60). With `until`,
 * all of this as it was at that revision.
 */
export function deliveredNow(p: Project, id: string, until = Number.POSITIVE_INFINITY) {
  let since: number | undefined;
  let stage: Item["stage"] | undefined;
  for (const { revision, work: w } of entriesOf(p, id)) {
    if (revision > until) break;
    if (w.item.stage === "Review" && stage !== "Review") since = revision;
    stage = w.item.stage;
  }
  if (since === undefined || stage !== "Review") return undefined;
  const from = since;
  return requestsOn(p, id)
    .filter((r) => r.via === "review" && r.revision >= from && r.revision <= until)
    .at(-1);
}

/**
 * Whether an agent sent what is in Review itself, for its own work or a helper's. Not when it
 * worked on it earlier and someone else sent it since (B63).
 */
export function sentIt(p: Project, item: Item, who: Who) {
  const delivered = deliveredNow(p, item.id);
  if (!delivered) return false;
  const by = { ...delivered.by, grant: delivered.raise.grant };
  return sameAgent(by, party(who), apart(item, who));
}

/**
 * Whether an agent sent this in this round with a key for the cloud, in the session that asks now
 * with its access on the computer (B105).
 */
export function sentWithKey(p: Project, item: Item, who: Who) {
  const { sent, since } = roundOf(p, item.id);
  return [...sent, ...since].some(
    (by) => withKey(by.grant ?? "") && sameAgent(by, party(who), apart(item, who)),
  );
}
/**
 * Whether an agent can say that a helper did what its session sent: where sessions tell agents
 * apart (B63), and never of what came with a key. With one all of an agent's helpers are itself.
 */
export const helperCounts = (p: Project, item: Item, who: Who) =>
  sessionsCount(item, who) && !sentWithKey(p, item, who);

/**
 * The owner's checks on some work that they haven't answered, in the order asked: the one that
 * is open, and those that ended without them, as when someone claims the work or sends it
 * again. Only since they last answered a check on it, or moved it themselves. What is with the
 * owner stays with them until then (B63).
 */
export function unanswered(p: Project, id: string): Request[] {
  const since = answeredAt(p, id);
  return checksBy(p, id).filter((r) => r.revision > since && !isSpot(r));
}
const checksBy = (p: Project, id: string) => requestsOn(p, id).filter((r) => r.kind === "verify");
/** The entry with which the owner last answered a check on some work, or moved it themselves. */
export function answeredAt(p: Project, id: string) {
  let since = 0;
  let stage: Item["stage"] | undefined;
  for (const { actor, revision, work: w } of entriesOf(p, id)) {
    if (actor !== "Agent" && stage !== undefined && w.item.stage !== stage) since = revision;
    stage = w.item.stage;
  }
  for (const { resolution: s } of checksBy(p, id))
    if (s?.by.actor === "Owner") since = Math.max(since, s.revision);
  return since;
}
/** An item as it was after some entry, or undefined when it wasn't there yet. */
export const itemAt = (p: Project, id: string, revision: number): Item | undefined =>
  entriesOf(p, id)
    .filter((entry) => entry.revision <= revision)
    .at(-1)?.work.item;
/** The Review whose answer opened a check, if that is how it came. */
export const openedBy = (p: Project, r: Request) =>
  r.via === "answer"
    ? requestsOn(p, r.on).find(
        (one) => one.kind === "review" && one.resolution?.revision === r.revision,
      )
    : undefined;
/** Why no agent closes what one of them left to the owner, or what they took over. */
const handedWhy = ({ by: { agent } }: Request) =>
  agent
    ? `${agent} left this to the owner, and they haven't answered yet, so no agent closes it.`
    : "The owner has taken this over to review, so no agent closes it.";
/**
 * Whether an agent left some work to the owner, rather than passing it on where they chose who
 * closes it: from there that one may still close it (B138).
 */
const handedOver = (r: Request, closer: string | undefined) =>
  r.raise.handed === "left" ||
  (r.via === "answer" && (closer === undefined || r.raise.handed === undefined));
/**
 * Why a problem that an agent reported with an earlier review still leaves the work to the owner.
 * In Delegated, where they chose who closes it, not once someone else than that agent has sent the
 * work back: what comes after that is checked like any other, and the close says what was reported
 * (B138). At Checkpoints it stays with the owner until they answer, whoever sent it back (B155).
 */
function reportedWhy(
  p: Project,
  open: Request[],
  { level, closer }: Pick<Who, "level" | "closer">,
) {
  for (const r of [...open].reverse()) {
    // One that was passed on came with the review that delivered the work before that.
    const from = r.raise.handed === "passed" ? deliveredNow(p, r.on, r.revision) : r;
    const entry = entriesOf(p, r.on).find((e) => e.revision === from?.revision);
    const work = entry?.work;
    if (!entry || work?.type !== "review" || !work.concerns?.length) continue;
    const by = author(entry);
    const s = r.resolution;
    const back = s?.why === "returned" && !sameAgent(s.by, by, "any");
    if (back && closer !== undefined && level === "delegated") continue;
    return `${by.agent ?? "An agent"} reported ${concernText(work.concerns)} here, and the owner hasn't answered yet, so no agent closes it.`;
  }
  return undefined;
}
/** Whether a problem that was reported on some work still waits for the owner's answer (B155). */
export const problemOpen = (p: Project, item: Item, where: Pick<Who, "level" | "closer">) =>
  reportedWhy(p, unanswered(p, item.id), where) !== undefined;
/**
 * Whether what an agent sends now is still the owner's, for what became of it before: someone left
 * it to them, it waited for them when a session ended (`kept`), or a problem was reported that
 * nobody has sent back to be fixed (B138). `closer` is the agent the owner chose there.
 */
export function stillTheirs(
  p: Project,
  item: Item,
  { level, closer, kept }: Pick<Who, "level" | "kept"> & { closer: string },
) {
  const open = unanswered(p, item.id);
  const reported = () => !!reportedWhy(p, open, { level, closer });
  return kept || open.some((r) => handedOver(r, closer)) || reported();
}
/**
 * Why no agent closes some work because it is with the owner, or undefined (B63).
 * An agent handed it to them, or reported a concern on it, and they haven't answered, whatever
 * was sent since. Or it names a person to check it. Work that waits for them only because no
 * coordinator was connected, or from before Delegated, an agent may still be first with. A
 * concern in the latest review isn't here, since `ownersToClose` has it at every level.
 */
function leftToOwner(p: Project, item: Item, where: Pick<Who, "level" | "closer">) {
  if (item.reviewer?.kind === "Human")
    return `This names ${item.reviewer.name} to review it, so no agent closes it.`;
  const open = unanswered(p, item.id);
  const handed = [...open].reverse().find((r) => handedOver(r, where.closer));
  if (handed) return handedWhy(handed);
  return reportedOn(p, item.id).review.length ? undefined : reportedWhy(p, open, where);
}
/**
 * The same, or that it waited for them when a session ended (B138). It holds at every level since
 * B155: what is with them stays theirs until they answer, also once a work session has ended or they
 * check more or less than they did.
 */
export const withTheOwner = (
  p: Project,
  item: Item,
  where: Pick<Who, "level" | "closer" | "kept">,
) => leftToOwner(p, item, where) ?? (where.kept ? keptWhy : undefined);
const keptWhy =
  "This waited for the owner when the work session ended, and they haven't answered yet, so no agent closes it.";
/**
 * Whether the owner still has to answer on some work, so that no agent puts it away where they
 * wouldn't see it again (B63). A person named to check it counts once it was sent to them.
 */
export function answerOwed(p: Project, item: Item, kept: boolean) {
  if (kept) return true;
  if (item.reviewer?.kind === "Human") return unanswered(p, item.id).length > 0;
  // Asked for whatever was sent since, so what another agent sent back counts as well.
  return !!leftToOwner(p, item, { level: "checkpoints", closer: undefined });
}

/** The concerns the latest review of an item reported, and those of agent tasks under it. */
type Reported = { review: Concern[]; tasks: { id: string; concerns: Concern[] }[] };
/** The concerns each item's latest review reported, where it reported any. */
function latestConcerns(p: Project) {
  const latest = new Map<string, Concern[]>();
  for (const { work: w } of p.history)
    if (w?.type === "review") latest.set(w.item.id, w.concerns ?? []);
  return new Map([...latest].filter(([, concerns]) => concerns.length));
}
/**
 * What the latest reviews reported, by item. An agent's task closes on its own
 * review and nobody else looks at it, so its concerns count for the owner's
 * work it sits under (B60).
 */
const reported = perProject((p): ReadonlyMap<string, Reported> => {
  const items = new Map<string, Item>();
  for (const { work: w } of p.history) if (w && "item" in w) items.set(w.item.id, w.item);
  const out = new Map<string, Reported>();
  const of = (id: string) => {
    const one = out.get(id) ?? { review: [], tasks: [] };
    out.set(id, one);
    return one;
  };
  const agent = agentTasks(p);
  for (const [id, concerns] of latestConcerns(p)) {
    const item = items.get(id);
    if (!item) continue;
    of(id).review = concerns;
    const on = agent.has(id) ? ownerOf(item, items, agent) : item;
    if (on.id !== id) of(on.id).tasks.push({ id, concerns });
  }
  return out;
});
export function reportedOn(p: Project, id: string): Reported {
  return reported(p).get(id) ?? { review: [], tasks: [] };
}
/** Every concern on an item: its latest review's, and those of the agent tasks under it. */
export function concernsOf(p: Project, id: string): Concern[] {
  const { review, tasks } = reportedOn(p, id);
  return [...new Set([...review, ...tasks.flatMap((t) => t.concerns)])];
}
/**
 * Why an agent's write may not stand, when a problem an agent reported would no longer reach
 * the owner, or undefined (B63). A step's concern counts for the owner's work above it, while
 * that is open and not put away. Work's own counts until the owner has answered the check it
 * came with. It looks at the result, so putting away the work or the step is refused, and so is
 * moving the step under work the owner is done with. A new review of either says what holds
 * then. `wrote` is what the write reviewed, if it is one.
 */
export function concernLost(
  p: Project,
  { before, after }: Record<"before" | "after", ReadonlyMap<string, Item>>,
  wrote: string | undefined,
) {
  const latest = latestConcerns(p);
  if (!latest.size) return undefined;
  const made = agentMade(p);
  /** The owner's work each concern counts for, unless they are done with it. */
  const carriers = (items: ReadonlyMap<string, Item>) => {
    const steps = [...items.values()].filter((i) => taskAmong(i, items, made));
    const tasks = new Set(steps.map((i) => i.id));
    return (id: string) => {
      const item = items.get(id);
      const on = item && ownerOf(item, items, tasks);
      return on && on.stage !== "Done" && !setAside(on) ? on : undefined;
    };
  };
  const [was, is] = [carriers(before), carriers(after)];
  /** Whether the owner has answered a check since the last review of some work. */
  const answered = (id: string) => {
    const asked = requestsOn(p, id).filter(isCheck);
    const from =
      asked.filter((r) => r.via === "review").at(-1)?.revision ?? Number.POSITIVE_INFINITY;
    return asked.some((r) => r.revision >= from && r.resolution?.by.actor === "Owner");
  };
  for (const [id, concerns] of latest) {
    if (id === wrote) continue;
    const on = was(id);
    if (!on || is(id) || (on.id === id && answered(id))) continue;
    return { on, step: on.id === id ? undefined : id, concerns };
  }
  return undefined;
}
export const concernWords: Record<Concern, string> = {
  "failed-tests": "failed tests",
  "skipped-tests": "skipped tests",
  security: "a security-sensitive change",
  overrun: "a large overrun",
  requirement: "a requirement change",
};
/** Names or reasons as a sentence says them: "A, B and C". */
export function listed(words: string[]) {
  return words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
/**
 * Whether only the owner may close an item at every level, as things stand: they marked
 * it, it may be the last piece of a user requirement, or a concern was reported on it.
 * A concern of its own review counts while that review is what waits. Once the work is
 * back out of Review the next one replaces it, and only those of the tasks under it stay.
 */
export function ownersToClose(p: Project, item: Item) {
  const { review, tasks } = reportedOn(p, item.id);
  const concerned = tasks.length > 0 || (item.stage === "Review" && review.length > 0);
  return !!item.ownerCheck || lastPieceOf(p, item.id).length > 0 || concerned;
}
/** The agent work names to review it, unless the name is one no agent can have. */
export function reviewerOf({ reviewer }: Item) {
  if (reviewer?.kind !== "Agent") return undefined;
  const name = agentNamed.safeParse(reviewer.name);
  return name.success ? name.data : undefined;
}
/**
 * Whether the agent some work names to review it had a hand in it itself in this round, so that
 * no Review could be settled by it. Asked only of what goes by everyone in the round (B63).
 */
export const reviewsItself = (p: Project, item: Item, name: string, who: Pick<Who, "closer">) =>
  led(who) ? ledItself(p, item, name) : roundCounts(item) && workedAs(p, item, name, who);
/** The other agents whose open Reviews keep an agent from closing work: its own it settles by that. */
export function reviewsBefore(p: Project, item: Item, who: Who) {
  const others = openOn(p, item).filter((r) => r.kind === "review" && !mayReview(p, r, item, who));
  return [...new Set(reviewersIn(others))];
}
/** Every review that reported a problem, by the owner's work it counts for, in the order written. */
const problems = perProject((p) => {
  const steps = agentTasks(p);
  const items = new Map<string, Item>();
  const reviews = [];
  for (const { work: w, revision, agent } of p.history) {
    if (!w || !("item" in w)) continue;
    items.set(w.item.id, w.item);
    if (w.type === "review" && w.concerns?.length)
      reviews.push({ id: w.item.id, revision, by: agent ?? "An agent", concerns: w.concerns });
  }
  const out = new Map<string, typeof reviews>();
  for (const one of reviews) {
    const item = items.get(one.id) as Item;
    const on = steps.has(one.id) ? ownerOf(item, items, steps).id : one.id;
    out.set(on, [...(out.get(on) ?? []), one]);
  }
  return out;
});
/**
 * The problems agents reported on some work, or on a step of it, before the review that stands now,
 * and that the owner hasn't answered (B138). Where they chose who closes it, that agent checks what
 * was fixed since, and its close says what the problem was.
 */
export function problemsBefore(p: Project, item: Item) {
  const since = Math.max(answeredAt(p, item.id), roundOf(p, item.id).from);
  const now = new Set(concernsOf(p, item.id));
  const found = new Map<string, Concern[]>();
  for (const { by, revision, concerns } of problems(p).get(item.id) ?? []) {
    if (revision <= since) continue;
    const all = [...(found.get(by) ?? []), ...concerns.filter((one) => !now.has(one))];
    if (all.length) found.set(by, all);
  }
  return [...found].map(([by, all]) => `${by} reported ${concernText(all)}`);
}
/**
 * The note of a close with that in it, after what the agent that closed it wrote, and in words that
 * can't be taken for that agent's. A note too long for both gives way, since nobody else says this.
 */
export function withProblems(note: string | undefined, problems: string[]) {
  const hub = clip(
    `Hub adds: ${listed(problems)} here before this. The last review reports no problem.`,
    problemsLimit,
  );
  return note ? `${clip(note, commentMost - problemsLimit - 2).trimEnd()}\n\n${hub}` : hub;
}
const problemsLimit = 1000;
/** Concerns in words: "failed tests and a security-sensitive change". */
export function concernText(concerns: Concern[]) {
  return listed([...new Set(concerns)].map((c) => concernWords[c]));
}
/** Why reported concerns leave the check to the owner, naming where they came from. */
function concernsWhy({ review, tasks }: Reported, lead: boolean) {
  const said = (concerns: Concern[]) => `reported ${concernText(concerns)}`;
  const under = tasks.length > 1 ? "tasks under it" : "a task under it";
  const parts = [
    ...(review.length ? [`this review ${said(review)}`] : []),
    ...(tasks.length ? [`${under} ${said(tasks.flatMap((t) => t.concerns))}`] : []),
  ].join(", and ");
  const back = lead ? " If it has to be fixed first, return it with what to correct." : "";
  return `${parts.charAt(0).toUpperCase()}${parts.slice(1)}, so the owner reviews it.${back}`;
}

/** What an agent does with work someone else closes, once it is in review: nothing more, or a return. */
const goOn = "It's in review already, so go on with something else. If it isn't right, return it.";
/** The same for the agent that was asked to look at it first. */
const passOn =
  "If it's right, settle your review with answer and approved, which passes it on. If it isn't, return it.";
/** Why another agent than the one the owner chose doesn't close some work or settle its check (B138). */
export const closerWords = {
  /** `asked` says that a Review of this work names the agent. */
  close: (closer: string, item: Item, { free, asked }: { free: boolean; asked: boolean }) =>
    `Only ${closer} or the owner closes work here. ${
      item.stage === "Review"
        ? asked
          ? passOn
          : goOn
        : `${free ? "Send" : "It's on hold. Once the hold is lifted, send"} it to review, then go on with something else.`
    }`,
  ask: (closer: string) =>
    `Only ${closer} or the owner says who reviews work here. If this isn't right, return it.`,
  settle: (closer: string) =>
    `This waits for ${closer}, so only ${closer} or the owner settles it. Go on with something else, or return it if it isn't right.`,
};
/**
 * How work only the owner closes gets to them, for the agent that may not close it (B62,
 * B63). `free` says that it can be claimed, or that this agent holds it: work on hold can't.
 */
function toOwner({ check, cites }: Item, free: boolean, who: Who) {
  if (check?.kind === "verify") return "It is already in review for them.";
  if (check && !closesHere(who)) return check.for.includes(who.agent) ? passOn : goOn;
  if (check && (!check.for.length || who.closer === who.agent))
    return "If it's right, hand it to them with answer and approved. If it isn't, return it.";
  if (check)
    return "If it's right, settle your review with answer and approved, which hands it to them.";
  const criteria = cites?.length
    ? ", and say in criteria whether each criterion is met and how you know."
    : ".";
  return free
    ? `Send it to review${criteria}`
    : `It is on hold. Once the hold is lifted, send it to review${criteria}`;
}
/**
 * How an agent goes on with work of its own that it can't close: where a helper may have
 * done it (`helped`), by saying so once the work was sent, and from a check that waits
 * for a coordinator by handing it to the owner. What another sent since isn't its helper's (B63).
 */
function ownWays(p: Project, item: Item, who: Who): string[] {
  const request = openOn(p, item).find(forCoordinator)?.id;
  const over = request && `hand it to the owner with answer and approved, for request ${request}`;
  const sent = !!deliveredNow(p, item.id);
  const others = sent && !sentIt(p, item, who);
  // Nobody but the owner closes what the agent they chose did itself (B138).
  const alone = who.closer !== undefined;
  const handOver = over && `${over.charAt(0).toUpperCase()}${over.slice(1)}.`;
  if (!helperCounts(p, item, who) || others)
    return handOver ? [alone ? handOver : `Leave it to another agent, or ${over}.`] : [];
  if (!sent) return ["Send it with review first, which says what was done."];
  const leave = alone ? "leave it to the owner" : "leave it to the owner or another agent";
  const pass = alone ? over : `leave it to another agent, or ${over}`;
  return [
    "If a helper of yours did it, review it, then close it with the helper's name in doneBy.",
    `If you did it yourself, ${over ? pass : leave}.`,
  ];
}
/**
 * Decision 2 of B60 (ADR 0044, "B60 notes"): may an agent close the owner's
 * work before the owner has checked it? On its own judgment, yes, unless the
 * owner marked the item to check it themselves, it is the last piece of a user
 * requirement (B62), the owner checks everything there themselves, they chose another agent to
 * close it (B138) or, in Delegated, it was left to them (B63), the agent did the work or was alone
 * on it, nobody has worked on it at all, or the latest review of it or of an agent task under it
 * reported a concern. The first five are the hard guarantees: concerns are the agent's own report.
 * An epic or a milestone is closed by the agent they chose once everything in it is Done or put
 * away and another agent delivered some of that, whoever filed it (B138). `claimed` is
 * whether the agent holds it with a live claim, which the caller has to say. `helper` is
 * whether it says that a helper of its own did what its session sent. In Delegated that
 * is taken at its word, and lifts the rule on its own work and nothing else (B63).
 * Covers every agent write that takes the owner's work to Done, whatever its
 * stage. A close it allows is recorded as not checked by the owner.
 */
export function agentMayClose(
  p: Project,
  item: Item,
  who: Who,
  { claimed, helper = false }: { claimed: boolean; helper?: boolean },
): { ok: true } | { ok: false; why: string } {
  if (item.ownerCheck) return { ok: false, why: "The owner wants to review this item themselves." };
  // A hold stops new claims, and leaves a live one to finish (B70).
  const free = !item.hold || claimed;
  // Before the reasons that are about this agent, since no other may close it either. "May
  // be", as open work that only an agent linked is no reason to think that more is to come.
  const last = lastPieceOf(p, item.id).map((view) => requirementKey(p, view));
  if (last.length)
    return {
      ok: false,
      why: `This may be the last piece of ${listed(last)}, so the owner reviews it. ${toOwner(item, free, who)}`,
    };
  // After those two, which hold at every level and so keep their own words (B63).
  if (who.level === "hands-on")
    return {
      ok: false,
      why: `The owner reviews everything here themselves, so no agent closes it. ${toOwner(item, free, who)}`,
    };
  if (who.closer !== undefined && !closesHere(who)) {
    const asked = openOn(p, item).some((r) => named(r).includes(who.agent));
    return { ok: false, why: closerWords.close(who.closer, item, { free, asked }) };
  }
  const left = withTheOwner(p, item, who);
  if (left) return { ok: false, why: `${left} ${toOwner(item, free, who)}` };
  const whole = led(who) ? wholeOf(p, item) : undefined;
  if (whole?.open.length) return { ok: false, why: wholeWords.open(p, whole.open) };
  const did = didWork(p, item, who);
  // An agent can't file work, or start it by hand, and close it with nobody else having
  // worked on it. Once another agent has, it may close it, as a coordinator does.
  const alone = filedAlone(p, item, who);
  if (whole && !othersPart(p, item, who)) return { ok: false, why: wholeWords.own };
  if (did || alone) {
    if (!helper || !helperCounts(p, item, who) || !sentIt(p, item, who)) {
      const part = led(who) ? didHere(p, item, who) : undefined;
      const why =
        part?.how === "step"
          ? `You did ${itemKeys(p).get(part.step)} yourself, which is part of this, so only the owner closes it.`
          : did
            ? "Work can't be closed by the agent that did it."
            : `Work can't be closed by the agent that ${alone} it until another agent has worked on it.`;
      return { ok: false, why: [why, ...ownWays(p, item, who)].join(" ") };
    }
  }
  if (!whole && untouched(p, item.id))
    return {
      ok: false,
      why: "Nobody has worked on this yet, so an agent can't close it. Claim it and send it to review, or dismiss it.",
    };
  if (concernsOf(p, item.id).length)
    return { ok: false, why: concernsWhy(reportedOn(p, item.id), led(who)) };
  return { ok: true };
}
/** Why the agent the owner chose doesn't close an epic or a milestone yet, or at all (B138). */
export const wholeWords = {
  open: (p: Project, open: Item[]) => {
    const keys = open.map(({ id }) => itemKeys(p).get(id) ?? id.slice(0, 8));
    const [first] = keys.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const more = open.length > 1 ? ` and ${open.length - 1} more are` : " is";
    return `${first}${more} still open under this. Close it once everything there is done or dropped.`;
  },
  own: "No other agent finished anything under this, so only the owner closes it. Leave it to them.",
};
/** A name as it reads, whatever its capitals, spaces and signs. */
export const spelled = (name: string) =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const ownerNames = new Set(["you", "user", "the user", "human", "the human"]);
/** A name that means the owner, whoever says it, so that no agent passes for them. */
export const isOwner = (name: string) => {
  const read = spelled(name);
  return ownerNames.has(read) || read.split(" ").includes("owner");
};
const notNames = new Set(["me", "myself", "i"]);
/** A name that reads as the owner or as Hub itself in what Hub says, whoever goes by it. */
export const misleads = (name: string) =>
  isOwner(name) || notNames.has(spelled(name)) || spelled(name).split(" ").includes("hub");
/** An agent's name as the owner reads it. One that is called what the owner or Hub is says so. */
export const agentName = (name: string) => (misleads(name) ? `${name} (agent)` : name);
/** Who wrote an entry. What Hub writes when it is updated is stored as a migration's (B65). */
export const whoDid = ({ actor, agent }: Pick<Author, "actor" | "agent">) =>
  agent ? agentName(agent) : actor === "Migration" ? "Hub" : actor === "Agent" ? "An agent" : "You";
/** The same for a person an agent or the owner named. */
export const personName = (name: string) => (misleads(name) ? `${name} (person)` : name);
const notHelpers = new Set(["i", "self"]);
/** Words that mean Hub, the owner, an agent that coordinates or the reader, anywhere in a name. */
const notInNames = new Set(["hub", "owner", "coordinator", "you", "me", "myself"]);
/**
 * What is wrong with the name an agent gives a helper of its own in `doneBy`: it is the agent's
 * own, or one that someone else goes by. The same for work it did and for what it reported.
 */
export function helperNameWrong(helper: string, agent: string): "self" | "taken" | undefined {
  const name = spelled(helper);
  if (name === spelled(agent)) return "self";
  const taken = notHelpers.has(name) || name.split(" ").some((word) => notInNames.has(word));
  return taken ? "taken" : undefined;
}
/** Who did the work an agent closed, on that agent's word, so never as Hub's own (B63). */
export function doneByWords(doneBy: string | undefined, agent = "The agent") {
  return doneBy === undefined ? "" : `. ${agent} says ${quoted(doneBy, helperLimit)} did the work`;
}
/** How a close that `agentMayClose` allowed reads to the owner. `doneBy` is as the close has it. */
export function uncheckedWords(agent: string | undefined, doneBy?: string) {
  return `Closed by ${agent ?? "an agent"}, not reviewed by you${doneByWords(doneBy, agent)}`;
}
/** Why an agent can't close work while a Review is open on it (B60). */
export function reviewsOpenWords(names: string[]) {
  return names.length === 1
    ? `A review by ${names[0]} is still open.`
    : `Reviews by ${listed(names)} are still open.`;
}
/** The same, for the agent the only open Review names: how to close by settling it (B60). */
export function yourReviewWords(id: string) {
  return `Your own review of this work is still open. Close it with close, passing that review's ID as request: ${id}.`;
}
/** The same where the check waits for any coordinator (B63). */
export function coordinatorWords(id: string) {
  return `A review that waits for a coordinator is open on this. Close it with close, passing that review's ID as request: ${id}.`;
}
/**
 * The same for the agent the owner chose to close work, where others were asked to look at it
 * first. It waits while Hub hears from one that still can (`there`), and Hub leaves an earlier
 * close to it. A close says which of their reviews it settles (B138, B156).
 */
export function theirReviewWords(names: string[], id: string, there: boolean) {
  const [which, them] =
    names.length === 1 ? ["that review's ID", "it"] : ["the ID of one of them", "them"];
  const how = `close this with close, passing ${which} as request: ${id}.`;
  return there
    ? `${reviewsOpenWords(names)} Wait for ${them} first. Only if you can't, ${how}`
    : `${reviewsOpenWords(names)} You needn't wait for ${them}: ${how}`;
}
/**
 * Why an agent doesn't take in work that was finished before anybody accepted it: that would close
 * it, without the check it never had (B138).
 */
export function finishedWords({ agent, closer }: Pick<Who, "agent" | "closer">) {
  const who = closer !== undefined && closer !== agent ? `Only ${closer} or the owner` : undefined;
  return `This is done already, so accepting it would close it. ${who ? `${who} does that here.` : "Leave that to the owner."}`;
}
/** The same where this agent may settle both of two that are open: its own first (B63). */
export function twoReviewsWords(first: string, then: string) {
  return `Two reviews of this are open, and one close settles one of them. Settle ${first} first with answer and approved, then close this with request: ${then}.`;
}

/**
 * Agent text, quoted line by line, so it reads as theirs inside Hub's own
 * words. Every line break is one, so a `\r` can't end the quote, and no line
 * can define a link that Hub's or the owner's words would then show (B60).
 */
function quote(text: string) {
  return text
    .replace(/\r\n?/g, "\n")
    .replaceAll("]:", "\\]:")
    .split("\n")
    .map((l) => `> ${l}`.trimEnd())
    .join("\n");
}
/**
 * Text set inside Hub's own line, such as an agent's name or an item's title:
 * on one line, with the characters Markdown formats by escaped, so it reads
 * as written (B60).
 */
function plain(text: string) {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\`*_~[\]<>]/g, "\\$&");
}

/**
 * What a Decision document an answer wrote says the owner decided, on one line:
 * the option chosen or the start of their own answer. Read from the document,
 * which the owner may have edited since, by the headings `decisionBody` writes;
 * agent text is quoted, so it can't pass for one (B60).
 */
export function decidedIn(body: string) {
  const lines = body.split(/\r?\n/);
  const at = lines.findIndex((l) => l === "Decision" || l === "The owner's answer");
  return at < 0 ? undefined : lines[at + 1]?.replace(/^> ?/, "").trim() || undefined;
}
/**
 * The body of the Decision document an answer writes: the question, what the
 * owner chose with its case for and against, the owner's reason, what the
 * agent recommended, what would have happened by default, who asked and on
 * which item. Within the document limit for every request the contract allows.
 */
export function decisionBody(
  r: Request,
  on: { key: string; title: string },
  choice: number | undefined,
  note: string | undefined,
) {
  const d = r.raise.decide;
  if (!d) throw Error("Not a Decide");
  const asker = r.by.agent ? `${plain(r.by.agent)} (agent)` : "The owner";
  const picked = choice === undefined ? undefined : d.options[choice];
  const recommended = d.recommend === undefined ? undefined : optionTitle(d.options, d.recommend);
  const parts = ["Question", quote(d.question)];
  if (picked) {
    parts.push("", "Decision", quote(optionTitle(d.options, choice ?? 0) ?? ""));
    if (picked.for) parts.push("", "For", quote(picked.for));
    if (picked.against) parts.push("", "Against", quote(picked.against));
    if (picked.effort) parts.push("", "Effort", quote(picked.effort));
    if (note) parts.push("", "The owner's reason", note);
  } else parts.push("", "The owner's answer", note ?? "");
  parts.push(
    "",
    recommended
      ? `Recommended by ${asker}\n${quote(recommended)}`
      : `${asker} recommended no option.`,
    "",
    "If unanswered",
    quote(d.fallback),
    "",
    `Asked by ${asker} on ${on.key}, ${plain(on.title)}.`,
  );
  return parts.join("\n");
}
