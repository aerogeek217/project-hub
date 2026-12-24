import type { Project } from "../contracts";
import type { Item, ReviewSetting } from "../contracts/work";
import type { AgentReviewRow } from "./checks";
import { requestRowId, sentBy } from "./checks";
import { onOwner, type WaitsOn, waitsOn } from "./coordinators";
import { itemKeys } from "./keys";
import { levelOf, partDelegated } from "./levels";
import {
  forCoordinator,
  isCheck,
  isSpot,
  openedBy,
  openOn,
  ownersToClose,
  type Request,
  withTheOwner,
} from "./requests";
import { wholeOf } from "./rounds";
import { agentTasks } from "./tiers";
import type { There } from "./trail";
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
    const shared = partDelegated(project, goesBy);
    for (const item of items.values()) {
      const request = item.stage === "Review" && openOn(project, item).find(forCoordinator);
      if (!request || agentTasks(project).has(item.id)) continue;
      const { level, coordinator: closer } = levelOf(project, item, items, goesBy);
      const kept = withTheOwner(project, item, { level, shared, closer });
      const theirs = level !== "delegated" || ownersToClose(project, item) || !!kept;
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
/**
 * What waits for the agent the owner chose to close work, or for one it was to ask first, and is
 * the owner's now (B138): neither has been heard from for hours, or the coordinator may not close
 * it, as with an epic it did all of. Unlike `leftWaiting` it counts as what needs them, so the
 * Inbox and every count of it are given the same rows. Oldest first, without what is on hold.
 * `there` is who with full access Hub has heard from.
 */
export function ownersNow(
  projects: Project[],
  { standard, there, now }: { standard: ReviewSetting | undefined; there: There; now: number },
): OwnersNow[] {
  const rows: OwnersNow[] = [];
  for (const project of projects) {
    const { items } = workspace(project);
    for (const item of items.values()) {
      if (item.hold) continue;
      const waits = waitsOn(project, item, items, { review: standard, now }, there);
      if (!waits || !onOwner(waits)) continue;
      const request = openOn(project, item).find(isCheck);
      const key = itemKeys(project).get(item.id);
      rows.push({
        id: requestRowId(project, request?.id ?? item.id),
        project,
        item,
        ...(key ? { key } : {}),
        ...(request ? { request } : {}),
        reviewer: waits.name,
        requester: request ? sentBy(project, request) : null,
        since: request?.at ?? wholeOf(project, item)?.settled ?? null,
        waits,
      });
    }
  }
  return rows.sort((a, b) => (a.since ?? "").localeCompare(b.since ?? ""));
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
/** What its button says. It opens the list of work that is with agents. */
export const leftButton = (rows: LeftWaiting[]) =>
  rows.length === 1 ? "Look at it" : "Look at them";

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
