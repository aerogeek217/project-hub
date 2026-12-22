import type { Project } from "../contracts";
import type { Item, ReviewSetting } from "../contracts/work";
import { levelFor } from "./levels";
import {
  forCoordinator,
  isSpot,
  leftToOwner,
  openOn,
  ownersToClose,
  type Request,
  requests,
} from "./requests";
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
    for (const item of items.values()) {
      const request = item.stage === "Review" && openOn(project, item).find(forCoordinator);
      const level = request && levelFor(project, item, items, standard);
      if (!request || !level) continue;
      const theirs =
        level !== "delegated" || ownersToClose(project, item) || !!leftToOwner(project, item);
      const late = now - Date.parse(request.at) > day;
      const nobody = coordinator === false ? "nobody" : late ? "late" : undefined;
      const why = theirs ? "yours" : nobody && item.hold ? "held" : nobody;
      if (why) rows.push({ project, item, request, since: request.at, why });
    }
  }
  return rows.sort((a, b) => a.since.localeCompare(b.since));
}
/** The quiet row's sentence. Undefined when there is nothing to say. */
export function leftWords(rows: LeftWaiting[]) {
  const [first] = rows;
  if (!first) return undefined;
  const one = rows.length === 1;
  const pieces = one ? "1 finished piece" : `${rows.length} finished pieces`;
  const wait = `${pieces} ${one ? "waits" : "wait"} for a coordinator`;
  if (rows.some(({ why }) => why !== first.why))
    return `${wait}. You may want to look at ${one ? "it" : "them"}.`;
  return {
    yours: `A coordinator still has ${pieces} that ${one ? "is" : "are"} yours to check.`,
    held: `${pieces} ${one ? "is" : "are"} on hold, so no coordinator can check ${one ? "it" : "them"}.`,
    nobody: `${wait}, and no agent that could check ${one ? "it" : "them"} is connected.`,
    late: `${pieces} ${one ? "has" : "have"} waited more than a day for a coordinator.`,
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
  const was = [...requests(p).values()].find(
    (one) => forCoordinator(one) && one.on === r.on && one.resolution?.revision === r.revision,
  );
  const by = r.by.agent;
  if (!was || !by) return undefined;
  return was.resolution?.outcome === "approved"
    ? `${by} looked at this and left it to you.`
    : `${by} did this and left it to you, with no other agent having looked at it.`;
}
