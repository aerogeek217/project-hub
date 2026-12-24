import type { Project } from "../contracts";
import type { Item, ReviewSetting } from "../contracts/work";
import type { AgentReviewRow } from "./checks";
import { requestRowId, sentBy } from "./checks";
import { asksFor, goesToCoordinator, namedGoes, waitsOn } from "./coordinators";
import { itemKeys } from "./keys";
import { closesItself, heard, noAgent, type Standard, whoAt } from "./levels";
import { perMoment } from "./moments";
import {
  agentMayClose,
  forCoordinator,
  isCheck,
  isSpot,
  openedBy,
  openOn,
  ownersToClose,
  type Request,
  withTheOwner,
} from "./requests";
import { returnsToTell } from "./returns";
import { wholeOf } from "./rounds";
import { agentTasks } from "./tiers";
import type { There } from "./trail";
import { onOwner, reviewSince, type WaitsOn } from "./waits";
import { workspace } from "./work";

/*
 * What the owner's screens say of work that waits for a coordinator (B63). It is out of Needs
 * you and its counts: `reviewText` in focus.ts calls it "Waiting for a coordinator", and
 * `uncheckedWords` in requests.ts says who closed it and on whose word. What the agents get
 * is in coordinators.ts.
 */

const day = 86_400_000;
/**
 * Why the owner may want to look at work that waits for a coordinator: it is theirs to check
 * by now, no agent that could check it is connected, or none has for more than a day. `held` is
 * either of the last two while the work is on hold, when no agent can check it.
 */
export type LeftWhy = "yours" | "held" | "nobody" | "late";
export type LeftWaiting = {
  project: Project;
  item: Item;
  request: Request;
  since: string;
  why: LeftWhy;
};
/**
 * The finished work nobody may come for, oldest first. A hold takes none of it out, since an
 * agent can put one on it too, and it would hide finished work from the owner. It only gives it
 * a reason of its own. `coordinator` is whether an agent with full access is connected, and
 * undefined while that isn't known, when nothing is said of it.
 */
export function leftWaiting(
  projects: Project[],
  {
    standard,
    coordinator,
    now,
  }: { standard: ReviewSetting | undefined; coordinator: boolean | undefined; now: number },
): LeftWaiting[] {
  const rows: LeftWaiting[] = [];
  for (const project of projects) {
    const { items } = workspace(project);
    const goesBy = { review: standard, now };
    for (const item of items.values()) {
      const request = item.stage === "Review" && openOn(project, item).find(forCoordinator);
      if (!request || agentTasks(project).has(item.id)) continue;
      const who = whoAt(project, item, items, goesBy, noAgent);
      const kept = ownersToClose(project, item) || !!withTheOwner(project, item, who);
      const theirs = who.level !== "delegated" || kept;
      const late = now - Date.parse(request.at) > day;
      const nobody = coordinator === false ? "nobody" : late ? "late" : undefined;
      const why = theirs ? "yours" : nobody && item.hold ? "held" : nobody;
      if (why) rows.push({ project, item, request, since: request.at, why });
    }
  }
  return rows.sort((a, b) => a.since.localeCompare(b.since));
}
/** Finished work only the owner can go on with, though no check of their own is open on it. */
export type OwnersNow = AgentReviewRow & { waits: WaitsOn };
function rowOf(project: Project, item: Item, waits: WaitsOn): OwnersNow {
  const request = openOn(project, item).find(isCheck);
  const key = itemKeys(project).get(item.id);
  const { done, settled } = wholeOf(project, item) ?? {};
  return {
    id: requestRowId(project, request?.id ?? item.id),
    project,
    item,
    ...(key ? { key } : {}),
    ...(request ? { request } : {}),
    reviewer: waits.name,
    requester: request ? sentBy(project, request) : done ? null : (item.worker?.name ?? null),
    since: request?.at ?? settled ?? reviewSince(project).get(item.id) ?? null,
    waits,
  };
}
/**
 * What waits for the agent the owner chose to close work, or for one it was to ask first, and is
 * the owner's now (B138): neither has been heard from for hours, or the coordinator may not close
 * it, as with an epic it did all of. So is work that waits for an agent by name which isn't there,
 * when no other can take it, also where they chose nobody (B89). Unlike `leftWaiting` it counts as
 * what needs them, so the Inbox and every count of it are given the same rows. Oldest first,
 * without what is on hold. `there` is who with full access Hub has heard from, and undefined while
 * that isn't known, when nobody is called silent.
 */
export function ownersNow(
  projects: Project[],
  {
    standard,
    there,
    now,
  }: { standard: ReviewSetting | undefined; there: There | undefined; now: number },
): OwnersNow[] {
  const by = JSON.stringify([standard, there]);
  const rows = projects.flatMap((project) =>
    keptOwners(project, now, by, () => {
      const { items } = workspace(project);
      return [...items.values()].flatMap((item) => {
        if (item.hold) return [];
        const waits = waitsOn(project, item, items, { review: standard, now }, there);
        return waits && onOwner(waits) ? [rowOf(project, item, waits)] : [];
      });
    }),
  );
  return rows.sort((a, b) => (a.since ?? "").localeCompare(b.since ?? ""));
}
const keptOwners = perMoment<OwnersNow[]>();
/**
 * Epics and milestones with everything in them done that other work comes before, where they would
 * wait for the agent the owner chose, or for the owner in its place (B138). Nobody can finish one
 * until then, so none is counted.
 */
export const wholesLater = (
  projects: Project[],
  standard: Standard,
  there: There | undefined,
): OwnersNow[] => {
  const by = JSON.stringify([standard.review, there]);
  return projects.flatMap((p) =>
    keptLater(p, standard.now, by, () => {
      const { items } = workspace(p);
      return [...items.values()].flatMap((item) => {
        const { kind, stage, dependencies } = item;
        if ((kind !== "Epic" && kind !== "Milestone") || stage === "Done") return [];
        const waits = dependencies.length ? waitsOn(p, item, items, standard, there) : undefined;
        return waits?.kind === "work" ? [rowOf(p, item, waits)] : [];
      });
    }),
  );
};
const keptLater = perMoment<OwnersNow[]>();
/**
 * Who checks work that names an agent, while it isn't the owner's: that agent, or the one the owner
 * chose where that has it by now. Where Hub doesn't hear from the one it names, it can be any that
 * coordinates.
 */
export function checkerOf(
  { project: p, item, reviewer, request }: AgentReviewRow,
  { standard, there }: { standard: Standard; there: There | undefined },
) {
  if (request && forCoordinator(request)) return reviewer;
  const { items } = workspace(p);
  const waits = waitsOn(p, item, items, standard, there);
  if (waits) return waits.name;
  return namedGoes(p, item, items, standard, there) === "others" ? "a coordinator" : reviewer;
}
/** The quiet row's sentence. Undefined when there is nothing to say. */
export function leftWords(rows: LeftWaiting[]) {
  const [first] = rows;
  if (!first) return undefined;
  const one = rows.length === 1;
  const issues = one ? "1 finished issue" : `${rows.length} finished issues`;
  const wait = `${issues} ${one ? "is" : "are"} waiting for a coordinator`;
  if (rows.some(({ why }) => why !== first.why))
    return `${wait}. You may want to look at ${one ? "it" : "them"}.`;
  return {
    yours: `${issues} ${one ? "is" : "are"} yours to check now, and no longer for a coordinator.`,
    held: `${issues} ${one ? "is" : "are"} on hold, so no coordinator can check ${one ? "it" : "them"}.`,
    nobody: `${wait}, but none is connected.`,
    late: `${issues} ${one ? "has" : "have"} been waiting for a coordinator for over a day.`,
  }[first.why];
}
/**
 * How a check came to the owner from a coordinator, for the check itself: who left it to them,
 * and whether that agent did the work. Undefined for any other check.
 */
export function handedWords(p: Project, r: Request) {
  if (r.kind !== "verify" || isSpot(r) || r.via !== "answer") return undefined;
  const was = openedBy(p, r);
  const by = r.by.agent;
  if (!was || !forCoordinator(was) || !by) return undefined;
  return was.resolution?.outcome === "approved"
    ? `${by} looked at this and left it to you.`
    : `${by} did this and left the check to you. No other agent has looked at it.`;
}
/** Whom work comes to for its next check. */
export type Again =
  | { by: "owner" }
  /** The agent the owner chose. `away` is while it isn't there. */
  | { by: "coordinator"; name: string; away: boolean }
  /** An agent that is asked first, and the one they chose where the work goes on to that. */
  | { by: "reviewer"; name: string; after?: string };
/**
 * Who checks some work next, once the owner has sent it back and an agent sends it again, as things
 * stand, where they chose who closes it (B138). Undefined where they chose nobody, and for a bug
 * that needs no check of its own then. It asks what `review` itself goes by.
 */
export function checksAgain(
  p: Project,
  item: Item,
  standard: Standard,
  there: There | undefined,
): Again | undefined {
  const last = p.history.at(-1);
  if (!last) return undefined;
  const revision = p.revision + 1;
  const { check: _check, stageId: _stage, ...rest } = item;
  const back: Item = { ...rest, revision, stage: "Doing", lease: null };
  const { agent: _agent, session: _session, ...entry } = last;
  const resolve = openOn(p, item)
    .filter(isCheck)
    .map(({ id }) => ({ id, outcome: "changes" as const }));
  const work = { type: "return" as const, item: back, resolve };
  // As their answer leaves it, under an ID of its own, by which what is worked out for it is kept.
  const next: Project = {
    ...p,
    id: `${p.id}/back/${item.id}`,
    revision,
    history: [...p.history, { ...entry, actor: "Owner", revision, work }],
  };
  const { items } = workspace(next);
  const who = whoAt(next, back, items, standard, { agent: back.worker?.name ?? "", client: "" });
  const { closer } = who;
  if (closer === undefined || closesItself(next, back, items, standard)) return undefined;
  const silent = (name: string) => there !== undefined && !heard(there, name);
  const lead: Again = { by: "coordinator", name: closer, away: silent(closer) };
  // It waits for that agent again once everything in it is done, and nobody has to send it.
  if (wholeOf(next, back)) {
    const { hold: _hold, ...free } = back;
    const may = agentMayClose(next, free, { ...who, agent: closer }, { claimed: false });
    return may.ok ? lead : { by: "owner" };
  }
  // A person asks no agent, and agents have sent it back as often as the owner allows (B117).
  if (back.worker?.kind === "Human" || returnsToTell(next, back.id).length) return { by: "owner" };
  const is: Item = { ...back, revision: revision + 1, stage: "Review" };
  // As if the one they chose were there. `away` says when it isn't.
  const known = [...(there ?? []), { name: closer, sessions: [] }];
  const heardOf = { concerns: undefined, connected: undefined, there: known };
  const goes = goesToCoordinator(next, is, who, heardOf);
  const asks = asksFor(next, { was: back, is }, who, heardOf);
  if (asks?.kind === "Agent" && !silent(asks.name))
    return { by: "reviewer", name: asks.name, ...(goes && !lead.away ? { after: closer } : {}) };
  return asks && goes ? lead : { by: "owner" };
}
