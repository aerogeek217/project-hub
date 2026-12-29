import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import { itemKeys } from "./keys";
import { heldByEpic } from "./later";
import { checkComes, levelFor, planOn, type Standard } from "./levels";
import { hubNames, type Names } from "./names";
import { aside, changed, goAheadIn, isPlan, marks, planChoice, takesPlans } from "./plans";
import { type Author, drawsNothing, listed, quoted, type Request, requests } from "./requests";
import { isAgentTask, setAside, takenIn, waitsInTriage } from "./tiers";
import { blockedBy, workspace } from "./work";

/**
 * What the owner's screens say about a plan (B63, ADR 0044, "B63 notes"). The rules are in
 * plans.ts and levels.ts, and nothing here says more than what they do. Pure, and free of
 * checks.ts and answers.ts, which use it.
 */

/** An item inside a sentence: its key, or its title in quotation marks. */
export function nameOf(p: Project, id: string) {
  const title = workspace(p).items.get(id)?.title;
  const key = p.key && itemKeys(p).get(id);
  return key || (title === undefined ? "This issue" : quoted(title, 60));
}
/** The same where there is room for both. */
export function fullName(p: Project, { id, title }: Item) {
  const key = p.key && itemKeys(p).get(id);
  return `${key ? `${key} ` : ""}${quoted(title, 60)}`;
}
const sender = (r: Request) => r.by.agent ?? "An agent";
/** How many pieces of work are named before the rest are counted. */
const namedMost = 5;

/** The project's plans as if the owner had just said go ahead to this one. */
function ifYes(p: Project, r: Request) {
  const now = marks(p);
  const plans = (now.plans.get(r.on) ?? []).map((plan) =>
    plan.id === r.id ? { ...plan, answer: { go: true, at: Number.POSITIVE_INFINITY } } : plan,
  );
  return { ...now, plans: new Map([...now.plans, [r.on, plans]]) };
}
/** The owner's work under a plan's own that a go-ahead for it lets agents start too. */
export function planCovers(p: Project, r: Request): Item[] {
  const { items } = workspace(p);
  const then = ifYes(p, r);
  return [...items.values()].filter((item) => {
    if (item.id === r.on || item.stage !== "To do" || !takesPlans(item)) return false;
    // Neither an agent's own step, which goes by the work it is for, also one that comes later,
    // nor what the owner hasn't taken in.
    if (isAgentTask(p, item)) return false;
    if (!takenIn(item)) return false;
    const { state, on } = goAheadIn(then, item, items);
    return state === "approved" && on === r.on;
  });
}
/** The epic under Later that the work of a plan waits for, whatever the owner says to the plan. */
function laterFor(p: Project, r: Request, now: number) {
  const { items } = workspace(p);
  const item = items.get(r.on);
  return item && heldByEpic(p, item, items, { now, agent: r.by.agent });
}
/** What has to happen besides a go-ahead before anyone can start: "you've taken it off hold". */
function stillBars(p: Project, r: Request): string[] {
  const { items } = workspace(p);
  const item = items.get(r.on);
  if (!item) return [];
  const { state, on } = goAheadIn(ifYes(p, r), item, items);
  const first = blockedBy(item, items);
  return [
    ...(item.hold
      ? [item.heldFor ? "you've answered the question about it" : "you've taken it off hold"]
      : []),
    ...(state === "waiting"
      ? [`you've answered the ${on === r.on ? "new plan for it" : `plan for ${nameOf(p, on)}`}`]
      : []),
    ...(first.length > 3
      ? [`the ${first.length} issues that block it are done`]
      : first.length
        ? [`${listed(first.map((id) => nameOf(p, id)))} ${first.length > 1 ? "are" : "is"} done`]
        : []),
  ];
}

/** Each write to some work, or to any without an ID, with the work before it and after it. */
export function* writesTo(p: Project, id?: string) {
  const last = new Map<string, Item>();
  for (const { revision, actor, agent, work: w } of p.history) {
    if (!w || !("item" in w) || (id && w.item.id !== id)) continue;
    const by = { actor, ...(agent ? { agent } : {}) } as Author;
    yield { revision, by, was: last.get(w.item.id), is: w.item };
    last.set(w.item.id, w.item);
  }
}
export const reworded = (was: Item | undefined, is: Item) =>
  was?.title !== is.title || was.description !== is.description;
/**
 * What a write that leaves a plan or a go-ahead behind did, after who did it: "changed SY-12".
 * When it did none of the rest, an agent took away something the work was waiting for.
 */
function deed(was: Item | undefined, is: Item, key: string) {
  if (aside(is) && !aside(was)) {
    if (waitsInTriage(is)) return `moved ${key} back to New`;
    if (is.suggestion === "parked") return `kept ${key} for later`;
    return setAside(is) ? `marked ${key} as won't do` : `finished ${key}`;
  }
  if (reworded(was, is)) return `changed ${key}`;
  return was?.parent !== is.parent ? `moved ${key}` : `changed what blocks ${key}`;
}
/** What has ended a go-ahead since its plan was sent: "Builder has changed SY-12". */
function endedSince(p: Project, r: Request) {
  const answered = r.resolution?.revision ?? r.revision;
  // Only what the work was waiting for when they answered: they knew of nothing else.
  const freed = new Set(
    (marks(p).freed.get(r.on) ?? []).flatMap(({ since, at }) =>
      since <= answered && at > answered ? [at] : [],
    ),
  );
  let said: string | undefined;
  for (const { revision, by, was, is } of writesTo(p, r.on)) {
    const byAgent = by.actor === "Agent";
    const over = aside(is) && !aside(was);
    const ends = over || (byAgent && changed(was, is)) || freed.has(revision);
    if (revision <= r.revision || !ends) continue;
    said = `${byAgent ? `${by.agent ?? "an agent"} has` : "you've"} ${deed(was, is, nameOf(p, r.on))}`;
  }
  return said;
}
/** What was done to the work of a plan that ended without an answer, and by whom. */
function whyEnded(p: Project, r: Request) {
  const s = r.resolution;
  const key = nameOf(p, r.on);
  const by = s?.by.actor === "Agent" ? (s.by.agent ?? "An agent") : "You";
  if (s?.why === "moved") return `${by} started ${key}`;
  const did = ({ was, is }: { was: Item | undefined; is: Item }) =>
    changed(was, is) || aside(was) !== aside(is);
  const write = [...writesTo(p, r.on)].find((one) => one.revision === s?.revision);
  // It ended with something that was done to the work it is in, whose own entry comes after the
  // one that only ends this (B65).
  const above =
    s?.why === "closed" && write && !did(write)
      ? [...writesTo(p)].find((one) => one.revision > s.revision && did(one))
      : undefined;
  if (above) return `${by} ${deed(above.was, above.is, nameOf(p, above.is.id))}`;
  return `${by} ${write ? deed(write.was, write.is, key) : `changed ${key}`}`;
}

export type PlanPane = {
  /** Who wants to start on what. */
  who: string;
  work: string;
  /** What became of the plans before it, with what the owner wrote about the last they turned down. */
  before: { said: string; note?: string }[];
  /** The plan in one line, and in full. Both are the agent's text. */
  brief: string;
  plan: string;
  /**
   * Whose words the work is in, and whether the description is the owner's. Left out when it has
   * none and the title is theirs too.
   */
  wrote?: { said: string; own: boolean };
  /** What else a go-ahead lets agents start, by name, when there is anything. */
  under?: string;
  /** What else a go-ahead lets the agent start on. */
  also?: string;
  /** Whether an agent can start as soon as it's approved, which the button says too (B149). */
  starts: boolean;
  /** What happens once the owner approves it, and what once they send it back (B139). */
  next: string;
  afterNo: string;
};
/** What the pane says about a plan that waits. Undefined for any other request. */
export function planPane(p: Project, r: Request, standard: Standard): PlanPane | undefined {
  const d = r.raise.decide;
  const { items } = workspace(p);
  const item = items.get(r.on);
  if (!d || !item || !isPlan(r)) return undefined;
  const work = nameOf(p, r.on);
  const covers = planCovers(p, r);
  const more = covers.length - namedMost;
  const later = laterFor(p, r, standard.now);
  const asks = levelFor(p, item, items, standard) === "hands-on";
  // Only a bug that their own check found closes there without another one.
  const seen = !(item.found && checkComes(p, item, items, standard));
  const wrote = wroteWords(p, item);
  return {
    who: sender(r),
    work,
    before: plansBefore(p, r),
    brief: d.question,
    plan: d.why ?? "",
    ...(wrote ? { wrote } : {}),
    ...(covers.length
      ? {
          under: `Under it: ${listed([
            ...covers.slice(0, namedMost).map((one) => fullName(p, one)),
            ...(more > 0 ? [`${more} more`] : []),
          ])}.`,
          also: `Approving it also ${later ? "covers" : `lets ${sender(r)} start on`} ${
            more > 0
              ? `${covers.length} issues under it`
              : listed(covers.map((one) => nameOf(p, one.id)))
          }.`,
        }
      : {}),
    starts: asks && !later && !stillBars(p, r).length,
    // Where they check less now nobody waits for them, so nothing may say so.
    next: asks
      ? `If you approve, ${canStart(p, r, r.by.agent ?? "an agent", standard)}${seen ? " You'll still review the finished work." : ""}`
      : "You no longer have to approve plans here, so an agent may start without your answer.",
    afterNo: asks
      ? `Agents can't start on ${work} until you approve a new plan.`
      : "You no longer have to approve plans here, so an agent may start anyway.",
  };
}
/** What the owner should know of earlier plans for the same work, to read this one by. */
function plansBefore(p: Project, r: Request): PlanPane["before"] {
  const ended = [...requests(p).values()].filter(
    (one) =>
      one.on === r.on &&
      isPlan(one) &&
      (one.resolution?.outcome === "answered" || one.resolution?.why === "superseded"),
  );
  const last = ended.at(-1);
  const answered = ended.filter((one) => one.resolution?.outcome === "answered").at(-1);
  const which = answered === last ? "the last" : "an earlier";
  const out: PlanPane["before"] = [];
  if (answered?.resolution?.choice === planChoice.no) {
    const { note } = answered.resolution;
    out.push({
      said: `You sent back ${which} plan${note ? " and wrote:" : "."}`,
      ...(note ? { note } : {}),
    });
  } else if (answered) {
    const since = endedSince(p, answered);
    if (since) out.push({ said: `You approved ${which} plan, but ${since} since.` });
  }
  if (last && last !== answered) {
    const { actor, agent } = last.resolution?.by ?? {};
    const same = actor === "Agent" && !!agent && agent === r.by.agent;
    const end = same ? "and sent you a new plan" : "after the last plan, so here's a new one";
    out.push({ said: `${whyEnded(p, last)} ${end}.` });
  }
  return out;
}
/**
 * Whose words an item is in: "SY-12, as you wrote it", or "as Builder changed it" when an agent
 * was the last. When the owner was, but some of what shows is an agent's, it names them both.
 */
function wroteWords(p: Project, item: Item): PlanPane["wrote"] {
  /** Everyone who had a hand in the words, by name. The owner has none here. */
  const all = new Set<string | undefined>();
  let last: string | undefined;
  let title: string | undefined;
  let description: string | undefined;
  for (const { by, was, is } of writesTo(p, item.id)) {
    if (!reworded(was, is)) continue;
    last = by.actor === "Agent" ? (by.agent ?? "an agent") : undefined;
    all.add(last);
    if (was?.title !== is.title) title = last;
    if (was?.description !== is.description) description = last;
  }
  const bare = drawsNothing(item.description);
  // Whoever took the description away was the last to change what shows.
  const shows = new Set([bare ? last : description, title]);
  if (bare && shows.size === 1 && shows.has(undefined)) return undefined;
  const both = shows.size > 1 && (last === undefined || !shows.has(undefined));
  const who = both
    ? listed([...(shows.has(undefined) ? ["you"] : []), ...[...shows].flatMap((one) => one ?? [])])
    : (last ?? "you");
  return {
    said: `${nameOf(p, item.id)}, as ${who} ${both || all.size < 2 ? "wrote" : "changed"} it`,
    own: description === undefined,
  };
}

/** What the owner said about a plan, while it can still be undone. */
export const planSaid = (p: Project, r: Request, choice: number | undefined) =>
  choice === planChoice.go
    ? `You approved the plan for ${nameOf(p, r.on)}.`
    : `You sent back the plan for ${nameOf(p, r.on)}.`;
/**
 * What a go-ahead lets the agent do, and what has to happen first besides that. Under Later that is
 * the turn of its epic, or the owner giving the work to the agent by name (B153).
 */
function canStart(
  p: Project,
  r: Request,
  agent: string,
  { now, names = hubNames }: Omit<Standard, "review">,
) {
  const work = nameOf(p, r.on);
  const first = listed(stillBars(p, r));
  const epic = laterFor(p, r, now);
  const later =
    epic &&
    `the epic ${quoted(epic.title, 60)} is under ${names.Now} or ${names.Next}${first ? "" : ","} or you assign ${work} to ${agent}`;
  const once = [first, later].filter(Boolean).join(", and ");
  return `${agent} can start on ${work}${once ? ` once ${once}` : ""}.`;
}
/** The line in the bar once an answer to a plan is saved. It holds at every level. */
export const planSaved = (
  p: Project,
  r: Request,
  choice: number | undefined,
  names?: Names,
  now = Date.now(),
) =>
  choice === planChoice.go
    ? canStart(p, r, sender(r), { now, ...(names ? { names } : {}) })
    : `${sender(r)} will get your note.`;

/** What became of a plan, as one sentence. Undefined while it waits, and for any other request. */
export function planSettled(p: Project, r: Request): string | undefined {
  const s = r.resolution;
  if (!s || !isPlan(r)) return undefined;
  if (s.outcome === "dismissed") return "You dismissed this plan.";
  if (s.outcome === "ended")
    return s.why === "superseded"
      ? `${whyEnded(p, r)} after this plan was sent, so the plan is out of date.`
      : `${whyEnded(p, r)}, so you don't need to answer this plan.`;
  if (s.choice === planChoice.no) return "You sent this plan back.";
  const since = workspace(p).items.get(r.on)?.stage === "To do" && endedSince(p, r);
  return since ? `You approved this plan, but ${since} since.` : "You approved this plan.";
}
/** Why an answer to a plan came too late, to say with what became of the answer. */
export function planLate(p: Project, r: Request) {
  const s = r.resolution;
  if (s?.outcome !== "ended") return "You'd already answered this plan";
  return `${whyEnded(p, r)}${s.why === "superseded" ? " after this plan was sent" : ""}`;
}
/** The plan that waits on the same work now that this one is settled, if there is one. */
export const nextPlan = (p: Project, r: Request) =>
  [...requests(p).values()].find((one) => one.on === r.on && !one.resolution && isPlan(one))?.id;

export type StartLine = {
  text: string;
  /** Where the plan is, when that isn't on this work: the plan that waits, or its work. */
  to?: { label: string } & ({ request: string } | { item: string });
};
/**
 * On an item's panel: who may start this work, by where its plan stands. Undefined where nobody
 * asks for one, as with started work, and on hold, when nobody starts whatever it says.
 */
export function startLine(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
): StartLine | undefined {
  const now = item.hold ? undefined : planOn(p, item, items, standard);
  if (!now) return undefined;
  const above = now.on === item.id ? undefined : nameOf(p, now.on);
  const to = above ? { to: { label: `Open ${above}`, item: now.on } } : {};
  const { Doing } = standard.names ?? hubNames;
  const unless = `unless you move it to ${Doing} yourself`;
  switch (now.state) {
    case "waiting": {
      const plan = [...requests(p).values()].find(
        (r) => r.on === now.on && isPlan(r) && !r.resolution,
      );
      return {
        text: `Agents can't start on this until you answer the plan${above ? ` for ${above}` : ""}.`,
        ...(above && plan ? { to: { label: "Read the plan", request: plan.id } } : {}),
      };
    }
    case "approved":
      return {
        text: above
          ? `You approved the plan for ${above}, and this is part of it.`
          : "You approved the plan, so agents don't have to ask again.",
        ...to,
      };
    case "turned-down":
      return {
        text: `You sent back the last plan${above ? ` for ${above}` : ""}. Agents have to send a new one before they start on this, ${unless}.`,
        ...to,
      };
    case "needed":
      return {
        text: `${
          above ? `The plan you approved for ${above} doesn't cover this. ` : ""
        }Agents have to send you a ${now.lapsed && !above ? "new " : ""}plan before they start on this, ${unless}.`,
        ...to,
      };
  }
}
