import type { Project } from "../contracts";
import type { Item } from "../contracts/work";
import type { WorkSession } from "../contracts/workSession";
import { blockedBy } from "./blockers";
import {
  agentMayClose,
  answeredAt,
  isCheck,
  itemAt,
  ledItself,
  openOn,
  ownersToClose,
  reviewersIn,
  type Who,
  withTheOwner,
} from "./requests";
import { wholeOf } from "./rounds";
import { agentTasks, perProject, setAside, takenIn } from "./tiers";

/*
 * Whom finished work waits for where the owner chose who closes it, and what was theirs when a work
 * session with work of its own ended (B138). What the agents read of it is in coordinators.ts, and
 * what the owner reads in coordinatorPage.ts.
 */

/** How long an agent counts as there after Hub last heard from it. */
export const thereMs = 4 * 60 * 60 * 1000;

/**
 * Whom finished work waits for, as a kind, for the owner's screens. Undefined where they chose
 * nobody, and for what is with them as a check of their own.
 */
export type WaitsOn = {
  kind: /** The agent they chose. */
    | "coordinator"
    /** An agent that was asked to look first. What the coordinator didn't do itself it may settle too. */
    | "reviewer"
    /** One of those two, which Hub hasn't heard from for hours. It is the owner's until that changes. */
    | "silent"
    /** Nobody but the owner: the coordinator did it, or it is theirs to close anyway. */
    | "owner"
    /** The same since the session ended in which it waited for that agent, or for the owner already. */
    | "ended";
  /** The agent it is about: who it waits for, or for the last two the coordinator. */
  name: string;
};
/** Whether the owner has to act on it, so that it counts as what waits for them. */
export const onOwner = ({ kind }: WaitsOn) => kind !== "coordinator" && kind !== "reviewer";

/** Whether an epic or a milestone is done but for a last look, and this agent may close it. */
export function readyWhole(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  who: Who,
  now: number,
) {
  if (!takenIn(item) || item.hold || wholeOf(p, item)?.back) return false;
  const claimed = !!item.lease && Date.parse(item.lease.until) > now;
  if (claimed && item.lease?.client !== who.client) return false;
  return !blockedBy(item, items).length && agentMayClose(p, item, who, { claimed }).ok;
}
/**
 * The same for work where `who` is the agent the owner chose. `silent` says of a name that Hub
 * hasn't heard from that agent for hours.
 */
export function waitsWhere(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  who: Who,
  { now, silent }: { now: number; silent: (name: string) => boolean },
): WaitsOn | undefined {
  const { agent: name } = who;
  if (item.stage === "Done" || agentTasks(p).has(item.id)) return undefined;
  const open = openOn(p, item).filter(isCheck);
  if (open.some(({ kind }) => kind === "verify")) return undefined;
  // One that did some of it itself since can't settle its review any more.
  const names = reviewersIn(open).filter((one) => one !== name && !ledItself(p, item, one));
  const first = names.find((one) => !silent(one));
  if (first) return { kind: "reviewer", name: first };
  const whole = wholeOf(p, item);
  if (whole) {
    const claimed = !!item.lease && Date.parse(item.lease.until) > now;
    if (whole.open.length || whole.back || claimed || item.hold || !takenIn(item)) return undefined;
    if (!readyWhole(p, item, items, who, now)) return { kind: "owner", name };
  } else {
    if (!open.length) return undefined;
    const own = ledItself(p, item, name);
    const [other] = names;
    if (own && other) return { kind: "silent", name: other };
    // Where the owner checks more, an agent may be first with something small, and no more.
    if (own || who.level !== "delegated" || ownersToClose(p, item) || withTheOwner(p, item, who))
      return { kind: "owner", name };
  }
  return { kind: silent(name) ? "silent" : "coordinator", name };
}

/** What waited in the work of a session as that ended, by item: whether it waited for the owner. */
type Then = ReadonlyMap<string, { theirs: boolean }>;
/** A session that had work of its own, and its end. */
type End = {
  work: NonNullable<WorkSession["package"]>;
  coordinator: string;
  /** When it ended, in milliseconds, and the last entry before that. */
  at: number;
  until: number;
  /** Whether it is over whatever the clock says now: Hub has written since, or the owner finished it. */
  over: boolean;
  waited: () => Then;
};
const ends = perProject((p) => {
  const all: End[] = [];
  let open: End | undefined;
  let latest = 0;
  for (const { work, at, revision } of p.history) {
    const session = work?.type === "session" ? work.session : undefined;
    if (session && work?.type === "session" && work.act === "start") {
      if (open) open.over = true;
      open = undefined;
      latest = 0;
      const { package: picked, coordinator, id } = session;
      if (picked && coordinator) {
        let then: Then | undefined;
        const end: End = {
          work: picked,
          coordinator: coordinator.name,
          at: Date.parse(session.end),
          until: revision,
          over: false,
          waited: () => {
            then ??= atEnd(asEnded(p, id, end), end, all.slice(0, all.indexOf(end)));
            return then;
          },
        };
        all.push(end);
        open = end;
      }
    }
    if (!open) continue;
    // A clock that is set back gives a session no more time than Hub has seen go by.
    latest = Math.max(latest, Date.parse(at));
    const finished = !!session?.finished;
    if (finished) open.at = Math.min(open.at, latest);
    if (finished || latest >= open.at) {
      open.over = true;
      open = undefined;
      continue;
    }
    if (session) open.at = Date.parse(session.end);
    open.until = revision;
  }
  return { all, latest: open ? latest : 0 };
});
/** A project as a session left it, under an ID of its own, by which what is worked out for it is kept. */
const asEnded = (p: Project, session: string, { until }: End): Project => ({
  ...p,
  id: `${p.id}/${session}`,
  revision: until,
  history: p.history.filter(({ revision }) => revision <= until),
});
/**
 * What waited in a session's work as it ended. `p` is the project as it was, and `before` are the
 * sessions before it. Whether an agent was silent is read from what it wrote in the hours before:
 * Hub keeps nothing of when it only read something.
 */
function atEnd(p: Project, { work, coordinator: name, at }: End, before: End[]): Then {
  const out = new Map<string, { theirs: boolean }>();
  const items = new Map<string, Item>();
  const wrote = new Set<string>();
  for (const { work: w, at: when, agent } of p.history) {
    if (w && "item" in w) items.set(w.item.id, w.item);
    if (agent && Date.parse(when) >= at - thereMs) wrote.add(agent);
  }
  const silent = (one: string) => !wrote.has(one);
  for (const item of items.values()) {
    if (item.stage === "Done" || setAside(item) || agentTasks(p).has(item.id)) continue;
    if (!inWork(item, items, work.items)) continue;
    const kept = !!keptFrom(p, item, before)?.theirs;
    const who = { agent: name, client: "", level: work.level, shared: true, closer: name, kept };
    const verify = openOn(p, item).some(({ kind }) => kind === "verify");
    const waits = verify || waitsWhere(p, item, items, who, { now: at - 1, silent });
    if (waits) out.set(item.id, { theirs: waits === true || onOwner(waits) });
  }
  return out;
}
/** Whether an item is some of the work picked for a session, or under it. */
export function inWork(
  item: Item,
  items: ReadonlyMap<string, Item>,
  picked: readonly string[],
): boolean {
  const seen = new Set<string>();
  for (let at: Item | undefined = item; at && !seen.has(at.id); ) {
    if (picked.includes(at.id)) return true;
    seen.add(at.id);
    at = at.parent ? items.get(at.parent) : undefined;
  }
  return false;
}
/** How some work stood when a session ended that it was in, and who coordinated that. */
export type Kept = {
  /** It waited for the owner, and not for an agent that Hub still heard from. */
  theirs: boolean;
  coordinator: string;
  /** The last entry before the end. */
  until: number;
};
function keptFrom(p: Project, item: Item, over: End[]): Kept | undefined {
  let kept: Kept | undefined;
  for (const { until, coordinator, waited } of over) {
    if (answeredAt(p, item.id) > until) continue;
    // Only what was at a check can have waited, or an epic or a milestone with everything done.
    const was = itemAt(p, item.id, until);
    if (!was || (was.stage !== "Review" && !wholeOf(p, item)) || was.stage === "Done") continue;
    const { theirs } = waited().get(item.id) ?? {};
    if (theirs !== undefined && (theirs || !kept?.theirs)) kept = { theirs, coordinator, until };
  }
  return kept;
}
/**
 * How some work stood when the last session ended that it was in, or undefined when nothing waited
 * then or the owner has answered since. What waited for the owner stays with them until they
 * answer, whatever the settings are that apply again: they were told that it came to them. What an
 * agent still had to check follows those settings. `now` is in milliseconds.
 */
export function keptSince(p: Project, item: Item, now: number): Kept | undefined {
  if (item.stage === "Done" || setAside(item)) return undefined;
  const { all, latest } = ends(p);
  if (!all.length) return undefined;
  const time = Math.max(now, latest);
  return keptFrom(
    p,
    item,
    all.filter(({ over, at }) => over || time >= at),
  );
}
