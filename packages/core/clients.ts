import type { Project } from "../contracts";
import {
  envelope,
  type Grant,
  noticeName,
  operations,
  release,
  stageLevel,
} from "../contracts/clients";
import type { CommitsResult } from "../contracts/commits";
import {
  type DiscussionCommand,
  type DiscussionEntry,
  type DiscussionInput,
  startText,
  type Voice,
} from "../contracts/discussions";
import { evaluationLimits, imageType } from "../contracts/evaluation";
import { groomAction } from "../contracts/groom";
import { defaults, type ProjectStatus } from "../contracts/preferences";
import { hiddenText, type Image, inert, requestLimits } from "../contracts/requests";
import type { DocumentEntry, Item, ReviewSetting, WorkInput } from "../contracts/work";
import { asWritten } from "./activity";
import { type Alert, alertsFor, alertsOf, firstAlerts, isFor } from "./alerts";
import { type AssignmentClock, assignmentClock, type Stint } from "./assignments";
import { type Closing, closingHandoff, endedSessions, masked } from "./closing";
import { apart } from "./computer";
import { computerWords, markedAt } from "./computerOnly";
import { queueFor, returnedBug } from "./control";
import { coordinatingGuide } from "./coordinating";
import { agentSays, waitsFor } from "./coordinators";
import { readerKey } from "./discussionInbox";
import {
  cursorOf,
  type DiscussionShelf,
  entriesSince,
  handOver,
  openQuestionsOn,
  readable,
  talk,
} from "./discussionReading";
import { type Discussion, DiscussionError, discussionWords } from "./discussions";
import {
  afterWrite,
  changedDiscussions,
  listDiscussions,
  named as namedMessage,
  type Place,
  type Thread,
  wholeDiscussion,
} from "./discussionTools";
import {
  cursorAt,
  dealtStill,
  type FeedEvent,
  feedEvents,
  feedNow,
  type ItemEvent,
  placeOf,
} from "./feed";
import {
  asHere,
  changedUnder,
  fromCloudWords,
  handedAt,
  heldHere,
  isFromCloud,
  saidHere,
  wordsAt,
} from "./fromCloud";
import { mayRead } from "./grantReads";
import { groomWords } from "./groom";
import { agentGuide } from "./guide";
import { type HeardBack, hearsBack, takenBackIn } from "./hearsBack";
import { imageKeys, imagesNamed, type NamedImage, picturesOn } from "./images";
import { author, brief, Conflict, DiskFull, glimpse, list, withKey } from "./index";
import { onlyNamed } from "./issueTalk";
import { formatKey, itemByNumber, itemNumbers, parseKey } from "./keys";
import { gave, lastLook, newIn } from "./known";
import { heldByEpic } from "./later";
import { claimWaits, planOn, planWaits, type Standard, toldOf } from "./levels";
import { narrowed, onePage, shortRow, type Wanted } from "./listing";
import { unmerged } from "./merged";
import { toolNames } from "./names";
import {
  inactiveStatuses,
  laterCount,
  laterSays,
  type NextRow,
  nextPage,
  nextRows,
  rankBy,
} from "./next";
import { type Notes, notesAtOnce, wholeNotes } from "./notes";
import { isPlan, planAsk, planWords } from "./plans";
import { closedTo, notFor } from "./reach";
import {
  forCoordinator,
  isCheck,
  isSpot,
  openOn,
  type Request,
  requestRef,
  requests,
} from "./requests";
import { requirementKey, requirements } from "./requirements";
import {
  citedKeys,
  named,
  proposalWords,
  proposedReply,
  reported,
  reportsWords,
  reportWords,
  requirementList,
  servedBy,
  unmetAt,
  wholeRequirement,
} from "./requirementTools";
import { facts, rollupOf, tasksOf } from "./rollup";
import { searchReply, searchWords } from "./searchReply";
import { stoppedSays } from "./stopWaits";
import { SyncClosed } from "./syncing";
import { agentTasks, setAside, sortedByHub, takenIn } from "./tiers";
import { type There, waitsAbove, withAsker } from "./trail";
import { triageWords } from "./triage";
import { entryOf, standingOf } from "./triageSays";
import {
  adviceFor,
  alsoReported,
  filed,
  reportsOf,
  stageSaid,
  triagedIn,
  triageReply,
  wholeEntry,
} from "./triageTools";
import { asRead } from "./undo";
import { undoSays } from "./undoNews";
import { waitingGuide } from "./waiting";
import { letGoBy, waitRow, wakeReply } from "./waitSays";
import { claimWait, sameName, wakeWait } from "./wakeUps";
import { whoChecks } from "./whoChecks";
import {
  blockedBy,
  claimGone,
  claimInHand,
  claimsAbove,
  gateOf,
  heldAbove,
  holdBarring,
  type Reservation,
  type Returned,
  recheck,
  refused,
  reserved,
  reservedBy,
  returned,
  scopeRequired,
  sentBack,
  sharing,
  takenBack,
  WorkError,
  workAbove,
  workspace,
} from "./work";
import { openPackage, openSession, projectSessions, sessionClock } from "./workSession";
import { wrongInput } from "./wrongInput";
export interface Owner extends DiscussionShelf {
  get(id: string): Project | undefined;
  /** The whole notes of some entries, where `get` gives only the start of a long one (B160). */
  notes: Notes;
  /**
   * `agent` names the agent the history entry is attributed to (B47). `check`
   * runs on the current project inside the write, after a retry has been
   * answered from its first attempt, and refuses a new request by throwing.
   * `images` are those Hub read for this write (B61). `full` says that the agent has full
   * access. Without it what it decides in triage is kept as advice (B64).
   */
  work(
    input: unknown,
    client: string,
    agent?: string,
    check?: (p: Project) => void,
    images?: readonly Image[],
    full?: boolean,
  ): Project;
  /**
   * The owner's definitions, for how much they check in a project without a level of its
   * own (B63). Not optional: without it agents would be told less than Hub refuses.
   */
  /** `priorities` is their order, highest first, which Up next goes by (B114). */
  preferences(): {
    review?: ReviewSetting;
    priorities?: readonly { id: string }[];
    statuses?: readonly ProjectStatus[];
    lanes?: readonly { id: string; name: string }[];
    stages?: readonly { id: string; name: string }[];
  };
  /**
   * Who with full access Hub has heard from in the last hours, so that something in triage can
   * wait for one of them (B64, B129). Left out it is nobody. In a project that syncs that includes
   * agents elsewhere (B106).
   */
  there?(projectId?: string): There;
  /**
   * Why nothing can be written in a project now, such as while Hub can't reach the owner's server
   * (B106). Left out everything can.
   */
  closed?(projectId: string): string | undefined;
  /**
   * Since when agents could work, in milliseconds: Hub has run since then, on a computer that was
   * awake, with agents free to go on. Infinite while the owner has paused them. Left out it is
   * always (B163).
   */
  upSince?(): number;
  /**
   * The level and coordinator for all projects as they were at a time, as far back as Hub has seen
   * them since it started. No project's history says that (B180).
   */
  reviewAt?(at: number): ReviewSetting | undefined;
  /**
   * What the sessions of the access that asks were told of answers the owner took back, or null
   * when it isn't the agent that asks (B166).
   */
  heardBack?: HeardBack | null;
  /** Project holding a prefix, current or retired. */
  keyOwner?(prefix: string): string | undefined;
  /** Every project, for a full session's queue across projects. */
  all?(): unknown[];
  /** Who has dealt with which events of a project's feed (PH-7). */
  acknowledgements?(projectId: string): Acknowledgement[];
  /** Records one, or gives the one this agent already has for the event, unless this one is `anew`. */
  acknowledge?(
    input: { requestId: string; projectId: string; event: number },
    client: string,
    agent: string,
    anew?: boolean,
  ): Acknowledgement;
  /** The same for alerts, which are named and not numbered (PH-8). */
  alertAcknowledgements?(projectId: string): AlertAcknowledgement[];
  acknowledgeAlert?(
    input: { requestId: string; projectId: string; id: string; event: string },
    client: string,
    agent: string,
  ): AlertAcknowledgement;
  /** Records several at once, and gives how many. A retry gives the same (B188). */
  acknowledgeMentions?(
    input: {
      requestId: string;
      projectId: string;
      until: string;
      all: readonly { id: string; event: string }[];
      left: number;
    },
    client: string,
    agent: string,
  ): { marked: number; left: number };
  /** With `full` access an agent moves any topic to an issue or back (B150). */
  discuss?(
    command: DiscussionCommand,
    client: string,
    by: Voice,
    full?: boolean,
  ): { entry: DiscussionEntry };
}
export type Acknowledgement = { event: number; agent: string; at: string };
export type AlertAcknowledgement = { id: string; event: string; agent: string; at: string };
/**
 * Whether an agent of this name has a grant now that can read a project's feed
 * (PH-8), or only its `discussions`, which any grant can (PH-15).
 */
export type Reach = (name: string, projectId: string, discussions?: boolean) => boolean;
/**
 * What Hub found on the disk for one call (B61): the project's picture folder,
 * the images the call names as Hub read them, or why it can use neither. `late`
 * is a disk that did not answer in time, so the same call may work later.
 */
export type Pictures = { folder: string } | { images: Image[] } | { why: string; late?: true };
/** The images one write names, for an item, with the keys their names may start with. */
export type Naming = {
  projectId: string;
  requestId: string;
  keys: readonly string[];
  named: readonly NamedImage[];
};
/**
 * Finds the pictures of a call. Nothing here can: core never reads the disk.
 * `authorize` throws once the caller has lost its access. It is asked when the
 * call's turn comes, before Hub touches the disk.
 */
export interface PictureSource {
  /**
   * The project's folder, made when it is missing, or undefined for an unknown
   * project. `authorize` is asked again before the folder is given.
   */
  place(projectId: string, authorize: () => void): Promise<Pictures | undefined>;
  /**
   * Reads what a write names and gives it to `run`, which writes it. A cleanup
   * can't come between. A retry finds what its first attempt recorded instead.
   * `run` is called once, and never with images after Hub has given up waiting.
   */
  naming<T>(
    naming: Naming,
    authorize: () => void,
    run: (found: Pictures | undefined) => T | Promise<T>,
  ): Promise<T>;
}
/** Something a call names that isn't in its project. `why` says so for a requirement (B62). */
class Unresolved extends Error {
  constructor(readonly why?: string) {
    super();
  }
}
/**
 * Plain words for refusals an agent can't act on from the reason alone (B60).
 * A refusal from core that says why keeps its own words.
 */
export const refusalWords = {
  forbidden:
    "Only the owner can do that. Agents never answer questions, review work for the owner or settle their own requests, and a Review is settled only by the agent it names.",
  limited: "There are too many open requests here. Wait for the owner to answer some first.",
  claimed: "Someone else has this. Leave it to them.",
  paused: "The owner has paused agents. You can still read. Wait, and send this again later.",
  // The same for what isn't there and for what this agent can't see.
  unavailable:
    "Hub has nothing by that name here that you can see. list and queue give the keys, and projects the IDs of projects.",
  /** Something in Hub failed, or isn't there in this one. A move may have gone through (B161). */
  failed: "Hub couldn't do this. Look at what came of it before you send it again.",
  /** A confirmation that nobody gave, which says `expired` like a claim that has run out. */
  unconfirmed: "The owner hasn't confirmed this, so nothing was done.",
  readOnly: "This grant can read but not write.",
  readNeedsWrite:
    "This grant sees only the project's list and its own queue. Reading an item or its requests needs a grant with write access.",
  otherProject: "This grant is for another project. Leave out projectId.",
  whichProject: "Say in projectId which project you mean. projects lists them with their IDs.",
  fullAccess: "This needs full access.",
  /** Hub asks the owner before each paid request, but not when they press this button (PH-106). */
  title:
    "Only the owner can ask for a suggested title, because it costs money and Hub doesn't ask before it's sent. Nothing was sent. Write the title yourself.",
  /** For `projects`, which most agents ask for first. */
  oneProject: "Your access is for one project, so you don't need this. Go on with queue and next.",
  me: "Give me a model, in one line of up to 60 characters, and in coordinator the name of who coordinates you, if you know it.",
  sharing:
    "Only the owner, or an agent with full access, shares a discussion with another project. Ask the owner.",
  rewound:
    "This place is not in the project's history. Its catalog was probably restored from a backup. Read again from the start, without after.",
  sessionOpen:
    "This work session is still open. Its closing handoff can be read once it is finished or its deadline has passed.",
  rewoundTalk:
    "This place is not in the project's discussions. Its catalog was probably restored from a backup. Read again from the start.",
  pastClaim:
    "Hub has this claim, but it is not yours now: it ran out, it was ended, or another session made it. Inspect the item. If it is free, claim it with a new requestId.",
  noneEnded: "No work session has ended in this project yet.",
  images: "Hub can't take images here. Describe what to look at in words instead.",
  imageList:
    "Give images as a list of up to 12, each with name, and side and pair if you need them.",
  imagesInOption:
    "Name images in one list beside the question, not inside an option. Use the option's title, or a short form of it, as pair.",
  noDefault: "Say in default what happens if the owner doesn't answer.",
  imagesElsewhere: "Only review and decide take images.",
  oneOrMentions:
    "Name one thing by its id and event, or pass mentionsUntil alone for all messages that name you up to that time.",
  mentionsLater:
    "That time hasn't come yet. Pass at of the newest message you know of, or an earlier time.",
  ownersMentions: (n: number) =>
    `${n === 1 ? "One message from the owner that you haven't been given yet stays" : `${n} messages from the owner that you haven't been given yet stay`} in your queue. Read ${n === 1 ? "it" : "them"} there.`,
  whichWait:
    "Say which wait is over. Send since, as queue, inspect and the reply to release give it, or expectedRevision.",
  notCommand: "command is Hub's own. Leave it out.",
  imagesInWork: "Name images with the review or decide tool, which checks them.",
  requirementList:
    "Give requirements as a list of up to 8, each by its key, such as PS-R3, or by its external ID.",
  criteria:
    "Give criteria as a list, each with requirement, by key or external ID, criterion, its number, met, which is yes, no or untested, and evidence if you have it.",
  ownerAnswers:
    "Only the owner answers this question, so it stays open. What you wrote is there as a reply, for them to read.",
  noTalk:
    "Hub couldn't read what is written on this issue, so none of it is here. The rest of this reply is right. Look later with discussions and item, and tell the owner if it stays like this.",
  criteriaNowhere:
    "This closed the work at once, without a review, so nobody reads what it says of criteria and Hub kept none of it. Say it in the review of the work above it.",
  proposal:
    "Give propose a why, and a title for a new requirement or, with of, what you would change: title, statement, criteria, for or capability. Each of the criteria has text, or only its number n if it stays.",
  triage:
    "Give triage an outcome, which is accept, merge, park, drop or back, or leave: true, and always a note of up to 4,000 characters that says why. into and under each take one key or ID, and doneBy a name of up to 40 characters.",
} as const;
/** The refusals that an agent can't act on from the reason alone, and nothing says more of them. */
const bare = new Set(["forbidden", "limited", "claimed", "paused", "unavailable"] as const);
/** The plain reason for one of those, or nothing for the others (B60, B161). */
export function whyNot(reason: string, why?: string) {
  if (why) return why;
  for (const one of bare) if (one === reason) return refusalWords[one];
  return undefined;
}
/** Why input was refused as invalid, when hidden characters in the owner's text are why (B60). */
export function hiddenIn(error: { issues: { message: string }[] }) {
  return error.issues.some((issue) => issue.message === hiddenText) ? hiddenText : undefined;
}
/**
 * Why input was refused where it has a key and Hub takes an ID, as in the writes of `desktop`
 * (B63). It doesn't look the key up, so it says the same whether or not there is such an item.
 */
export function keyForId(input: unknown, error: { issues: { path: PropertyKey[] }[] }) {
  for (const { path } of error.issues) {
    let value = input;
    for (const step of path)
      value = (value as Record<PropertyKey, unknown> | null | undefined)?.[step];
    if (typeof value === "string" && parseKey(value))
      return `${String(path.at(-1))} takes an ID here, not a key such as ${value.trim()}. queue, list and inspect give both.`;
  }
  return undefined;
}
/** Hub's own words for some input of the wrong shape (B60, B61, B62, B64). `wrongInput` has the rest. */
function shapeWords(
  operation: string,
  error: { issues: { message: string; path: PropertyKey[] }[] },
) {
  const field = (name: string) => error.issues.some((issue) => issue.path[0] === name);
  // Every write takes it, so what follows would say nothing of it (B161).
  if (field("expectedRevision")) return undefined;
  if (operation === "propose") return refusalWords.proposal;
  if (field("images")) return refusalWords.imageList;
  if (field("requirements")) return refusalWords.requirementList;
  if (field("criteria")) return refusalWords.criteria;
  if (operation === "groom") return hiddenIn(error) ?? groomWords.shape;
  const hidden = hiddenIn(error);
  if (hidden || operation !== "discuss")
    return hidden ?? (operation === "triage" ? refusalWords.triage : undefined);
  return error.issues.some((i) => i.message === startText) ? startText : undefined;
}
/** Whether an agent's input names an image anywhere in it (B61). */
export function namesImages(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== "object" || depth > 4) return false;
  return Object.entries(value).some(
    ([key, inner]) => key === "images" || key === "image" || namesImages(inner, depth + 1),
  );
}
/** Why images are in the wrong place in a call, or undefined when they aren't (B61). */
function misplaced(operation: string, payload: unknown) {
  if (operation !== "review" && operation !== "decide")
    return namesImages(payload) ? refusalWords.imagesElsewhere : undefined;
  if (!payload || typeof payload !== "object") return undefined;
  const { images: _list, ...rest } = payload as Record<string, unknown>;
  if (!namesImages(rest)) return undefined;
  return operation === "decide" && !Object.hasOwn(rest, "image")
    ? refusalWords.imagesInOption
    : refusalWords.imageList;
}
/**
 * What a call needs from the disk before it is dispatched (B61): the project's
 * picture folder, the images it names, or nothing. Only a sound call by a grant
 * that may write needs anything, so no other call makes Hub touch the folder.
 */
export function picturesFor(
  db: Owner,
  grant: Grant,
  input: unknown,
): "folder" | Naming | undefined {
  const parsed = envelope.safeParse(input);
  if (!parsed.success || !grant.write) return undefined;
  const { operation, payload, requestId } = parsed.data;
  const { projectId } = grant;
  if (operation === "images") return operations.images.safeParse(payload).data && "folder";
  if ((operation !== "review" && operation !== "decide") || misplaced(operation, payload))
    return undefined;
  const { data } = operations[operation].safeParse(payload);
  const p = db.get(projectId);
  if (!data?.images?.length || !p) return undefined;
  const { items } = workspace(p);
  const id = itemIn(db, projectId, data.id);
  if (!id || !items.has(id)) return undefined;
  return { projectId, requestId, keys: imageKeys(p, operation, id, items), named: data.images };
}
/**
 * Resolve an item ID or key within one project. A key whose prefix belongs to
 * another project, or no project, fails like an unknown item, so keys cannot
 * probe outside the grant (ADR 0029).
 */
export function resolveItem(db: Owner, projectId: string, ref: string) {
  const id = itemIn(db, projectId, ref);
  if (!id) throw new Unresolved();
  return id;
}
function itemIn(db: Owner, projectId: string, ref: string) {
  const key = parseKey(ref);
  const p = db.get(projectId);
  if (!key) {
    const small = ref.toLowerCase();
    // An ID can come from a program that writes it in capitals.
    return small !== ref && p && !workspace(p).items.has(ref) && workspace(p).items.has(small)
      ? small
      : ref;
  }
  const owner = db.keyOwner
    ? db.keyOwner(key.prefix)
    : p?.key === key.prefix
      ? projectId
      : undefined;
  return p && owner === projectId ? itemByNumber(p, key.number) : undefined;
}
/** The grant behind a client, whichever session it speaks for (ADR 0043). */
const grantOf = (client: string) => client.split("/")[0] ?? client;
/**
 * The IDs of the requirements a call names, in that order. One that isn't in the
 * project is refused, in the same words for a key of another project (B62).
 */
function requirementIds(p: Project | undefined, names: readonly string[]) {
  return names.map((name) => {
    const view = p ? named(p, name) : undefined;
    if (!view || typeof view === "string") throw new Unresolved(view);
    return view.record.id;
  });
}
export function keyOf(p: Project | undefined, id: string) {
  return formatKey(p?.key, p ? itemNumbers(p).get(id) : undefined, id);
}
const leaseEvents = new Set(["claim", "progress", "review", "release", "handoff"]);
/** The last claim event of each item, to tell a handoff from a release. */
function lastLeaseEvents(p: Project) {
  const last = new Map<string, string>();
  for (const { work } of p.history)
    if (work && "item" in work && leaseEvents.has(work.type)) last.set(work.item.id, work.type);
  return last;
}
/**
 * Who holds an item and until when, whether a lease lapsed, and who it was
 * handed to, so agents need no clock arithmetic or history reads (B51).
 */
function holding(item: Item, client: string, last: ReadonlyMap<string, string>, now = Date.now()) {
  const { lease, worker } = item;
  const live = !!lease && Date.parse(lease.until) > now;
  return {
    claimedUntil: lease?.until ?? null,
    mine: live && lease?.client === client,
    expired: !!lease && !live,
    holder:
      live && lease
        ? { name: worker?.name ?? null, session: lease.client.split("/")[1] ?? null }
        : null,
    worker: worker?.name ?? null,
    handedTo: last.get(item.id) === "handoff" && worker ? worker : null,
  };
}
/** Where an item sits (B59): the owner's work, or an agent's task, and the key of its parent. */
function placing(p: Project, item: Item, numbers: ReadonlyMap<string, number>) {
  return {
    tier: agentTasks(p).has(item.id) ? ("agent" as const) : ("owner" as const),
    parent: item.parent ? formatKey(p.key, numbers.get(item.parent), item.parent) : null,
  };
}
/** How an item stands with triage, in a row that any grant reads (B64). */
const inTriage = (triage: ReturnType<typeof standingOf>) => (triage ? { triage } : {});
/** Work a task may go under: an open issue or subtask the owner has taken in. */
function takesTasks(item: Item) {
  return (
    (item.kind === "Issue" || item.kind === "Subtask") && item.stage !== "Done" && takenIn(item)
  );
}
/** What every write reply says of the item it touched: its key, the revision and its stage (B59). */
function written(p: Project, id: string) {
  const item = workspace(p).items.get(id);
  return {
    id,
    key: keyOf(p, id),
    revision: p.revision,
    ...(item ? stageSaid(item) : { stage: null }),
  };
}
/**
 * Why a claim is not the caller's now, or null while it is. A claim that is sent
 * again gets its first result, which would let the caller go on with work it has
 * lost, so every way to claim asks this after the write (PH-6).
 */
export function claimLost(p: Project, id: string, client: string) {
  const { items } = workspace(p);
  const item = items.get(id);
  const lease = item?.lease;
  const live = !!lease && Date.parse(lease.until) > Date.now();
  if (live && lease.client === client) return null;
  const took = item && !live ? takenBack(p, item, items, client) : undefined;
  return {
    reason: live ? ("claimed" as const) : ("expired" as const),
    why: took ?? refusalWords.pastClaim,
  };
}
/** Whoever reads it knows that these words come from the cloud and give out no work here (B106). */
const inCloud = (is: unknown) => (is ? { cloud: true } : {});
/**
 * What keeps an item from being started: unmet prerequisites by key and stage,
 * the owner's hold, and other issues' reservations of what it writes. Also
 * what it writes and whether it holds that now. Each is absent when it does
 * not apply, to keep rows short (B70, B72).
 */
function readiness(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  numbers: ReadonlyMap<string, number>,
  sentBack: Map<string, Returned>,
  agent?: string,
) {
  const open = item.stage !== "Done";
  // The epic under Later that this agent waits for, or any that the owner didn't give it to (B153).
  const later = open && takenIn(item) && heldByEpic(p, item, items, { now: Date.now(), agent });
  const back = sentBack.get(item.id);
  const unmet = open ? blockedBy(item, items) : [];
  const taken = open ? reservedBy(item, items, sharing(p)) : [];
  // An agent task under held work reports the hold above it, which refuses its
  // claim for every session but the one holding the held item (B59, B70).
  const hold = item.hold ?? (open ? heldAbove(item, items, agentTasks(p)) : undefined);
  // Also on a finished retest: it passed, but on another candidate (B74).
  const again = recheck(item, items);
  // The request open on it: the question holding it, else the oldest (B60).
  const asked = openOn(p, item);
  const request = asked.find((r) => r.id === item.heldFor) ?? asked[0];
  const cloudWords = wordsAt(p, item, items);
  return {
    ...(unmet.length
      ? { blockedBy: unmet.map((id) => prerequisite(p, id, items, numbers, item)) }
      : {}),
    // What this item's last review delivered.
    ...(item.candidate ? { candidate: item.candidate } : {}),
    ...(again.length
      ? {
          recheck: again.map((r) => ({
            ...r,
            dependency: formatKey(p.key, numbers.get(r.dependency), r.dependency),
          })),
        }
      : {}),
    ...(hold ? { hold } : {}),
    ...(later && item.kind !== "Epic"
      ? { later: formatKey(p.key, numbers.get(later.id), later.id) }
      : {}),
    ...closedGate(p, item, items),
    ...(markedAt(item, items) ? { computerOnly: true } : {}),
    // Handed out there, and which of its words were written there, by the names of the fields (B106).
    ...(handedAt(p, item) ? { fromCloud: true } : {}),
    ...(cloudWords.length ? { cloudWords } : {}),
    ...(item.resources ? { resources: item.resources } : {}),
    ...(reserved(item).length ? { reserved: true } : {}),
    ...(taken.length ? { reservedBy: reservations(p, taken, items, numbers) } : {}),
    // Sent back from review for corrections, and nobody has claimed it since (B73),
    // with the bug a failed check filed (B60).
    ...(back
      ? {
          returned: {
            ...back,
            ...inCloud(isFromCloud(p, back.revision)),
            ...returnedBug(p, back.revision, items),
          },
        }
      : {}),
    ...(request ? { request: requestRef(request) } : {}),
    // The owner checks it themselves: no agent may close it (B60).
    ...(item.ownerCheck ? { ownerCheck: true } : {}),
  };
}
/**
 * Whether an agent could claim some work now and start on it, given its `readiness`. In Review
 * it can't be started: a claim would only take it back from its check. Nor can what waits in
 * triage, is parked or was put away, or what is under such work (B64). A claim can say itself
 * what it writes, so a list that is missing is nothing in its way (B72).
 */
function canStart(
  p: Project,
  item: Item,
  items: ReadonlyMap<string, Item>,
  standard: Standard,
  client: string,
  {
    blockedBy: unmet,
    hold,
    later,
    reservedBy: taken,
    timeGate: closed,
  }: ReturnType<typeof readiness>,
) {
  if (item.stage !== "To do" && item.stage !== "Doing") return false;
  const held = !!item.lease && Date.parse(item.lease.until) > Date.now();
  if (held || unmet || hold || later || taken || closed || !takenIn(item)) return false;
  if (waitsAbove(p, item, items) || closedTo(p, client, item, items, Date.now())) return false;
  const wait = wakeWait(item, Date.now());
  if (wait && !wait.over) return false;
  return !claimWaits(p, item, items, standard);
}
/** That somebody in the cloud changed what an agent here is working on (B106). */
const changedThere = (
  p: Project,
  client: string,
  item: Item | undefined,
  items: ReadonlyMap<string, Item>,
  now: number,
) =>
  item && changedUnder(p, client, item, items, now)
    ? { changedInCloud: fromCloudWords.changed(keyOf(p, item.id)) }
    : {};
/** The time that keeps work on an item from starting or going on, or nothing (PH-4). */
function closedGate(p: Project, item: Item | undefined, items = workspace(p).items) {
  const gate = item && item.stage !== "Done" ? gateOf(p, item, items, new Date()) : null;
  return gate ? { timeGate: gate } : {};
}
/** Who holds what, at most eight: the issue, its stage and worker, and the resource (B72). */
function reservations(
  p: Project,
  taken: Reservation[],
  items: ReadonlyMap<string, Item>,
  numbers: ReadonlyMap<string, number>,
) {
  return taken.slice(0, 8).map(({ id, resource, yours }) => {
    const other = items.get(id);
    return {
      key: formatKey(p.key, numbers.get(id), id),
      stage: other?.stage ?? null,
      worker: other?.worker?.name ?? null,
      resource,
      // Yours, when it is spelled differently: a file under a reserved directory, say.
      ...(yours !== resource ? { yours } : {}),
    };
  });
}
function prerequisite(
  p: Project,
  id: string,
  items: ReadonlyMap<string, Item>,
  numbers: ReadonlyMap<string, number>,
  dependent?: Item,
) {
  const dep = items.get(id);
  const retested = dependent?.retests.some((r) => r.dependency === id);
  return {
    key: formatKey(p.key, numbers.get(id), id),
    stage: dep?.stage ?? null,
    // In Review but on hold: its retest waits for the hold to be lifted.
    ...(dep?.hold ? { held: true } : {}),
    // In Review on another candidate than the retest names, or on none (B74).
    ...(retested && dep?.stage === "Review" ? { delivered: dep.candidate ?? null } : {}),
  };
}
/**
 * How a request was settled. In lists the owner's note is cut like any note;
 * `whole` keeps it whole, with the Decision document, follow-ups and bugs
 * closed (B60). Never the grant behind the request.
 */
function settled(
  p: Project,
  r: Request,
  items: ReadonlyMap<string, Item>,
  documents?: ReadonlyMap<string, DocumentEntry>,
) {
  const s = r.resolution;
  if (!s) return {};
  const named = (id: string) => ({ id, key: keyOf(p, id), title: items.get(id)?.title ?? null });
  const options = r.raise.decide?.options ?? [];
  const doc = documents && s.decision ? documents.get(s.decision) : undefined;
  return {
    status: s.outcome,
    settled: {
      outcome: s.outcome,
      ...(s.why ? { ended: s.why } : {}),
      by: author(s.by),
      ...inCloud(s.by.key),
      at: s.at,
      revision: s.revision,
      ...(s.choice !== undefined ? { choice: options[s.choice]?.title ?? null } : {}),
      ...(s.note ? (documents ? { note: s.note } : brief(s.note)) : {}),
      ...(doc
        ? { decision: { id: doc.id, title: doc.title, body: doc.body } }
        : s.decision
          ? { decision: { id: s.decision } }
          : {}),
      ...(s.bug ? { bug: named(s.bug) } : {}),
      ...(documents && s.followUps?.length ? { followUps: s.followUps.map(named) } : {}),
      ...(documents && s.closes?.length ? { closes: s.closes.map(named) } : {}),
      ...(s.next ? { next: s.next } : {}),
      // Closed by an agent, not checked by the owner (B60).
      ...(s.unchecked ? { unchecked: true } : {}),
      // That agent's word on who did the work, not Hub's (B63).
      ...(s.doneBy ? { saysDoneBy: s.doneBy } : {}),
    },
  };
}
/** One request in a list: who asked what on which item, and how it stands (B60). */
function requestRow(p: Project, r: Request, items: ReadonlyMap<string, Item>) {
  return {
    ...requestRef(r),
    on: keyOf(p, r.on),
    title: items.get(r.on)?.title ?? null,
    ...(r.raise.about ? { about: keyOf(p, r.raise.about) } : {}),
    by: author(r.by),
    ...inCloud(r.by.key),
    at: r.at,
    ...(r.raise.decide ? { question: r.raise.decide.question } : {}),
    ...(isPlan(r) ? { plan: true } : {}),
    ...(r.raise.blocks ? { blocks: true } : {}),
    ...(isSpot(r) ? { spotCheck: true } : {}),
    status: "open" as string,
    ...settled(p, r, items),
  };
}
/** One request in full: everything the agent asked or delivered, and how it was settled (B60). */
function wholeRequest(
  p: Project,
  r: Request,
  items: ReadonlyMap<string, Item>,
  documents: ReadonlyMap<string, DocumentEntry>,
) {
  const item = items.get(r.on);
  const d = r.raise.decide;
  const { verify, review } = r.raise;
  const { criteria, ...texts } = verify ?? {};
  // What it says of criteria, by the requirements' keys (B62).
  const delivery = { ...texts, ...(criteria ? { criteria: reported(p, criteria) } : {}) };
  return {
    ...requestRef(r),
    on: { id: r.on, key: keyOf(p, r.on), title: item?.title ?? null, stage: item?.stage ?? null },
    ...(r.raise.about ? { about: { id: r.raise.about, key: keyOf(p, r.raise.about) } } : {}),
    by: author(r.by),
    ...inCloud(r.by.key),
    at: r.at,
    revision: r.revision,
    ...(r.note ? { note: r.note } : {}),
    ...(d
      ? {
          question: d.question,
          ...(d.why ? { why: d.why } : {}),
          options: d.options,
          ...(d.recommend !== undefined ? { recommend: d.recommend } : {}),
          default: d.fallback,
          ...(d.plan ? { plan: true } : {}),
        }
      : {}),
    ...(r.raise.blocks ? { blocks: true } : {}),
    ...(Object.keys(delivery).length ? { verify: delivery } : {}),
    ...(review && Object.keys(review).length ? { review } : {}),
    ...imagesNamed(p, r.raise.images),
    ...(r.from ? { from: r.from } : {}),
    ...(isSpot(r) ? { spotCheck: true } : {}),
    status: "open" as string,
    ...settled(p, r, items, documents),
  };
}
/** The last close of an item, when it was an agent's and the owner hasn't checked it since (B60, B63). */
function closedUnchecked(p: Project, id: string) {
  const close = facts(p).closed.get(id);
  return close?.unchecked
    ? {
        by: author(close),
        ...inCloud(close.key),
        at: close.at,
        revision: close.revision,
        ...(close.doneBy ? { saysDoneBy: close.doneBy } : {}),
      }
    : undefined;
}
/** The Decide whose question holds an item or the work above it with this hold (B60). */
function decisionHolding(item: Item | undefined, items: ReadonlyMap<string, Item>, hold: string) {
  if (!item) return undefined;
  return [item, ...workAbove(item, items)].find((i) => i.hold === hold && i.heldFor)?.heldFor;
}
/**
 * The project's latest work session, as an agent reads it (PH-2). Not the
 * `session` of a holder or a note, which is an agent's own. Once it has ended
 * only its window is left, so a late reader can tell a session that is over
 * from work nobody timed. Absent when the project never had one.
 */
function sessionNow(p: Project, now = new Date()) {
  const s = [...projectSessions(p).values()].at(-1);
  if (!s) return {};
  const { phase, left } = sessionClock(s, now);
  const work = openPackage(p, now.getTime());
  return {
    workSession: {
      id: s.id,
      state: phase,
      start: s.start,
      end: s.end,
      timeZone: s.timeZone,
      ...(s.finished ? { finished: s.finished } : {}),
      ...(left > 0
        ? {
            minutesLeft: Math.floor(left / 60_000),
            objectives: s.objectives,
            coordinator: s.coordinator,
            // The work whose level and coordinator it sets, until it ends (B138).
            ...(work?.session === s.id
              ? { package: { level: work.level, items: work.items.map((id) => keyOf(p, id)) } }
              : {}),
          }
        : {}),
    },
  };
}
/** The one agent that closes what others finish, for a row that says nothing of the level (B138). */
function closerOf(...of: Parameters<typeof toldOf>) {
  const { coordinator } = toldOf(...of);
  return coordinator === undefined ? {} : { coordinator };
}
/** How one worker's hold on an item ended. Never the grant behind it. */
function endOf(p: Project, { worker, session, ended }: Stint, notes?: Notes) {
  if (!ended) return null;
  const { how, at, to, revision } = ended;
  const entry = notes && revision ? p.history.find((e) => e.revision === revision) : undefined;
  const text = notes && entry && wholeNotes(p, [entry], notes)(entry);
  return {
    how,
    at,
    by: worker?.name ?? null,
    session,
    ...(to ? { to } : {}),
    ...(text ? { ...brief(text), ...inCloud(entry?.key) } : {}),
  };
}
/**
 * An item's assignment as an agent reads it in a row (PH-3): who it is for, how
 * it stands and its times. It holds no free text, as a read-only grant reads
 * `list` too. Who has the item is `holder`, beside it.
 */
function timing(p: Project, item: Item | undefined, now = new Date()) {
  const clock = item && assignmentClock(p, item, now);
  if (!clock || !item) return {};
  const { workers: _all, stopped, ...rest } = clock;
  const end = stopped && endOf(p, stopped);
  return { assignment: { ...rest, for: item.assignee, ...(end ? { stopped: end } : {}) } };
}
/** The whole assignment: also its terms, the note it stopped with and who has held the item (PH-3). */
function wholeAssignment(
  p: Project,
  item: Item | undefined,
  standard: Standard,
  notes: Notes,
  client: string,
  now = new Date(),
) {
  const clock = item && assignmentClock(p, item, now);
  const a = item?.assignment;
  if (!clock || !item || !a) return {};
  const { workers, stopped, ...rest }: AssignmentClock = clock;
  const end = stopped && endOf(p, stopped, notes);
  const { items } = workspace(p);
  const next = a.followUp ? items.get(a.followUp) : undefined;
  const state = next && readiness(p, next, items, itemNumbers(p), new Map());
  return {
    assignment: {
      ...rest,
      for: item.assignee,
      session: a.session,
      assigned: a.assigned,
      objective: a.objective,
      verification: a.verification,
      minutes: a.minutes,
      ...(next && state
        ? {
            followUp: {
              id: next.id,
              key: keyOf(p, next.id),
              title: next.title,
              stage: next.stage,
              // Whether a claim on it could start now, its plan included (B63).
              ready: canStart(p, next, items, standard, client, state),
            },
          }
        : {}),
      ...(end ? { stopped: end } : {}),
      // The latest ten who held it, one after the other, and how each hold ended.
      workers: workers.slice(-10).map((w) => {
        const over = endOf(p, w);
        return {
          name: w.worker?.name ?? null,
          session: w.session,
          from: w.from,
          last: w.last.at,
          ended: over && { how: over.how, at: over.at, ...(over.to ? { to: over.to } : {}) },
        };
      }),
    },
  };
}
type NoteOf = ReturnType<typeof wholeNotes>;
/** One event of the feed as a coordinator reads it (PH-7). Never the grant behind it. */
function feedRow(
  p: Project,
  e: FeedEvent,
  items: ReadonlyMap<string, Item>,
  numbers: ReadonlyMap<string, number>,
  acknowledged: Acknowledgement[],
  delivery: Delivery,
  noteOf: NoteOf,
) {
  if (e.type === "undo") {
    const need = requirements(p).get(e.about);
    return {
      ...{ event: e.event, at: e.at, by: e.by, kind: e.kind, type: e.type, id: e.about },
      key: need ? requirementKey(p, need) : formatKey(p.key, numbers.get(e.about), e.about),
      title: need?.record.title ?? items.get(e.about)?.title ?? null,
      // Which event is gone with it, and what holds now (B166).
      undid: e.work.answer,
      says: undoSays(p, p.history[e.event - 1] as Project["history"][number]),
      ...{ to: e.to, state: e.state },
      ...dealtWith(acknowledged),
    };
  }
  if (e.type !== "requirement")
    return itemRow(p, e, items, numbers, acknowledged, delivery, noteOf);
  // About what the product must do, not about one piece of work (B62).
  const { act, requirement, note, check } = e.work;
  const view = requirements(p).get(requirement.id);
  return {
    event: e.event,
    at: e.at,
    by: e.by,
    ...(e.session ? { session: e.session } : {}),
    ...inCloud(isFromCloud(p, e.event)),
    kind: e.kind,
    type: e.type,
    act,
    id: requirement.id,
    key: view ? requirementKey(p, view) : null,
    title: requirement.title,
    to: e.to,
    ...(check?.unmet ? { unmet: check.unmet } : {}),
    ...(note ? brief(note) : {}),
    state: e.state,
    ...(e.settled ? { settled: e.settled } : {}),
    ...(e.state === "waiting" ? { delivery: delivery(acknowledged) } : {}),
    ...dealtWith(acknowledged),
  };
}
function itemRow(
  p: Project,
  e: ItemEvent,
  items: ReadonlyMap<string, Item>,
  numbers: ReadonlyMap<string, number>,
  acknowledged: Acknowledgement[],
  delivery: Delivery,
  noteOf: NoteOf,
) {
  const { work } = e;
  const note = noteOf({ revision: e.event, work });
  const { id } = work.item;
  const item = items.get(id);
  const request = e.request ? requests(p).get(e.request) : undefined;
  // A return that settles a check says whether it failed it or asked for changes (PH-8).
  const verdict =
    e.type === "return" ? work.resolve?.find((r) => r.outcome !== "ended")?.outcome : undefined;
  const outcome = e.type === "answer" ? request?.resolution?.outcome : verdict;
  const waited = e.type === "release" || e.type === "endWait" ? work.item.wait : undefined;
  const { hold, blockedBy: unmet } =
    e.kind === "blocker" && e.state === "waiting" && item
      ? readiness(p, item, items, numbers, new Map())
      : {};
  return {
    event: e.event,
    at: e.at,
    by: e.by,
    ...(e.session ? { session: e.session } : {}),
    ...inCloud(isFromCloud(p, e.event)),
    kind: e.kind,
    type: e.type,
    id,
    key: formatKey(p.key, numbers.get(id), id),
    title: item?.title ?? work.item.title,
    // As the entry left it. What the work is now is in list and inspect.
    stage: work.item.stage,
    ...(e.kind === "review" && work.item.candidate ? { candidate: work.item.candidate } : {}),
    to: e.to,
    ...(request ? { request: requestRef(request) } : {}),
    ...(request?.raise.decide ? { question: request.raise.decide.question } : {}),
    ...(work.raise?.blocks ? { blocks: true } : {}),
    ...(outcome ? { outcome } : {}),
    ...(work.concerns ? { concerns: work.concerns } : {}),
    ...(work.unchecked ? { unchecked: true } : {}),
    ...triagedIn(p, work),
    ...(note ? brief(note) : {}),
    // What it was released to wait for, and whether that is over now (B182).
    ...(waited?.kind === "wake"
      ? {
          wait: {
            for: waited.for,
            // Whoever ends a wait is in `by`, and is seldom the one that let go (B187).
            ...(waited.over ? { from: letGoBy(waited) } : {}),
            ...(waited.look ? { look: waited.look } : {}),
            ...(waited.over ? { over: true } : {}),
            ...(waited.over?.outcome ? { outcome: waited.over.outcome } : {}),
          },
        }
      : {}),
    ...(hold ? { hold } : {}),
    ...(unmet ? { blockedBy: unmet } : {}),
    state: e.state,
    ...(e.settled ? { settled: e.settled } : {}),
    ...(e.state === "waiting" ? { delivery: delivery(acknowledged) } : {}),
    ...dealtWith(acknowledged),
  };
}
const dealtWith = (all: { agent: string; at: string }[]) =>
  all.length ? { acknowledged: all.map(({ agent, at }) => ({ by: agent, at })) } : {};
/** How far something got with the coordinator, by who has dealt with it (PH-8). */
type Delivery = (all: { agent: string }[]) => "acknowledged" | "queued" | "unavailable";
/** One alert, with the item it is about as it is now (PH-8). */
function alertRow(
  p: Project,
  a: Alert,
  items: ReadonlyMap<string, Item>,
  acknowledged: AlertAcknowledgement[],
  delivery: Delivery,
  now: { standard: Standard; there: There | undefined },
) {
  const item = items.get(a.id);
  const { id, event, kind, at, to } = a;
  if (kind === "stopped")
    return {
      ...{ event, kind, id, at, to, key: item ? keyOf(p, id) : null, title: item?.title ?? null },
      ...stoppedSays(p, a, now),
      // It is only in the feed of the agent that it is for.
      delivery: "queued" as const,
      ...dealtWith(acknowledged),
    };
  return {
    ...a,
    key: item ? keyOf(p, a.id) : null,
    title: item?.title ?? null,
    ...(item ? { stage: item.stage } : {}),
    ...(item && markedAt(item, items) ? { computerOnly: true } : {}),
    ...(a.kind === "ready" ? { because: { ...a.because, key: keyOf(p, a.because.id) } } : {}),
    delivery: delivery(acknowledged),
    ...dealtWith(acknowledged),
  };
}
/** What waits in discussions on the caller by name, in one reply of `queue`. */
const askedPage = 10;
const noticePage = 25;
const alertPage = 25;
const closingPage = 25;
/** One item of a closing handoff (PH-9). Text only from the fields it names, and never a grant. */
function closingRow(p: Project, { item, assignment: a, worker, note, waits, ...row }: Closing) {
  const { delivered, accepted, owed, late, movedOn } = row;
  const over = worker?.ended;
  return {
    id: item.id,
    key: keyOf(p, item.id),
    title: item.title,
    stage: item.stage,
    outcome: row.outcome,
    ...(a
      ? {
          assignment: {
            for: item.assignee?.name ?? null,
            objective: masked(a.objective),
            verification: masked(a.verification),
            minutes: a.minutes,
            started: a.started,
          },
        }
      : {}),
    ...(worker
      ? {
          worker: {
            name: worker.worker?.name ?? null,
            session: worker.session,
            last: worker.last,
            // A claim that ran out says nothing about the program that held it.
            confirmed: !!over && over.how !== "lapsed",
            ended: over
              ? { how: over.how, at: over.at, ...(over.to ? { to: over.to } : {}) }
              : null,
          },
        }
      : {}),
    ...(owed ? { owed } : {}),
    ...(delivered ? { delivered } : {}),
    ...(accepted ? { accepted } : {}),
    ...(note ? { ...brief(note), ...inCloud(row.noteCloud) } : {}),
    ...(item.hold ? { hold: masked(item.hold) } : {}),
    ...(item.retests.length
      ? {
          retests: item.retests.map(({ dependency, candidate }) => ({
            dependency: keyOf(p, dependency),
            candidate,
          })),
        }
      : {}),
    ...(row.recheck.length
      ? { recheck: row.recheck.map((r) => ({ ...r, dependency: keyOf(p, r.dependency) })) }
      : {}),
    ...(waits.length
      ? {
          waits: waits.map((r) => ({
            ...requestRef(r),
            ...(r.raise.decide ? { question: masked(r.raise.decide.question) } : {}),
          })),
        }
      : {}),
    ...(late.length ? { late } : {}),
    ...(movedOn ? { movedOn } : {}),
  };
}
const feedPage = 25;
const requestPage = 25;
/**
 * One change of a project, for the full-access `project` read. `cut` says what stays of its note,
 * by whether `inspect` gives it whole.
 */
function changeRow(
  p: Project,
  one: Project["history"][number],
  noteOf: NoteOf,
  cut: (inspected: boolean) => (note: string) => ReturnType<typeof brief>,
) {
  const numbers = itemNumbers(p);
  const e = asWritten(one);
  const { work } = e;
  const item = work && "item" in work ? work.item : undefined;
  const note = noteOf(e);
  // Which requirement changed and how, so an agent sees whether what it builds has (B62).
  const { act, requirement } = work?.type === "requirement" ? work : {};
  const view = requirement && requirements(p).get(requirement.id);
  return {
    revision: e.revision,
    at: e.at,
    by: author(e),
    ...(e.session ? { session: e.session } : {}),
    ...inCloud(e.key),
    type: work?.type ?? e.computer ?? apart(e).kind ?? "project",
    // The revision at which the owner took this back, and what that changed (B166).
    ...(one.undone ? { undoneBy: one.undone.by } : {}),
    ...(work?.type === "undo" ? { undid: work.answer, says: undoSays(p, e) } : {}),
    ...(item
      ? {
          id: item.id,
          key: formatKey(p.key, numbers.get(item.id), item.id),
          title: item.title,
          stage: item.stage,
        }
      : {}),
    ...(requirement && view
      ? {
          act,
          id: requirement.id,
          key: requirementKey(p, view),
          title: requirement.title,
          state: requirement.state,
        }
      : {}),
    ...(note ? cut(!!item && !one.undone)(note) : {}),
    // Named apart from the entry's `session`, the agent session that wrote it (PH-2).
    ...(work?.type === "session"
      ? { workSession: { id: work.session.id, act: work.act, end: work.session.end } }
      : {}),
    // A retest moved to another candidate: which prerequisite, from what, to what (B75).
    ...(work && "retest" in work && work.retest
      ? {
          retest: {
            ...work.retest,
            dependency: formatKey(
              p.key,
              numbers.get(work.retest.dependency),
              work.retest.dependency,
            ),
          },
        }
      : {}),
    // The minutes an assignment allowed before and after (PH-3).
    ...(work && "assigned" in work && work.assigned ? { assigned: work.assigned } : {}),
  };
}
/**
 * History after a revision, one line per change (B51), its notes cut short (B171). What Hub sorted
 * when it was updated is no change to tell of, and could fill page after page (B65). `whole` is
 * whether the caller can read any note whole. An older one can do that only for what `inspect` has.
 */
export function historySince(
  p: Project,
  since: number,
  notes: Notes,
  limit = notesAtOnce,
  whole = true,
) {
  const after = p.history.filter((e) => e.revision > since && !sortedByHub(e));
  const page = after.slice(0, limit);
  const noteOf = wholeNotes(p, page.map(asWritten), notes);
  return {
    history: page.map((one) =>
      changeRow(p, one, noteOf, (inspected) => (inspected || whole ? glimpse : brief)),
    ),
    next: after.length > limit ? (page.at(-1)?.revision ?? null) : null,
  };
}
/** The change made at a revision, with its note whole (B171). */
export function changeAt(p: Project, revision: number, notes: Notes) {
  const one = p.history.find((e) => e.revision === revision);
  const noteOf = one && wholeNotes(p, [asWritten(one)], notes);
  return noteOf && changeRow(p, one, noteOf, () => (note) => ({ note }));
}
/** The last things said to sessions with a write, by the write. This process keeps them. */
const lately = new Map<string, object>();
const latelyKept = 200;
/**
 * What a session hears with a write, and the same when the write is sent again since its reply was
 * lost: it counts as given by then (B150).
 */
function saidOnce<T extends object>(client: string, requestId: string, said: () => T) {
  const key = `${client} ${requestId}`;
  const had = lately.get(key) as T | undefined;
  if (had) return had;
  const now = said();
  lately.set(key, now);
  for (const old of [...lately.keys()].slice(0, -latelyKept)) lately.delete(old);
  return now;
}
/**
 * What an agent on a computer reads that doesn't hand out work: nothing of what was written in the
 * cloud as long as the owner hasn't opened that here (B106). Every answer is made of this.
 */
function readsHere(store: Owner): Owner {
  const opened = (id: string) => !!store.get(id)?.cloudWork?.all;
  const said = (id: string, entries: DiscussionEntry[]) =>
    opened(id) ? entries : entries.map(saidHere);
  const told = <T extends { entry: DiscussionEntry }>(id: string, all: T[]) =>
    opened(id) ? all : all.map((one) => ({ ...one, entry: saidHere(one.entry) }));
  const here = (p: Project | undefined) => p && asHere(p);
  const own: Partial<Owner> = {
    get: (id) => here(store.get(id)),
    work: (...of) => asHere(store.work(...of)),
    ...(store.all
      ? { all: () => list({ all: () => store.all?.() ?? [] }).projects.map(asHere) }
      : {}),
    ...(store.discussions
      ? {
          discussions: (id, only) =>
            (store.discussions?.(id, only) ?? []).map((entries) => said(id, entries)),
        }
      : {}),
    ...(store.shared
      ? {
          shared: (id, only) =>
            (store.shared?.(id, only) ?? []).map((one) => ({
              ...one,
              entries: said(one.home, one.entries),
            })),
        }
      : {}),
    ...(store.discussedSince
      ? {
          discussedSince: (id, ...of) => {
            const found = store.discussedSince?.(id, ...of);
            return found && told(id, found);
          },
        }
      : {}),
    ...(store.discussedBefore
      ? { discussedBefore: (id, ...of) => told(id, store.discussedBefore?.(id, ...of) ?? []) }
      : {}),
  };
  const each = Object.entries(own).map(([name, value]) => [name, { value }]);
  return Object.create(store, Object.fromEntries(each));
}
/**
 * Answer one call by a grant, and say beside that what the owner took back since that session
 * last read the project (B166).
 */
export function dispatch(store: Owner, grant: Grant, input: unknown, ...rest: Found) {
  const db = grant.full || withKey(grant.client) ? store : readsHere(store);
  const reply = answerTo(db, grant, input, ...rest);
  const { data: call } = envelope.safeParse(input);
  if (!call) return reply;
  const { operation, requestId } = call;
  const { projectId, client } = grant;
  const all = operation === "queue" || operation === "next";
  const read: (Project | undefined)[] = projectId
    ? [db.get(projectId)]
    : all
      ? list({ all: () => db.all?.() ?? [] }).projects
      : [];
  // The feed says it already where the event itself is there.
  const events = "events" in reply ? (reply.events as { type: string; event: number }[]) : [];
  const shows = new Set(events.flatMap(({ type, event }) => (type === "undo" ? [event] : [])));
  const says = read.flatMap((p) => (p ? hearsBack(client, p, requestId, db.heardBack, shows) : []));
  Object.assign(reply, takenBackIn(says));
  return reply;
}
type Found = [pictures?: Pictures, reach?: Reach, commits?: CommitsResult | "failed"];
/**
 * Answer one call by a grant. `pictures` is what Hub found for it on the disk,
 * when `picturesFor` says it needs that (B61). Without it, images are refused.
 */
function answerTo(
  db: Owner,
  grant: Grant,
  input: unknown,
  pictures?: Pictures,
  reach: Reach = () => false,
  /** What the Git folders say of finished issues, when it was read for this (B164). */
  commits?: CommitsResult | "failed",
) {
  const parsed = envelope.safeParse(input);
  if (!parsed.success)
    return { ok: false, reason: "invalid", why: wrongInput(parsed.error, input) };
  const { requestId, operation, payload } = parsed.data;
  const fail = (reason: string, why = whyNot(reason)) => ({
    ok: false,
    reason,
    requestId,
    ...(why ? { why } : {}),
  });
  const wrongPlace = misplaced(operation, payload);
  if (wrongPlace) return fail("invalid", wrongPlace);
  const params = operations[operation].safeParse(payload);
  if (!params.success) {
    const { error } = params;
    const takes = Object.keys(operations[operation].shape);
    return fail("invalid", shapeWords(operation, error) ?? wrongInput(error, payload, takes));
  }
  const { projectId, client } = grant;
  const creator = { kind: "Agent" as const, name: grant.name ?? "External client" };
  const reader = { ...creator, grant: grantOf(client), client };
  const open = (name: string, project: string) => reach(name, project, true);
  const place: Place = (id) => {
    try {
      const p = db.get(id);
      return { key: p?.key ?? null, title: p?.title ?? "A project that is gone" };
    } catch {
      // Something is wrong with that one, which holds up nothing here (B150).
      return { key: null, title: "A project that Hub can't read" };
    }
  };
  /** Finds a discussion as the caller has it in a project, each once. */
  const seat = (project: string) => {
    const found = new Map<string, Thread | undefined>();
    return (id: string) => {
      if (!found.has(id)) found.set(id, readable(db, project, reader.name, id)[0]);
      return found.get(id);
    };
  };
  /** Who could decide what is in triage, such as this one (B64). */
  /** How much the owner checks by default, and the time, which a level goes by as well (B138). */
  const standards = (now = Date.now()): Standard => {
    const { review, ...lists } = db.preferences();
    return { review, now, names: toolNames(lists) };
  };
  const inactive = () => inactiveStatuses(db.preferences().statuses ?? defaults().statuses);
  const rankOf = ({ priorities = defaults().priorities }: ReturnType<Owner["preferences"]>) =>
    rankBy(priorities);
  /** What is planned, in order, and whether this agent could start it now. */
  const upNext = (projects: readonly Project[], kept: ReturnType<Owner["preferences"]>) =>
    nextRows(projects, rankOf(kept), {
      agent: creator.name,
      client,
      standard: kept.review,
      inactive: inactive(),
    });
  // A program that calls says nothing of whether the agent is there (B186).
  const there = (project = projectId) =>
    withAsker(db.there?.(project || undefined), {
      ...{ agent: creator.name, client },
      full: !!grant.full && !grant.command,
    });
  /** Who checks an item once it's finished, for the replies to what files, claims and reads it (B155). */
  const checksIt = (p: Project, id: string) => {
    const { items } = workspace(p);
    const item = items.get(id);
    const now = { standard: standards(), there: there() };
    const says = item && whoChecks(p, item, items, now, { agent: creator.name, client });
    return says ? { whoChecks: says } : {};
  };
  /** That a topic about the whole project names one issue, where it would be better placed (B150). */
  const aboutOne = (p: Project, d: Discussion) => {
    if (d.about || d.kind === "decision") return {};
    const item = onlyNamed(p, `${d.subject}\n${d.messages[0]?.body ?? ""}`);
    if (!item) return {};
    const key = keyOf(p, item.id);
    const call = `discuss with discussion: "${d.id}" and action: {type: "move", item: "${key}"}`;
    return {
      onlyAbout: {
        key,
        says: `This names only ${key}. If it's about that issue, put it there, where whoever has the issue hears of it: ${call}. Next time start it with item: "${key}". Leave it here if it's about the whole project.`,
      },
    };
  };
  /**
   * What is written on an issue, for a reply about something else. That is read or saved by then,
   * so it is given also when Hub can't read this, and only says so (B150).
   */
  const talked = <T extends object>(p: Project, read: (about: ReturnType<typeof talk>) => T) => {
    try {
      return read(talk(db, p, reader, open, place, { own: true }));
    } catch {
      return { talkFailed: refusalWords.noTalk };
    }
  };
  const readOnly = () => fail("forbidden", refusalWords.readOnly);
  const may = mayRead(grant);
  const noRead = () => fail("forbidden", refusalWords.readNeedsWrite);
  /** The item a write is about, for saying why it was refused. */
  let subject: string | undefined;
  /** Where a refused write's hold is looked for: the item, or a new task's parent (B60). */
  let near: string | undefined;
  try {
    const data = params.data;
    if (operation === "standard") {
      const { topic } = operations.standard.parse(payload);
      const standard =
        topic === "coordinating"
          ? coordinatingGuide
          : topic === "waiting"
            ? waitingGuide()
            : agentGuide;
      return { ok: true, requestId, hub: release, standard };
    }
    if (operation === "images") {
      if (!grant.write) return readOnly();
      if (!db.get(projectId)) return fail("unavailable");
      if (!pictures || !("folder" in pictures))
        return fail(
          "unavailable",
          pictures && "why" in pictures ? pictures.why : refusalWords.images,
        );
      const { bytes, side, pixels, nameLength } = evaluationLimits;
      return {
        ok: true,
        requestId,
        folder: pictures.folder,
        limits: {
          count: requestLimits.images,
          bytes,
          side,
          pixels,
          nameLength,
          types: imageType.options,
        },
      };
    }
    if (operation === "queue") {
      // A project grant sees its own project; a full session sees every project.
      const projects = projectId
        ? [db.get(projectId)].filter((p) => p !== undefined)
        : db.all
          ? list({ all: () => db.all?.() ?? [] }).projects
          : [];
      if (projectId && !projects.length) return fail("unavailable");
      const { write, full } = grant;
      const { review } = db.preferences();
      const now = Date.now();
      const access = { write, full, there };
      const rows = queueFor(projects, creator.name, client, review, now, access);
      const items = rows.map((row) => {
        const p = projects.find((one) => one.id === row.projectId);
        const item = p && workspace(p).items.get(row.id);
        // Time that is over or paused stops nobody from checking what was finished (B63), or from
        // deciding what is in triage, where nobody works anyway (B64).
        const gate = p && !row.review && !row.triage ? closedGate(p, item) : {};
        return p ? { ...row, ...gate, ...timing(p, item) } : row;
      });
      // What waits on the caller by name, so that an empty queue is not all there is (PH-15).
      const asked = projects.flatMap((p) => {
        const about = talk(db, p, reader, open, place);
        return (
          about
            .notices()
            // Only what waits names whom it waits on.
            .filter((n) => n.mine && n.to)
            // Whoever reads every project has a shared one in its own project already.
            .filter((n) => projectId || !n.discussion.guest)
            .map((n) => ({ p, about, n }))
        );
      });
      return {
        ok: true,
        requestId,
        items,
        asked: asked
          .slice(0, askedPage)
          .flatMap(({ p, about, n }) =>
            about.rows([n]).map((row) => ({ projectId: p.id, project: p.title, ...row })),
          ),
        moreAsked: asked.length > askedPage,
        // What became of what this agent reported. Only one that can write reports, and it is the
        // decision's note, which `inspect` gives as well (B64).
        reports: write ? reportsOf(projects, creator.name, now) : [],
      };
    }
    if (operation === "next") {
      const { offset = 0 } = operations.next.parse(payload);
      const found = projectId
        ? [db.get(projectId)].filter((p) => p !== undefined)
        : db.all
          ? list({ all: () => db.all?.() ?? [] }).projects
          : [];
      if (projectId && !found.length) return fail("unavailable");
      // Nobody starts on something in a project that can only be read (B106).
      const closed = found.flatMap((p) => {
        const says = db.closed?.(p.id);
        return says ? [{ p, says: `${p.key ?? p.title}: ${says}` }] : [];
      });
      const projects = found.filter((p) => !closed.some((one) => one.p === p));
      const kept = db.preferences();
      const later = laterCount(projects, rankOf(kept));
      // What an agent in the cloud can't take it isn't offered, unless it hands out work (B191).
      const all = upNext(projects, kept);
      // Nor what came from the cloud an agent on a computer, until the owner opens it (B106).
      const shut = (row: NextRow, by: string) => !!row.bars?.some(({ reason }) => reason === by);
      const [theirs, fromCloud] = (["computer", "cloud"] as const).map((by) =>
        grant.full ? [] : all.filter((row) => shut(row, by)),
      ) as [NextRow[], NextRow[]];
      const rows = all.filter((row) => !theirs.includes(row) && !fromCloud.includes(row));
      const says = [
        ...(later ? [laterSays(later, toolNames(kept))] : []),
        ...(theirs.length ? [computerWords.left(theirs.length)] : []),
        ...(fromCloud.length ? [fromCloudWords.left(fromCloud.length)] : []),
        ...closed.map((one) => one.says),
      ];
      const shown = rows.slice(offset, offset + nextPage);
      return {
        ok: true,
        requestId,
        items: shown,
        next: offset + shown.length < rows.length ? offset + shown.length : null,
        // What isn't in the list, so that it doesn't look as if Hub lost it (B153).
        ...(later ? { later } : {}),
        ...(says.length ? { says: says.join(" ") } : {}),
      };
    }
    if (operation === "issue") {
      if (!grant.write) return readOnly();
      const {
        expectedRevision,
        title,
        scope,
        acceptance,
        dependencies: refs,
        retests: tests,
        resources,
        requirements: serves,
      } = operations.issue.parse(payload);
      const dependencies = refs.map((ref) => resolveItem(db, projectId, ref));
      const retests = (tests ?? []).map((t) => ({
        dependency: resolveItem(db, projectId, t.dependency),
        candidate: t.candidate,
      }));
      // The same one by its key and by the owner's ID is one link (B62).
      const cites = [...new Set(requirementIds(db.get(projectId), serves ?? []))];
      // An agent's finding waits in triage and counts once accepted (B59, B64).
      const action: WorkInput = {
        type: "create",
        fields: {
          kind: "Issue",
          title,
          description: `Scope\n${scope}\n\nAcceptance criteria\n${acceptance}`,
          dependencies,
          retests,
          ...(resources ? { resources } : {}),
        },
        creator,
        suggest: true,
        origin: "report",
        ...(cites.length ? { cites } : {}),
      };
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
      );
      return {
        ok: true,
        requestId,
        ...written(updated, requestId),
        ...filed(updated, requestId, standards(), there(), client),
        ...checksIt(updated, requestId),
        ...citedKeys(updated, workspace(updated).items.get(requestId)),
      };
    }
    if (operation === "task") {
      if (!grant.write) return readOnly();
      const { expectedRevision, title, note, ...refs } = operations.task.parse(payload);
      const parentId = resolveItem(db, projectId, refs.parent);
      near = parentId;
      const dependencies = (refs.dependencies ?? []).map((ref) => resolveItem(db, projectId, ref));
      const p = db.get(projectId);
      const parent = p ? workspace(p).items.get(parentId) : undefined;
      if (!parent) return fail("unavailable");
      // Checked inside the write, so a retry of a task already made returns it even
      // after the claim has ended, and every new request is checked (B59).
      const check = (current: Project) => {
        const items = workspace(current).items;
        const above = items.get(parentId);
        if (!above) throw new Unresolved();
        if (!takesTasks(above)) throw new WorkError("invalid");
        // Only under work the caller holds, the parent or the subtasks and issue above
        // it, and nobody else holds: once the owner takes the issue, no more go under it.
        const now = new Date();
        const claims = claimsAbove(above, items, now);
        if (!claims.length) throw claimGone(current, above, items, client, now);
        if (claims.some((c) => c.client !== client)) throw new WorkError("claimed");
        // Under held work, the claim in hand adds tasks only at or below the held item (B70).
        const chain = [above, ...workAbove(above, items)];
        const barred = holdBarring(chain, client, now, claimInHand(chain, now));
        if (barred) throw new WorkError("held", undefined, barred);
      };
      const action: WorkInput = {
        type: "create",
        fields: {
          kind: "Subtask",
          title,
          description: note ?? "",
          parent: parentId,
          lane: parent.lane,
          dependencies,
        },
        creator,
      };
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
        check,
      );
      return {
        ok: true,
        requestId,
        ...written(updated, requestId),
        parent: keyOf(updated, parentId),
      };
    }
    if (operation === "idea") {
      if (!grant.write) return readOnly();
      const { expectedRevision, title, note } = operations.idea.parse(payload);
      const action: WorkInput = {
        type: "create",
        fields: { kind: "Issue", title, description: note ?? "" },
        creator,
        suggest: true,
        origin: "idea",
      };
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
      );
      return {
        ok: true,
        requestId,
        ...written(updated, requestId),
        ...filed(updated, requestId, standards(), there(), client),
      };
    }
    if (operation === "requirements") {
      const { id: name, offset = 0 } = operations.requirements.parse(payload);
      // A grant that can only read sees which there are, as with items, and none of the text (B62).
      if (name !== undefined && !may.texts) return noRead();
      const p = db.get(projectId);
      if (!p) return fail("unavailable");
      const head = { ok: true, requestId, revision: p.revision };
      if (name === undefined) return { ...head, ...requirementList(p, offset) };
      const view = named(p, name);
      if (typeof view === "string") return fail("unavailable", view);
      return { ...head, requirement: wholeRequirement(p, view) };
    }
    if (operation === "propose") {
      if (!grant.write) return readOnly();
      const {
        expectedRevision,
        of: name,
        why,
        capability: epic,
        ...texts
      } = operations.propose.parse(payload);
      const [of] = name === undefined ? [] : requirementIds(db.get(projectId), [name]);
      const words = proposalWords(of, texts, why);
      if (words) return fail("invalid", words);
      const capability = epic ? resolveItem(db, projectId, epic) : epic;
      const fields = { ...texts, ...(capability === undefined ? {} : { capability }) };
      const action: WorkInput = { type: "propose", ...(of ? { of } : {}), fields, why };
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
      );
      const view = requirements(updated).get(of ?? requestId);
      if (!view) return fail("internal");
      const { title: _title, ...reply } = proposedReply(updated, view);
      const removes = view.record.pending?.removes;
      return {
        ok: true,
        requestId,
        revision: updated.revision,
        ...reply,
        // What leaving a number out has proposed to take away.
        ...(removes ? { removes } : {}),
      };
    }
    if (operation === "inspect") {
      if (!may.texts) return noRead();
      const { id: ref, before, revision: at, since } = operations.inspect.parse(payload);
      const id = resolveItem(db, projectId, ref);
      const p = db.get(projectId);
      const items = p ? workspace(p).items : undefined;
      const item = items?.get(id);
      if (!item || !p || !items) return fail("unavailable");
      const numbers = itemNumbers(p);
      const noted = p.history.filter(
        ({ work }) => work && "item" in work && work.item.id === id && work.note,
      );
      const noteRow = (
        entry: Project["history"][number],
        noteOf: NoteOf,
        cut: (note: string) => ReturnType<typeof brief>,
      ) => {
        const { revision, at, work } = entry;
        const note = noteOf(entry);
        const ended = work?.type === "endWait" && work.item.wait?.kind === "wake" && work.item.wait;
        const outcome = ended ? ended.over?.outcome : undefined;
        return {
          revision,
          at,
          by: author(entry),
          ...(entry.session ? { session: entry.session } : {}),
          ...inCloud(entry.key),
          type: work?.type,
          ...(work ? triagedIn(p, work) : {}),
          ...(outcome ? { outcome } : {}),
          ...(note ? cut(note) : {}),
        };
      };
      if (at !== undefined) {
        // One note, whole: `brief` cut it in the activity above (B71).
        const entry = noted.find((e) => e.revision === at);
        if (!entry) return fail("unavailable");
        return {
          ok: true,
          requestId,
          revision: p.revision,
          id,
          key: keyOf(p, id),
          note: noteRow(entry, wholeNotes(p, [entry], db.notes), (note) => ({ note })),
        };
      }
      // The long parts, which can be the same for days.
      const longParts = (p: Project, item: Item) => {
        const { items } = workspace(p);
        const numbers = itemNumbers(p);
        // Its requests with how each was settled (B60).
        const asked = [...requests(p).values()].filter((r) => r.on === id || r.raise.about === id);
        return {
          description: item.description,
          ...adviceFor(p, item),
          ...alsoReported(p, item),
          // The owner's pictures of a bug they reported.
          ...imagesNamed(p, picturesOn(p, id)?.images),
          ...servedBy(p, item, creator.name),
          // The agent tasks under it, oldest first, and how they stand (B59).
          tasks: tasksOf(p, item)
            .sort((a, b) => (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0))
            .slice(0, 50)
            .map((t) => ({ key: keyOf(p, t.id), title: t.title, stage: t.stage })),
          requests: asked.map((r) => requestRow(p, r, items)),
        };
      };
      // What the caller has from its last look isn't said again, if it asks for that (B171).
      const last = lastLook(client, p, id, since);
      const past = last && asRead(p, last.from);
      const was = past && workspace(past).items.get(id);
      const said = talked(p, (about) => about.talk(id));
      const talk = "talk" in said ? JSON.stringify(said.talk) : undefined;
      if (before === undefined && db.heardBack !== null) gave(client, p, id, talk);
      const now = longParts(p, item);
      const then = was && longParts(past, was);
      const { parts, leftOut } = then ? newIn(now, then) : { parts: now, leftOut: [] };
      const { description, requests: asks = [], ...long } = parts;
      // The latest ten, and before them those that are new or stand differently. Each names its
      // item, and a new title there is no news about an old request.
      const stands = (r?: (typeof asks)[number]) => JSON.stringify({ ...r, title: 0, on: 0 });
      const had = new Map(then?.requests.map((r) => [r.id, stands(r)]));
      const latest = now.requests.slice(-10);
      const asked = asks.filter((r) => latest.includes(r) || (then && had.get(r.id) !== stands(r)));
      // Those that don't come are known, unless one is gone: then it is the list as a whole reply
      // has it, and `newIn` left nothing out.
      const all = new Set(now.requests.map((r) => r.id));
      const gone = [...had.keys()].some((known) => !all.has(known));
      if (then && !gone && asked.length < asks.length && !leftOut.includes("requests"))
        leftOut.push("requests");
      // Its notes, four at a time, newest last (B51). Only the newest is there at length.
      // Who pages back hasn't read those, whatever else it knows. And once the owner took one back
      // that it has read, they all come again.
      const lost = p.history.some(
        ({ revision, undone }) =>
          !!last &&
          revision <= last.from &&
          !!undone &&
          undone.by > last.from &&
          "item" in undone.work &&
          undone.work.item.id === id &&
          !!undone.work.note,
      );
      const from = was && !lost && before === undefined ? last.from : 0;
      const fits = noted.filter(
        ({ revision }) => revision < (before ?? Infinity) && revision > from,
      );
      const page = fits.slice(-4);
      const noteOf = wholeNotes(p, page, db.notes);
      const activity = page.map((e) => noteRow(e, noteOf, e === noted.at(-1) ? brief : glimpse));
      if (noted.some(({ revision }) => revision <= from)) leftOut.push("activity");
      // The bugs that failed checks filed under it and that are still open (B60).
      const bugs = [...items.values()]
        .filter((i) => i.found && i.parent === id && i.stage !== "Done" && !setAside(i))
        .map((i) => ({ id: i.id, key: keyOf(p, i.id), title: i.title, stage: i.stage }));
      const unchecked = closedUnchecked(p, id);
      const ready = readiness(p, item, items, numbers, returned(p), creator.name);
      // Why it was sent back, whole, and what a check of whole requirements found wanting (B62).
      const back = ready.returned;
      const sent = sentBack(p, id);
      const failed = unmetAt(p, sent?.entry.revision ?? 0);
      const reason = { ...("unmet" in failed ? { unmet: failed.unmet } : {}), note: sent?.note };
      // It stays after someone claimed the work or moved it, since it is corrected by that (B171).
      const corrects = !back && sent;
      const heard = !!talk && last?.talk === talk;
      if (heard) leftOut.push("talk");
      // How much the owner checks here, and what that means for this agent (B63).
      const standard = standards();
      const caller = {
        agent: creator.name,
        client,
        full: !!grant.full,
        there: there(),
        now: standard.now,
      };
      const plan = planOn(p, item, items, standard);
      const readOnly = db.closed?.(p.id);
      const says = agentSays(p, item, items, standard, caller);
      const wait = waitRow(p, item, items, standard, caller.there, creator.name, client);
      // How it stands with triage (B64). What to do about it is in `levelSays`.
      const entry = entryOf(p, item, items, standard, caller);
      return {
        ok: true,
        requestId,
        revision: p.revision,
        id,
        key: keyOf(p, id),
        title: item.title,
        ...(was ? { since: last.from, leftOut } : {}),
        ...(description === undefined ? {} : { description }),
        stage: item.stage,
        ...placing(p, item, numbers),
        ...toldOf(p, item, items, standard),
        ...(item.reviewer ? { reviewer: item.reviewer.name } : {}),
        ...checksIt(p, id),
        ...(readOnly ? { readOnly } : {}),
        ...(says ? { levelSays: says } : {}),
        // How it stands with the plan the owner approves before work starts there (B63).
        ...(plan ? { plan: plan.state } : {}),
        ...(entry ? { triage: wholeEntry(p, item, entry) } : {}),
        dependencies: item.dependencies,
        ...(item.retests.length
          ? {
              retests: item.retests.map((r) => ({
                dependency: formatKey(p.key, numbers.get(r.dependency), r.dependency),
                candidate: r.candidate,
              })),
            }
          : {}),
        ...ready,
        ...changedThere(p, client, item, items, standard.now),
        ...(back ? { returned: { ...back, ...reason } } : {}),
        ...(corrects
          ? {
              toCorrect: {
                ...{ revision: sent.entry.revision, by: author(sent.entry) },
                ...{ ...inCloud(sent.entry.key), ...reason },
              },
            }
          : {}),
        ...long,
        ...holding(item, client, lastLeaseEvents(p)),
        // What it waits for, as whoever had it said (B182).
        ...(wait ? { wait } : {}),
        ...wholeAssignment(p, item, standard, db.notes, client),
        rollup: rollupOf(p, item),
        ...(asked.length ? { requests: asked } : {}),
        ...(bugs.length ? { bugs } : {}),
        ...(unchecked ? { unchecked } : {}),
        ...sessionNow(p),
        ...(heard ? {} : said),
        activity,
        earlier: fits.length > page.length ? (page[0]?.revision ?? null) : null,
      };
    }
    if (operation === "list") {
      const p = db.get(projectId);
      const asked = operations.list.parse(payload);
      if (!p) return fail("unavailable");
      const { offset = 0, short = false } = asked;
      const kept = db.preferences();
      const find = (ref: string) => itemIn(db, projectId, ref);
      // What `next` gives as ready, by the same rule.
      const ready = () => new Set(upNext([p], kept).flatMap((row) => (row.ready ? [row.id] : [])));
      // An older connector has no way to ask for finished work, so it goes on getting it.
      const whole = grant.tools !== undefined && grant.tools < stageLevel;
      const at = new Date();
      const here = { me: creator.name, stages: kept.stages, find, ready, whole, now: at };
      const narrow = (more: Wanted = {}) => narrowed(p, { ...asked, ...more }, here);
      if (asked.unmerged) {
        if (!commits) return fail("unavailable", "This Hub can't look into Git folders.");
        if (commits === "failed")
          return fail(
            "unavailable",
            "Hub couldn't look into this project's Git folders just now. Ask again later.",
          );
        const { revision, title } = p;
        const narrows = [asked.stage, asked.epic, asked.who].some((one) => one?.trim());
        const found = narrow({ stage: asked.stage?.trim() || "Done" });
        if ("why" in found) return fail(found.reason, found.why);
        const fits = new Set(found.rows.map(({ item }) => item.id));
        const rows =
          narrows || asked.ready ? commits.rows.filter((row) => fits.has(row.item)) : commits.rows;
        return {
          ...{ ok: true, requestId, revision, title },
          ...unmerged(p, { ...commits, rows }, offset),
        };
      }
      const found = narrow();
      if ("why" in found) return fail(found.reason, found.why);
      const { items } = workspace(p);
      const standard = standards();
      const present = there();
      const waits = (item: Item) => standingOf(p, item, items, standard, present);
      const waitIn = (item: Item) => {
        const wait = waitRow(p, item, items, standard, present, creator.name, client);
        return wait ? { wait } : {};
      };
      const head = { ok: true, requestId, revision: p.revision, title: p.title, ...found.about };
      if (short)
        return {
          ...head,
          ...onePage(found.rows, offset, true, (item) => {
            // Work the owner put away has no state there, and nobody works on it either.
            const state = takenIn(item) ? undefined : (waits(item)?.state ?? "dropped");
            return { ...shortRow(p, item, at), ...(state ? { triage: state } : {}) };
          }),
        };
      const numbers = itemNumbers(p);
      const last = lastLeaseEvents(p);
      const sentBack = returned(p);
      return {
        ...head,
        // Work here must declare what it writes before it starts (B72).
        ...(scopeRequired(p) ? { scopeRequired: true } : {}),
        ...sessionNow(p),
        ...onePage(found.rows, offset, false, (item) => ({
          kind: item.kind,
          id: item.id,
          key: formatKey(p.key, numbers.get(item.id), item.id),
          title: item.title,
          stage: item.stage,
          // When its turn is: only an epic has one (B153).
          ...(item.kind === "Epic" ? { lane: item.lane } : {}),
          ...placing(p, item, numbers),
          dependencies: item.dependencies,
          ...readiness(p, item, items, numbers, sentBack, creator.name),
          ...citedKeys(p, item),
          ...inTriage(waits(item)),
          ...closerOf(p, item, items, standard),
          ...holding(item, client, last),
          ...waitIn(item),
          ...timing(p, item),
        })),
      };
    }
    if (operation === "search") {
      const asked = operations.search.parse(payload);
      const p = db.get(projectId);
      if (!p) return fail("unavailable");
      const { items } = workspace(p);
      const [standard, present] = [standards(), there()];
      const standing = (item: Item) => standingOf(p, item, items, standard, present);
      const who = { ...grant, name: creator.name };
      const found = searchReply(db, p, who, asked, { requestId, place, standing });
      return "refused" in found ? fail("invalid", searchWords[found.refused]) : found;
    }
    if (operation === "requests") {
      // A work grant in its own project, or full access (B60).
      if (!grant.write) return noRead();
      const { id, offset = 0 } = operations.requests.parse(payload);
      const p = db.get(projectId);
      if (!p) return fail("unavailable");
      const { items, documents } = workspace(p);
      const all = [...requests(p).values()];
      if (id) {
        const r = all.find((one) => one.id === id);
        if (!r) return fail("unavailable");
        return {
          ok: true,
          requestId,
          revision: p.revision,
          request: wholeRequest(p, r, items, documents),
        };
      }
      // Open ones first, oldest first; then the settled, latest first. A spot check waits on
      // nobody, so it isn't open here: it is among those, by when the work was closed (B63).
      const open = all.filter((r) => !r.resolution && !isSpot(r));
      const since = (r: Request) => r.resolution?.revision ?? r.revision;
      const done = all.filter((r) => r.resolution || isSpot(r)).sort((a, b) => since(b) - since(a));
      const ordered = [...open, ...done];
      const rows = ordered.slice(offset, offset + requestPage).map((r) => requestRow(p, r, items));
      return {
        ok: true,
        requestId,
        revision: p.revision,
        title: p.title,
        open: open.length,
        requests: rows,
        next: offset + rows.length < ordered.length ? offset + rows.length : null,
      };
    }
    if (operation === "feed") {
      // A work grant in its own project, or full access (PH-7).
      if (!grant.write) return noRead();
      const { after = 0, waiting, mine, progress, lead } = operations.feed.parse(payload);
      const p = db.get(projectId);
      if (!p) return fail("unavailable");
      const from = placeOf(p, after);
      if (from === undefined)
        return {
          ...fail("conflict", refusalWords.rewound),
          cause: "rewound",
          revision: p.revision,
        };
      const dealt = new Map<number, Acknowledgement[]>();
      for (const a of db.acknowledgements?.(projectId) ?? [])
        dealt.set(a.event, [...(dealt.get(a.event) ?? []), a]);
      const by = (e: FeedEvent) => dealtStill(p, e, dealt.get(e.event) ?? []);
      const now = new Date();
      const standard = standards(now.getTime());
      const reads = grant.full ? { agent: creator.name, client } : undefined;
      const items = workspace(p).items;
      const closed = notFor(p, client, !!grant.full, now.getTime());
      const found = feedNow(p, standard, db.there?.(p.id), reads).filter(
        (e) =>
          e.event > from &&
          !(e.kind === "handoff" && e.state === "waiting" && closed(e.about)) &&
          (progress || e.kind !== "progress") &&
          (!mine || e.to === creator.name || e.also === creator.name) &&
          (!waiting || (e.state === "waiting" && !by(e).some((a) => a.agent === creator.name))),
      );
      const page = found.slice(0, feedPage);
      const more = found.length > page.length;
      const numbers = itemNumbers(p);
      // About the agent the open work session names, or else about whoever reads (PH-8).
      const named = openSession(projectSessions(p), now)?.coordinator;
      const to = named?.kind === "Agent" ? named.name : creator.name;
      const reachable = to === creator.name || reach(to, projectId);
      const delivery: Delivery = (all) =>
        all.some((a) => a.agent === to) ? "acknowledged" : reachable ? "queued" : "unavailable";
      const kept = db.alertAcknowledgements?.(projectId) ?? [];
      const holds = alertsOf(p, now, standard.review, lead, inactive(), db.upSince?.());
      const own = kept.filter(({ agent }) => agent === creator.name);
      const alerts = alertsFor(p, holds, creator.name, own)
        .filter((a) => !mine || sameName(a.to ?? undefined, creator.name))
        .filter((a) => a.kind !== "ready" || !closed(a.id))
        .map((a) => ({ a, all: kept.filter((k) => k.id === a.id && k.event === a.event) }))
        .filter(({ all }) => !all.some((k) => k.agent === creator.name));
      const about = talk(db, p, reader, open, place);
      // One row for each discussion, however much there is in it (B148).
      const { rows: talked, ...left } = about.fewOnIssue(
        about.feed(
          about.notices().filter((n) => (!mine || n.mine) && (!waiting || n.state === "waiting")),
        ),
      );
      const noted = page.map(({ event, work }) => ({ revision: event, work }));
      const noteOf = wholeNotes(p, noted, db.notes);
      return {
        ok: true,
        requestId,
        revision: p.revision,
        title: p.title,
        ...sessionNow(p, now),
        delivery: { to, reachable },
        // Not entries, so `after` has no say in them: each is here until it is
        // dealt with or no longer holds.
        alerts: firstAlerts(alerts, alertPage).map(({ a, all }) =>
          alertRow(p, a, items, all, delivery, { standard, there: there() }),
        ),
        moreAlerts: alerts.length > alertPage,
        // Entries of discussions, which have no place in history either (PH-15).
        discussions: about.feedRows(about.page(talked, noticePage)),
        moreDiscussions: talked.length > noticePage,
        ...left,
        events: page.map((e) => feedRow(p, e, items, numbers, by(e), delivery, noteOf)),
        // Everything up to here is read: the last event of a full page, else now.
        cursor: cursorAt(p, more ? (page.at(-1)?.event ?? from) : p.revision),
        more,
      };
    }
    if (operation === "closing") {
      // A work grant in its own project, or full access (PH-9).
      if (!grant.write) return noRead();
      const { session, offset = 0 } = operations.closing.parse(payload);
      const p = db.get(projectId);
      if (!p) return fail("unavailable");
      const now = new Date();
      const id = session ?? endedSessions(p, now)[0]?.id;
      const h = id ? closingHandoff(p, id, now) : null;
      const review = standards(now.getTime());
      if (!h) {
        const open = !!id && projectSessions(p).has(id);
        return fail(
          open ? "open" : "unavailable",
          open ? refusalWords.sessionOpen : id ? undefined : refusalWords.noneEnded,
        );
      }
      const { items } = workspace(p);
      const numbers = itemNumbers(p);
      const sentBack = returned(p);
      const last = lastLeaseEvents(p);
      const rows = h.rows.slice(offset, offset + closingPage);
      const named = (item: Item) => ({
        id: item.id,
        key: keyOf(p, item.id),
        title: item.title,
        stage: item.stage,
      });
      return {
        ok: true,
        requestId,
        revision: p.revision,
        title: p.title,
        workSession: {
          id: h.session.id,
          state: h.phase,
          start: h.session.start,
          end: h.session.end,
          ended: h.ended,
          timeZone: h.session.timeZone,
          objectives: h.session.objectives.map(masked),
          coordinator: h.session.coordinator,
        },
        counts: h.counts,
        updated: h.updated,
        // No entry says that work was merged, released or installed.
        publication: "notRecorded",
        items: rows.map((r) => closingRow(p, r)),
        triage: h.triage.slice(0, closingPage).map(named),
        // As they are now. The session is over, so timed work needs a new assignment.
        next: h.next.slice(0, closingPage).map((item) => {
          const state = readiness(p, item, items, numbers, sentBack);
          const { holder } = holding(item, client, last);
          const plan = planWaits(p, item, items, review);
          return {
            ...named(item),
            ready: canStart(p, item, items, review, client, state),
            // The owner approves a plan before this work starts (B63).
            ...(plan ? { plan } : {}),
            holder,
            ...state,
            ...(state.hold ? { hold: masked(state.hold) } : {}),
          };
        }),
        nextOffset: offset + rows.length < h.rows.length ? offset + rows.length : null,
      };
    }
    if (operation === "discussions") {
      // Any grant for the project reads them: that is the audience the owner is
      // told of before writing (ADR 0052, PH-13).
      const { id, from, after, item, ...query } = operations.discussions.parse(payload);
      const p = db.get(projectId);
      if (!p || !db.discussions || !db.discussedSince) return fail("unavailable");
      const thread = seat(projectId);
      const one = id ? namedMessage(id) : undefined;
      // One that is not for this reader is answered as one that does not exist (PH-14).
      if (one && !thread(one.discussion)) return fail("unavailable");
      const cursor = cursorOf(db, projectId, reader.name);
      if (after) {
        const from = after === "start" ? null : after;
        const log = entriesSince(db, projectId, reader.name, from, one?.discussion, thread);
        if (!log) return { ...fail("conflict", refusalWords.rewoundTalk), cause: "rewound" };
        const news = changedDiscussions(p, log, thread, reader, place);
        for (const { t, entry } of news.given) handOver(db, t, reader, [entry]);
        const { changes, last, more } = news;
        // Everything up to `cursor` was looked at. In one discussion that says nothing of the
        // others, so the place stays at what was given here.
        const at = more || one ? (last ?? after) : cursor;
        return { ok: true, requestId, changes, cursor: at, more };
      }
      const about = talk(db, p, reader, open, place);
      const t = one && about.thread(one.discussion);
      if (t) {
        const { view } = about;
        const whole = wholeDiscussion(p, t, from ?? one.message, reader, view, place);
        if (!whole) return fail("unavailable");
        handOver(db, t, reader, whole.given);
        // No cursor: following on from here would pass over what others got meanwhile.
        return { ok: true, requestId, discussion: whole.discussion };
      }
      const work = item ? resolveItem(db, projectId, item) : undefined;
      const filter = { ...query, item: work };
      const rows = listDiscussions(p, about.threads, filter, reader, about.view, place);
      return { ok: true, requestId, cursor, ...rows };
    }
    if (operation === "discuss") {
      if (!grant.write) return readOnly();
      const { discussion = null, action } = operations.discuss.parse(payload);
      if (!db.get(projectId) || !db.discuss || !db.discussions) return fail("unavailable");
      if ((action.type === "start") !== (discussion === null)) return fail("invalid");
      // Whoever shares has to be allowed in both projects (PH-14).
      if ((action.type === "share" || action.type === "unshare") && !grant.full)
        return fail("forbidden", refusalWords.sharing);
      if (action.type === "watch") {
        // A setting of the caller's name, not an entry: nobody else sees it (PH-15).
        const about = discussion ? seat(projectId)(discussion) : undefined;
        if (!about || !db.watch) return fail("unavailable");
        const key = readerKey({ ...reader, project: about.project });
        db.watch(about.home, key, about.d.id, action.how);
        return { ok: true, requestId, discussion, watch: action.how };
      }
      const [, session] = client.split("/");
      const by: Voice = {
        kind: "Agent",
        name: creator.name,
        grant: grantOf(client),
        ...(session ? { session } : {}),
      };
      const write: DiscussionInput =
        "item" in action && action.item
          ? { ...action, item: resolveItem(db, projectId, action.item) }
          : action;
      try {
        const { entry } = db.discuss(
          { requestId, projectId, discussion, action: write },
          client,
          by,
          !!grant.full,
        );
        const now = seat(projectId)(discussion ?? entry.id);
        const p = db.get(projectId);
        if (!now || !p) return fail("unavailable");
        return {
          ok: true,
          requestId,
          ...afterWrite(p, now, entry, place),
          ...(entry.type === "start" ? aboutOne(p, now.d) : {}),
          ...(action.type === "reply" && action.answer && !now.d.answered
            ? { says: refusalWords.ownerAnswers }
            : {}),
        };
      } catch (e) {
        // One that is not in this project, whether or not it is in another.
        if (e instanceof Conflict && e.why === "unknown") return fail("unavailable");
        throw e;
      }
    }
    if (operation === "acknowledge") {
      if (!grant.write) return readOnly();
      const { id: ref, event, mentionsUntil } = operations.acknowledge.parse(payload);
      if (mentionsUntil !== undefined) {
        if (ref !== undefined || event !== undefined)
          return fail("invalid", refusalWords.oneOrMentions);
        const p = db.get(projectId);
        if (!p || !db.acknowledgeMentions) return fail("unavailable");
        const until = Date.parse(mentionsUntil);
        // Only what names it. A question, and an answer to its own, wait until they are settled, and
        // what the owner wrote until Hub has given it to an agent of this name (B188).
        const about = talk(db, p, reader, open, place);
        // An agent of its name in another project is someone else.
        const own = ({ by, guest }: Discussion) =>
          readerKey(by) === readerKey({ ...reader, project: guest?.project ?? null });
        const waits = about.notices().filter((n) => n.kind === "mention" && n.mine);
        // Unless one was written while the clock was ahead.
        const newest = Math.max(Date.now(), ...waits.map((n) => Date.parse(n.at)));
        if (until > newest) return fail("invalid", refusalWords.mentionsLater);
        const named = waits.filter(
          (n) =>
            Date.parse(n.at) <= until &&
            // One that answers its question and names it as well.
            !(n.message?.answer && own(n.discussion)),
        );
        const unread = named.filter((n) => n.by.kind === "Owner" && about.isNew(n));
        const all = named
          .filter((n) => !unread.includes(n))
          .map((n) => ({ id: n.discussion.id, event: n.event }));
        const input = { requestId, projectId, until: mentionsUntil, all, left: unread.length };
        const { marked, left } = db.acknowledgeMentions(input, client, creator.name);
        return {
          ok: true,
          requestId,
          ...{ mentionsUntil, marked },
          ...(left ? { left, says: refusalWords.ownersMentions(left) } : {}),
          revision: p.revision,
        };
      }
      if (ref === undefined || event === undefined)
        return fail("invalid", refusalWords.oneOrMentions);
      const id = resolveItem(db, projectId, ref);
      const p = db.get(projectId);
      const noticed = noticeName.safeParse(event).data;
      if (noticed) {
        const id = ref.toLowerCase();
        const about = p && talk(db, p, reader, open, place);
        if (!p || !about?.thread(id)) return fail("unavailable");
        // Something in a discussion (PH-15). As with an alert, one that is over
        // needs no record, and one dealt with keeps its first.
        const holds = about.notices().some((n) => n.event === noticed && n.discussion.id === id);
        const before = db
          .alertAcknowledgements?.(projectId)
          .some((k) => k.id === id && k.event === noticed && k.agent === creator.name);
        const done =
          (holds || before) &&
          db.acknowledgeAlert?.({ requestId, projectId, id, event: noticed }, client, creator.name);
        return {
          ok: true,
          requestId,
          id,
          event: noticed,
          ...(done ? { acknowledged: { by: done.agent, at: done.at } } : {}),
          state: holds ? "waiting" : "settled",
          revision: p.revision,
        };
      }
      if (typeof event === "string") {
        const item = p && workspace(p).items.get(id);
        if (!p || !db.acknowledgeAlert || !(item || projectSessions(p).has(id)))
          return fail("unavailable");
        const { review } = db.preferences();
        // Not less than the feed gives, so also what has stopped right after Hub started.
        const all = alertsOf(p, new Date(), review, Number.POSITIVE_INFINITY, inactive());
        const holds = all.some((a) => a.id === id && a.event === event && isFor(a, creator.name));
        const before = db
          .alertAcknowledgements?.(projectId)
          .some((k) => k.id === id && k.event === event && k.agent === creator.name);
        // One that is over needs no record, and one dealt with keeps its first.
        const done =
          holds || before
            ? db.acknowledgeAlert({ requestId, projectId, id, event }, client, creator.name)
            : undefined;
        return {
          ok: true,
          requestId,
          id,
          key: item ? keyOf(p, id) : null,
          event,
          ...(done ? { acknowledged: { by: done.agent, at: done.at } } : {}),
          state: holds ? "waiting" : "settled",
          revision: p.revision,
        };
      }
      const e = p && feedEvents(p).find((one) => one.event === event && one.about === id);
      if (!p || !e || !db.acknowledge) return fail("unavailable");
      const had = (db.acknowledgements?.(projectId) ?? []).filter(
        (a) => a.event === event && a.agent === creator.name,
      );
      // Its record is from before an answer was taken back, and the event has waited again since.
      const anew = had.length > 0 && !dealtStill(p, e, had).length;
      const { agent, at } = db.acknowledge(
        { requestId, projectId, event },
        client,
        creator.name,
        anew,
      );
      const view = e.type === "requirement" ? requirements(p).get(id) : undefined;
      return {
        ok: true,
        requestId,
        id,
        key: view ? requirementKey(p, view) : keyOf(p, id),
        event,
        acknowledged: { by: agent, at },
        // It may be over already: a newer candidate was delivered, say.
        state: e.state,
        ...(e.settled ? { settled: e.settled } : {}),
        revision: p.revision,
      };
    }
    if (!grant.write) return readOnly();
    if (!("id" in data) || !data.id || !("expectedRevision" in data || operation === "endWait"))
      return fail("invalid");
    const id = resolveItem(db, projectId, data.id);
    subject = id;
    near = id;
    // Only the end of a wait goes without one: it is about that wait, whatever else changed (B186).
    const read = "expectedRevision" in data ? data.expectedRevision : undefined;
    const expectedRevision = read ?? db.get(projectId)?.revision ?? 1;
    // Only as Hub read them: the call names files, and Hub adds the folder and the digest (B61).
    let images: Image[] | undefined;
    if ("images" in data && data.images?.length) {
      const p = db.get(projectId);
      if (!p) return fail("unavailable");
      if (pictures && "images" in pictures) images = pictures.images;
      // An item that isn't there is refused by the write itself.
      else if (workspace(p).items.has(id))
        return pictures && "why" in pictures
          ? fail(pictures.late ? "unavailable" : "invalid", pictures.why)
          : fail("invalid", refusalWords.images);
    }
    if (operation === "decide") {
      // A question for the owner. With `blocks` it holds the work, which needs the
      // caller's live claim on the item, or on the task it asks from or the work above
      // that: core checks it inside the write, so a retry is answered from its first
      // attempt (B60).
      const asked = operations.decide.parse(payload);
      const { question, why, options = [], recommend, default: fallback, blocks } = asked;
      if (asked.plan) {
        // Hub writes what the owner can answer to a plan, and what holds until they do (B63).
        const own = asked.options ?? recommend ?? fallback;
        if (own !== undefined || blocks) return fail("invalid", planWords.answers);
        if (!why) return fail("invalid", planWords.empty);
      } else if (fallback === undefined) return fail("invalid", refusalWords.noDefault);
      if (recommend !== undefined && recommend >= options.length)
        return fail("invalid", "recommend is the number of one of your options, counting from 0.");
      const action: WorkInput = {
        type: "ask",
        id,
        kind: "decide",
        ...(blocks ? { blocks } : {}),
        decide:
          asked.plan && why
            ? planAsk(question, why)
            : {
                question,
                ...(why ? { why } : {}),
                options,
                ...(recommend !== undefined ? { recommend } : {}),
                fallback: fallback ?? "",
              },
      };
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
        undefined,
        images,
      );
      // Raised on an agent task, it lands on the owner's work above (B59).
      const r = requests(updated).get(requestId);
      const on = r?.on ?? id;
      const hold = workspace(updated).items.get(on)?.hold;
      return {
        ok: true,
        requestId,
        ...written(updated, on),
        request: r ? requestRef(r) : { id: requestId, kind: "decide", for: "owner" },
        ...(r?.raise.about ? { about: keyOf(updated, r.raise.about) } : {}),
        // Whether this question holds the work, and the hold it is under: its own,
        // or one the owner set before, which stays (B70).
        ...(r?.raise.blocks ? { blocks: true } : {}),
        ...(r && isPlan(r) ? { plan: true } : {}),
        ...(hold ? { hold } : {}),
      };
    }
    if (operation === "triage") {
      // The same call at every level: core settles it, or keeps it as advice (B64).
      const { outcome, into, under, note, leave, doneBy } = operations.triage.parse(payload);
      const work = (ref: string | undefined) => {
        const found = ref === undefined ? undefined : itemIn(db, projectId, ref);
        if (ref !== undefined && !found) throw refused("invalid", triageWords.elsewhere);
        return found;
      };
      const [target, above] = [work(into), work(under)];
      const action: WorkInput = {
        type: "triage",
        id,
        ...(outcome ? { outcome } : {}),
        ...(target ? { into: target } : {}),
        ...(above ? { under: above } : {}),
        ...(note ? { note } : {}),
        ...(leave ? { leave } : {}),
        ...(doneBy ? { doneBy } : {}),
      };
      const full = !!grant.full;
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
        undefined,
        undefined,
        full,
      );
      const asker = { agent: creator.name, client, full, there: there() };
      return {
        ok: true,
        requestId,
        ...written(updated, id),
        ...triageReply(updated, asker, standards()),
      };
    }
    if (operation === "groom") {
      if (!grant.full) return fail("forbidden", refusalWords.fullAccess);
      const { place, change, note } = operations.groom.parse(payload);
      const work = (ref: string) => {
        const found = itemIn(db, projectId, ref);
        if (!found) throw refused("invalid", groomWords.elsewhere);
        return found;
      };
      // A parent and prerequisites may be named by key, like any other item here.
      const named = change?.field === "parent" || change?.field === "dependencies";
      const value = (v: string | string[] | boolean | null) =>
        v === null && change?.field === "computerOnly"
          ? false
          : v === null || typeof v === "boolean" || !named
            ? v
            : Array.isArray(v)
              ? v.map(work)
              : work(v);
      const { data: action } = groomAction.safeParse({
        type: "groom",
        id,
        ...(place === undefined
          ? {}
          : {
              place:
                place === "top"
                  ? place
                  : "before" in place
                    ? { before: work(place.before) }
                    : { after: work(place.after) },
            }),
        ...(change
          ? { change: { ...change, from: value(change.from), to: value(change.to) } }
          : {}),
        note,
      });
      if (!action) return fail("invalid", groomWords.shape);
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
        undefined,
        undefined,
        true,
      );
      const item = workspace(updated).items.get(id);
      return {
        ok: true,
        requestId,
        ...written(updated, id),
        ...(item
          ? {
              ...(item.kind === "Epic" ? { lane: item.lane } : {}),
              priority: item.priority ?? null,
              due: item.due ?? null,
              ...(item.parent ? { parent: keyOf(updated, item.parent) } : { parent: null }),
              dependencies: item.dependencies.map((one) => keyOf(updated, one)),
              reviewer: item.reviewer?.name ?? null,
              ...(change?.field === "computerOnly" ? { computerOnly: !!item.computerOnly } : {}),
              ...checksIt(updated, id),
            }
          : {}),
      };
    }
    let action: WorkInput;
    /** Whether a review says anything of criteria (B62). */
    let reports = false;
    if (operation === "handoff") {
      const transfer = operations.handoff.parse(payload);
      action = {
        type: "handoff",
        id,
        note: transfer.note,
        worker: { kind: transfer.kind, name: transfer.recipient },
      };
    } else if (operation === "review") {
      const {
        note,
        evidence,
        verification,
        remaining,
        release,
        candidate,
        test,
        expected,
        build,
        concerns,
        criteria: said = [],
      } = operations.review.parse(payload);
      // By key or own ID, each with text Hub takes, or why not (B62).
      const many = reportsWords(said.length);
      if (many) return fail("invalid", many);
      const p = db.get(projectId);
      const about = requirementIds(
        p,
        said.map((c) => c.requirement),
      );
      const criteria = said.map((c, i) => ({ ...c, requirement: about[i] ?? "" }));
      const words = p && criteria.length ? reportWords(p, criteria) : undefined;
      if (words) return fail("invalid", words);
      reports = criteria.length > 0;
      // The same fields fill the check the review opens on the owner's work, beside
      // the note. Core refuses that whole review when its note holds text a check
      // can't. One of the agent's own tasks opens no check, so such text is left out
      // here and the review closes the task, with the note as sent (B60).
      const plain = (text: string) => (inert(text) ? text : undefined);
      const verify = Object.fromEntries(
        Object.entries({
          changed: plain(note),
          test,
          expected,
          build,
          evidence: plain(evidence),
          checks: plain(verification),
          remaining: plain(remaining),
          criteria: reports ? criteria : undefined,
        }).filter(([, value]) => value !== undefined),
      );
      action = {
        type: "review",
        id,
        note: `${note}\nEvidence · ${evidence}\nVerification · ${verification}\nRemaining · ${remaining}`,
        ...(release ? { release } : {}),
        ...(candidate ? { candidate } : {}),
        ...(Object.keys(verify).length ? { verify } : {}),
        ...(concerns ? { concerns } : {}),
      };
    } else if (operation === "progress") {
      const { note, wait } = operations.progress.parse(payload);
      // Hub takes the work back once its access ends, so it keeps it no longer than that (B182).
      const ends = grant.ends ? { ends: new Date(grant.ends).toISOString() } : {};
      action = { type: operation, id, note, ...(wait ? { wait: { ...wait, ...ends } } : {}) };
    } else if (operation === "endWait") {
      const { note, outcome, since } = operations.endWait.parse(payload);
      // An agent read about one wait, and another one can have begun since. A program was told which
      // run it is about, and says so in its command where that matters (B186).
      if (!since && read === undefined && !grant.command)
        return fail("invalid", refusalWords.whichWait);
      action = {
        ...{ type: operation, id, note },
        ...(outcome ? { outcome } : {}),
        ...(since ? { since } : {}),
        ...(grant.command ? { command: true as const } : {}),
      };
    } else if (operation === "claim") {
      const { resources, note } = operations.claim.parse(payload);
      action = {
        type: "claim",
        id,
        worker: creator,
        ...(resources ? { resources } : {}),
        ...(note ? { note } : {}),
      };
    } else {
      const { note, wait } = operations.release.parse(payload);
      action = { type: "release", id, ...(note ? { note } : {}), ...(wait ? { wait } : {}) };
    }
    const result = db.work(
      { projectId, requestId, expectedRevision, action },
      client,
      creator.name,
      undefined,
      images,
    );
    const now = db.get(projectId) ?? result;
    const lost = operation === "claim" ? claimLost(now, id, client) : null;
    if (lost) return fail(lost.reason, lost.why);
    // A claim, renewal or review says when the lease ends (B51), and every write the stage,
    // so a review shows whether it closed a task or waits on its reviewer, or on the owner
    // when none is named (B59).
    // A write that is sent again gets its first result, but its time as it is now: the
    // claim may have been renewed since, or be someone else's (PH-6).
    const current = workspace(now).items.get(id);
    const lease = current?.lease;
    // A review of the owner's work says which check it opened: the owner's Verify,
    // or the named agent's Review first (B60).
    const opened = operation === "review" ? requests(result).get(requestId) : undefined;
    const sent = workspace(result).items.get(id);
    // One that waits for a coordinator says how to go on if nobody else would come (B63).
    const standard = standards();
    const caller = { agent: creator.name, client, now: standard.now };
    const waits =
      opened && sent && grant.full
        ? waitsFor(result, sent, workspace(result).items, standard, caller)
        : undefined;
    const hears = operation === "claim" || operation === "progress" || operation === "review";
    // Until when it keeps the work without a word, or who hears that someone has to be woken (B182).
    const { items: held } = workspace(now);
    const keeps =
      lease?.client === client && current ? claimWait(current, standard.now) : undefined;
    // The wait that this began or ended. What was sent again may be about an earlier one than the
    // work has now, of which it says nothing (B186).
    const lets = operation === "release" || operation === "endWait";
    const about = lets && sent?.wait?.kind === "wake" ? sent.wait : undefined;
    const me = grant.command ? undefined : creator.name;
    const wakesUp =
      about && current?.wait?.at === about.at
        ? wakeReply(now, current, held, standard, there(), me, client)
        : undefined;
    return {
      ok: true,
      requestId,
      ...written(result, id),
      claimedUntil: lease?.client === client ? lease.until : null,
      ...(keeps ? { wait: { for: keeps.for, until: keeps.until } } : {}),
      ...(about && operation === "release" ? { wait: { since: about.at } } : {}),
      ...wakesUp,
      ...(operation === "claim" ? checksIt(now, id) : {}),
      ...changedThere(now, client, current, held, standard.now),
      // Why this write renewed nothing, when its time is over or paused (PH-4).
      ...closedGate(now, current),
      // A renewed claim is not more time: the cutoff comes with every write (PH-3).
      ...(operation === "claim"
        ? wholeAssignment(now, current, standard, db.notes, client)
        : timing(now, current)),
      ...(opened && isCheck(opened) ? { request: requestRef(opened) } : {}),
      // Which coordinator it waits for, where the owner chose one (B138).
      ...(opened && sent && forCoordinator(opened)
        ? closerOf(result, sent, workspace(result).items, standard)
        : {}),
      ...(waits ? { says: waits.says } : {}),
      // What the work is linked to now, or that nobody reads what the review said of it (B62).
      ...(reports
        ? opened
          ? citedKeys(result, workspace(result).items.get(id))
          : { criteriaNote: refusalWords.criteriaNowhere }
        : {}),
      // What is new on the issue, which an agent that never reads its feed hears here (B150).
      ...(hears
        ? talked<object>(now, (about) => ({
            ...saidOnce(client, requestId, () => about.said(id, operation === "claim")),
            ...(operation === "review"
              ? openQuestionsOn(now, about.threads, id, reader, place)
              : {}),
          }))
        : {}),
    };
  } catch (error) {
    if (error instanceof Unresolved) return fail("unavailable", error.why);
    if (error instanceof DiscussionError) return fail(error.reason, discussionWords[error.reason]);
    // Say what conflicted and where the project is now, so a retry needs no guesswork (B50).
    if (error instanceof Conflict)
      return {
        ...fail("conflict"),
        ...(error.why ? { cause: error.why } : {}),
        ...(db.get(projectId) ? { revision: db.get(projectId)?.revision } : {}),
      };
    // An agent may not make room itself, since what is on the disk is the owner's (B91).
    if (error instanceof DiskFull)
      return fail(
        "internal",
        `${error.message} Tell the owner, and don't delete anything yourself.`,
      );
    if (error instanceof SyncClosed)
      return fail(error.closed === "unsure" ? "internal" : "unavailable", error.forAgents);
    if (!(error instanceof WorkError)) return fail("internal");
    // Say which prerequisites are open, why the item is held (B70), or who holds
    // what it writes (B72).
    const p = db.get(projectId);
    const items = p ? workspace(p).items : undefined;
    const numbers = p ? itemNumbers(p) : undefined;
    // A hold set by a question names the request, so the agent can read it (B60).
    const heldFor =
      error.hold && items && near ? decisionHolding(items.get(near), items, error.hold) : undefined;
    return {
      ...fail(error.reason, whyNot(error.reason, error.why)),
      ...(typeof error.cause === "string" ? { cause: error.cause } : {}),
      ...(error.unmet && p && items && numbers
        ? {
            blockedBy: error.unmet.map((id) =>
              prerequisite(p, id, items, numbers, subject ? items.get(subject) : undefined),
            ),
          }
        : {}),
      ...(error.hold ? { hold: heldHere(p, error.hold) } : {}),
      ...(error.gate ? { timeGate: error.gate } : {}),
      ...(heldFor ? { request: { id: heldFor, kind: "decide", for: "owner" } } : {}),
      ...(error.conflicts && p && items && numbers
        ? { reservedBy: reservations(p, error.conflicts, items, numbers) }
        : {}),
    };
  }
}
