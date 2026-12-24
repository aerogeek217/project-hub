import type { Project } from "../contracts";
import type { Concern, Raise, RequestKind, Resolution } from "../contracts/requests";
import { agentNamed, drawsNothing, helperLimit, requestLimits } from "../contracts/requests";
import type { Item, ReviewLevel } from "../contracts/work";
import { clip, holderSession } from "./index";
import { lastPieceOf, requirementKey } from "./requirements";
import { agentMade, agentTasks, ownerOf, perProject, setAside, taskAmong } from "./tiers";

/**
 * Typed requests (ADR 0044, B60), derived from the work history: a `raise` on
 * an item event opens a request and a `resolve` on a later one settles it.
 * Nothing is stored apart from the history. Pure, and free of work.ts, which
 * applies these rules inside its writes.
 */

/** Who wrote a history entry (B47, B55). */
export type Author = { actor: "Owner" | "Migration" | "Agent"; agent?: string; session?: string };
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
  /** The Review whose approval opened this Verify. */
  from?: string;
  resolution?: Settled;
};

const author = (e: Author): Author => ({
  actor: e.actor,
  ...(e.agent ? { agent: e.agent } : {}),
  ...(e.session ? { session: e.session } : {}),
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
        ...(w.note ? { note: w.note } : {}),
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
        ...(w.note && r.outcome !== "ended" ? { note: w.note } : {}),
        ...(w.unchecked ? { unchecked: true as const } : {}),
        ...(w.doneBy ? { doneBy: w.doneBy } : {}),
      };
      const next = r.next ? out.get(r.next) : undefined;
      if (next) next.from = r.id;
    }
  }
  return out;
});

/**
 * The open requests on an item, oldest first. A spot check is none of them: they
 * say that work waits, and it is on work that is Done and waits on nobody (B63).
 */
export function openOn(p: Project, item: Item | string) {
  const id = typeof item === "string" ? item : item.id;
  return [...requests(p).values()].filter((r) => r.on === id && !r.resolution && !isSpot(r));
}
/** A spot check: Hub picked an agent's close for the owner to look at, if they want to (B63). */
export const isSpot = (r: Pick<Request, "raise">) => r.raise.spot === true;
/** The spot check open on an item. Work has one at most, and only while it is Done. */
export function spotOn(p: Project, id: string) {
  return [...requests(p).values()].find((r) => r.on === id && !r.resolution && isSpot(r));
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

/** The grant in a claim holder, `<grant>/<session>`, or the whole holder (ADR 0043). */
export function grantOf(client: string) {
  return client.split("/")[0] ?? client;
}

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
 * An agent, as the rules on who did some work see it: its name, its claim holder, how much the
 * owner checks where that work is, and whether agents check each other's work in any part of
 * the project (`partDelegated`). Nobody can leave out the last three, because they decide what
 * makes two agents one, who counts and who may close: see `sessionsCount`, `roundCounts` and
 * `closesHere`. `closer` is the name of the one agent the owner chose for that work, as
 * `levelOf` gives it, or undefined where they chose none (B138).
 */
export type Who = {
  agent: string;
  client: string;
  level: ReviewLevel;
  shared: boolean;
  closer: string | undefined;
};
/** What of that depends on the work alone, whoever asks. */
type Where = Pick<Who, "level" | "shared">;
/**
 * Whether an agent may close what others finish at all, as far as the owner's choice goes (B138):
 * by its name, exactly, or where they chose nobody. What it may close is for `agentMayClose`.
 */
export const closesHere = ({ agent, closer }: Pick<Who, "agent" | "closer">) =>
  closer === undefined || closer === agent;
/** Anyone in the history of some work, by what is known of them. */
export type Party = {
  agent?: string | undefined;
  grant?: string | undefined;
  session?: string | undefined;
};
/**
 * Whether sessions tell agents apart on some work (B63). This is the only place that says
 * so. In Delegated each session of a grant is an agent of its own, so that sessions on one
 * connection can check each other. At the other levels, and for epics and milestones, it goes
 * by grant and by name (B60, ADR 0043).
 */
export function sessionsCount({ kind }: Item, { level }: Pick<Who, "level">) {
  return level === "delegated" && (kind === "Issue" || kind === "Subtask");
}
/**
 * Whether everyone who worked on it in this round counts, and not only the last, and whether
 * one session is one agent under any grant (B63). In every part of a project with a Delegated
 * part, and not only there, or an agent could move its work to where neither holds and close
 * it. The same places where a close needs a note: see `pickable`.
 */
export function roundCounts({ kind }: Item, { shared }: Pick<Who, "shared">) {
  return shared && (kind === "Issue" || kind === "Subtask");
}
/**
 * The same for who did the work, and also for any work where the owner chose who closes it (B138):
 * what that agent had a part in is theirs to look at, at every level, an epic included.
 */
const wholeRound = (item: Item, who: Pick<Who, "shared" | "closer">) =>
  who.closer !== undefined || roundCounts(item, who);
/** How two agents are told apart: see `sameAgent`. */
type Apart = "session" | "any" | "grant";
/**
 * Where the owner chose who closes the work, an agent is itself in every session and under every
 * grant: a second session of the coordinator doesn't check what the first one did (B138).
 */
const apart = (item: Item, where: Where & Pick<Who, "closer">): Apart =>
  where.closer !== undefined
    ? "any"
    : sessionsCount(item, where)
      ? "session"
      : roundCounts(item, where)
        ? "any"
        : "grant";
/**
 * Whether two are the same agent: by grant or by name, and where sessions count by their
 * session alone. One session is one agent, whatever grant or name it comes with, since the
 * owner may give it another while it works. A write without a session, such as a one-shot
 * call or a lease from before sessions, may have been any session's, so it counts as all of
 * them. With `any` one of the three is enough: outside Delegated, in a project with such a part.
 */
function sameAgent(a: Party, b: Party, how: Apart) {
  const byName = !!a.agent && a.agent === b.agent;
  const byGrant = !!a.grant && a.grant === b.grant;
  if (how === "grant" || !a.session || !b.session) return byName || byGrant;
  const bySession = a.session === b.session;
  return how === "any" ? byName || byGrant || bySession : bySession;
}
const party = ({ agent, client }: Pick<Who, "agent" | "client">): Party => ({
  agent,
  grant: grantOf(client),
  session: holderSession(client),
});

/**
 * Whether somebody named in the history of an item is the agent that asks, for what it reported
 * and not only for what it did (B64). A `create` entry has no grant, so there it goes by name.
 * Who closes work has no part in triage, so it isn't asked for (B138).
 */
export const isAgent = (item: Item, one: Party, who: Omit<Who, "closer">) =>
  sameAgent(one, party(who), apart(item, { ...who, closer: undefined }));

/** The writes with which an agent says that it did something on an item, or passes it on. */
const saysDone = new Set(["review", "progress", "handoff"]);
/**
 * Who did an item's work: whoever sent it to review last, holds its claim or held it
 * last, and its worker. The worker never grades its own work. With `all` so does everyone else
 * who sent it to review, reported on it or handed it over in this round: somebody else's
 * delivery on top doesn't make it another's work. An agent that moves it to Review by hand
 * delivers it just the same, whoever claimed it before. A round ends once the work is Done or
 * the owner moves it back to To do. An agent that does that ends nothing, or it could clear
 * its own name. While the work is To do nobody holds it, so nothing is said of it (B63).
 */
function workedBy(p: Project, item: Item, all: boolean): Party[] {
  let review: Party | undefined;
  let claim: Party | undefined;
  let round: Party[] = [];
  let stage: Item["stage"] | undefined;
  for (const entry of p.history) {
    const w = entry.work;
    if (!w || !("item" in w) || w.item.id !== item.id) continue;
    const before = stage;
    stage = w.item.stage;
    const moved = before !== undefined && before !== "Review" && stage === "Review";
    const { agent } = entry;
    const says = saysDone.has(w.type);
    if (says || w.type === "claim") {
      const held = w.item.lease?.client;
      // From before B55 only the lease says which session it was.
      const session = entry.session ?? (held ? holderSession(held) : undefined);
      const grant = held ? grantOf(held) : undefined;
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
export const workedAs = (
  p: Project,
  item: Item,
  name: string,
  who: Pick<Who, "shared" | "closer">,
) => workedBy(p, item, wholeRound(item, who)).some(({ agent }) => agent === name);

/** Whether an agent did an item's work, or part of it. */
export function didWork(p: Project, item: Item, who: Who) {
  const how = apart(item, who);
  return workedBy(p, item, wholeRound(item, who)).some((one) => sameAgent(one, party(who), how));
}

/**
 * Whether what is with the owner stays with them until they answer, so that no agent closes it
 * (`leftToOwner`): in Delegated, and for issues and subtasks wherever a project has such a part (B63).
 */
export const keptForOwner = (item: Item, who: Where) =>
  who.level === "delegated" || roundCounts(item, who);
/** Whether a Review was asked for by this session, under another grant where that is one agent. */
function askedItself(r: Request, item: Item, who: Who) {
  const { session } = r.by;
  return roundCounts(item, who) && !!session && session === holderSession(who.client);
}
/**
 * Whether an agent may settle a Review: the agent it names, or any when it waits for a
 * coordinator, and never the one that raised it or did the work. The one the owner chose to
 * close the work may settle any of them there, whomever it names, and nobody else one that waits
 * for a coordinator (B138).
 */
export function mayReview(p: Project, r: Request, item: Item, who: Who) {
  if (r.kind !== "review") return false;
  if (who.closer === who.agent) return !ownWork(p, item, who);
  if (forCoordinator(r) && !closesHere(who)) return false;
  if (forCoordinator(r)) return !ownWork(p, item, who);
  if (!named(r).includes(who.agent)) return false;
  if (r.raise.grant === grantOf(who.client) || r.by.agent === who.agent) return false;
  if (askedItself(r, item, who)) return false;
  return !didWork(p, item, who);
}
/**
 * Whether an open Review names an agent that can't settle it, since the work or the Review is
 * its own: the name may belong to another grant of the session that did it. Only where a
 * session is one agent under every grant (B63).
 */
export const namesItsOwn = (p: Project, r: Request, item: Item, who: Who) =>
  roundCounts(item, who) &&
  r.kind === "review" &&
  !r.resolution &&
  named(r).includes(who.agent) &&
  !mayReview(p, r, item, who);
/** What that agent is told, with the ways out there are. */
export const itsOwnWords =
  "This names you to review it, but it is your own work or your own request. Give it another reviewer or none with edit, claim it and send it with review again, or leave it to the owner to close.";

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
  for (const { work: w, agent, session } of p.history) {
    if (!w || !("item" in w) || w.item.id !== item.id) continue;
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
  return didWork(p, item, who) || aloneOn(p, item, who) !== undefined;
}

/** Whether an item has only ever been To do: nobody claimed it, or started it by hand. */
function untouched(p: Project, id: string) {
  return p.history.every(
    ({ work: w }) => !w || !("item" in w) || w.item.id !== id || w.item.stage === "To do",
  );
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
  for (const entry of p.history) {
    if (entry.revision > until) break;
    const w = entry.work;
    if (!w || !("item" in w) || w.item.id !== id) continue;
    if (w.item.stage === "Review" && stage !== "Review") since = entry.revision;
    stage = w.item.stage;
  }
  if (since === undefined || stage !== "Review") return undefined;
  const from = since;
  return [...requests(p).values()]
    .filter((r) => r.on === id && r.via === "review" && r.revision >= from && r.revision <= until)
    .at(-1);
}

/**
 * Whether an agent sent what is in Review itself, for its own work or a helper's. Not when it
 * worked on it earlier and somebody else sent it since (B63).
 */
export function sentIt(p: Project, item: Item, who: Who) {
  const delivered = deliveredNow(p, item.id);
  if (!delivered) return false;
  const by = { ...delivered.by, grant: delivered.raise.grant };
  return sameAgent(by, party(who), apart(item, who));
}

/**
 * The owner's checks on some work that they haven't answered, in the order asked: the one that
 * is open, and those that ended without them, as when somebody claims the work or sends it
 * again. Only since they last answered a check on it, or moved it themselves. What is with the
 * owner stays with them until then (B63).
 */
export function unanswered(p: Project, id: string): Request[] {
  let since = 0;
  let stage: Item["stage"] | undefined;
  for (const { actor, revision, work: w } of p.history) {
    if (!w || !("item" in w) || w.item.id !== id) continue;
    if (actor !== "Agent" && stage !== undefined && w.item.stage !== stage) since = revision;
    stage = w.item.stage;
  }
  const checks = [...requests(p).values()].filter((r) => r.on === id && r.kind === "verify");
  for (const { resolution: s } of checks)
    if (s?.by.actor === "Owner") since = Math.max(since, s.revision);
  return checks.filter((r) => r.revision > since && !isSpot(r));
}
/**
 * Why no agent closes some work because it is with the owner, or undefined (B63). It holds
 * where `keptForOwner` says so.
 * An agent handed it to them, or reported a concern on it, and they haven't answered, whatever
 * was sent since. Or it names a person to check it. Work that waits for them only because no
 * coordinator was connected, or from before Delegated, an agent may still be first with. A
 * concern in the latest review isn't here, since `ownersToClose` has it at every level.
 */
export function leftToOwner(p: Project, item: Item) {
  if (item.reviewer?.kind === "Human")
    return `This names ${item.reviewer.name} to check it, so no agent closes it.`;
  const open = unanswered(p, item.id).reverse();
  const handed = open.find((r) => r.via === "answer");
  if (handed) {
    const { agent } = handed.by;
    return agent
      ? `${agent} left this to the owner, and they haven't answered yet, so no agent closes it.`
      : "The owner has taken this over to check, so no agent closes it.";
  }
  if (reportedOn(p, item.id).review.length) return undefined;
  for (const { revision, by } of open) {
    const work = p.history.find((e) => e.revision === revision)?.work;
    if (work?.type !== "review" || !work.concerns?.length) continue;
    return `${by.agent ?? "An agent"} reported ${concernText(work.concerns)} here, and the owner hasn't answered yet, so no agent closes it.`;
  }
  return undefined;
}
/**
 * Whether the owner still has to answer on some work, so that no agent puts it away where they
 * wouldn't see it again (B63). A person named to check it counts once it was sent to them.
 */
export const answerOwed = (p: Project, item: Item) =>
  item.reviewer?.kind === "Human" ? unanswered(p, item.id).length > 0 : !!leftToOwner(p, item);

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
  { before, after }: Record<"before" | "after", Map<string, Item>>,
  wrote: string | undefined,
) {
  const latest = latestConcerns(p);
  if (!latest.size) return undefined;
  const made = agentMade(p);
  /** The owner's work each concern counts for, unless they are done with it. */
  const carriers = (items: Map<string, Item>) => {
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
    const asked = [...requests(p).values()].filter((r) => r.on === id && isCheck(r));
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
 * no Review could be settled by it. Asked only where everyone in it counts (B63).
 */
export const reviewsItself = (
  p: Project,
  item: Item,
  name: string,
  who: Pick<Who, "shared" | "closer">,
) => roundCounts(item, who) && workedAs(p, item, name, who);
/** The other agents whose open Reviews keep an agent from closing work: its own it settles by that. */
export function reviewsBefore(p: Project, item: Item, who: Who) {
  const others = openOn(p, item).filter((r) => r.kind === "review" && !mayReview(p, r, item, who));
  return [...new Set(reviewersIn(others))];
}
/** Concerns in words: "failed tests and a security-sensitive change". */
export function concernText(concerns: Concern[]) {
  return listed([...new Set(concerns)].map((c) => concernWords[c]));
}
/** Why reported concerns leave the check to the owner, naming where they came from. */
function concernsWhy({ review, tasks }: Reported) {
  const said = (concerns: Concern[]) => `reported ${concernText(concerns)}`;
  const under = tasks.length > 1 ? "tasks under it" : "a task under it";
  const parts = [
    ...(review.length ? [`this review ${said(review)}`] : []),
    ...(tasks.length ? [`${under} ${said(tasks.flatMap((t) => t.concerns))}`] : []),
  ].join(", and ");
  return `${parts.charAt(0).toUpperCase()}${parts.slice(1)}, so the owner checks it.`;
}

/** What an agent does with work somebody else closes, once it is in review: nothing more, or a return. */
const goOn = "It's in review already, so go on with something else. If it isn't right, return it.";
/** Why another agent than the one the owner chose doesn't close some work or settle its check (B138). */
export const closerWords = {
  close: (closer: string, item: Item, free: boolean) =>
    `Only ${closer} or the owner closes work here. ${
      item.stage === "Review"
        ? goOn
        : `${free ? "Send" : "It's on hold. Once the hold is lifted, send"} it to review, then go on with something else.`
    }`,
  settle: (closer: string) =>
    `This waits for ${closer}, so only ${closer} or the owner settles it. Go on with something else, or return it if it isn't right.`,
};
/**
 * How work only the owner closes gets to them, for the agent that may not close it (B62,
 * B63). `free` says that it can be claimed, or that this agent holds it: work on hold can't.
 */
function toOwner({ check, cites }: Item, free: boolean, who: Who) {
  if (check?.kind === "verify") return "It is already in Review for them.";
  if (check && !closesHere(who) && !check.for.includes(who.agent)) return goOn;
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
  if (!sessionsCount(item, who) || others)
    return handOver ? [alone ? handOver : `Leave it to another agent, or ${over}.`] : [];
  if (!sent) return ["Send it with review first, which says what was done."];
  const leave = alone ? "leave it to the owner" : "leave it to the owner or another agent";
  const pass = alone ? over : `leave it to another agent, or ${over}`;
  return [
    "If a helper of yours did it, check it, then close it with the helper's name in doneBy.",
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
 * reported a concern. The first five are the hard guarantees: concerns are the agent's own report. `claimed` is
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
  if (item.ownerCheck) return { ok: false, why: "The owner wants to check this item themselves." };
  // A hold stops new claims, and leaves a live one to finish (B70).
  const free = !item.hold || claimed;
  // Before the reasons that are about this agent, since no other may close it either. "May
  // be", as open work that only an agent linked is no reason to think that more is to come.
  const last = lastPieceOf(p, item.id).map((view) => requirementKey(p, view));
  if (last.length)
    return {
      ok: false,
      why: `This may be the last piece of ${listed(last)}, so the owner checks it. ${toOwner(item, free, who)}`,
    };
  // After those two, which hold at every level and so keep their own words (B63).
  if (who.level === "hands-on")
    return {
      ok: false,
      why: `The owner checks everything here themselves, so no agent closes it. ${toOwner(item, free, who)}`,
    };
  if (who.closer !== undefined && !closesHere(who))
    return { ok: false, why: closerWords.close(who.closer, item, free) };
  const left = keptForOwner(item, who) ? leftToOwner(p, item) : undefined;
  if (left) return { ok: false, why: `${left} ${toOwner(item, free, who)}` };
  const did = didWork(p, item, who);
  // An agent can't file work, or start it by hand, and close it with nobody else having
  // worked on it. Once another agent has, it may close it, as a coordinator does.
  const alone = aloneOn(p, item, who);
  if (did || alone) {
    if (!helper || !sessionsCount(item, who) || !sentIt(p, item, who)) {
      const why = did
        ? "Work can't be closed by the agent that did it."
        : `Work can't be closed by the agent that ${alone} it until another agent has worked on it.`;
      return { ok: false, why: [why, ...ownWays(p, item, who)].join(" ") };
    }
  }
  if (untouched(p, item.id))
    return {
      ok: false,
      why: "Nobody has worked on this yet, so an agent can't close it. Claim it and send it to review, or dismiss it.",
    };
  if (concernsOf(p, item.id).length) return { ok: false, why: concernsWhy(reportedOn(p, item.id)) };
  return { ok: true };
}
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
/** An agent's name as the owner reads it. One that calls itself what the owner or Hub is called says so. */
export const agentName = (name: string) =>
  isOwner(name) || spelled(name).split(" ").includes("hub") ? `${name} (agent)` : name;
const notHelpers = new Set(["i", "self"]);
/** Words that mean Hub, the owner, an agent that coordinates or the reader, anywhere in a name. */
const notInNames = new Set(["hub", "owner", "coordinator", "you", "me", "myself"]);
/**
 * What is wrong with the name an agent gives a helper of its own in `doneBy`: it is the agent's
 * own, or one that somebody else goes by. The same for work it did and for what it reported.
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
  return `Closed by ${agent ?? "an agent"}, not checked by you${doneByWords(doneBy, agent)}`;
}
/** The same once the owner has looked at it and passed it (B63). */
export function checkedWords(agent: string | undefined, doneBy?: string) {
  return `Closed by ${agent ?? "an agent"}, checked by you${doneByWords(doneBy, agent)}`;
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
  return `A check that waits for a coordinator is open on this. Close it with close, passing that check's ID as request: ${id}.`;
}
/**
 * The same for the agent the owner chose to close work, where others were asked to look at it
 * first: it needn't wait for them, and says which of their reviews it settles (B138).
 */
export function theirReviewWords(names: string[], id: string) {
  return `${reviewsOpenWords(names)} You needn't wait for ${names.length === 1 ? "it" : "them"}: close this with close, passing ${names.length === 1 ? "that review's ID" : "the ID of one of them"} as request: ${id}.`;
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
