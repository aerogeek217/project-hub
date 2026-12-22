import type { Project } from "../contracts";
import { envelope, type Grant, operations, release } from "../contracts/clients";
import { evaluationLimits, imageType } from "../contracts/evaluation";
import { hiddenText, type Image, inert, requestLimits } from "../contracts/requests";
import type { DocumentEntry, Item, ReviewSetting, WorkInput } from "../contracts/work";
import { queueFor, returnedBug } from "./control";
import { agentGuide } from "./guide";
import { imageKeys, type NamedImage } from "./images";
import { author, brief, Conflict, list } from "./index";
import { folderKey, formatKey, itemByNumber, itemNumbers, parseKey } from "./keys";
import { levelFor, levelSays, planOn } from "./levels";
import { isPlan, planAsk, planWords } from "./plans";
import { isCheck, isSpot, openOn, type Request, requestRef, requests } from "./requests";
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
import { agentTasks } from "./tiers";
import {
  blockedBy,
  claimInHand,
  claimsAbove,
  heldAbove,
  holdBarring,
  type Reservation,
  type Returned,
  recheck,
  reserved,
  reservedBy,
  returned,
  scopeRequired,
  sharing,
  WorkError,
  workAbove,
  workspace,
} from "./work";
export interface Owner {
  get(id: string): Project | undefined;
  /**
   * `agent` names the agent the history entry is attributed to (B47). `check`
   * runs on the current project inside the write, after a retry has been
   * answered from its first attempt, and refuses a new request by throwing.
   * `images` are those Hub read for this write (B61).
   */
  work(
    input: unknown,
    client: string,
    agent?: string,
    check?: (p: Project) => void,
    images?: readonly Image[],
  ): Project;
  /**
   * The owner's definitions, for how much they check in a project without a level of its
   * own (B63). Not optional: without it agents would be told less than Hub refuses.
   */
  preferences(): { review?: ReviewSetting };
  /** Project holding a prefix, current or retired. */
  keyOwner?(prefix: string): string | undefined;
  /** Every project, for a full session's queue across projects. */
  all?(): unknown[];
}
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
    run: (found: Pictures | undefined) => T,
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
    "Only the owner can do that. Agents never answer questions, check work or settle their own requests, and a Review is settled only by the agent it names.",
  limited: "There are too many open requests here. Wait for the owner to answer some first.",
  readOnly: "This grant can read but not write.",
  readNeedsWrite:
    "This grant sees only the project's list and its own queue. Reading an item or its requests needs a grant with write access.",
  otherProject: "This grant is for another project.",
  fullAccess: "This needs full access.",
  images: "Hub can't take images here. Describe what to look at in words instead.",
  imageList:
    "Give images as a list of up to 12, each with name, and side and pair if you need them.",
  imagesInOption:
    "Name images in one list beside the question, not inside an option. Use the option's title, or a short form of it, as pair.",
  noDefault: "Say in default what happens if the owner doesn't answer.",
  imagesElsewhere: "Only review and decide take images.",
  imagesInWork: "Name images with the review or decide tool, which checks them.",
  requirementList:
    "Give requirements as a list of up to 8, each by its key, such as PS-R3, or the owner's own ID for it.",
  criteria:
    "Give criteria as a list, each with requirement, by key or own ID, criterion, its number, met, which is yes, no or untested, and evidence if you have it.",
  criteriaNowhere:
    "This review closed the work without a check, so nobody reads what it says of criteria and Hub kept none of it. Say it in the review of the work above it.",
  proposal:
    "Give propose a why, and a title for a new requirement or, with of, what you would change: title, statement, criteria, for or capability. Each of the criteria has text, or only its number n if it stays.",
} as const;
/** The plain reason for a `forbidden` or `limited` refusal, or nothing for the others (B60). */
export function whyNot(reason: string, why?: string) {
  if (why) return why;
  return reason === "forbidden" || reason === "limited" ? refusalWords[reason] : undefined;
}
/** Why input was refused as invalid, when hidden characters in the owner's text are why (B60). */
export function hiddenIn(error: { issues: { message: string }[] }) {
  return error.issues.some((issue) => issue.message === hiddenText) ? hiddenText : undefined;
}
/** Why input of the wrong shape was refused, where the reason alone says too little (B60, B61, B62). */
function shapeWords(
  operation: string,
  error: { issues: { message: string; path: PropertyKey[] }[] },
) {
  if (operation === "propose") return refusalWords.proposal;
  const field = (name: string) => error.issues.some((issue) => issue.path[0] === name);
  if (field("images")) return refusalWords.imageList;
  if (field("requirements")) return refusalWords.requirementList;
  if (field("criteria")) return refusalWords.criteria;
  return hiddenIn(error);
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
  if (!key) return ref;
  const p = db.get(projectId);
  const owner = db.keyOwner
    ? db.keyOwner(key.prefix)
    : p?.key === key.prefix
      ? projectId
      : undefined;
  return p && owner === projectId ? itemByNumber(p, key.number) : undefined;
}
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
function holding(item: Item, client: string, last: Map<string, string>, now = Date.now()) {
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
function placing(p: Project, item: Item, numbers: Map<string, number>) {
  return {
    tier: agentTasks(p).has(item.id) ? ("agent" as const) : ("owner" as const),
    parent: item.parent ? formatKey(p.key, numbers.get(item.parent), item.parent) : null,
  };
}
/** Work a task may go under: an open issue or subtask the owner has not left in triage. */
function takesTasks(item: Item) {
  return (
    (item.kind === "Issue" || item.kind === "Subtask") &&
    item.stage !== "Done" &&
    (item.suggestion === undefined || item.suggestion === "accepted")
  );
}
/** What every write reply says of the item it touched: its key, the revision and its stage (B59). */
function written(p: Project, id: string) {
  return {
    id,
    key: keyOf(p, id),
    revision: p.revision,
    stage: workspace(p).items.get(id)?.stage ?? null,
  };
}
/**
 * What keeps an item from being started: unmet prerequisites by key and stage,
 * the owner's hold, and other issues' reservations of what it writes. Also
 * what it writes and whether it holds that now. Each is absent when it does
 * not apply, to keep rows short (B70, B72).
 */
function readiness(
  p: Project,
  item: Item,
  items: Map<string, Item>,
  numbers: Map<string, number>,
  sentBack: Map<string, Returned>,
) {
  const open = item.stage !== "Done";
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
    ...(item.resources ? { resources: item.resources } : {}),
    ...(reserved(item).length ? { reserved: true } : {}),
    ...(taken.length ? { reservedBy: reservations(p, taken, items, numbers) } : {}),
    // Sent back from review for corrections, and nobody has claimed it since (B73),
    // with the bug a failed check filed (B60).
    ...(back ? { returned: { ...back, ...returnedBug(p, back.revision, items) } } : {}),
    ...(request ? { request: requestRef(request) } : {}),
    // The owner checks it themselves: no agent may close it (B60).
    ...(item.ownerCheck ? { ownerCheck: true } : {}),
  };
}
/** Who holds what, at most eight: the issue, its stage and worker, and the resource (B72). */
function reservations(
  p: Project,
  taken: Reservation[],
  items: Map<string, Item>,
  numbers: Map<string, number>,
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
  items: Map<string, Item>,
  numbers: Map<string, number>,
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
  items: Map<string, Item>,
  documents?: Map<string, DocumentEntry>,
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
    },
  };
}
/** One request in a list: who asked what on which item, and how it stands (B60). */
function requestRow(p: Project, r: Request, items: Map<string, Item>) {
  return {
    ...requestRef(r),
    on: keyOf(p, r.on),
    title: items.get(r.on)?.title ?? null,
    ...(r.raise.about ? { about: keyOf(p, r.raise.about) } : {}),
    by: author(r.by),
    at: r.at,
    ...(r.raise.decide ? { question: r.raise.decide.question } : {}),
    ...(isPlan(r) ? { plan: true } : {}),
    ...(r.raise.blocks ? { blocks: true } : {}),
    ...(isSpot(r) ? { spotCheck: true } : {}),
    status: "open" as string,
    ...settled(p, r, items),
  };
}
/**
 * The images of a request by name, for a reviewer to open in the folder `images`
 * gives. One named before the project's key changed is in the folder of the
 * earlier key, which the image then names (B61).
 */
function delivered(p: Project, r: Request) {
  if (!r.raise.images) return {};
  const current = folderKey(p);
  const images = r.raise.images.map(({ name, side, pair, folder }) => ({
    name,
    ...(side ? { side } : {}),
    ...(pair ? { pair } : {}),
    ...(folder === current ? {} : { folder }),
  }));
  return {
    images,
    ...(images.some((i) => i.folder)
      ? {
          imagesNote:
            "An image with a folder is in the folder of that name, beside the one the images tool gives: the project had another key then.",
        }
      : {}),
  };
}
/** One request in full: everything the agent asked or delivered, and how it was settled (B60). */
function wholeRequest(
  p: Project,
  r: Request,
  items: Map<string, Item>,
  documents: Map<string, DocumentEntry>,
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
    ...delivered(p, r),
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
    ? { by: author(close), at: close.at, revision: close.revision }
    : undefined;
}
/** The Decide whose question holds an item or the work above it with this hold (B60). */
function decisionHolding(item: Item | undefined, items: Map<string, Item>, hold: string) {
  if (!item) return undefined;
  return [item, ...workAbove(item, items)].find((i) => i.hold === hold && i.heldFor)?.heldFor;
}
const requestPage = 25;
/** History after a revision, one line per change, for the full-access `project` read (B51). */
export function historySince(p: Project, since: number, limit = 50) {
  const after = p.history.filter((e) => e.revision > since);
  const page = after.slice(0, limit);
  const numbers = itemNumbers(p);
  return {
    history: page.map((e) => {
      const work = e.work;
      const item = work && "item" in work ? work.item : undefined;
      const note = work && "note" in work ? work.note : undefined;
      // Which requirement changed and how, so an agent sees whether what it builds has (B62).
      const { act, requirement } = work?.type === "requirement" ? work : {};
      const view = requirement && requirements(p).get(requirement.id);
      return {
        revision: e.revision,
        at: e.at,
        by: author(e),
        ...(e.session ? { session: e.session } : {}),
        type: work?.type ?? (e.location ? "location" : e.launch ? "launch" : "project"),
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
        ...(note ? brief(note) : {}),
      };
    }),
    next: after.length > limit ? (page.at(-1)?.revision ?? null) : null,
  };
}
/**
 * Answer one call by a grant. `pictures` is what Hub found for it on the disk,
 * when `picturesFor` says it needs that (B61). Without it, images are refused.
 */
export function dispatch(db: Owner, grant: Grant, input: unknown, pictures?: Pictures) {
  const parsed = envelope.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid" };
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
  if (!params.success) return fail("invalid", shapeWords(operation, params.error));
  const { projectId, client } = grant;
  const creator = { kind: "Agent" as const, name: grant.name ?? "External client" };
  const readOnly = () => fail("forbidden", refusalWords.readOnly);
  const noRead = () => fail("forbidden", refusalWords.readNeedsWrite);
  /** The item a write is about, for saying why it was refused. */
  let subject: string | undefined;
  /** Where a refused write's hold is looked for: the item, or a new task's parent (B60). */
  let near: string | undefined;
  try {
    const data = params.data;
    if (operation === "standard")
      return { ok: true, requestId, hub: release, standard: agentGuide };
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
      const items = queueFor(projects, creator.name, client, db.preferences().review, Date.now(), {
        write,
        full,
      });
      return { ok: true, requestId, items };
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
      // An agent's finding waits in the owner's triage and counts once accepted (B59).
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
        suggestion: "open",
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
        if (!claims.length) throw new WorkError("expired");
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
      };
      const updated = db.work(
        { projectId, requestId, expectedRevision, action },
        client,
        creator.name,
      );
      return { ok: true, requestId, ...written(updated, requestId), suggestion: "open" };
    }
    if (operation === "requirements") {
      const { id: name, offset = 0 } = operations.requirements.parse(payload);
      // A grant that can only read sees which there are, as with items, and none of the text (B62).
      if (name !== undefined && !grant.write) return noRead();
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
      if (!grant.write) return noRead();
      const { id: ref, before, revision: at } = operations.inspect.parse(payload);
      const id = resolveItem(db, projectId, ref);
      const p = db.get(projectId);
      const items = p ? workspace(p).items : undefined;
      const item = items?.get(id);
      if (!item || !p || !items) return fail("unavailable");
      const numbers = itemNumbers(p);
      // Notes with time and author, four at a time, newest last (B51).
      const notes = p.history.flatMap((entry) => {
        const { revision, at, work } = entry;
        return work && "item" in work && work.item.id === id && work.note
          ? [
              {
                revision,
                at,
                by: author(entry),
                ...(entry.session ? { session: entry.session } : {}),
                type: work.type,
                ...brief(work.note),
              },
            ]
          : [];
      });
      if (at !== undefined) {
        // One note, whole: `brief` cut it in the activity above (B71).
        const entry = p.history.find((e) => e.revision === at);
        const work = entry?.work;
        if (!entry || !work || !("item" in work) || work.item.id !== id || !work.note)
          return fail("unavailable");
        return {
          ok: true,
          requestId,
          revision: p.revision,
          id,
          key: keyOf(p, id),
          note: {
            revision: at,
            at: entry.at,
            by: author(entry),
            ...(entry.session ? { session: entry.session } : {}),
            type: work.type,
            note: work.note,
          },
        };
      }
      const older = before === undefined ? notes : notes.filter((n) => n.revision < before);
      const activity = older.slice(-4);
      // The agent tasks under it, oldest first, and how they stand (B59).
      const tasks = tasksOf(p, item)
        .sort((a, b) => (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0))
        .slice(0, 50)
        .map((t) => ({ key: keyOf(p, t.id), title: t.title, stage: t.stage }));
      // Its requests, the latest ten with how each was settled, and the bugs
      // failed checks filed under it that are still open (B60).
      const asked = [...requests(p).values()]
        .filter((r) => r.on === id || r.raise.about === id)
        .slice(-10)
        .map((r) => requestRow(p, r, items));
      const bugs = [...items.values()]
        .filter((i) => i.found && i.parent === id && i.stage !== "Done")
        .map((i) => ({ id: i.id, key: keyOf(p, i.id), title: i.title, stage: i.stage }));
      const unchecked = closedUnchecked(p, id);
      const ready = readiness(p, item, items, numbers, returned(p));
      // What a check of whole requirements found wanting, with the owner's note (B62).
      const back = ready.returned;
      // How much the owner checks here, and what that means for this agent (B63).
      const { review: standard } = db.preferences();
      const level = levelFor(p, item, items, standard);
      const reader = { agent: creator.name, client, full: !!grant.full, now: Date.now() };
      const plan = planOn(p, item, items, standard);
      return {
        ok: true,
        requestId,
        revision: p.revision,
        id,
        key: keyOf(p, id),
        title: item.title,
        description: item.description,
        stage: item.stage,
        ...placing(p, item, numbers),
        ...(level ? { level, levelSays: levelSays(p, item, items, standard, reader) } : {}),
        // How it stands with the plan the owner approves before work starts there (B63).
        ...(plan ? { plan: plan.state } : {}),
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
        ...(back ? { returned: { ...back, ...unmetAt(p, back.revision) } } : {}),
        ...servedBy(p, item, creator.name),
        ...holding(item, client, lastLeaseEvents(p)),
        tasks,
        rollup: rollupOf(p, item),
        ...(asked.length ? { requests: asked } : {}),
        ...(bugs.length ? { bugs } : {}),
        ...(unchecked ? { unchecked } : {}),
        activity,
        earlier: older.length > activity.length ? (activity[0]?.revision ?? null) : null,
      };
    }
    if (operation === "list") {
      const p = db.get(projectId);
      if (!p) return fail("unavailable");
      const { items } = workspace(p);
      const numbers = itemNumbers(p);
      const last = lastLeaseEvents(p);
      const sentBack = returned(p);
      const offset = operations.list.parse(payload).offset ?? 0;
      const rows = [...items.values()].slice(offset, offset + 25).map((item) => ({
        kind: item.kind,
        id: item.id,
        key: formatKey(p.key, numbers.get(item.id), item.id),
        title: item.title,
        stage: item.stage,
        lane: item.lane,
        ...placing(p, item, numbers),
        dependencies: item.dependencies,
        ...readiness(p, item, items, numbers, sentBack),
        ...citedKeys(p, item),
        ...holding(item, client, last),
      }));
      return {
        ok: true,
        requestId,
        revision: p.revision,
        title: p.title,
        // Work here must declare what it writes before it starts (B72).
        ...(scopeRequired(p) ? { scopeRequired: true } : {}),
        items: rows,
        next: offset + rows.length < items.size ? offset + rows.length : null,
      };
    }
    if (operation === "requests") {
      // Read like inspect: a work grant in its own project, or full access (B60).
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
    if (!grant.write) return readOnly();
    if (!("id" in data) || !("expectedRevision" in data)) return fail("invalid");
    const id = resolveItem(db, projectId, data.id);
    subject = id;
    near = id;
    const { expectedRevision } = data;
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
    } else if (operation === "progress")
      action = { type: operation, id, note: operations.progress.parse(payload).note };
    else if (operation === "claim") {
      const { resources, note } = operations.claim.parse(payload);
      action = {
        type: "claim",
        id,
        worker: creator,
        ...(resources ? { resources } : {}),
        ...(note ? { note } : {}),
      };
    } else {
      const { note } = operations.release.parse(payload);
      action = { type: "release", id, ...(note ? { note } : {}) };
    }
    const result = db.work(
      { projectId, requestId, expectedRevision, action },
      client,
      creator.name,
      undefined,
      images,
    );
    // A claim, renewal or review says when the lease ends (B51), and every write the stage,
    // so a review shows whether it closed a task or waits on its reviewer, or on the owner
    // when none is named (B59).
    const lease = workspace(result).items.get(id)?.lease;
    // A review of the owner's work says which check it opened: the owner's Verify,
    // or the named agent's Review first (B60).
    const opened = operation === "review" ? requests(result).get(requestId) : undefined;
    return {
      ok: true,
      requestId,
      ...written(result, id),
      claimedUntil: lease?.until ?? null,
      ...(opened && isCheck(opened) ? { request: requestRef(opened) } : {}),
      // What the work is linked to now, or that nobody reads what the review said of it (B62).
      ...(reports
        ? opened
          ? citedKeys(result, workspace(result).items.get(id))
          : { criteriaNote: refusalWords.criteriaNowhere }
        : {}),
    };
  } catch (error) {
    if (error instanceof Unresolved) return fail("unavailable", error.why);
    // Say what conflicted and where the project is now, so a retry needs no guesswork (B50).
    if (error instanceof Conflict)
      return {
        ...fail("conflict"),
        ...(error.why ? { cause: error.why } : {}),
        ...(db.get(projectId) ? { revision: db.get(projectId)?.revision } : {}),
      };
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
      ...(error.unmet && p && items && numbers
        ? {
            blockedBy: error.unmet.map((id) =>
              prerequisite(p, id, items, numbers, subject ? items.get(subject) : undefined),
            ),
          }
        : {}),
      ...(error.hold ? { hold: error.hold } : {}),
      ...(heldFor ? { request: { id: heldFor, kind: "decide", for: "owner" } } : {}),
      ...(error.conflicts && p && items && numbers
        ? { reservedBy: reservations(p, error.conflicts, items, numbers) }
        : {}),
    };
  }
}
