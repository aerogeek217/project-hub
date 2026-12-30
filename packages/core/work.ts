import { extended, type Project } from "../contracts";
import type { WaitEnds } from "../contracts/news";
import {
  type CriterionReport,
  drawsNothing,
  hiddenText,
  inert,
  type Raise,
  type Resolution,
} from "../contracts/requests";
import {
  type Requirement,
  type RequirementFields,
  requirementLimits,
} from "../contracts/requirements";
import {
  type DocumentEntry,
  folded,
  type Item,
  orderMost,
  type WorkCommand,
  type WorkEvent,
  type WorkInput,
  workCommand,
  workFields,
} from "../contracts/work";
import { withAdvice } from "./advice";
import {
  AssignmentError,
  assignmentWords,
  gateWords,
  lastHolder,
  leaseMs,
  nextAssignment,
  startAssignment,
  type TimeGate,
  takenFrom,
  timeEnds,
  timeGate,
  unstarted,
} from "./assignments";
import { blockedBy, landed } from "./blockers";
import { freed, givenAway, losesMark, markWrong } from "./computerOnly";
import { asksFor, helperWords, helperWrong, lateWords, passesOn, standsIn } from "./coordinators";
import { type Groomed, GroomRefused, groomed } from "./groom";
import { imageFolders, imageKeys, imagesWrong, keptOf, namedByHub, picturesOn } from "./images";
import { author, by, Conflict, clip, details, holderSession, keyIn } from "./index";
import { itemKeys } from "./keys";
import { begunUnderLater, heldByEpicWords } from "./later";
import {
  byHandWords,
  closesItself as closesByReview,
  fixCloses,
  heard,
  type Judged,
  levelOf,
  levelWords,
  levelWrong,
  loosened,
  noteMissing,
  owed,
  packageWrong,
  pickable,
  planWrong,
  type Standard,
  startBars,
  stillOwed,
  stricter,
  unplanned,
  whoAt,
} from "./levels";
import { hubNames } from "./names";
import { askWrong, namedItself, namingWrong } from "./naming";
import { isPlan, planChoice, planOver, planWords } from "./plans";
import { closedSays } from "./reach";
import {
  agentMayClose,
  answerOwed,
  closerWords,
  closesHere,
  concernLost,
  concernText,
  coordinatorWords,
  crowded,
  decisionBody,
  deliveredNow,
  didWork,
  finishedWords,
  forCoordinator,
  grantOf,
  heldWords,
  isCheck,
  isSpot,
  itsOwnWords,
  ledItself,
  listed,
  mayReview,
  namesItsOwn,
  openOn,
  ownWork,
  problemsBefore,
  type Request,
  reportedOn,
  requests,
  reviewersIn,
  reviewsOpenWords,
  roundCounts,
  spotOn,
  theirReviewWords,
  twoReviewsWords,
  type Who,
  withProblems,
  workedAs,
  yourReviewWords,
} from "./requests";
import {
  finishedBy,
  lastPieceOf,
  ownIdHolder,
  type RequirementView,
  requirementKey,
  requirements,
  sameText,
  spaced,
  withChange,
} from "./requirements";
import { agentReturns, backTooOften, returnsWords } from "./returns";
import { wholeOf } from "./rounds";
import {
  agentTasks,
  ownerOf,
  perObject,
  setAside,
  takenIn,
  tierMove,
  waitsInTriage,
} from "./tiers";
import {
  hubKept,
  mergedInto,
  outOfPlan,
  ownersAway,
  ownersIn,
  trailOf,
  untaken,
  waitsAbove,
} from "./trail";
import {
  adviceNote,
  agentTriage,
  answered,
  answeredWords,
  joinsPackage,
  ownersWords,
  ownerTriage,
  recorded,
  type TriageCall,
  textWrong,
  tooMany,
  triageWords,
  untakenWords,
  within,
} from "./triage";
import { dayBefore, undoable, undoEntries, undoWords } from "./undo";
import {
  claimWait,
  cutWait,
  isOwnerName,
  nameIn,
  settled,
  waitCut,
  waitEnded,
  wakeWait,
} from "./wakeUps";
import { nextSession, projectSessions, SessionError, sessionWords } from "./workSession";

export class WorkError extends Error {
  constructor(
    public reason:
      | "cycle"
      | "blocked"
      | "held"
      | "reserved"
      | "unscoped"
      | "mismatch"
      | "started"
      // Another work session is open; this one has ended (PH-2).
      | "open"
      | "over"
      // The owner paused the work session this item is timed in (PH-4).
      | "sessionPaused"
      | "claimed"
      | "expired"
      | "invalid"
      // Not yours to answer, raise or close; too many open requests (B60).
      | "forbidden"
      | "limited",
    /** The prerequisites still open, for `blocked` (B70). */
    public unmet?: string[],
    /** The hold's reason, for `held` (B70). */
    public hold?: string,
    /** The reservations in the way, for `reserved` (B72). */
    public conflicts?: Reservation[],
    /** Why, in plain words, for `forbidden`, some `invalid` and every session refusal (B60, PH-2). */
    public why?: string,
    /** When the item's time ends or ended, for `over` and `sessionPaused` on timed work (PH-4). */
    public gate?: TimeGate,
  ) {
    super(reason);
  }
}
export const workspace = perObject((p: Project) => {
  const items = new Map<string, Item>();
  const documents = new Map<string, DocumentEntry>();
  for (const { work } of p.history) {
    if (!work) continue;
    if (work.type === "document") documents.set(work.document.id, work.document);
    else if ("item" in work) items.set(work.item.id, work.item);
  }
  return { items, documents } as {
    readonly items: ReadonlyMap<string, Item>;
    readonly documents: ReadonlyMap<string, DocumentEntry>;
  };
});
export { blockedBy, leaseMs };
/** Item IDs of the newest Next up order event, or none. */
export const nextUpOrder = (p: Project) => ordersOf(p).next().value ?? [];
/** Every order someone set, the newest first. */
function* ordersOf(p: Pick<Project, "history">) {
  for (let i = p.history.length - 1; i >= 0; i--) {
    const work = p.history[i]?.work;
    if (work?.type === "order") yield work.ids;
  }
}
/**
 * The order to go by: the newest one, and then what fell out of it. An order has `orderMost` places,
 * so when it is full, whatever is put in it pushes the last one out, which then comes right after.
 */
export function orderKept(p: Pick<Project, "history">) {
  const kept = new Set<string>();
  for (const ids of ordersOf(p)) {
    for (const id of ids) kept.add(id);
    if (ids.length < orderMost) break;
  }
  return [...kept];
}
/**
 * The live claims on an item and on the subtasks above it, up to and including
 * their issue, nearest first (B59).
 */
export function claimsAbove(item: Item, items: ReadonlyMap<string, Item>, now: Date) {
  const claims: NonNullable<Item["lease"]>[] = [];
  const seen = new Set<string>();
  let current: Item | undefined = item;
  while (current && !seen.has(current.id)) {
    if (current.kind !== "Issue" && current.kind !== "Subtask") break;
    seen.add(current.id);
    if (current.lease && Date.parse(current.lease.until) > now.getTime())
      claims.push(current.lease);
    if (current.kind === "Issue") break;
    current = current.parent ? items.get(current.parent) : undefined;
  }
  return claims;
}
/** The live claim that covers work under an item: the nearest of `claimsAbove` (B59). */
export function coveringClaim(item: Item, items: ReadonlyMap<string, Item>, now: Date) {
  return claimsAbove(item, items, now)[0] ?? null;
}
/**
 * Retests that name another candidate than their prerequisite delivered, so
 * they need a fresh check: in Review, where none recorded counts too, and
 * after Done when one was recorded. The retest's own stage does not matter: a
 * finished one that passed on something else is flagged as well (B74).
 */
export function recheck(item: Item, items: ReadonlyMap<string, Item>) {
  return item.retests.flatMap(({ dependency, candidate }) => {
    const dep = items.get(dependency);
    const delivered = dep?.candidate ?? null;
    const compared = dep?.stage === "Review" || (dep?.stage === "Done" && delivered !== null);
    return compared && delivered !== candidate ? [{ dependency, candidate, delivered }] : [];
  });
}
/**
 * Whether time lets work on an item start or go on (PH-4). An agent's task goes
 * by the owner's work it is a step of, as it has no assignment of its own.
 */
export function gateOf(p: Project, item: Item, items: ReadonlyMap<string, Item>, now: Date) {
  return timeGate(p, ownerOf(item, items, agentTasks(p)), now);
}
/** The same for a start by an agent, which also waits for the work above a step to start (PH-4). */
function refuseEarly(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  now: Date,
  filing = false,
) {
  const tasks = agentTasks(p);
  refuseTime(gateOf(p, item, items, now));
  // `item` may be the work a new step goes under, or the step itself.
  const step = tasks.has(item.id) || filing;
  if (step && unstarted(item, items, tasks)) throw refused("forbidden", why.stepFirst);
}
function refuseTime(gate: TimeGate | null) {
  if (gate)
    throw new WorkError(gate.reason, undefined, undefined, undefined, gateWords(gate), gate);
}
function refuseBlocked(item: Item, items: ReadonlyMap<string, Item>) {
  const unmet = blockedBy(item, items);
  if (unmet.length) throw new WorkError("blocked", unmet);
}
/** Whether work must declare its resources before it starts: the newest `scope` entry (B72). */
export function scopeRequired(p: Project) {
  for (let i = p.history.length - 1; i >= 0; i--) {
    const work = p.history[i]?.work;
    if (work?.type === "scope") return work.required;
  }
  return false;
}
/** A parent overlaps its children. Segments compare whole, without regard to case (B72). */
export function overlap(a: string, b: string) {
  const x = folded(a).split("/");
  const y = folded(b).split("/");
  return x.slice(0, y.length).every((segment, i) => segment === y[i]);
}
/** Whether `next` still covers everything in `held`: each entry itself or a parent of it. */
function covers(next: string[], held: string[]) {
  return held.every((h) => {
    const y = folded(h).split("/");
    return next.some((n) => {
      const x = folded(n).split("/");
      return x.length <= y.length && x.every((segment, i) => segment === y[i]);
    });
  });
}
/**
 * A live claim keeps what it protects. While work is claimed and under way,
 * only its holder changes what it holds, and only to add to it: narrowing,
 * replacing, clearing or releasing the reservation waits for a release, so
 * nothing starts on a file the holder may still be editing (B75).
 */
function keepLiveScope(current: Item, item: Item, live: Item["lease"], client: string) {
  // Finishing or shelving the work ends its reservation, which is the holder's to do.
  if (!live || (item.stage !== "Doing" && item.stage !== "Review")) return;
  const before = reserved(current);
  const after = reserved(item);
  if (before.map(folded).sort().join("\n") === after.map(folded).sort().join("\n")) return;
  if (live.client !== client) throw new WorkError("claimed");
  if (!covers(after, before)) throw refused("claimed", why.onlyAdds);
}
/**
 * What an item holds: its declared resources from the moment it starts, through
 * Review, rework and a lapsed lease, until it is Done, back in To do, or its
 * reservation is released by hand (B72, ADR 0047).
 */
export function reserved(item: Item) {
  const started = item.stage === "Doing" || item.stage === "Review";
  return started && !item.unreserved ? (item.resources ?? []) : [];
}
/** Another item's reservation, and the resource of yours that it overlaps. */
export type Reservation = { id: string; resource: string; yours: string };
/** The work above an item, up to and including its issue, nearest first (B59). */
export function workAbove(item: Item, items: ReadonlyMap<string, Item>) {
  const above: Item[] = [];
  const seen = new Set([item.id]);
  let current = item.parent ? items.get(item.parent) : undefined;
  while (current && !seen.has(current.id)) {
    if (current.kind !== "Issue" && current.kind !== "Subtask") break;
    seen.add(current.id);
    above.push(current);
    if (current.kind === "Issue") break;
    current = current.parent ? items.get(current.parent) : undefined;
  }
  return above;
}
/**
 * What decides whether two reservations are one piece of work, and when (B59,
 * B72). `owner` is a write, or a view, from the owner's own path.
 */
export type Sharing = { agent: ReadonlySet<string>; now: number; owner?: boolean };
export function sharing(p: Project, now = Date.now(), owner = false): Sharing {
  return { agent: agentTasks(p), now, ...(owner ? { owner } : {}) };
}
/** The session of an item's live claim; a claim being made is already its lease. */
function liveClaim(item: Item, now: number) {
  return item.lease && Date.parse(item.lease.until) > now ? item.lease.client : undefined;
}
/**
 * Whether two items are one piece of work: an agent task, or a bug a failed
 * check filed (B60), and the work above it, up to the issue. They share a
 * reservation unless a different session
 * holds a live claim on the other one. A lapsed or released claim, or none,
 * shares, so a new session can take up an issue and its tasks once the old
 * one has gone. Reads, which do not know who will claim, count an overlap
 * only while the other item's claim is live. The owner is the authority: the
 * owner's own writes always share, so Take over is never refused by the
 * agent's own task or issue (B59, B72).
 */
function oneWork(a: Item, b: Item, items: ReadonlyMap<string, Item>, share: Sharing) {
  const under = (task: Item, other: Item) =>
    (share.agent.has(task.id) || task.found !== undefined) &&
    workAbove(task, items).some((i) => i.id === other.id);
  if (!under(a, b) && !under(b, a)) return false;
  if (share.owner) return true;
  const theirs = liveClaim(b, share.now);
  return theirs === undefined || theirs === liveClaim(a, share.now);
}
/**
 * Reservations of other items that overlap what this item writes, one per
 * reserved resource. With `share`, an agent task and the work above it share
 * theirs unless another session holds a live claim on the other (B59).
 */
export function reservedBy(item: Item, items: ReadonlyMap<string, Item>, share?: Sharing) {
  const out: Reservation[] = [];
  if (!item.resources?.length) return out;
  for (const other of items.values()) {
    if (other.id === item.id) continue;
    const held = reserved(other);
    if (!held.length || (share && oneWork(item, other, items, share))) continue;
    for (const resource of held) {
      const yours = item.resources.find((mine) => overlap(mine, resource));
      if (yours !== undefined) out.push({ id: other.id, resource, yours });
    }
  }
  return out;
}
function refuseReserved(item: Item, items: ReadonlyMap<string, Item>, share: Sharing) {
  const conflicts = reservedBy(item, items, share);
  if (conflicts.length) throw new WorkError("reserved", undefined, undefined, conflicts);
}
/** The owner's hold on the work above an agent task, nearest first, as `list` and `inspect` report it. */
export function heldAbove(
  item: Item,
  items: ReadonlyMap<string, Item>,
  agent: ReadonlySet<string>,
) {
  if (!agent.has(item.id)) return undefined;
  return workAbove(item, items).find((i) => i.hold && i.stage !== "Done")?.hold;
}
/**
 * The owner's holds on the work around agent tasks (B59, B70). A hold refuses
 * new claims beneath it, except by the session holding the live claim on the
 * held item. A live claim already in hand keeps working: its holder can
 * progress, review, release, and add or close tasks beneath the item it holds,
 * as long as that claim sits at or below the held item.
 *
 * `chain` runs from the item worked on, or a new task's parent, up to its
 * issue. `inHand` is the index in `chain` of the live claim the work goes on
 * under, or undefined for a new claim. Gives the reason of the nearest hold
 * that bars `client`.
 */
export function holdBarring(chain: Item[], client: string, now: Date, inHand?: number) {
  return chain.find(
    (held, i) =>
      held.hold &&
      held.stage !== "Done" &&
      !(inHand !== undefined && inHand <= i) &&
      liveClaim(held, now.getTime()) !== client,
  )?.hold;
}
/** Where in `chain` the nearest live claim is, the one work beneath it goes on under. */
export function claimInHand(chain: Item[], now: Date) {
  const i = chain.findIndex((item) => liveClaim(item, now.getTime()) !== undefined);
  return i < 0 ? undefined : i;
}
/** `previous` is the item before this write; a new item has none. */
function validate(
  item: Item,
  items: Map<string, Item>,
  required: boolean,
  share: Sharing,
  previous?: Item,
) {
  items.set(item.id, item);
  if (
    (item.start && item.due && item.start > item.due) ||
    new Set(item.dependencies).size !== item.dependencies.length ||
    // A retest names a prerequisite of this item, once.
    new Set(item.retests.map((r) => r.dependency)).size !== item.retests.length ||
    item.retests.some((r) => !item.dependencies.includes(r.dependency))
  )
    throw new WorkError("invalid");
  if (
    item.milestone &&
    (items.get(item.milestone)?.kind !== "Milestone" || item.kind === "Milestone")
  )
    throw new WorkError("invalid");
  if (item.kind === "Subtask" && !item.parent) throw new WorkError("invalid");
  // The edited node is the only possible entry point for a new cycle.
  for (const edges of [(i: Item) => (i.parent ? [i.parent] : []), (i: Item) => i.dependencies]) {
    const stack = [...edges(item)];
    const visited = new Set<string>();
    while (stack.length) {
      const id = stack.pop();
      if (!id || visited.has(id)) continue;
      if (id === item.id) throw new WorkError("cycle");
      visited.add(id);
      const other = items.get(id);
      if (!other) throw new WorkError("invalid");
      stack.push(...edges(other));
    }
  }
  // What a new prerequisite waits for counts where it was merged into other work as well, so that
  // two agents' work never waits for each other. Only then: the owner may merge what does (B64).
  const needs = (i: Item) => i.dependencies.map((id) => landed(id, items));
  const known = new Set(previous?.dependencies);
  const waits = item.dependencies
    .filter((id) => !known.has(id))
    .map((id) => landed(id, items))
    .filter((id) => id !== item.id);
  const passed = new Set<string>();
  while (waits.length) {
    const id = waits.pop() as string;
    if (id === item.id) throw new WorkError("cycle");
    const other = items.get(id);
    if (passed.has(id) || !other) continue;
    passed.add(id);
    waits.push(...needs(other).filter((one) => one !== id));
  }
  // Prerequisites are checked when work starts or its prerequisites change, not
  // on every write: a prerequisite may reopen for rework without stranding the
  // work in hand (B52). A claim checks them as well, in `update` (B70).
  const deps = (i: Item) =>
    [...i.dependencies].sort().join() +
    "|" +
    i.retests
      .map((r) => r.dependency)
      .sort()
      .join();
  const leavingToDo = item.stage !== "To do" && (!previous || previous.stage === "To do");
  // A hold stops work from starting and from being accepted as Done. It does
  // not interrupt work in hand: the holder may still report, review and release.
  if (item.hold && (leavingToDo || item.stage === "Done"))
    throw new WorkError("held", undefined, item.hold);
  if (item.stage !== "To do" && (leavingToDo || (previous && deps(previous) !== deps(item))))
    refuseBlocked(item, items);
  // Under the project's rule, work does not start, or carry on, with an unknown scope.
  const started = item.stage === "Doing" || item.stage === "Review";
  if (
    required &&
    started &&
    item.resources === undefined &&
    (leavingToDo || previous?.resources !== undefined)
  )
    throw new WorkError("unscoped");
  // Whatever the item newly holds is checked against the other reservations:
  // a start, a wider scope, or a scope declared on work under way (B72).
  const holds = (i?: Item) => (i ? reserved(i).map(folded).sort().join("\n") : "");
  if (holds(item) && holds(item) !== holds(previous)) refuseReserved(item, items, share);
}
const held = new Set(["claim", "progress", "review", "release", "handoff"]);
/** A review sent back and not yet taken up: when, by whom and for whom. */
export type Returned = {
  revision: number;
  by: string;
  to: { worker: string | null; session: string | null };
};
/**
 * Reviews returned for corrections that nobody has claimed since, by item.
 * `to` is the worker and the last session that held the item, so the right
 * session can pick it up, though any may (B73).
 */
export function returned(p: Project) {
  const pending = new Map<string, Returned>();
  const sessions = new Map<string, string>();
  for (const entry of p.history) {
    const work = entry.work;
    if (!work || !("item" in work)) continue;
    const { id, stage, worker } = work.item;
    if (work.type === "return")
      pending.set(id, {
        revision: entry.revision,
        by: author(entry),
        to: { worker: worker?.name ?? null, session: sessions.get(id) ?? null },
      });
    else if (work.type === "claim" || stage !== "Doing") pending.delete(id);
    if (entry.session && held.has(work.type)) sessions.set(id, entry.session);
  }
  return pending;
}
/**
 * The return that sent an item back and still stands: nobody has handed the work in again. Unlike
 * `returned` it outlasts the claim, since whoever has the work now corrects it by that (B171).
 */
export function sentBack(p: Project, id: string) {
  let back: { entry: Project["history"][number]; note: string | undefined } | undefined;
  for (const entry of p.history) {
    const { work } = entry;
    if (!work || !("item" in work) || work.item.id !== id) continue;
    if (work.type === "return") back = { entry, note: work.note };
    else if (work.item.stage === "Review" || work.item.stage === "Done") back = undefined;
  }
  return back;
}
/** Why an agent's write is refused, in plain words, beside the reason itself (B60). */
const why = {
  decisionHold: "This work waits for the owner's decision. Only the owner lifts that hold.",
  fileDone:
    "An agent can't file the owner's work already in review or done. File it to do, then claim it and send it to review.",
  fileMarked: "Only the owner marks work to review themselves. File it without ownerCheck.",
  filePictures: "Only the owner adds pictures to a bug. Describe what you saw in words.",
  fileFirst:
    "Only the owner puts a bug first in the backlog. Send it to triage with issue, and say there how urgent it is.",
  fileParked:
    "Only the owner parks something from the start. Send it to triage with suggest: true.",
  fileOrigin:
    "origin goes with suggest. It says whether what waits in triage is a report or an idea.",
  becomesTask:
    "This move would make the owner's work an agent's task, which closes without the owner's review. Add your own step with task instead.",
  finishedTask:
    "This move would make an agent's task the owner's work already in review or done, which skips the owner's review. Move it only before that.",
  dismissMarked:
    "The owner wants to review this item themselves, so only the owner can dismiss it.",
  reviewAsker: "Another agent than the one that did the work must ask for a review of it.",
  reviewWorker: "Another agent than the one that did the work must review it.",
  reviewSelf: "Name another agent than yourself to review it.",
  reviewsLimited:
    "There are too many open requests here to add a review. Wait until one is settled or ends first.",
  reviewMoved: "This work is no longer in review, so its review can't be approved.",
  adviceOwn:
    "against is advice on what another agent did. This is your own work, so say in the note what speaks against approving it, or return it.",
  imagesNowhere:
    "This closes the work at once, without a review, so nobody would see these images. Send it without them, and name them when you send the work above it to review.",
  requirementWrite:
    "Only the owner writes, accepts, defers or drops a requirement. Propose it instead.",
  requirementSettle: "Only the owner settles what is proposed for a requirement.",
  requirementPropose: "Agents propose requirements. Yours are written, not proposed.",
  otherProposal: "This proposal isn't the one you answered. Read it again.",
  noProposal: "This requirement has no open proposal.",
  dropOrKeep:
    "A proposed requirement is accepted or dropped, and a proposed change is accepted or not.",
  capability: "A capability is a top-level epic in this project.",
  requirementFrom: "The document or issue this came from isn't in this project.",
  unlink: "Only the owner removes a link between work and a requirement.",
  linkOpen:
    "An agent links only open work to a requirement. Only the owner links work that is done, parked or dropped.",
  linkKind: "Link an issue or a subtask to a requirement, not an epic or a milestone.",
  stepFirst:
    "The work above this step has a time limit that starts when that work is claimed. Claim it first, then this step.",
  linkTask: "Link the owner's work above an agent's task to a requirement, not the task.",
  linkSame: "That changes nothing about its links.",
  noRequirement: "One of these is not a requirement in this project.",
  dismissLinked: "This work is linked to a requirement, so only the owner can dismiss it.",
  acceptLinked: "This work is linked to a requirement, so only the owner can take it in.",
  linkedTask:
    "This task is linked to a requirement, so only the owner can move it among their work.",
  requirementCheck: "Only the owner says whether a requirement is met.",
  noCheck: "One of these isn't waiting for your review.",
  sameFollowUp: "Two of these follow-ups have the same ID.",
  takenBack:
    "The owner took this work back from you or assigned it to someone else. Leave it, with your steps under it, unless they ask you to go on.",
  ranOut:
    "Your claim has run out. Inspect the item, and if nobody else has it, claim it again and send this once more.",
  unclaimed:
    "You have no claim on this now. Inspect the item, and if nobody else has it, claim it and send this once more.",
  yours: "You have this already. progress renews your claim.",
  onlyAdds:
    "While you have a claim on this, you can only add to what it writes. Take something out once you have released it.",
  handOver: "While you have a claim on this, give it to someone else with handoff.",
  waitOwner: "Only an agent says what it waits for. Write a comment instead.",
  waitStep:
    "This is a step of an agent's work. Say what you wait for on the issue above it, which keeps that and its steps.",
  waitStage:
    "Only work in Doing waits for a wake-up. Release this without wait, and whoever has it next goes on.",
  noWait: "This isn't waiting for a wake-up, so there's nothing to end.",
  otherWait: "That wait is over, and this is now waiting for something else.",
  noSuchWait:
    "No wait here began at that time. The reply to release gives it as since, and so do queue and inspect.",
  claimBug:
    "Claim this bug first. It goes to the owner for review, which needs your claim on the bug itself, not on the work above it.",
} as const;
/** Why nobody ends the wait of an agent that keeps the work meanwhile, or that has it by now (B182). */
const whyWaits = ({ worker, wait }: Item) =>
  wait?.kind === "claim"
    ? `${worker?.name ?? "Someone"} still has this and will continue once the wait is over. Only whoever has it can end the wait sooner, with progress.`
    : `${worker?.name ?? "Someone"} is working on this, so there's no wait to end.`;
/** Whether some work ever waited from that moment on, also while an agent kept it (B186). */
const waitedFrom = (p: Pick<Project, "history">, id: string, at: string) =>
  p.history.some(({ work: now, undone }) => {
    const work = undone?.work ?? now;
    if (!work || !("item" in work) || work.item.id !== id) return false;
    return work.item.wait?.at === at;
  });
/** That there is no wait to end, or not the one that was meant. A program goes by `cause` (B186). */
const nothingEnds = (cause: WaitEnds, why: string) =>
  Object.assign(refused("invalid", why), { cause });
/** That the owner took some work, or what is above it, from whoever held it (B151). */
export const takenBack = (
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  client: string,
) =>
  [item, ...workAbove(item, items)].some((i) => takenFrom(p, i) === client)
    ? why.takenBack
    : undefined;
/** Refuses an agent that has no claim any more, and says what became of it and what to do now. */
export function claimGone(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  client: string,
  now: Date,
) {
  // Nobody is told to claim what they can't have (B191).
  const closed = closedSays(p, client, item, items, now.getTime());
  if (closed) return refused("forbidden", closed);
  const had = [item, ...workAbove(item, items)].some((i) => lastHolder(p, i) === client);
  const says = takenBack(p, item, items, client) ?? (had ? why.ranOut : why.unclaimed);
  return refused("expired", says);
}
/** Why an agent's step can't report a concern under work the owner is done with (B63). */
const concernUnseen = (key: string, how: string, held: boolean) =>
  `${key} above this ${how}, so the owner wouldn't see this problem. File it with issue, and leave that to the owner with triage and leave: true. ${held ? "This is on hold as well, so once the hold is lifted," : "Then"} send this review again without it.`;
/** Why an agent can't put away or move what a reported problem reaches the owner by (B63). */
function concernKept(p: Project, lost: NonNullable<ReturnType<typeof concernLost>>, away: boolean) {
  const { on, step, concerns } = lost;
  const keys = itemKeys(p);
  const [key, said] = [keys.get(on.id) ?? on.id, concernText(concerns)];
  if (!away) {
    const from = keys.get(step ?? on.id);
    const again = step ? `the review of ${from}` : "its review";
    return `${from} reported ${said}, and the owner sees that on ${key}. Leave it there. Or once it's settled, claim ${key} and send ${again} again without it.`;
  }
  const who = step ? `A step under ${key}` : `The last review of ${key}`;
  return `${who} reported ${said}, so only the owner drops it. Send it to review, or ask them with decide.`;
}
/** A refusal that says why. */
export const refused = (
  reason: "forbidden" | "limited" | "invalid" | "expired" | "claimed",
  words: string,
) => new WorkError(reason, undefined, undefined, undefined, words);
/** The text a Decide carries. */
function decideTexts(d: NonNullable<Raise["decide"]>) {
  return [
    d.question,
    d.why,
    d.fallback,
    ...d.options.flatMap((o) => [o.title, o.for, o.against, o.effort]),
  ];
}
/** A new item's fields, with the contract's defaults and no declared resources (B60). */
function newFields(fields: Extract<WorkInput, { type: "create" }>["fields"]) {
  const { resources: _unknown, computerOnly: _no, ...rest } = workFields.parse(fields);
  return rest;
}
/**
 * Refuses a new link on work that can't have one: from an agent, work that is done, parked or
 * dismissed, since a link that finished a requirement at once would pass by the owner's
 * check. From anyone, a kind that never counts, and an agent's `task` (B62).
 */
function linkable(item: Item, task: boolean, owner: boolean) {
  if (!owner && (item.stage === "Done" || setAside(item))) throw refused("forbidden", why.linkOpen);
  if (item.kind !== "Issue" && item.kind !== "Subtask") throw refused("invalid", why.linkKind);
  if (task) throw refused("invalid", why.linkTask);
}
/** The links that `add` gives an item, on top of those it `keeps`, or why it can't have them (B62). */
function linked(
  p: Project,
  records: ReadonlyMap<string, RequirementView>,
  keeps: string[],
  add: string[],
  owner: boolean,
) {
  for (const id of add) {
    const view = records.get(id);
    if (!view) throw refused("invalid", why.noRequirement);
    const { state } = view.record;
    if (state === "deferred" || state === "dropped")
      throw refused(
        "invalid",
        `${requirementKey(p, view)} is ${state}, so nothing new can be linked to it.`,
      );
  }
  // An agent leaves room for the owner's.
  const { cites, citesByAgents } = requirementLimits;
  if (keeps.length + add.length > (owner ? cites : citesByAgents))
    throw refused(
      "limited",
      owner
        ? `An issue can have up to ${cites} requirements.`
        : `An agent can bring an item to at most ${citesByAgents} requirements.`,
    );
  return [...keeps, ...add];
}
/**
 * The links of work after a review that reports on criteria: evidence for a
 * requirement links the work to it, when an agent could link it there. Each report
 * is on a criterion the requirement has now, or the owner would read it beside another.
 */
function linksReported(
  p: Project,
  records: ReadonlyMap<string, RequirementView>,
  item: Item,
  task: boolean,
  reports: readonly CriterionReport[],
) {
  const { cites: had = [] } = item;
  for (const { requirement, criterion } of reports) {
    const view = records.get(requirement);
    if (!view) throw refused("invalid", why.noRequirement);
    if (!view.record.criteria.some((c) => c.n === criterion))
      throw refused("invalid", `${requirementKey(p, view)} has no criterion ${criterion}.`);
  }
  const add = [...new Set(reports.map((r) => r.requirement))].filter((id) => !had.includes(id));
  if (!add.length) return had;
  linkable(item, task, false);
  return linked(p, records, had, add, false);
}
/** All the owner says of a requirement, but for its state, to tell a change from none. */
export const factsOf = ({ title, statement, criteria, for: who, capability, ref }: Requirement) =>
  JSON.stringify([title, statement, criteria.map((c) => [c.n, c.text]), who, capability, ref]);
type RequirementCommand = Extract<
  WorkCommand["action"],
  { type: "requirement" | "propose" | "settle" }
>;
/** The command with its text and its reason as they are kept: never several blank lines in a row. */
function tidied(a: RequirementCommand): RequirementCommand {
  const { statement, criteria, ...rest } = a.fields ?? {};
  const fields: RequirementFields = {
    ...rest,
    ...(statement === undefined ? {} : { statement: statement && spaced(statement) }),
    ...(criteria
      ? {
          criteria: criteria.map(({ text, ...c }) =>
            text === undefined ? c : { ...c, text: spaced(text) },
          ),
        }
      : {}),
  };
  const more = a.fields ? { fields } : {};
  if (a.type === "propose") return { ...a, fields, why: spaced(a.why) };
  return { ...a, ...more, ...(a.note === undefined ? {} : { note: spaced(a.note) }) };
}
/**
 * An entry about a requirement (B62). The owner writes one, changes it, defers,
 * drops or brings it back, and settles what agents propose. An agent only
 * proposes, and nothing it proposes has any effect until the owner accepts it.
 * `agent` is who writes, so no command can claim to be the owner's.
 */
function requirementWrite(
  p: Project,
  given: RequirementCommand,
  { id: newId, revision, agent }: { id: string; revision: number; agent?: string },
  { items, documents }: ReturnType<typeof workspace>,
): WorkEvent {
  const records = requirements(p);
  const a = tidied(given);
  if (a.type !== "propose" && agent !== undefined)
    throw refused("forbidden", a.type === "settle" ? why.requirementSettle : why.requirementWrite);
  if (a.type === "propose" && agent === undefined)
    throw refused("forbidden", why.requirementPropose);
  const target = a.type === "propose" ? a.of : a.id;
  const view = target === undefined ? undefined : records.get(target);
  if (target !== undefined && !view) throw new Conflict("unknown");
  const key = view ? requirementKey(p, view) : "";
  const invalid = (words: string) => refused("invalid", words);
  /** A requirement with a change to it, by the owner or proposed. What is left out stays. */
  const changed = (base: Requirement | undefined, f: RequirementFields): Requirement => {
    const { capability = base?.capability ?? null, ref: own } = f;
    // One it has stands, also once that epic has moved. One an agent proposed is looked at
    // again when the owner accepts it.
    const has = view && view.record.state !== "proposed" ? view.record.capability : null;
    if (capability && capability !== has) {
      const epic = items.get(capability);
      if (epic?.kind !== "Epic" || epic.parent || !takenIn(epic)) throw invalid(why.capability);
    }
    const holder = own ? ownIdHolder(records, own) : undefined;
    if (holder && holder !== view)
      throw invalid(`${own} is already the ID of another requirement here.`);
    let last = Math.max(view?.highest ?? 0, ...(base?.criteria ?? []).map((c) => c.n));
    const rewritten = f.criteria?.map(({ n, text }) => {
      // A new one takes the next number. Numbers are never used twice.
      if (n === undefined) return { n: ++last, text: text ?? "" };
      const kept = base?.criteria.find((c) => c.n === n);
      if (!kept)
        throw invalid(
          `${key || "A new requirement"} has no criterion ${n}. Leave the number out for a new one.`,
        );
      return { n, text: text ?? kept.text };
    });
    const criteria = rewritten ?? base?.criteria ?? [];
    if (criteria.length > requirementLimits.criteria)
      throw refused(
        "limited",
        `A requirement can have at most ${requirementLimits.criteria} criteria, and this would make ${criteria.length}.`,
      );
    const statement = f.statement === undefined ? base?.statement : f.statement;
    const ref = own === undefined ? base?.ref : own;
    return {
      id: base?.id ?? newId,
      revision,
      ...(ref ? { ref } : {}),
      title: f.title ?? base?.title ?? "",
      ...(statement ? { statement } : {}),
      criteria,
      for: f.for ?? base?.for ?? "user",
      capability,
      state: base?.state ?? "accepted",
      ...(base?.from ? { from: base.from } : {}),
      ...(base?.pending ? { pending: base.pending } : {}),
    };
  };
  const written = (
    act: "write" | "propose" | "settle",
    requirement: Requirement,
    more: { note?: string; same?: true } = {},
  ): WorkEvent => ({
    type: "requirement",
    act,
    requirement: { ...requirement, revision },
    ...(more.note ? { note: more.note } : {}),
    // "Only the wording changed" says something only of text that changed, and nothing of a
    // criterion that is new: nobody has checked that one.
    ...(more.same &&
    view &&
    !sameText(view.record, requirement) &&
    requirement.criteria.every((c) => view.record.criteria.some((had) => had.n === c.n))
      ? { same: true as const }
      : {}),
  });
  /** One more of the owner's, which dropped ones and agents' proposals aren't. */
  const room = () => {
    const { perProject } = requirementLimits;
    const theirs = (v: RequirementView) =>
      v.record.state !== "dropped" && v.record.state !== "proposed";
    if ([...records.values()].filter(theirs).length >= perProject)
      throw refused(
        "limited",
        `This project is at its limit of ${perProject} requirements. Drop some first.`,
      );
  };
  if (a.type === "propose") {
    const by = agent ?? "";
    if (view) {
      const { state } = view.record;
      if (state === "proposed")
        throw invalid(`${key} is still a proposal. Wait for the owner's answer.`);
      if (state !== "accepted")
        throw invalid(`${key} is ${state}. Only an accepted requirement takes a proposed change.`);
      if (view.record.pending)
        throw refused("limited", `A change to ${key} already waits for the owner.`);
    }
    const waiting = [...records.values()].flatMap((v) => v.proposal ?? []);
    if (waiting.length >= requirementLimits.proposals)
      throw refused(
        "limited",
        `${requirementLimits.proposals} proposals already wait for the owner here.`,
      );
    if (waiting.filter((one) => one.by === by).length >= requirementLimits.proposalsPerAgent)
      throw refused(
        "limited",
        `You already have ${requirementLimits.proposalsPerAgent} proposals waiting for the owner here.`,
      );
    if (!view)
      return written(
        "propose",
        { ...changed(undefined, a.fields), state: "proposed" },
        { note: a.why },
      );
    // Only what the agent would change is held, so a part it leaves alone stays as the owner
    // has it when the change is accepted: of the criteria, those it rewrites, those it adds,
    // which get their numbers then, and the numbers it leaves out.
    const { record } = view;
    const next = changed(record, a.fields);
    const texts = new Map(record.criteria.map((c) => [c.n, c.text]));
    const { criteria: list } = a.fields;
    const criteria = (list ?? []).flatMap(({ n, text }) =>
      text === undefined || (n !== undefined && texts.get(n) === text)
        ? []
        : [{ ...(n === undefined ? {} : { n }), text }],
    );
    const removes = list ? [...texts.keys()].filter((n) => !list.some((c) => c.n === n)) : [];
    const differs = {
      ...(next.title === record.title ? {} : { title: next.title }),
      ...(next.statement === record.statement ? {} : { statement: next.statement ?? null }),
      ...(criteria.length ? { criteria } : {}),
      ...(removes.length ? { removes } : {}),
      ...(next.for === record.for ? {} : { for: next.for }),
      ...(next.capability === record.capability ? {} : { capability: next.capability }),
    };
    if (!Object.keys(differs).length) throw invalid(`That changes nothing about ${key}.`);
    const pending = { ...differs, why: a.why, by, revision };
    return written("propose", { ...record, pending }, { note: a.why });
  }
  if (a.type === "settle") {
    if (!view) throw new Conflict("unknown");
    const { record, proposal } = view;
    if (!proposal) throw invalid(why.noProposal);
    if (proposal.revision !== a.proposal) throw invalid(why.otherProposal);
    const isNew = record.state === "proposed";
    if (a.outcome === (isNew ? "keep" : "drop")) throw invalid(why.dropOrKeep);
    if (a.outcome === "accept") {
      // Any later entry is the owner's own, "only the wording" included, which leaves `wording`
      // where it was.
      if (a.read !== record.revision)
        throw invalid(`${key} has changed since you read it. Read it again before you approve it.`);
      if (isNew) room();
      const taken = changed(withChange(view), a.fields ?? {});
      // The owner has since written the same, or taken out what it was about. An entry that
      // says they accepted a change would tell of one nobody made.
      if (!isNew && factsOf(taken) === factsOf(record))
        throw invalid(
          `Approving this would no longer change ${key}. Keep the current text instead.`,
        );
      // Nobody has checked a new one, so there is no check for `same` to keep.
      return isNew
        ? written("settle", { ...taken, state: "accepted" }, { note: a.note })
        : written("settle", taken, a);
    }
    const { pending: _turnedDown, ...kept } = record;
    return written("settle", isNew ? { ...kept, state: "dropped" } : kept, a);
  }
  if (!view) {
    if (a.from && !(a.from.type === "item" ? items : documents).has(a.from.id))
      throw invalid(why.requirementFrom);
    room();
    const made = changed(undefined, a.fields ?? {});
    return written("write", a.from ? { ...made, from: a.from } : made, a);
  }
  const { record } = view;
  if (record.state === "proposed")
    throw invalid(`${key} is still a proposal. Approve it, with your changes, or drop it.`);
  const state = a.state ?? record.state;
  if (!a.fields && state === record.state) throw invalid(`${key} is already ${state}.`);
  if (record.state === "dropped" && state !== "dropped") room();
  const { pending, ...next } = changed(record, a.fields ?? {});
  if (state === record.state && factsOf(next) === factsOf(record))
    throw invalid(`That doesn't change anything in ${key}.`);
  // A dropped requirement takes the change proposed to it along.
  return written(
    "write",
    { ...next, state, ...(pending && state !== "dropped" ? { pending } : {}) },
    a,
  );
}
/**
 * A Verify for the owner once another agent has looked at the work: as the worker's
 * request, with what its review said and showed. Only the review that sent the work
 * into Review this time counts: with none, as after a move by hand, the Verify carries
 * no build and no worker, and is the other agent's (B60).
 */
function verifyAfter(p: Project, on: string, id: string, client: string): Raise {
  const delivered = deliveredNow(p, on);
  const candidate = delivered?.raise.review?.candidate ?? delivered?.raise.verify?.candidate;
  return {
    id,
    kind: "verify",
    for: null,
    grant: delivered?.raise.grant ?? grantOf(client),
    ...(delivered
      ? { verify: { ...delivered.raise.verify, ...(candidate ? { candidate } : {}) } }
      : {}),
    ...(delivered?.raise.images ? { images: delivered.raise.images } : {}),
  };
}
/**
 * The same for the agent the owner chose to close work, once one that was asked to look first has
 * approved it: that one checks it then, and only it or the owner closes it (B138).
 */
function reviewAfter(p: Project, on: string, id: string, client: string): Raise {
  const { verify, ...raise } = verifyAfter(p, on, id, client);
  const { candidate, ...texts } = verify ?? {};
  return {
    ...raise,
    kind: "review",
    for: { kind: "Coordinator" },
    review: candidate ? { candidate } : {},
    ...(Object.keys(texts).length ? { verify: texts } : {}),
  };
}
/** What a write that composes several entries needs for each: its revision, and the checks any entry meets. */
type Composing = {
  items: ReadonlyMap<string, Item>;
  /** The next entry's revision. */
  take: () => number;
  /** Refuses the ID of a new record when anything has it. */
  fresh: (id: string) => void;
  /** Refuses an item that can't be as written, and has the later entries see it. */
  valid: (item: Item, previous?: Item) => void;
  /** The checks open on an item, and a plan that waits on it: what ends when it is closed. */
  ends: (id: string) => Request[];
  /** A new item's links to requirements, or why it can't have them (B62). */
  links: (add: string[]) => string[];
};
/** A verdict on a check: the entries it writes ahead of the work's own, and how it settles the check. */
type Verdict = { entries: WorkEvent[]; resolution: Resolution };
type Settling<T extends "close" | "return"> = Extract<WorkCommand["action"], { type: T }>;
/**
 * A Fail can file a bug under the work, for the agent that did it (B60). It serves
 * the requirements in `cites`, which then wait for it too (B62).
 */
function fail(
  c: Composing,
  work: Item,
  request: string,
  { bug: filed, note }: Pick<Settling<"return">, "bug" | "note">,
  cites: string[],
): Verdict {
  const entries: WorkEvent[] = [];
  if (filed) {
    c.fresh(filed.id);
    const bug = {
      ...newFields({
        kind: "Subtask",
        title: filed.title,
        description: filed.note ?? note,
        parent: work.id,
        lane: work.lane,
        assignee: work.worker,
      }),
      id: filed.id,
      revision: c.take(),
      lease: null,
      found: request,
      // Work the owner checks themselves files bugs they check too (B60).
      ...(work.ownerCheck ? { ownerCheck: true as const } : {}),
      ...(cites.length ? { cites: c.links(cites) } : {}),
    };
    c.valid(bug);
    entries.push({ type: "create", item: bug });
  }
  return {
    entries,
    resolution: { id: request, outcome: "failed", ...(filed ? { bug: filed.id } : {}) },
  };
}
type PassExtras = Pick<Settling<"close">, "followUps" | "closes">;
/** The follow-ups of a Pass, beside some work, each linked to the requirements it names (B60, B62). */
function followUpsOf(
  c: Composing,
  beside: Pick<Item, "kind" | "parent" | "milestone" | "lane">,
  followUps: PassExtras["followUps"] = [],
): WorkEvent[] {
  const ids = new Set<string>();
  return followUps.map((f) => {
    if (ids.has(f.id)) throw refused("invalid", why.sameFollowUp);
    ids.add(f.id);
    c.fresh(f.id);
    const followUp = {
      ...newFields({
        kind: beside.kind === "Subtask" ? "Subtask" : "Issue",
        title: f.title,
        parent: beside.parent,
        milestone: beside.milestone,
        lane: beside.lane,
      }),
      id: f.id,
      revision: c.take(),
      lease: null,
      ...(f.cites ? { cites: c.links(f.cites) } : {}),
    };
    c.valid(followUp);
    return { type: "create", item: followUp };
  });
}
/** A Pass can add follow-ups beside the work and close the bugs earlier checks filed (B60). */
function pass(
  c: Composing,
  work: Item,
  request: string,
  { followUps, closes }: PassExtras,
): Verdict {
  const entries = followUpsOf(c, work, followUps);
  const ids = new Set(followUps?.map((f) => f.id));
  // The owner closes them as the Pass closes the work: over a live claim, and
  // ending any check still open on them, as any move out of Review does.
  for (const id of closes ?? []) {
    const bug = c.items.get(id);
    if (!bug?.found || bug.parent !== work.id || bug.stage === "Done" || ids.has(id))
      throw new WorkError("invalid");
    // One that was put away or parked would be Done where nobody means to do it (B64).
    if (setAside(bug)) throw new WorkError("invalid");
    ids.add(id);
    const { stageId: _s, unreserved: _u, check: _c, ...rest } = bug;
    const closed = { ...rest, revision: c.take(), stage: "Done" as const, lease: null };
    c.valid(closed, bug);
    const ended = c
      .ends(id)
      .map((r) => ({ id: r.id, outcome: "ended" as const, why: "closed" as const }));
    entries.push({ type: "close", item: closed, ...(ended.length ? { resolve: ended } : {}) });
  }
  return {
    entries,
    resolution: {
      id: request,
      outcome: "passed",
      ...(followUps?.length ? { followUps: followUps.map((f) => f.id) } : {}),
      ...(closes?.length ? { closes } : {}),
    },
  };
}
/**
 * The owner's check of whole requirements (B62), as the entries of one write: every
 * piece it names is accepted or sent back, then each requirement is recorded as met
 * or not. Anything that doesn't hold refuses all of it. One that is met gets no entry
 * when another isn't and it still has open work: a piece that goes back for the other's
 * sake, or one an agent linked meanwhile, which must not keep the owner from a Fail. It
 * comes back whole once that work does.
 */
function checkWhole(
  p: Project,
  a: Extract<WorkCommand["action"], { type: "verify" }>,
  c: Composing,
  records: ReadonlyMap<string, RequirementView>,
): WorkEvent[] {
  const { items } = c;
  const invalid = (words: string) => refused("invalid", words);
  const keys = itemKeys(p);
  const key = (id: string) => keys.get(id) ?? id.slice(0, 8);
  const answers = a.requirements.map((answer) => {
    const view = records.get(answer.id);
    if (!view) throw invalid(why.noRequirement);
    const { state, criteria } = view.record;
    const name = requirementKey(p, view);
    if (state !== "accepted")
      throw invalid(`${name} is ${state}. You can only review accepted requirements.`);
    if (answer.wording !== view.wording)
      throw invalid(`${name} has changed since you read it. Read it again before you review it.`);
    const unknown = answer.unmet?.find((n) => !criteria.some((one) => one.n === n));
    if (unknown !== undefined) throw invalid(`${name} has no criterion ${unknown}.`);
    if (!answer.met && criteria.length && !answer.unmet)
      throw invalid(`Say which criterion of ${name} isn't met.`);
    return { ...answer, view, name };
  });
  const pieces = a.requests.map((id) => {
    const r = requests(p).get(id);
    const work = r && items.get(r.on);
    // A spot check is on a piece that is done already. It holds up no whole, and counts for none.
    if (r?.kind !== "verify" || isSpot(r) || !work) throw invalid(why.noCheck);
    if (r.resolution || work.stage !== "Review")
      throw invalid(`The review of ${key(work.id)} was already settled.`);
    if (!answers.some(({ view }) => view.work.includes(work.id)))
      throw invalid(`${key(work.id)} isn't part of what you reviewed.`);
    return { id, work, back: !!a.back?.includes(id) };
  });
  const accepted = pieces.filter((piece) => !piece.back);
  const back = pieces.filter((piece) => piece.back);
  const pieceOn = new Map(pieces.map((piece) => [piece.work.id, piece]));
  /** Refuses the whole check for a hold, which keeps any work from being accepted. */
  const free = (item: Item, done: "accepted" | "closed") => {
    if (item.hold)
      throw new WorkError(
        "held",
        undefined,
        item.hold,
        undefined,
        `${key(item.id)} is on hold, so it can't be ${done}. Take it off hold first.`,
      );
  };
  // A bug is closed with the piece it is under, and only when that piece is accepted. One that
  // is accepted here on a check of its own is closed by that, ticked or not, as a Pass of the
  // piece alone would close it.
  const closes = [...new Set(a.closes)].flatMap((id) => {
    const bug = items.get(id);
    const own = pieceOn.get(id);
    const under = bug?.parent ? pieceOn.get(bug.parent) : undefined;
    if (!bug?.found || setAside(bug) || bug.stage === "Done" || !(own ?? under))
      throw invalid(
        `${bug ? key(id) : "One of these"} isn't an open bug in the work you reviewed, so it can't be closed with it.`,
      );
    if (own?.back) throw invalid(`You're sending ${key(id)} back, so it can't be closed as well.`);
    if (own) return [];
    if (under?.back)
      throw invalid(
        `${key(id)} is a bug in ${key(under.work.id)}, which you're sending back, so it can't be closed yet.`,
      );
    free(bug, "closed");
    return [bug];
  });
  const settled = new Set([...accepted.map(({ work }) => work.id), ...closes.map(({ id }) => id)]);
  const failed = answers.filter((answer) => !answer.met);
  const waits = new Set<string>();
  for (const { id, met, view, name } of answers) {
    const open = view.work.filter((one) => items.get(one)?.stage !== "Done" && !settled.has(one));
    if (!met || !open.length) continue;
    if (!failed.length)
      throw invalid(
        `${name} still has open work: ${listed(open.map(key))}. It can't be marked as met yet.`,
      );
    waits.add(id);
  }
  for (const { work } of accepted) free(work, "accepted");
  const bugsOf = (work: Item) => closes.filter((bug) => bug.parent === work.id).map(({ id }) => id);
  const entries: WorkEvent[] = [];
  // New work with no piece to go beside or under goes to the capability, while that is in use.
  const { capability } = (failed[0] ?? answers[0])?.view.record ?? {};
  const epic = capability ? items.get(capability) : undefined;
  const elsewhere = {
    kind: "Issue" as const,
    parent: epic && takenIn(epic) ? epic.id : null,
    milestone: null,
    lane: "Now",
  };
  if (!accepted.length) entries.push(...followUpsOf(c, back[0]?.work ?? elsewhere, a.followUps));
  for (const { id, work } of accepted) {
    const followUps = id === accepted[0]?.id ? a.followUps : undefined;
    const verdict = pass(c, work, id, { followUps, closes: bugsOf(work) });
    const { stageId: _s, unreserved: _u, check: _c, ...rest } = work;
    const item = { ...rest, revision: c.take(), stage: "Done" as const, lease: null };
    c.valid(item, work);
    // What isn't met is no word on a piece that was accepted.
    const note = failed.length ? undefined : a.note;
    entries.push(...verdict.entries, {
      type: "close",
      item,
      ...(note ? { note } : {}),
      resolve: [verdict.resolution],
    });
  }
  const cites = failed.map((answer) => answer.id);
  const note = a.note ?? "";
  for (const { id, work } of back) {
    const bug = id === back[0]?.id ? a.bug : undefined;
    const verdict = fail(c, work, id, { bug, note }, cites);
    const { stageId: _s, check: _c, ...rest } = work;
    const item = { ...rest, revision: c.take(), stage: "Doing" as const, lease: null };
    c.valid(item, work);
    entries.push(...verdict.entries, { type: "return", item, note, resolve: [verdict.resolution] });
  }
  if (a.bug && !back.length) {
    c.fresh(a.bug.id);
    const { title, note: said = note } = a.bug;
    const bug = {
      ...newFields({ ...elsewhere, title, description: said }),
      id: a.bug.id,
      revision: c.take(),
      lease: null,
      cites: c.links(cites),
    };
    c.valid(bug);
    entries.push({ type: "create", item: bug });
  }
  for (const answer of answers) {
    if (waits.has(answer.id)) continue;
    const { view, met, unmet } = answer;
    const mine = pieces.filter(({ work }) => view.work.includes(work.id)).map(({ id }) => id);
    entries.push({
      type: "requirement",
      act: met ? "verify" : "fail",
      requirement: { ...view.record, revision: c.take() },
      ...(a.note ? { note: a.note } : {}),
      check: { requests: mine, ...(unmet ? { unmet } : {}) },
    });
  }
  return entries;
}
/** The report or idea a new requirement is made from, which that settles: it waits in triage or is parked (B64). */
function madeFrom(a: WorkCommand["action"], items: ReadonlyMap<string, Item>) {
  const from = a.type === "requirement" && !a.id && a.from?.type === "item" && a.from.id;
  const item = from ? items.get(from) : undefined;
  return item && (waitsInTriage(item) || item.suggestion === "parked") ? item : undefined;
}
/**
 * Entries a write composes ahead of its own: a Decision document, a bug, follow-ups and bug
 * closes (B60), a new order of Up next, and the entry in triage a requirement is made from (B64).
 */
function ahead(a: WorkCommand["action"], items: ReadonlyMap<string, Item>) {
  if (a.type === "create") return a.first ? 1 : 0;
  if (a.type === "requirement") return madeFrom(a, items) ? 1 : 0;
  if (a.type === "answer") return a.decision ? 1 : 0;
  if (a.type === "return") return a.bug ? 1 : 0;
  if (a.type === "close") return (a.followUps?.length ?? 0) + (a.closes?.length ?? 0);
  return 0;
}
/**
 * The entries that take an answer of the owner's back (B166). What it changed is as it was, so that
 * has to fit what is there now.
 */
function takeBack(p: Project, event: number, owner: boolean, now: Date): WorkEvent[] {
  if (!owner) throw refused("forbidden", undoWords.owner);
  const found = undoable(p, event);
  if ("why" in found) throw refused("invalid", found.why);
  const { answer } = found;
  const is = workspace(p).items;
  const items = new Map([...is, ...answer.items]);
  const refs = new Map([...requirements(p).values()].map((v) => [v.record.id, v.record.ref]));
  for (const [id, record] of answer.records) refs.set(id, record.ref);
  const used = [...refs.values()].flatMap((ref) => ref?.toUpperCase() ?? []);
  if (new Set(used).size !== used.length) throw refused("invalid", undoWords.changed);
  try {
    const share = sharing(p, now.getTime(), true);
    for (const [id, item] of answer.items) validate(item, items, false, share, is.get(id));
  } catch (e) {
    if (e instanceof WorkError) throw refused("invalid", undoWords.changed);
    throw e;
  }
  return undoEntries(p, answer, p.revision + 1);
}
/**
 * One small change by a coordinator (B115), as the `edit` or `order` it comes to. Every rule of
 * those is asked here again, so grooming gives no agent more than it had. The reason goes with
 * the edit, or in a comment on the item that moved, in the same write.
 */
function groom(
  p: Project,
  a: Extract<WorkCommand["action"], { type: "groom" }>,
  requestId: string,
  client: string,
  now: Date,
  agent?: string,
  judged?: Judged,
): WorkEvent[] {
  let step: Groomed;
  try {
    step = groomed(p, a, judged?.priorities);
  } catch (e) {
    if (e instanceof GroomRefused) throw refused("invalid", e.why);
    throw e;
  }
  const { action, moved } = step;
  const send = { projectId: p.id, requestId, expectedRevision: p.revision, action };
  const works = update(p, workCommand.parse(send), client, now, agent, judged);
  if (!moved)
    return works.map((w) => (w.type === "edit" && w.item.id === a.id ? { ...w, note: a.note } : w));
  const item = workspace(p).items.get(a.id);
  if (!item) throw new Conflict("unknown");
  const note = `${moved}\n\n${a.note}`;
  const revision = p.revision + works.length + 1;
  return [...works, { type: "comment", item: { ...item, revision }, note }];
}
/**
 * The entries one write adds, usually one. A write that composes several, such
 * as a Fail that files a bug and sends the work back, gives them in order, each
 * with the next revision; its own entry comes last (B60). Without `agent` the
 * owner writes, from the owner's own path, not an agent's grant or session (B47).
 * `judged` comes with an agent, and says how its write is judged (B63).
 */
function update(
  p: Project,
  { action: a, requestId }: WorkCommand,
  client: string,
  now: Date,
  agent?: string,
  judged?: Judged,
): WorkEvent[] {
  const owner = agent === undefined;
  const { documents } = workspace(p);
  // Its own copy, since what this write makes goes in as well.
  const items = new Map(workspace(p).items);
  const known = requests(p);
  const records = requirements(p);
  let next = p.revision + 1;
  const revision = next + ahead(a, items);
  const required = scopeRequired(p);
  const share = () => sharing(p, now.getTime(), owner);
  // A new ID never names an item, document, request or requirement that exists,
  // which it would replace (B59, B60, B62).
  const fresh = (id: string) => {
    if (items.has(id) || documents.has(id) || known.has(id) || records.has(id))
      throw new Conflict("replayed");
  };
  const composing: Composing = {
    items,
    take: () => next++,
    fresh,
    valid: (item, previous) => validate(item, items, required, share(), previous),
    ends: (id) => openOn(p, id).filter((r) => isCheck(r) || isPlan(r)),
    links: (add) => linked(p, records, [], add, owner),
  };
  const live = (i: Item) => (i.lease && Date.parse(i.lease.until) > now.getTime() ? i.lease : null);
  /** How much the owner checks an item where it stands, or where this write would put it (B63). */
  const names = judged?.names;
  const standard: Standard = {
    ...{ review: judged?.standard, now: now.getTime() },
    ...(names ? { names } : {}),
  };
  const standing = (i: Item) => levelOf(p, i, items, standard);
  const levelAt = (i: Item) => standing(i).level;
  /** Whether an agent writes where the owner checks everything themselves (B63). */
  const handsOn = (i: Item) => !owner && levelAt(i) === "hands-on";
  /** Refuses what bars any claim of work as it would be, beside a hold and a live claim (B52, B72). */
  const claimable = (work: Item, others = share()) => {
    refuseBlocked(work, items);
    if (required && work.resources === undefined) throw new WorkError("unscoped");
    refuseReserved(work, items, others);
  };
  /**
   * Agent text that becomes a request's content hides nothing from the owner.
   * The contract checks the request fields; this covers the notes the generic
   * history schema still reads leniently, such as a review's note (B60).
   */
  const plainText = (...texts: (string | undefined)[]) => {
    if (agent !== undefined && texts.some((t) => t !== undefined && !inert(t)))
      throw refused("invalid", hiddenText);
  };
  if (a.type === "snooze" || a.type === "scope") return [a];
  if (a.type === "order") {
    if (a.ids.some((id) => !items.has(id))) throw new WorkError("invalid");
    return [a];
  }
  if (a.type === "undo") return takeBack(p, a.event, owner, now);
  if (a.type === "groom") return groom(p, a, requestId, client, now, agent, judged);
  if (a.type === "level") {
    // Refused for an agent before anything else about it is looked at (B63).
    if (!owner) throw refused("forbidden", levelWords.set);
    const wrong = levelWrong(p, a, items);
    if (wrong) throw refused("invalid", wrong);
    return [a];
  }
  if (a.type === "session") {
    if (a.action.type === "start") fresh(requestId);
    try {
      const write = { id: requestId, revision, now, owner };
      const event = nextSession(projectSessions(p), a.action, write);
      const { package: work } = a.action.type === "start" ? a.action : {};
      const wrong = work && packageWrong(p, work, items);
      if (wrong) throw refused("invalid", wrong);
      // Time that ends or stops with it counts at once, also for whoever only waits (B182).
      const { session } = event;
      const sessions = new Map(projectSessions(p)).set(session.id, session);
      const cuts = [...items.values()].flatMap(
        (item) => waitCut(p, item, items, now, sessions) ?? [],
      );
      const ends = cuts.map((item) => waitEnded(item, next++));
      return [...ends, { ...event, session: { ...session, revision: next } }];
    } catch (e) {
      if (!(e instanceof SessionError)) throw e;
      const reason = e.reason === "owner" ? "forbidden" : e.reason;
      throw new WorkError(reason, undefined, undefined, undefined, sessionWords[e.reason]);
    }
  }
  if (a.type === "document") {
    if (
      a.fields.source > p.revision ||
      !p.history.some((h) => h.revision === a.fields.source) ||
      (a.id && !documents.has(a.id))
    )
      throw new WorkError("invalid");
    // The Decision document an answer wrote is the owner's record: no agent rewrites it (B60).
    if (
      agent !== undefined &&
      a.id &&
      [...known.values()].some((r) => r.resolution?.decision === a.id)
    )
      throw new WorkError("forbidden");
    if (!a.id) fresh(requestId);
    return [{ type: a.type, document: { ...a.fields, id: a.id ?? requestId, revision } }];
  }
  if (a.type === "requirement" || a.type === "propose" || a.type === "settle") {
    // One that is written or proposed anew takes the write's own ID.
    if (a.type === "propose" ? !a.of : a.type === "requirement" && !a.id) fresh(requestId);
    const written = requirementWrite(
      p,
      a,
      { id: requestId, revision, agent },
      { items, documents },
    );
    const from = madeFrom(a, items);
    if (!from) return [written];
    // What it was made from has its answer with that, and waits for nobody any more (B64).
    if (live(from)) throw refused("claimed", triageWords.claimed);
    const { check: _c, ...rest } = answered(p, from, { outcome: "drop" });
    const into = { type: "requirement" as const, id: requestId };
    const item = { ...rest, revision: next++, into };
    composing.valid(item, from);
    const resolve = composing
      .ends(from.id)
      .map((r) => ({ id: r.id, outcome: "ended" as const, why: "moved" as const }));
    return [
      {
        type: "triage",
        item,
        triage: { outcome: "accept", into },
        ...(resolve.length ? { resolve } : {}),
      },
      written,
    ];
  }
  if (a.type === "verify") {
    // The owner's alone, by whatever path it comes: a requirement is met when the owner says so.
    if (!owner) throw refused("forbidden", why.requirementCheck);
    return checkWhole(p, a, composing, records);
  }
  if (a.type === "create") {
    // A true retry never gets here; its first result is replayed.
    fresh(requestId);
    // Only the owner marks work, and never what an agent makes or could make its own task (B60).
    if (a.ownerCheck && !owner) throw refused("forbidden", why.fileMarked);
    if (a.ownerCheck && (a.suggest || a.creator?.kind === "Agent")) throw new WorkError("invalid");
    /** Entries ahead of the item's own. */
    const composed: WorkEvent[] = [];
    // Pictures come only with a bug the owner reports, and only as Hub named them for it (B64).
    if (a.images && !owner) throw refused("forbidden", why.filePictures);
    // Nor does an agent say that something which never waits in triage was reported, or put it
    // before all other work. What it does report has a limit, and the owner has none (B64).
    if (a.first && !owner) throw refused("forbidden", why.fileFirst);
    if (a.suggest === "park" && !owner) throw refused("forbidden", why.fileParked);
    if (a.origin && !a.suggest && !owner) throw refused("invalid", why.fileOrigin);
    // An agent that doesn't say what it files has a report: an idea could wait unseen (B129).
    const files = agent !== undefined && a.suggest ? (a.origin ?? "report") : undefined;
    const most = agent !== undefined && files && tooMany(p, agent, items, files);
    if (most) throw refused("limited", most);
    if (
      a.first &&
      (a.suggest ||
        a.origin === "idea" ||
        a.fields.kind !== "Issue" ||
        a.fields.stage !== "To do" ||
        a.creator?.kind === "Agent")
    )
      throw new WorkError("invalid");
    const origin = a.first ? ("report" as const) : (a.origin ?? files);
    if (
      a.images &&
      (origin !== "report" ||
        a.fields.kind !== "Issue" ||
        a.creator?.kind === "Agent" ||
        !namedByHub(p, requestId, a.images))
    )
      throw new WorkError("invalid");
    const { resources: declared, computerOnly, ...fields } = a.fields;
    const item = {
      ...fields,
      ...(declared ? { resources: declared } : {}),
      ...(computerOnly ? { computerOnly: true as const } : {}),
      id: requestId,
      revision,
      lease: null,
      ...(a.creator ? { creator: a.creator } : {}),
      ...(a.ownerCheck ? { ownerCheck: true as const } : {}),
      ...(origin ? { origin } : {}),
      ...(a.cites ? { cites: linked(p, records, [], a.cites, owner) } : {}),
      // What waits in triage starts in Later and counts only once it is accepted.
      ...(a.suggest
        ? {
            suggestion: a.suggest === "park" ? ("parked" as const) : ("open" as const),
            lane: "Later",
            stage: "To do" as const,
          }
        : {}),
      ...(a.first ? { lane: "Now" } : {}),
    };
    // A bug the owner needs first goes on top of the order they have, in the same write (B64).
    if (a.first) {
      const ids = [requestId, ...nextUpOrder(p)].slice(0, orderMost);
      composed.push({ type: "order", ids });
      next++;
    }
    // An agent files the owner's work before it is done: work that starts in
    // Review or Done would skip the owner's check. Its own tasks follow B59 (B60).
    const parent = item.parent ? items.get(item.parent) : undefined;
    const task =
      item.kind === "Subtask" &&
      !a.suggest &&
      (parent?.kind === "Issue" || parent?.kind === "Subtask");
    if (handsOn(item) && !task && !a.suggest) throw refused("forbidden", levelWords.add);
    if (agent !== undefined && !task && (item.stage === "Review" || item.stage === "Done"))
      throw refused("forbidden", why.fileDone);
    // Nor does an agent say who checks what it files and does itself (B155).
    if (agent !== undefined && !task && item.reviewer) {
      const who = whoAt(p, item, items, standard, { agent, client });
      const starts = item.stage !== "To do";
      const wrong = namingWrong(p, { was: undefined, is: item }, who, { starts, holds: false });
      if (wrong) throw refused("forbidden", wrong);
    }
    if (a.cites && item.kind !== "Issue" && item.kind !== "Subtask")
      throw refused("invalid", why.linkKind);
    // An agent's task would never count, so its link belongs on the work above (B62).
    if (a.cites && task && (!owner || a.creator?.kind === "Agent"))
      throw refused("invalid", why.linkTask);
    // An agent's step filed as already under way is a start of the work above it (PH-4).
    if (
      agent !== undefined &&
      task &&
      parent &&
      (item.stage === "Doing" || item.stage === "Review")
    ) {
      const closed = closedSays(p, client, parent, items, now.getTime());
      if (closed) throw refused("forbidden", closed);
      refuseEarly(p, parent, items, now, true);
    }
    validate(item, items, required, share());
    return [...composed, { type: a.type, item, ...(a.images ? { images: a.images } : {}) }];
  }
  const current = items.get(a.id);
  if (!current) throw new Conflict("unknown");
  // Images come only with an agent's review or question, named by the rule and for this
  // item, and from this project's own folder in `_hub` (B61).
  const images = "images" in a && a.images?.length ? { images: a.images } : undefined;
  if (images) {
    const keys = imageKeys(p, a.type === "ask" ? "decide" : "review", a.id, items);
    const wrong = imagesWrong(images.images, keys);
    if (wrong) throw refused("invalid", wrong);
    const folders = imageFolders(p);
    if (owner || images.images.some((i) => !folders.includes(i.folder)))
      throw new WorkError("invalid");
  }
  const active = live(current);
  // It is out of reach for an agent in the cloud, unless it has a part of it already (B191). One
  // whose claim has run out can still say what it did.
  const shut = owner ? undefined : closedSays(p, client, current, items, now.getTime());
  const lapsed = !active && lastHolder(p, current) === client;
  if (shut) {
    const to = a.type === "edit" ? a.fields.stage : undefined;
    const closes = current.stage === "Review" && to === "Done";
    const works = to !== undefined && to !== "To do" && to !== current.stage && !closes;
    const reports = a.type === "progress" || a.type === "review";
    if (a.type === "claim" || works || (reports && !lapsed)) throw refused("forbidden", shut);
  }
  let item: Item = { ...current, revision, lease: active };
  const lease = { client, until: new Date(now.getTime() + leaseMs).toISOString() };
  // The owner's own work, as against an agent's task (B59).
  const own = agentTasks(p).has(current.id);
  /** The agent that writes, as the rules on who did this work see it where it is now (B63). */
  const here = standing(current);
  const me: Who | undefined =
    agent === undefined ? undefined : whoAt(p, current, items, standard, { agent, client });
  // Whoever begins or delivers work has no say in which agent checks it, so a name it gave itself
  // before that goes (B155).
  const unnames = !!me && !own && namedItself(p, current, me);
  const unnamed: Item = unnames ? { ...current, reviewer: null } : current;
  if (unnames && (a.type === "claim" || a.type === "review")) item.reviewer = null;
  // The checks open on work in Review: the owner's Verify, or agents' Reviews (B60).
  const checks = openOn(p, current.id).filter(isCheck);
  /** A check on this item that `request` names, or `invalid`. */
  const checkOn = (request: string) => {
    const r = known.get(request);
    if (!r || r.on !== current.id || !isCheck(r)) throw new WorkError("invalid");
    return r;
  };
  // The spot check open on work that is Done, and whether this write is the owner's answer
  // to it. No agent gives one, whatever has become of it (B63).
  const spot = spotOn(p, current.id);
  const about = "request" in a && a.request ? known.get(a.request) : undefined;
  if (!owner && about && isSpot(about)) throw refused("forbidden", levelWords.spot);
  const looked = !!spot && about?.id === spot.id;
  // An epic or a milestone is finished with what is in it, so it is closed from any stage (B138).
  const inside =
    here.coordinator !== undefined && current.stage !== "Done" ? wholeOf(p, current) : undefined;
  // What waits for a coordinator goes to whoever comes first, and the next one is told who
  // that was. Until then its check can be settled past the claim of whoever did it (B63).
  const settles = a.type === "answer" || a.type === "return" || a.type === "close";
  if (me && settles && (a.request || !inside)) {
    // One that came in the place of an agent Hub hadn't heard from hears it as well (B89).
    const other = about?.for?.kind === "Agent" && about.for.name !== agent;
    const instead = other && here.level === "delegated" && !!judged?.there;
    const late = lateWords(p, current, a.request, here.coordinator !== undefined || instead);
    if (late) throw refused("invalid", late);
  }
  /** An agent's answer to a Review it can't settle. The one it names is told why. */
  const notYours = (r: Request, by: Who) =>
    namesItsOwn(p, r, current, by) ? refused("forbidden", itsOwnWords) : new WorkError("forbidden");
  /** Whether it is the one agent the owner chose that writes, which waits for no other's review (B138). */
  const leads = !!me && me.closer === agent;
  /** Whether it settles a Review in the place of an agent that Hub hasn't heard from for hours (B89). */
  const instead = (r: Request, who = me) => !!who && standsIn(p, r, current, who, judged?.there);
  const maySettle = (r: Request, who: Who) => mayReview(p, r, current, who) || instead(r, who);
  /** That others were asked to look first, and whether Hub hears from one that still can (B156). */
  const lookFirst = (reviews: Request[], id: string) => {
    const names = reviewersIn(reviews);
    const can = (name: string) => !judged?.there || heard(judged.there, name);
    return theirReviewWords(
      names,
      id,
      names.some((name) => can(name) && !ledItself(p, current, name)),
    );
  };
  const coordinated =
    !!about &&
    about.on === current.id &&
    (forCoordinator(about) || (leads && about.kind === "review") || instead(about));
  /** Entries composed ahead of this write's own. */
  const before: WorkEvent[] = [];
  /** Entries that only end what waited on parts of this, which stay as they are (B65). */
  const quiet: Extract<WorkEvent, { item: Item }>[] = [];
  const resolve: Resolution[] = [];
  let raise: Raise | undefined;
  // Closed by its own review, as an agent's task or a bug a check found (B59, B60).
  let closesItself = false;
  /**
   * The owner's answer to what waits in triage, is parked or was put away from there (B64), or
   * planned work they make an idea of (B65).
   */
  const answerAs = (call: TriageCall) => {
    const wrong = ownerTriage(p, current, call, items, now);
    if (wrong) throw refused(wrong.reason, wrong.why);
    item = answered(p, item, call);
  };
  switch (a.type) {
    case "comment":
      return [{ type: a.type, item, note: a.note }];
    case "keep": {
      // Only the owner keeps an image, whenever its request was settled, and once (B61).
      if (!owner) throw new WorkError("forbidden");
      const { request, folder, name } = a.kept;
      const pictured = picturesOn(p, request);
      const named = pictured?.on === current.id ? pictured.images : [];
      if (!named.some((i) => i.folder === folder && i.name === name) || keptOf(p, request, a.kept))
        throw new WorkError("invalid");
      return [{ type: a.type, item, kept: a.kept }];
    }
    case "hold": {
      // The owner's "not yet". The reason is the entry's note, so it reads in the activity.
      // The owner's hold replaces a decision's hold, whose question stays open; an
      // agent's never does (B60).
      if (current.stage === "Done") throw new WorkError("invalid");
      if (!owner && current.heldFor) throw refused("forbidden", why.decisionHold);
      const { heldFor: _replaced, ...rest } = item;
      return [{ type: a.type, item: { ...rest, hold: a.reason }, note: a.reason }];
    }
    case "unhold": {
      // The owner lifting a decision's hold leaves its question open. Only the
      // owner lifts it, by this or by answering or dismissing the question (B60).
      if (!current.hold) throw new WorkError("invalid");
      if (!owner && current.heldFor) throw refused("forbidden", why.decisionHold);
      const { hold: _lifted, heldFor: _for, ...free } = item;
      return [{ type: a.type, item: free, note: a.note }];
    }
    case "endWait": {
      // Hub can't look at what it waits for, so whoever knows says it (B182).
      const wait = wakeWait(current, now.getTime());
      // A time that names no wait at all is a mistake, which whoever made it has to hear of (B186).
      if (a.since && a.since !== wait?.at && !waitedFrom(p, current.id, a.since))
        throw refused("invalid", why.noSuchWait);
      if (!wait) throw nothingEnds("no-wait", active ? whyWaits(current) : why.noWait);
      // Whoever is late would end the next one, which nobody has seen the end of (B186).
      if (a.since && a.since !== wait.at) throw nothingEnds("other-wait", why.otherWait);
      if (wait.over) {
        const by = wait.over.by.kind === "Agent" ? wait.over.by.name : "The owner";
        throw nothingEnds("over", `${by} already said that this wait is over.`);
      }
      plainText(a.note);
      const by =
        agent === undefined ? { kind: "Owner" as const } : { kind: "Agent" as const, name: agent };
      const over = {
        ...{ at: now.toISOString(), by },
        ...(a.note ? { note: a.note } : {}),
        ...(a.outcome ? { outcome: a.outcome } : {}),
        ...(a.command ? { command: a.command } : {}),
      };
      return [{ type: a.type, item: { ...item, wait: { ...wait, over } }, note: a.note }];
    }
    case "ownerCheck": {
      // "Require my review": only the owner marks the owner's work (B60).
      if (!owner) throw new WorkError("forbidden");
      if (own || !!current.ownerCheck === a.on) throw new WorkError("invalid");
      const { ownerCheck: _cleared, ...rest } = item;
      return [{ type: a.type, item: a.on ? { ...rest, ownerCheck: true as const } : rest }];
    }
    case "cite": {
      // Links are apart from an edit, which another's claim refuses. An agent adds
      // them to open work and never takes one off, which would pass by the owner's
      // check too (B62).
      if (!owner && a.remove) throw refused("forbidden", why.unlink);
      if (a.add) linkable(current, own, owner);
      const { cites: had = [], ...rest } = item;
      const keeps = had.filter((id) => !a.remove?.includes(id));
      const add = (a.add ?? []).filter((id) => !had.includes(id));
      // The owner adding a link an agent put in play makes it theirs, so its work is waited for.
      const confirms = owner
        ? (a.add ?? []).filter(
            (id) => had.includes(id) && records.get(id)?.byAgent.includes(current.id),
          )
        : [];
      if (keeps.length === had.length && !add.length && !confirms.length)
        throw refused("invalid", why.linkSame);
      const cites = linked(p, records, keeps, add, owner);
      return [
        {
          type: a.type,
          item: cites.length ? { ...rest, cites } : rest,
          ...(confirms.length ? { confirms } : {}),
        },
      ];
    }
    case "ask": {
      // Agents ask; the owner answers (B60).
      if (agent === undefined) throw new WorkError("forbidden");
      fresh(requestId);
      plainText(a.note, a.for, ...(a.decide ? decideTexts(a.decide) : []));
      const grant = grantOf(client);
      if (a.kind === "decide") {
        if (!a.decide) throw new WorkError("invalid");
        // A question raised on an agent's task is on the owner's work above it (B59).
        const on = ownerOf(current, items, agentTasks(p));
        // How it means to do the work, for the owner to approve before anyone starts (B63).
        const wrong = a.decide.plan && planWrong(p, on, items, standard, a, now, agent);
        if (wrong) throw refused("invalid", wrong);
        // Nor for a part of what nobody works on, or one that has just ended would be back (B65).
        const at = a.decide.plan && waitsAbove(p, on, items);
        if (at) throw refused("invalid", untakenWords(p, { item: on, at, added: false }));
        if (on.stage === "Done") throw new WorkError("invalid");
        if (crowded(p, "decide", agent, on.id)) throw new WorkError("limited");
        let blocks = false;
        if (a.blocks) {
          // Only work the caller holds blocks, as for `task`, checked inside the write.
          const claims = claimsAbove(current, items, now);
          if (!claims.length) throw claimGone(p, current, items, client, now);
          if (claims.some((c) => c.client !== client)) throw new WorkError("claimed");
          // Work already on hold keeps that hold, and the question does not block.
          blocks = !on.hold;
        }
        const target = on === current ? item : { ...on, revision, lease: live(on) };
        const held = blocks
          ? { ...target, hold: heldWords(a.decide.question), heldFor: requestId }
          : target;
        return [
          {
            type: a.type,
            item: held,
            note: a.note,
            raise: {
              id: requestId,
              kind: "decide",
              for: null,
              grant,
              ...(on === current ? {} : { about: current.id }),
              ...(blocks ? { blocks: true as const } : {}),
              decide: a.decide,
              ...images,
            },
          },
        ];
      }
      // A full-access agent other than the worker asks another agent to review
      // work in Review, before the owner's Verify opens.
      const name = a.for;
      if (current.stage !== "Review" || !name) throw new WorkError("invalid");
      const barred = me && askWrong(me);
      if (barred) throw refused("forbidden", barred);
      if (!me || didWork(p, current, me)) throw refused("forbidden", why.reviewAsker);
      if (workedAs(p, current, name, me)) throw refused("forbidden", why.reviewWorker);
      if (name === agent) throw refused("forbidden", why.reviewSelf);
      if (checks.some((r) => r.kind === "verify") || reviewersIn(checks).includes(name))
        throw new WorkError("invalid");
      if (crowded(p, "review", agent, current.id)) throw refused("limited", why.reviewsLimited);
      const reviewers = [...reviewersIn(checks), name];
      return [
        {
          type: a.type,
          item: { ...item, check: { kind: "review" as const, for: reviewers } },
          note: a.note,
          raise: {
            id: requestId,
            kind: "review",
            for: { kind: "Agent", name },
            grant,
            review: current.candidate ? { candidate: current.candidate } : {},
          },
        },
      ];
    }
    case "answer": {
      const r = known.get(a.request);
      if (!r || r.on !== current.id) throw new WorkError("invalid");
      // Only the owner answers a Decide. A Review is settled by the owner or the
      // agent it names, never by whoever raised it or did the work (B60). One that waits for
      // a coordinator anyone may hand to the owner, whoever did the work: see `over` (B63). Where
      // the owner chose who that is, nobody else passes it on past that agent (B138).
      if (me?.closer !== undefined && forCoordinator(r) && !closesHere(me))
        throw refused("forbidden", closerWords.settle(me.closer));
      if (me && !forCoordinator(r) && !maySettle(r, me)) throw notYours(r, me);
      if (r.resolution) throw new WorkError("invalid");
      // A Review is approved only while it is open on work in Review (B60).
      if (r.kind === "review" && current.stage !== "Review")
        throw refused("invalid", why.reviewMoved);
      plainText(a.note, a.against);
      // Only who looks at the work of another advises on it, and the owner needs no advice of theirs.
      const advises = r.kind === "review" && !!me && maySettle(r, me);
      if (a.against && !advises) throw refused("invalid", why.adviceOwn);
      const note = a.against ? withAdvice(a.against, a.note) : a.note;
      if (r.kind === "decide") {
        const d = r.raise.decide;
        if (!d) throw new WorkError("invalid");
        if (a.outcome === "answered") {
          // A choice among the options, or the owner's own words where none of them fits (B149).
          const picked = a.choice === undefined ? undefined : d.options[a.choice];
          if (!picked && (a.choice !== undefined || d.plan || !a.note))
            throw new WorkError("invalid");
          if (d.plan) {
            // One document for each piece of work would fill Docs. The plan and its answer stay
            // on the work, and a no says what to do differently (B63).
            if (a.decision) throw refused("invalid", planWords.document);
            if (a.choice === planChoice.no && (!a.note || drawsNothing(a.note)))
              throw refused("invalid", planWords.note);
          } else {
            if (!a.decision) throw new WorkError("invalid");
            fresh(a.decision.id);
            const key = itemKeys(p).get(current.id) ?? current.id.slice(0, 8);
            before.push({
              type: "document",
              document: {
                kind: "Decision",
                title: a.decision.title ?? clip(d.question, 160).trim(),
                body: decisionBody(r, { key, title: current.title }, a.choice, a.note),
                source: r.revision,
                id: a.decision.id,
                revision: next++,
              },
            });
          }
        } else if (a.outcome !== "dismissed" || a.choice !== undefined || a.decision)
          throw new WorkError("invalid");
        // The answer lifts the hold its question set, in the same entry (B70).
        const { hold: _hold, heldFor: _for, ...free } = item;
        const settled = current.heldFor === r.id ? free : item;
        return [
          ...before,
          {
            type: a.type,
            item: settled,
            note: a.note,
            resolve: [
              {
                id: r.id,
                outcome: a.outcome,
                ...(a.choice === undefined ? {} : { choice: a.choice }),
                ...(a.decision ? { decision: a.decision.id } : {}),
              },
            ],
          },
        ];
      }
      // A Verify is passed with `close` and failed with `return`.
      if (r.kind !== "review" || a.outcome !== "approved" || a.choice !== undefined || a.decision)
        throw new WorkError("invalid");
      const others = checks.filter((c) => c.id !== r.id);
      // The one the owner chose leaves it to them, whoever else was still asked to look (B138).
      const left = leads ? [] : others;
      const ends = leads
        ? others.map((c) => ({ id: c.id, outcome: "ended" as const, why: "superseded" as const }))
        : [];
      // From the agent that did the work this is no verdict on it. The check ends, and the
      // owner's opens in its place (B63).
      const over: Resolution | undefined =
        me && !maySettle(r, me) ? { id: r.id, outcome: "ended", why: "superseded" } : undefined;
      if (left.length)
        return [
          {
            type: a.type,
            item: {
              ...item,
              check: { kind: "review" as const, for: reviewersIn(left) },
            },
            note,
            resolve: [over ?? { id: r.id, outcome: "approved" }],
          },
        ];
      // The last approval passes the work on to the owner's Verify, in the same entry (B60). Where
      // they chose who closes it, one that was asked to look first passes it on to that agent (B138).
      fresh(requestId);
      const onward = !!me && !leads && passesOn(p, current, me, judged?.there);
      const handed = me?.closer === undefined ? undefined : leads ? "left" : "passed";
      return [
        {
          type: a.type,
          item: {
            ...item,
            check: onward ? { kind: "review" as const, for: [] } : { kind: "verify" as const },
          },
          note,
          resolve: [over ?? { id: r.id, outcome: "approved", next: requestId }, ...ends],
          raise: onward
            ? reviewAfter(p, current.id, requestId, client)
            : { ...verifyAfter(p, current.id, requestId, client), ...(handed ? { handed } : {}) },
        },
      ];
    }
    case "unreserve":
      // The earlier work is reconciled. The item keeps its stage and holds nothing
      // until it is claimed or started again.
      if (!reserved(current).length) throw new WorkError("invalid");
      keepLiveScope(current, { ...item, unreserved: true }, active, client);
      return [{ type: a.type, item: { ...item, unreserved: true }, note: a.note }];
    case "attach":
      return [{ type: a.type, item, attachment: a.attachment }];
    case "retest": {
      // Only a check nobody has ever started: one under way, finished, or shelved
      // again after either, keeps the candidate its evidence is about, and a
      // fresh check is a new item (B75).
      if (
        p.history.some(
          ({ work }) =>
            work && "item" in work && work.item.id === a.id && work.item.stage !== "To do",
        )
      )
        throw new WorkError("started");
      if (a.was === a.candidate || !current.dependencies.includes(a.dependency))
        throw new WorkError("invalid");
      const from = current.retests.find((r) => r.dependency === a.dependency)?.candidate ?? null;
      // The caller read another candidate than the item has now.
      if (from !== a.was) throw new WorkError("mismatch");
      const { candidate: to, dependency } = a;
      item.retests = current.retests.flatMap((r) =>
        r.dependency !== dependency ? [r] : to ? [{ dependency, candidate: to }] : [],
      );
      if (from === null && to) item.retests = [...item.retests, { dependency, candidate: to }];
      validate(item, items, required, share(), current);
      return [{ type: a.type, item, note: a.note, retest: { dependency, from, to } }];
    }
    case "writes":
      // Checked below as a change of resources is: an overlap with other started
      // work is refused, and started work keeps a list where the project asks
      // for one (B75).
      if (a.resources) item.resources = a.resources;
      else delete item.resources;
      keepLiveScope(current, item, active, client);
      validate(item, items, required, share(), current);
      return [{ type: a.type, item, note: a.note }];
    case "assign": {
      // Who it is for and how long it may take. Nothing else about the item moves:
      // a claim is still checked as any other (PH-3).
      try {
        const terms = nextAssignment(p, current, a, {
          id: requestId,
          now,
          items,
          tasks: agentTasks(p),
          held:
            !!active ||
            [...items.values()].some(
              (i) =>
                !!live(i) &&
                agentTasks(p).has(i.id) &&
                ownerOf(i, items, agentTasks(p)).id === a.id,
            ),
          ...(agent === undefined ? {} : { client }),
        });
        const { assignment: _before, ...rest } = item;
        return [
          {
            type: a.type,
            item: { ...rest, assignee: a.to, ...(terms ? { assignment: terms } : {}) },
            note: a.note,
            assigned: { from: a.was, to: terms?.minutes ?? null },
          },
        ];
      } catch (e) {
        if (!(e instanceof AssignmentError)) throw e;
        throw new WorkError(e.reason, undefined, undefined, undefined, assignmentWords[e.reason]);
      }
    }
    case "return":
      // Corrections are wanted. The item goes back to Doing with nobody holding
      // it, also when the reviewer's lease was live: the next claim is how the
      // return is delivered (B73). A Fail on a spot check takes Done work back the same way (B63).
      if (current.stage !== "Review" && !looked) throw new WorkError("invalid");
      if (a.request) {
        // A verdict: the owner fails a Verify, or the owner or the named agent
        // asks for changes on a Review (B60).
        const r = checkOn(a.request);
        // What waits for a coordinator, the one that did the work may take back as well. Any other
        // agent may send it back too, also where the owner chose who closes it (B138).
        const back = me && forCoordinator(r) && ownWork(p, current, me);
        if (me && !forCoordinator(r) && !maySettle(r, me)) throw notYours(r, me);
        if (r.resolution) throw new WorkError("invalid");
        plainText(a.note);
        if (r.kind === "verify") {
          // The bug serves what the work serves, but for what the owner has put aside since (B62).
          const cites = (current.cites ?? []).filter((id) => {
            const state = records.get(id)?.record.state;
            return state === "accepted" || state === "proposed";
          });
          const { entries, resolution } = fail(composing, current, r.id, a, cites);
          before.push(...entries);
          resolve.push(resolution);
        } else {
          if (a.bug) throw new WorkError("invalid");
          // One reviewer's changes send the work back, and the other Reviews end.
          resolve.push(
            back
              ? { id: r.id, outcome: "ended", why: "returned" }
              : { id: r.id, outcome: "changes" },
          );
          for (const c of checks)
            if (c.id !== r.id) resolve.push({ id: c.id, outcome: "ended", why: "returned" });
        }
        delete item.check;
      }
      item.stage = "Doing";
      delete item.stageId;
      item.lease = null;
      // Others may have taken its files since it was closed. It holds none until it is claimed.
      if (looked) item.unreserved = true;
      break;
    case "close":
      // The review is accepted. Only the stage moves, so nothing has to be resent.
      // As with an edit, not over another client's live claim, except the owner's
      // Pass, which ends the claim as a return does (B60, B73). A Pass on a spot check leaves
      // the work Done and says that the owner has looked (B63). Whoever settles the check that
      // waits for a coordinator ends the claim too, the owner included.
      if (current.stage !== "Review" && !looked && (!inside || (owner && inside.open.length)))
        throw new WorkError("invalid");
      // Whoever may not close work here hears that before anything about how to (B138).
      if (me && !own && !closesHere(me)) {
        const may = agentMayClose(p, current, me, { claimed: active?.client === client });
        if (!may.ok) throw refused("forbidden", may.why);
      }
      if (a.doneBy !== undefined) {
        const wrong = me ? helperWrong(p, current, me, a.doneBy) : helperWords.owner;
        if (wrong) throw refused("invalid", wrong);
      }
      if (active && active.client !== client && !(a.request && (owner || coordinated))) {
        // Past the worker's claim goes only a close that says which check it settles (B63).
        const waits = me && checks.find(forCoordinator);
        const theirs = leads ? checks.find((r) => r.kind === "review") : undefined;
        const how = waits ? coordinatorWords(waits.id) : theirs && lookFirst(checks, theirs.id);
        if (how)
          throw refused(
            "claimed",
            `${current.worker?.name ?? "Someone"} still has a claim on this. ${how}`,
          );
        throw new WorkError("claimed");
      }
      if (a.request) {
        // The owner passes a Verify. An agent closes only under `agentMayClose`,
        // below: on its judgment, or as the agent a Review names (B60). It says why not where
        // the check waits for any coordinator, and this one did the work (B63).
        const r = checkOn(a.request);
        const named = r.kind === "review" && !forCoordinator(r);
        if (me && named && !maySettle(r, me)) throw notYours(r, me);
        if (me && (a.followUps?.length || a.closes?.length)) throw new WorkError("forbidden");
        if (r.resolution) throw new WorkError("invalid");
        plainText(a.note);
        if (agent !== undefined)
          resolve.push(
            r.kind === "review"
              ? { id: r.id, outcome: "approved" }
              : { id: r.id, outcome: "ended", why: "closed" },
          );
        else if (r.kind === "review" && !a.followUps?.length && !a.closes?.length)
          // The owner may come before any coordinator (B63), and before an agent that was asked to
          // look at it, since nobody else may be left once that is silent (B89, B138). Follow-ups,
          // and bugs closed with the work, come only with a check of their own, which lists them.
          resolve.push({ id: r.id, outcome: "approved" });
        else {
          if (r.kind !== "verify") throw new WorkError("invalid");
          const { entries, resolution } = pass(composing, current, r.id, a);
          before.push(...entries);
          resolve.push(resolution);
        }
        delete item.check;
      }
      item.stage = "Done";
      delete item.stageId;
      delete item.unreserved;
      item.lease = null;
      break;
    case "edit": {
      // An edit replaces every field but the resources, which it keeps unless it
      // names them: `null` clears the list to unknown (B72).
      const { resources: declared, computerOnly, ...fields } = a.fields;
      if (a.fields.kind !== current.kind) throw new WorkError("invalid");
      if (
        active &&
        (active.client !== client ||
          JSON.stringify(a.fields.worker) !== JSON.stringify(current.worker))
      )
        throw active.client === client
          ? refused("claimed", why.handOver)
          : new WorkError("claimed");
      Object.assign(item, { stageId: undefined, kindId: undefined, priority: undefined }, fields);
      // What someone reported stays in their words until it is planned (B64).
      if (me && (item.title !== current.title || item.description !== current.description)) {
        const wrong = textWrong(p, current, me);
        if (wrong) throw refused("forbidden", wrong);
      }
      // The owner's work never becomes an agent's task by an agent's own move, which
      // would let its review close it, nor a finished task the owner's work, which
      // would skip the owner's check, as filing it finished would. The owner may
      // move either (B59, B60).
      const moved = owner ? undefined : tierMove(p, current, item, items);
      if (moved === "agent") throw refused("forbidden", why.becomesTask);
      if (own && moved === "owner" && (item.stage === "Review" || item.stage === "Done"))
        throw refused("forbidden", why.finishedTask);
      if (me && (!own || moved === "owner")) {
        const begun = item.stage === "Doing" || item.stage === "Review";
        const starts = begun && item.stage !== current.stage;
        const holds = active?.client === client;
        // Nobody checks a task, so whom it names counts from when it is the owner's work (B155).
        const was = own ? undefined : current;
        const wrong = namingWrong(p, { was, is: item }, me, { starts, holds });
        if (wrong) throw refused("forbidden", wrong);
        // Moved on by hand, it begins or delivers the work just the same.
        if (starts && unnames) item.reviewer = null;
      }
      // Linked, it would count again, as open work of the owner's own: a way to hide the last
      // piece of a requirement behind it (B62).
      if (own && moved === "owner" && current.cites) throw refused("forbidden", why.linkedTask);
      // Or it would add to the owner's work where only they do (B63).
      if (own && moved === "owner" && handsOn(item)) throw refused("forbidden", levelWords.add);
      if (declared) item.resources = declared;
      else if (declared === null) delete item.resources;
      if (computerOnly) item.computerOnly = true;
      else if (computerOnly === false) delete item.computerOnly;
      if (item.stage === "Done" || item.stage === "To do") item.lease = null;
      // A release by hand lasts until the work is closed, shelved or started again.
      if (item.stage === "Done" || item.stage === "To do" || current.stage === "To do")
        delete item.unreserved;
      // A start by hand meets the same gate as a claim. Marking it Done is no start (PH-4).
      if (current.stage === "To do" && (item.stage === "Doing" || item.stage === "Review"))
        refuseTime(gateOf(p, current, items, now));
      keepLiveScope(current, item, active, client);
      // Moved into Review by hand: nothing says what is delivered now, and what
      // an earlier review delivered may have changed since (B74).
      if (item.stage === "Review" && current.stage !== "Review") delete item.candidate;
      break;
    }
    case "triage": {
      // What a call comes to is worked out in triage.ts (B64).
      const { type, id: _id, ...call } = a;
      if (agent === undefined) {
        answerAs(call);
        break;
      }
      const asker = { agent, client, full: !!judged?.full };
      const verdict = agentTriage(p, current, call, asker, items, standard);
      if (verdict.does === "refuse") throw refused(verdict.reason, verdict.why);
      // Advice leaves the item as it is.
      if (verdict.does === "advise")
        return [{ type, item, note: adviceNote(a), triage: recorded(call, verdict) }];
      item = answered(p, item, call);
      break;
    }
    case "accept":
      // An agent answers what is in triage with `triage`, which has it say why, and brings back
      // nothing the owner put away (B64).
      if (!owner && waitsInTriage(current)) throw refused("forbidden", triageWords.instead);
      if (takenIn(current)) throw new WorkError("invalid");
      if (!owner && outOfPlan(p, current)) {
        // Planned work the owner made an idea of never goes back to triage (B65).
        const trail = trailOf(p, current.id);
        const words = trail?.wasPlanned ? triageWords.ownersAway : triageWords.back;
        const hub = `${triageWords.sorted}, so only the owner accepts it.`;
        throw refused("forbidden", hubKept(trail?.answer) ? hub : words);
      }
      // Accept what is in triage or parked into Next, or restore what was put away where it was.
      if (outOfPlan(p, current)) {
        answerAs({ outcome: "accept" });
        if (current.suggestion === "dismissed") item.lane = current.lane;
        break;
      }
      // Taken in, linked work counts for its requirements. Finished, it was nobody's last piece,
      // and open, it would keep the owner from checking the whole (B62).
      if (!owner && current.cites) throw refused("forbidden", why.acceptLinked);
      if (handsOn(current)) throw refused("forbidden", levelWords.restore);
      if (!owner && ownersAway(p, current.id)) throw refused("forbidden", triageWords.ownersAway);
      item.suggestion = "accepted";
      break;
    case "dismiss":
      // Keep the item and its history, hidden from Up next and Plan. An agent answers
      // what is in triage with `triage`, which has it say why (B64).
      if (!owner && waitsInTriage(current)) throw refused("forbidden", triageWords.instead);
      if (current.suggestion === "dismissed") throw new WorkError("invalid");
      if (owner && !takenIn(current)) {
        answerAs({ outcome: "drop" });
        break;
      }
      if (!takenIn(current)) throw refused("invalid", answeredWords(p, current));
      // Only the owner puts away work they marked to check themselves (B60).
      if (!owner && current.ownerCheck) throw refused("forbidden", why.dismissMarked);
      // Nor does an agent put away linked work, its own task included (B62).
      if (!owner && current.cites) throw refused("forbidden", why.dismissLinked);
      if (current.stage !== "To do") throw new WorkError("invalid");
      if (!own && handsOn(current)) throw refused("forbidden", levelWords.dismiss);
      // Nor what the owner reported or accepted, or has something of theirs in it: an agent could
      // else accept their bug and put it away right after (B64).
      if (!owner) {
        const theirs = ownersIn(p, current, items);
        if (theirs) throw refused("forbidden", ownersWords[theirs]);
      }
      // Reopened under a spot check, it could else be put away where the owner never sees it (B63).
      if (!owner && owed(p, current.id) === "look") throw refused("forbidden", levelWords.putAway);
      // Nor is what is with them until they answer.
      if (!owner && answerOwed(p, current, !!me?.kept))
        throw refused("forbidden", levelWords.putAwayOwed);
      item.suggestion = "dismissed";
      item.lease = null;
      break;
    case "claim": {
      if (active)
        throw active.client === client ? refused("claimed", why.yours) : new WorkError("claimed");
      if (item.stage === "Done") throw new WorkError("blocked");
      if (owner) refuseTime(gateOf(p, current, items, now));
      else refuseEarly(p, current, items, now);
      // Every claim is a start for whoever makes it, also on work already in
      // Doing whose lease lapsed or was released (B70).
      if (item.hold) throw new WorkError("held", undefined, item.hold);
      const share = sharing(p, now.getTime(), owner);
      if (share.agent.has(current.id)) {
        // An agent task is the work of the session holding the work above it, as
        // for `task`: no other agent takes it up while that claim is live. The
        // owner's Take over may, as on any lapsed claim (B59).
        const parent = current.parent ? items.get(current.parent) : undefined;
        if (!owner && parent && claimsAbove(parent, items, now).some((c) => c.client !== client))
          throw new WorkError("claimed");
        // A new claim beneath held work needs the held item's live claim (B70).
        const barred = holdBarring(workAbove(current, items), client, now);
        if (barred) throw new WorkError("held", undefined, barred);
      }
      item.worker = a.worker;
      item.stage = "Doing";
      delete item.stageId;
      item.lease = lease;
      // The claim takes the reservation in the same write, also one released by
      // hand, and may declare what it will write (B72).
      if (a.resources) item.resources = a.resources;
      delete item.unreserved;
      claimable(item, share);
      // The first claim starts an assignment's time (PH-3).
      if (item.assignment) item.assignment = startAssignment(item.assignment, now);
      break;
    }
    default: {
      const above = current.parent ? items.get(current.parent) : undefined;
      // With its time over or paused, work can be reported and let go of, and no
      // claim is renewed. A worker whose claim ran out can't claim again, so while
      // nobody else has the work it may still do the same without one (PH-4).
      const gate = gateOf(p, current, items, now);
      const over = !!gate || !!shut;
      const late = over && lapsed;
      if (late && own && above && claimsAbove(above, items, now).some((c) => c.client !== client))
        throw new WorkError("claimed");
      // An agent's own task closes on review, from its own claim or, while nobody
      // holds the task, from the claim on the work above it (B59). This comes
      // before the rest of `review`: Done ends the claim, so `release` asks for
      // nothing more and never ends the claim above, and Done ends the
      // reservation, as `close` does (B72, B73). The candidate is recorded, or
      // cleared, as on any review (B74). A hold on the task refuses it, as it
      // refuses every move to Done, and a hold above it refuses it unless the
      // claim in hand sits at or below the held item (B70). A bug a failed check
      // filed closes the same way, unless the owner marked it to check, its review
      // or a task under it reports a concern, a check is already open on it, something was
      // merged into it, so that it is more than their check asked for (B64), or it is
      // the last piece of a user requirement (B62), or the owner checks everything here
      // and no check of the work it was found in is sure to show them the fix, or an agent has
      // changed it since and has no go-ahead for that, or they are still owed a look at it or
      // an answer on it where agents check each other (B63): then it goes to a check like the
      // owner's work, from its own claim (B60).
      if (
        a.type === "review" &&
        (own ||
          (current.found &&
            !current.ownerCheck &&
            !a.concerns?.length &&
            !reportedOn(p, current.id).tasks.length &&
            !checks.length &&
            !backTooOften(p, current.id, judged?.returns) &&
            !mergedInto(current.id, items).length &&
            !lastPieceOf(p, current.id).length &&
            !(handsOn(current) && !fixCloses(p, current, items, standard)) &&
            !stillOwed(p, current, standard)))
      ) {
        const claim =
          active ?? (above ? coveringClaim(above, items, now) : null) ?? (late ? { client } : null);
        if (!claim) throw claimGone(p, current, items, client, now);
        if (claim.client !== client) throw new WorkError("claimed");
        // The claim in hand closes the task unless a hold sits below it (B70).
        const chain = [current, ...workAbove(current, items)];
        const barred = holdBarring(chain, client, now, claimInHand(chain, now));
        if (barred) throw new WorkError("held", undefined, barred);
        // No check opens, so nobody would be shown them (B61).
        if (images) throw refused("invalid", why.imagesNowhere);
        // A concern on an agent's step counts for the owner's work above it. Once they are done
        // with that, no check of it is to come, so nobody would see the concern (B63).
        if (own && a.concerns?.length) {
          const above = ownerOf(current, items, agentTasks(p));
          const how =
            above.suggestion === "parked"
              ? "was parked"
              : above.suggestion === "dismissed"
                ? "was taken out of the plan"
                : above.stage === "Done"
                  ? "is already done"
                  : undefined;
          const key = itemKeys(p).get(above.id) ?? above.id.slice(0, 8);
          if (how) throw refused("invalid", concernUnseen(key, how, !!current.hold));
        }
        item.stage = "Done";
        delete item.stageId;
        delete item.unreserved;
        item.lease = null;
        if (a.candidate) item.candidate = a.candidate;
        else delete item.candidate;
        closesItself = true;
        break;
      }
      if (!active && !late) {
        // A bug that goes to a check needs its own claim, not the one above it (B60).
        const covers =
          a.type === "review" &&
          current.found &&
          above &&
          coveringClaim(above, items, now)?.client === client;
        if (!covers) throw claimGone(p, current, items, client, now);
        // The claim it is told to make would be refused for its time first (PH-4).
        refuseTime(gate);
        // One an agent has changed needs a go-ahead before anyone can claim it (B63).
        const early = handsOn(current) && startBars(p, current, items, standard);
        throw early ? refused("forbidden", early) : refused("expired", why.claimBug);
      }
      // Only whoever holds it reports on it. The owner can take it back, or give it to someone
      // else, at any time (B151).
      const lets = owner && (a.type === "release" || a.type === "handoff");
      if (active && active.client !== client && !lets) throw new WorkError("claimed");
      if (a.type === "handoff") {
        item.worker = a.worker;
        // Whom the owner gives it to finds it in their queue.
        if (owner) item.assignee = a.worker;
        item.lease = null;
      }
      if (a.type === "release") item.lease = null;
      // Any word from whoever has it ends what they said they wait for, unless they say so again.
      delete item.wait;
      const from = current.worker;
      if (lets && active && from?.kind === "Agent") {
        // Nor does the agent's queue go on offering it, and its steps under it end as well.
        if (a.type === "release") {
          item.worker = null;
          if (current.assignee?.kind === "Agent" && current.assignee.name === from.name)
            item.assignee = null;
        }
        const tasks = agentTasks(p);
        for (const step of items.values())
          if (
            tasks.has(step.id) &&
            live(step)?.client === active.client &&
            workAbove(step, items).some((i) => i.id === current.id)
          )
            quiet.push({ type: "release", item: { ...step, worker: null, lease: null } });
      }
      // After the cutoff, or in a pause, progress is a note and moves nothing (PH-4).
      if (a.type === "review" || (a.type === "progress" && !over)) {
        if (!over) item.lease = lease;
        delete item.stageId;
        item.stage = a.type === "review" ? "Review" : "Doing";
      }
      const asks = a.type === "progress" || a.type === "release" ? a.wait : undefined;
      if (asks) {
        if (agent === undefined) throw refused("invalid", why.waitOwner);
        if (own) throw refused("invalid", why.waitStep);
        plainText(asks.for);
      }
      const at = now.toISOString();
      const inMinutes = (minutes: number) => now.getTime() + minutes * 60_000;
      if (a.type === "progress" && a.wait) {
        // It keeps the work no longer than it may go on with it, and not at all under a hold (B182).
        refuseTime(gate);
        if (shut) throw refused("forbidden", shut);
        if (current.hold) throw new WorkError("held", undefined, current.hold);
        const ends = timeEnds(p, current) ?? Number.POSITIVE_INFINITY;
        const access = a.wait.ends ? Date.parse(a.wait.ends) : Number.POSITIVE_INFINITY;
        const until = Math.min(inMinutes(a.wait.minutes), ends, access);
        const wait = { kind: "claim" as const, for: a.wait.for, at };
        item.wait = { ...wait, until: new Date(until).toISOString() };
        const keeps = Math.max(until, Date.parse(lease.until));
        item.lease = { client, until: new Date(keeps).toISOString() };
      }
      if (a.type === "release" && a.wait && agent !== undefined) {
        if (item.stage !== "Doing") throw refused("invalid", why.waitStage);
        const { wake, minutes } = a.wait;
        const session = holderSession(client);
        const by =
          wake === undefined
            ? undefined
            : isOwnerName(wake)
              ? { kind: "Owner" as const }
              : { kind: "Agent" as const, name: nameIn(judged?.there, wake) };
        item.wait = {
          ...{ kind: "wake", for: a.wait.for, at },
          from: { name: agent, ...(session ? { session } : {}) },
          ...(by ? { by } : {}),
          ...(minutes === undefined ? {} : { look: new Date(inMinutes(minutes)).toISOString() }),
        };
      }
      // Review and release in one write, so no second revision is needed (B73).
      if (a.type === "review" && a.release) item.lease = null;
      // A review says what it delivers. One that names nothing clears the
      // record: what an earlier review delivered is not what is in review now (B74).
      if (a.type === "review") {
        if (a.candidate) item.candidate = a.candidate;
        else delete item.candidate;
      }
      // An agent's review of the owner's work asks for a check in the same entry:
      // the named agent reviewer's Review, unless that is the worker, else in Delegated a
      // Review by any coordinator (B63), else the owner's Verify. It replaces any check
      // open on the item (B60).
      if (a.type === "review" && me) {
        fresh(requestId);
        // The note says what changed, so it is the check's text too.
        const { criteria: reports, ...texts } = a.verify ?? {};
        plainText(a.note, ...Object.values(texts));
        // What it reports on criteria changes no status. It links the work to them, no more (B62).
        if (reports) item.cites = linksReported(p, records, current, own, reports);
        for (const r of checks) resolve.push({ id: r.id, outcome: "ended", why: "superseded" });
        const grant = grantOf(client);
        const verify = { ...a.verify, ...(a.candidate ? { candidate: a.candidate } : {}) };
        // Sent back and forth as often as the owner allows, it is theirs from now on, whoever it
        // names and whatever the level: the mark is the one thing no agent can take away (B117).
        const tooOften = backTooOften(p, current.id, judged?.returns);
        if (tooOften) item.ownerCheck = true;
        const heard = { connected: judged?.coordinator, there: judged?.there };
        const asks = tooOften
          ? undefined
          : asksFor(p, { was: unnamed, is: item }, me, { concerns: a.concerns, ...heard });
        if (asks) {
          raise = {
            id: requestId,
            kind: "review",
            for: asks,
            grant,
            review: a.candidate ? { candidate: a.candidate } : {},
            ...(a.verify ? { verify: a.verify } : {}),
            ...images,
          };
          item.check = { kind: "review", for: asks.kind === "Agent" ? [asks.name] : [] };
        } else {
          // An epic that agent has seen the end of it leaves to the owner by sending it (B138).
          const handed = leads && inside ? { handed: "left" as const } : {};
          raise = { id: requestId, kind: "verify", for: null, grant, verify, ...images, ...handed };
          item.check = { kind: "verify" };
        }
      }
    }
  }
  // When the owner goes on with what nobody had accepted, that accepts it: they start it, take it
  // over once a claim has ended, or answer the check of work that began before B64.
  const goesOn = item.stage !== current.stage || a.type === "claim" || a.type === "close";
  if (owner && goesOn && item.stage !== "To do" && outOfPlan(p, current)) {
    const { into: _into, ...rest } = item;
    item = { ...rest, suggestion: "accepted" };
  }
  // In Hands-on an agent's work comes to the owner with a review, and so with a check that says
  // what was done and lists what was fixed. That counts where the write puts it (B63).
  const toReview = item.stage === "Review" && current.stage !== "Review" && a.type !== "review";
  if (toReview && !own && handsOn(item)) {
    // What else bars the claim it is told to make comes first, also under a hold, and a plan
    // where it needs one. Once its time is over or paused nobody can claim it, and the words say
    // what still works.
    if (!active) {
      refuseTime(gateOf(p, current, items, now));
      claimable(item);
    }
    const early = startBars(p, current, items, standard);
    if (early) throw refused("forbidden", early);
    const closes = closesByReview(p, current, items, standard);
    throw refused("forbidden", byHandWords(current, { claimed: !!active, closes }, names));
  }
  // Work that leaves Review without a verdict ends its open checks (B60).
  const settled = new Set(resolve.map((r) => r.id));
  const left = checks.filter((r) => !settled.has(r.id));
  if (current.stage === "Review" && item.stage !== "Review" && left.length) {
    const ended = item.stage === "Done" ? "closed" : a.type === "return" ? "returned" : "moved";
    for (const r of left) resolve.push({ id: r.id, outcome: "ended", why: ended });
    delete item.check;
  }
  // So does work that leaves Done before the owner answered its spot check (B63), or that they
  // put away from triage as it is (B64).
  if (spot && (item.stage !== "Done" || setAside(item)) && !settled.has(spot.id))
    resolve.push({ id: spot.id, outcome: "ended", why: "moved" });
  // And a plan the owner hasn't answered, once nothing is left to approve (B63).
  const plan = openOn(p, current.id).find(isPlan);
  // One for a part ends as well once nobody works on anything in there, since a yes would start
  // nothing: what it is in was parked or put away, or it was moved into something that is (B65).
  const stopped = (i: Item) => (owner && i.suggestion === "dismissed") || !!waitsAbove(p, i, items);
  const stops = stopped(item) && !stopped(current);
  const over = plan && (planOver(current, item, !owner, items) ?? (stops ? "closed" : undefined));
  if (over) resolve.push({ id: plan.id, outcome: "ended", why: over });
  const parts = stops ? [...items.values()].filter((i) => within(i, item.id, items)) : [];
  for (const part of parts) {
    const ended = openOn(p, part.id)
      .filter(isPlan)
      .map((r) => ({ id: r.id, outcome: "ended" as const, why: "closed" as const }));
    // An entry of its own, as everything that reads what waits on a part goes by the part.
    if (ended.length) quiet.push({ type: "edit", item: part, resolve: ended });
  }
  // An agent takes the owner's work to Done only under decision 2 of B60, and
  // the close is recorded as not checked by the owner. A Review comes first: no
  // agent closes past one still open, though the agent it names may close by
  // approving its own, as its verdict (B60).
  let unchecked = false;
  /** What agents reported before the last review, which the note of a close by that agent says (B138). */
  let problems: string[] = [];
  // Finished work that nobody had accepted counts as closed by whoever takes it in: no check of it
  // was ever answered, and in the plan it would read as Done like all else there (B138).
  const takes = current.stage === "Done" && !takenIn(current) && takenIn(item);
  if (agent !== undefined && item.stage === "Done" && (current.stage !== "Done" || takes) && !own) {
    // Also when it came to Review by hand, without the check that would have marked it (B117).
    if (backTooOften(p, current.id, judged?.returns))
      throw refused("forbidden", returnsWords.owners(agentReturns(p, current.id).length));
    if (!closesItself) {
      const open = checks.filter(
        (r) =>
          r.kind === "review" && !resolve.some((s) => s.id === r.id && s.outcome === "approved"),
      );
      // Moved in the same write, it is judged by the stricter of the two places (B63), and closed
      // only by an agent that may close work in both (B138).
      const there = standing(item);
      const level = stricter(here.level, there.level);
      const closers = [here.coordinator, there.coordinator].filter((name) => name !== undefined);
      const closer = closers.find((name) => name !== agent) ?? closers[0];
      const kept = !!me?.kept;
      const who = { agent, client, level, closer, kept };
      const helper = a.type === "close" && a.doneBy !== undefined;
      const may = agentMayClose(p, current, who, { claimed: active?.client === client, helper });
      if (takes && !may.ok) throw refused("forbidden", finishedWords(who));
      // Nothing about how to close it to an agent the owner didn't choose for that.
      if (!may.ok && !closesHere(who)) throw refused("forbidden", may.why);
      // Hub refuses the one they chose nothing here: it is told to wait for a separate checker,
      // and the owner trusts it. Naming one review ends them all. Nor does any that may close it
      // wait for an agent Hub hasn't heard from for hours (B89).
      const passes = (r: Request) => closer === agent || instead(r, who);
      const waiting = about ? open.filter((r) => !passes(r)) : open;
      const [first] = waiting;
      if (first) {
        // The agent the only open Review names closes by settling it, if it may close at all.
        // So does any that coordinates, when it waits for one (B63).
        const names = reviewersIn(waiting);
        if (may.ok && names.length && !names.includes(agent) && waiting.every(passes))
          throw refused("forbidden", lookFirst(waiting, first.id));
        const yours = waiting.length === 1 && (forCoordinator(first) || maySettle(first, who));
        if (!yours && names.length) throw refused("forbidden", reviewsOpenWords(names));
        if (!may.ok) throw refused("forbidden", may.why);
        // One close settles one of them, so with a second it says which to settle first (B63).
        if (about && yours)
          throw refused(
            "forbidden",
            forCoordinator(first)
              ? twoReviewsWords(about.id, first.id)
              : twoReviewsWords(first.id, about.id),
          );
        const words = forCoordinator(first) ? coordinatorWords : yourReviewWords;
        throw refused("forbidden", words(first.id));
      }
      if (!may.ok) throw refused("forbidden", may.why);
      problems = closer === undefined ? [] : problemsBefore(p, current);
      // Only a close has a note that can say so.
      if (problems.length && a.type !== "close" && !roundCounts(current))
        throw refused("forbidden", levelWords.closeWithNote);
      if (!takes && roundCounts(current)) {
        // The close says what was checked, and may be picked for the owner to look at. Nothing
        // refused here depends on the draw, the write's ID included, or an agent could tell
        // from a refusal, or send closes that only go through when they aren't picked (B63).
        const missing = noteMissing(a, current);
        if (missing) throw refused(missing.reason, missing.words);
        fresh(requestId);
        if (pickable(p, current, standard) && (judged?.pick || owed(p, current.id)))
          raise = { ...verifyAfter(p, current.id, requestId, client), spot: true };
      }
      unchecked = true;
    }
  }
  validate(item, items, required, share(), current);
  if (next !== revision) throw Error("Composed entries out of step");
  // How many those are shows only once everything else is settled, so they take their revisions
  // here, and the write's own entry still comes last.
  const ends = quiet.map((e) => ({ ...e, item: { ...e.item, revision: next++ } }));
  item = { ...item, revision: next };
  const said = "note" in a ? a.note : undefined;
  return [
    ...before,
    ...ends,
    {
      type: a.type,
      item,
      note: problems.length ? withProblems(said, problems) : said,
      ...(raise ? { raise } : {}),
      ...(resolve.length ? { resolve } : {}),
      ...(a.type === "review" && a.concerns ? { concerns: a.concerns } : {}),
      ...(unchecked ? { unchecked: true as const } : {}),
      ...(unchecked && a.type === "close" && a.doneBy ? { doneBy: a.doneBy } : {}),
      ...(a.type === "triage"
        ? { triage: recorded(a), ...(a.doneBy ? { doneBy: a.doneBy } : {}) }
        : {}),
    },
  ];
}
/**
 * Refuses a write that marks what can't be, or that gives marked work to the cloud (B191). A bug
 * from a review goes to whoever did the work, and to nobody when that is an agent in the cloud,
 * which had begun before the mark came. So does marked work that such an agent lets go of, or that
 * comes back from review. What becomes an epic loses its mark.
 */
function keepMarks(
  p: Project,
  { action }: WorkCommand,
  wrote: readonly WorkEvent[],
  who: Parameters<typeof markWrong>[3],
): readonly WorkEvent[] {
  const before = workspace(p).items;
  const itemsWith = (works: readonly WorkEvent[]) =>
    new Map([
      ...before,
      ...works.flatMap((work) => ("item" in work ? [[work.item.id, work.item] as const] : [])),
    ]);
  const kept = wrote.map((work) => {
    if (!("item" in work) || !losesMark(work.item, before.get(work.item.id))) return work;
    const { computerOnly: _, ...item } = work.item;
    return { ...work, item };
  });
  const first = itemsWith(kept);
  const made = kept.map((work) => {
    if (!("item" in work)) return work;
    if (work.type === "create" && work.item.found && givenAway(work.item, first, who.there))
      return { ...work, item: { ...work.item, assignee: null } };
    return { ...work, item: freed(p, work, before.get(work.item.id), first) };
  });
  const after = itemsWith(made);
  const all = made.flatMap((work) => ("item" in work ? [work.item] : []));
  const byHand = action.type === "edit" || action.type === "create";
  const assigns = action.type === "assign";
  for (const is of all) {
    const wrong = markWrong(
      p,
      { was: before.get(is.id), is, byHand, assigns },
      { before, after },
      who,
    );
    if (wrong) throw refused(wrong.reason, wrong.why);
  }
  return made;
}
/**
 * `agent` names the agent that made the change; without it the owner did (B47).
 * Every entry of the write takes the next revision and the same author (B60).
 * Whoever names an agent also says what the default review level is, or that
 * there is none, and whether this write was drawn for a spot check: left out,
 * Hands-on would be Checkpoints, and no close ever picked, without a sound (B63).
 */
export function applyWork(p: Project, cmd: WorkCommand, client: string, now: Date): Project;
export function applyWork(
  p: Project,
  cmd: WorkCommand,
  client: string,
  now: Date,
  agent: string | undefined,
  judged: Judged,
): Project;
export function applyWork(
  p: Project,
  cmd: WorkCommand,
  client: string,
  now: Date,
  agent?: string,
  judged?: Judged,
): Project {
  if (agent !== undefined && !judged) throw Error("Missing review default for an agent's write");
  if (cmd.projectId !== p.id) throw new Conflict("unknown");
  if (cmd.expectedRevision !== p.revision) throw new Conflict("stale");
  if (agent !== undefined && cmd.part) throw refused("forbidden", undoWords.part);
  // What some work waits for never outlasts what it was about, whatever this write does to it, and a
  // hold or time that is over ends it at once (B182).
  const wrote = update(p, cmd, client, now, agent, judged);
  const there = judged?.there ? { there: judged.there } : {};
  const who = { agent, client, ...there, now: now.getTime() };
  const made = keepMarks(p, cmd, wrote, who);
  const works = made.map((work) => {
    if (!("item" in work) || !work.item.wait) return work;
    const { items } = workspace(p);
    const item = waitCut(p, work.item, items, now) ?? work.item;
    return { ...work, item: settled(item, now.getTime()) };
  });
  let after = details(p);
  // An agent's entry records its session, so notes tell sessions apart (B55).
  // The owner's names the answer it is part of, which goes back whole (B166).
  const author = {
    ...(agent ? by(agent, holderSession(client), keyIn(client)) : by()),
    ...(agent === undefined ? { part: cmd.part ?? cmd.requestId } : {}),
  };
  const entries = works.map((work, i) => {
    const before = after;
    if (work.type === "snooze") after = { ...before, revisitDate: work.date };
    const day = work.type === "undo" ? dayBefore(p, work.answer) : undefined;
    if (day !== undefined) after = { ...before, revisitDate: day };
    return { ...author, at: now.toISOString(), before, after, work, revision: p.revision + 1 + i };
  });
  const changed = { ...p, ...after, revision: p.revision + entries.length };
  const next = extended(p.history, changed, entries);
  // Whatever an agent wrote, it may not leave a user requirement with all its work done when it
  // wasn't. The writes that would are refused above, each with its own reason. This looks only
  // at the outcome, so one nobody thought of is refused as well (B62).
  const finished = agent === undefined ? [] : finishedBy(p, next);
  if (finished.length) {
    const names = listed(finished.map((view) => requirementKey(p, view)));
    throw refused("forbidden", `This would finish ${names}, and only the owner does that.`);
  }
  // Nor may it leave the owner's work where they check less, begun without the plan they
  // approve first, or with a reported problem they would no longer hear of, by whatever way (B63).
  // Nor does it work on what nobody has accepted, or what the owner put away (B64).
  if (agent !== undefined && judged) {
    const items = { before: workspace(p).items, after: workspace(next).items };
    const { action } = cmd;
    const wrote = "id" in action ? action.id : undefined;
    const { names = hubNames } = judged;
    const standard = { review: judged.standard, now: now.getTime(), names };
    const waiting = action.type === "triage" ? items.before.get(action.id) : undefined;
    const joins =
      action.type === "triage" &&
      waiting &&
      joinsPackage(p, waiting, action, agent, items.before, standard);
    const loose = loosened(p, items, standard, { wrote, joins: joins ? waiting.id : undefined });
    if (loose) throw refused("forbidden", loose);
    const early = unplanned(p, next, items, standard, wrote);
    if (early) throw refused("forbidden", early);
    // What a step reported says more of where it may go than that the owner put that place away.
    const lost = concernLost(p, items, action.type === "review" ? wrote : undefined);
    if (lost)
      throw refused(
        "forbidden",
        concernKept(p, lost, action.type === "dismiss" && wrote === lost.on.id),
      );
    const waits = untaken(p, items);
    if (waits) throw refused("forbidden", untakenWords(p, waits));
    // Nor does it start on what the owner has under Later (B153).
    const later = begunUnderLater(p, items, { now: now.getTime(), agent });
    if (later) throw refused("forbidden", heldByEpicWords(p, later.item, later.epic, judged.names));
  }
  return next;
}

/**
 * A project in which agents keep no work any more for as long as they said they would wait, or
 * undefined where nobody did. `whose` says which claims, by who holds them. It is for when agents are
 * paused, or can't come back since their access ended, and Hub is the author of the entries (B182).
 * A hold and time that is over end one as well, which an undo or a project that was out of Hub can
 * bring back.
 * What is left is what any other claim has since the last word of whoever has it.
 */
export function endClaimWaits(p: Project, now: Date, whose: (client: string) => boolean) {
  let { revision } = p;
  const { items } = workspace(p);
  const ends = [...items.values()].flatMap((item) => {
    if (!item.lease || !claimWait(item, now.getTime())) return [];
    const cut = whose(item.lease.client) ? cutWait(item, now) : waitCut(p, item, items, now);
    return cut ? [waitEnded(cut, ++revision)] : [];
  });
  if (!ends.length) return undefined;
  const state = details(p);
  const entries = ends.map((work) => ({
    ...{ actor: "Migration" as const, at: now.toISOString() },
    ...{ before: state, after: state, work, revision: work.item.revision },
  }));
  return extended(p.history, { ...p, revision }, entries);
}

export function localDay(date: Date, offset = 0) {
  const d = new Date(date);
  d.setDate(d.getDate() + offset);
  return [
    d.getFullYear().toString().padStart(4, "0"),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
/** The projects the owner wanted to come back to by now, with the longest overdue first. */
export function revisit(projects: Project[], now: Date) {
  const today = localDay(now);
  return projects
    .flatMap((project) => {
      const date = project.revisitDate;
      return date && date <= today ? [{ project, today: date === today, date }] : [];
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.project.title.localeCompare(b.project.title));
}
