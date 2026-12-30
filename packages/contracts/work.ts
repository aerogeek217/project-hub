import { z } from "zod";
import { allowance, assignment, assignmentTerms } from "./assignment";
import { groomAction } from "./groom";
import { levelAction } from "./levels";
import { sincePattern, waitOutcomes } from "./news";
import {
  agentNamed,
  check,
  concernList,
  decide,
  drawsNothing,
  helperNamed,
  image,
  kept,
  line,
  prose,
  raise,
  requestLimits,
  resolution,
  textLimits,
  verifyFields,
  visible,
} from "./requests";
import {
  citeAction,
  cited,
  ownId,
  proposeAction,
  requirementAction,
  requirementAnswer,
  requirementEvent,
  requirementLimits,
  settleAction,
} from "./requirements";
import { sessionAction, sessionEvent } from "./workSession";

export { type ReviewLevel, type ReviewSetting, reviewLevels, reviewSetting } from "./levels";

const id = z.uuid();
/**
 * Images an agent's review or question names, as Hub read them (B61). They are
 * part of the command, so a retry is compared with them, but nobody sends them:
 * the catalog refuses a command that arrives with any and adds Hub's own.
 */
const images = image
  .array()
  .max(requestLimits.images)
  .optional()
  .describe("Not through work: name images with the review or decide tool. Hub refuses them here.");
const title = z.string().trim().min(1).max(160);
/** How much text a comment and other notes hold, and the description of an item. */
export const commentMost = 16_000;
export const descriptionMost = 8000;
const text = z.string().trim().min(1).max(commentMost);
/**
 * The start of a long note of an agent, as a project's saved state has it (B160, ADR 0091). `length`
 * is how long the whole note is. That is in the history, which gives it by its revision, and nobody
 * writes a note like this one.
 */
const cutNote = z.strictObject({ start: z.string(), length: z.int().positive() });
export type CutNote = z.infer<typeof cutNote>;
/** A note as the history has it. */
export const wholeNote = text;
export type Note = string | CutNote;
const actor = z.strictObject({
  kind: z.enum(["Human", "Agent"]),
  name: z.string().trim().min(1).max(80),
});
export const kinds = ["Epic", "Milestone", "Issue", "Subtask"] as const;
export const lanes = ["Now", "Next", "Later"] as const;
export const stages = ["To do", "Doing", "Review", "Done"] as const;
export const topics = ["Decision", "Requirement", "Research", "Design"] as const;
/**
 * A prerequisite the item only retests, and the candidate under test: a commit
 * or digest. It is met in Review; any other prerequisite waits for Done (B70, ADR 0046).
 */
/** One line naming what is under test, compared exactly: a full commit ID or an immutable digest. */
export const candidate = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const retest = z.strictObject({ dependency: id, candidate });
/** Why an item must not be started yet. Set and lifted on its own, never by an edit (B70). */
const hold = z.string().trim().min(1).max(500);
/** What an agent hears of one in another form (B161). */
const resourceForm =
  "What work writes is a path in the repository or a name such as branch:ps-12, without *, ? or .. in it. For several files name their folder.";
/**
 * A path that begins outside of the repository: from the top of a disk or a network as Windows writes
 * that, on a disk as its other shells do, or in a folder that a system has at its top.
 */
const fromTop =
  /^(?:([\\/]{2}|\\)|\/(?:[a-z]|cygdrive|etc|home|media|mnt|opt|private|root|run|srv|tmp|usr|users|var|volumes)(?:[\\/]|$))/i;
/**
 * One separator, no empty or `.` segment, the spelling kept. A slash in front goes too, since agents
 * write one for the top of the repository. What `fromTop` finds keeps it, so that Hub still knows
 * later that it's a folder of this computer (B106, S03).
 */
const tidy = (resource: string) => {
  const path = resource
    .replaceAll("\\", "/")
    .split("/")
    .filter((segment) => segment && segment !== ".")
    .join("/");
  // With a space behind its slash it isn't one that Hub would find again.
  const top = /^\S/.test(path) && fromTop.exec(resource);
  return top ? `${top[1] ? "//" : "/"}${path}` : path;
};
/**
 * Something the work writes: a path, or a name such as `branch:codex/coordination`.
 * Hub never reads the disk. A project with several worktrees writes paths
 * relative to the repository. Patterns are refused: name the directory (B72, ADR 0047).
 */
export const resource = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[^\p{Cc}\p{Cf}*?]+$/u, resourceForm)
  .overwrite(tidy)
  .refine((r) => r !== "" && !r.split("/").includes(".."), resourceForm)
  // It can be a slash longer now, and whoever reads it again asks the same of it.
  .refine((r) => r.length <= 200);
/** How two resources are compared: without regard to case, Unicode form or a slash in front. */
export const folded = (resource: string) =>
  resource.normalize("NFC").toLowerCase().replace(/^\/+/, "");
/**
 * What an item writes. An empty list is read-only work. A missing list means
 * the scope is unknown.
 */
export const resources = resource
  .array()
  .max(32)
  .refine(
    (list) => new Set(list.map(folded)).size === list.length,
    "The list of what the work writes has something in it twice. Upper and lower case count as the same.",
  );
export const workFields = z.strictObject({
  kind: z.enum(kinds),
  kindId: id.optional(),
  stageId: id.optional(),
  priority: z.union([z.enum(["Low", "Normal", "High"]), id]).optional(),
  title,
  description: z.string().max(descriptionMost).default(""),
  parent: id.nullable().default(null),
  milestone: id.nullable().default(null),
  dependencies: id.array().max(64).default([]),
  retests: retest.array().max(64).default([]),
  /**
   * An edit that leaves this out keeps the item's list, so a client that does
   * not know the field cannot drop a reservation. `null` clears it to unknown.
   */
  resources: resources.nullable().optional(),
  /**
   * Only agents on the owner's computer take it (B191). An edit that leaves this out keeps it as it
   * is, so a client that doesn't know the field can't open the work to others. `false` clears it.
   */
  computerOnly: z.boolean().optional(),
  lane: z.union([z.enum(lanes), id]).default("Now"),
  stage: z.enum(stages).default("To do"),
  start: z.iso.date().nullable().default(null),
  due: z.iso.date().nullable().default(null),
  assignee: actor.nullable().default(null),
  worker: actor.nullable().default(null),
  reviewer: actor.nullable().default(null),
});
const revision = z.number().int().positive();
/**
 * What agents report and suggest waits in triage (ADR 0027, ADR 0063): open until it is
 * accepted, dismissed, or parked as an idea for later (B64). Only accepted counts as planned.
 */
export const suggestions = ["open", "accepted", "dismissed", "parked"] as const;
/** Where a merged report or idea went, or the requirement it became (B64). */
const into = z.strictObject({ type: z.enum(["item", "requirement"]), id });
/** What an agent may say of what it waits for, and for how long (B182). */
export const waitLimits = {
  /** Characters of what it waits for, and of the note that says it is over. */
  text: 300,
  note: 1000,
  /** Minutes an agent keeps its claim for while it waits, each time it says so. */
  hold: 240,
  /** Minutes until whoever wakes it looks at the latest. */
  look: 10_080,
} as const;
const waitsFor = visible(waitLimits.text);
/** The time by which one wait is told from the next, as `release`, `queue` and `inspect` give it (B186). */
export const waitBegan = z
  .string()
  .regex(sincePattern, "since takes the time a wait began, exactly as Hub gives it.");
/** Whoever has to wake an agent, by the name it goes by, or the owner (B182). */
const waker = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("Agent"), name: agentNamed }),
  z.strictObject({ kind: z.literal("Owner") }),
]);
/**
 * What work waits for (B182, ADR 0089). `claim`: whoever has it keeps it until then, without a sign
 * of life in between. `wake`: it was let go of, and someone has to wake an agent once that is over.
 * `by` is who. Left out, it is the coordinator the owner chose for the work, or else the owner, as it
 * stands when someone reads it. `look` is when they look at the latest, `from` who let go of it, and
 * `over` who said that the wait is over, and how it came out if they said that.
 */
const waiting = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("claim"),
    for: waitsFor,
    at: z.iso.datetime(),
    until: z.iso.datetime(),
  }),
  z.strictObject({
    kind: z.literal("wake"),
    for: waitsFor,
    at: z.iso.datetime(),
    from: z.strictObject({ name: agentNamed, session: z.string().min(1).max(64).optional() }),
    by: waker.optional(),
    look: z.iso.datetime().optional(),
    over: z
      .strictObject({
        at: z.iso.datetime(),
        by: waker,
        note: visible(waitLimits.note).optional(),
        outcome: z.enum(waitOutcomes).optional(),
        /** A program said it with the command, which the agent whose access it has may not know (B186). */
        command: z.literal(true).optional(),
      })
      .optional(),
  }),
]);
/** What a report says it waits for while it keeps the work (B182). */
export const keepsWaiting = z.strictObject({
  for: waitsFor,
  minutes: z.int().min(1).max(waitLimits.hold),
});
/** What a release says it waits for, who wakes an agent, and when they look at the latest (B182). */
export const wantsWaking = z.strictObject({
  for: waitsFor,
  wake: agentNamed.optional(),
  minutes: z.int().min(1).max(waitLimits.look).optional(),
});
/** What can become of a report or an idea in triage, and `back`, which undoes that (B64). */
export const triageOutcomes = ["accept", "merge", "park", "drop", "back"] as const;
export type TriageOutcome = (typeof triageOutcomes)[number];
/**
 * What an agent or the owner decided on a report or an idea in triage, or put `back` (B64).
 * `under` is the work it was placed under. With `advice` it only says what an agent would do,
 * and the item is as it was. With `left` that agent leaves it to the owner, and may have no
 * outcome to advise.
 */
const triaged = z.strictObject({
  outcome: z.enum(triageOutcomes).optional(),
  into: into.optional(),
  under: id.optional(),
  advice: z.literal(true).optional(),
  left: z.literal(true).optional(),
});
/** The most pictures the owner adds to a bug they report (B64). */
export const reportImages = 4;
/** The owner's pictures of a bug, in the order they added them (B64). */
const reported = image.array().min(1).max(reportImages);
/** Whether something came in as a report or as an idea (B64). */
const origin = z.enum(["report", "idea"]);
const item = workFields.extend({
  resources: resources.optional(),
  computerOnly: z.literal(true).optional(),
  id,
  revision,
  lease: z.strictObject({ client: z.string().min(1).max(128), until: z.iso.datetime() }).nullable(),
  creator: actor.optional(),
  suggestion: z.enum(suggestions).optional(),
  /** Merged into this, and so dismissed as well, or made this requirement (B64). */
  into: into.optional(),
  /** Whether it came in as a report or as an idea. Items from before B64 have none. */
  origin: origin.optional(),
  hold: hold.optional(),
  /** What it waits for, while someone keeps it or until someone goes on with it (B182). */
  wait: waiting.optional(),
  /** Its reservation was released by hand. The next claim or start takes it again (B72). */
  unreserved: z.literal(true).optional(),
  /**
   * What its last review delivered: a commit or digest. Only a review sets it,
   * and a review that names none clears it (B74).
   */
  candidate: candidate.optional(),
  /** The check open while it is in Review: the owner's Verify or agents' Reviews (B60). */
  check: check.optional(),
  /** The Decide whose question holds it, while its hold is that question's (B60). */
  heldFor: id.optional(),
  /** The Verify that failed and filed it as a bug (B60). */
  found: id.optional(),
  /** The owner checks it themselves: no agent may close it. Only the owner sets it (B60). */
  ownerCheck: z.literal(true).optional(),
  /** What it is to deliver in a work session, and how long that may take (PH-3). */
  assignment: assignment.optional(),
  /** The requirements it serves. Kept beside the hold, so an edit can't drop them (B62). */
  cites: cited.optional(),
  /** Its ID in the owner's own documents. No action takes it yet, so nothing writes it (B69). */
  ref: ownId.optional(),
});
/** The order of the backlog set by hand, newest event wins. Reordering changes no priority. */
/** How many items the owner's order of the backlog holds. The rest follow by priority. */
export const orderMost = 50;
const order = id
  .array()
  .max(orderMost)
  .refine((ids) => new Set(ids).size === ids.length);
const docFields = z.strictObject({ kind: z.enum(topics), title, body: text, source: revision });
const document = docFields.extend({ id, revision });
const attachment = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[^\\/:\p{Cc}\p{Cf}]+$/u),
  content: z
    .string()
    .min(1)
    .max(32768)
    .refine((s) => !s.includes("\0") && new TextEncoder().encode(s).length <= 32768),
});
/** New work a Pass adds beside what it accepts. `cites` links it to requirements (B62). */
const followUps = z
  .strictObject({ id, title, cites: cited.optional() })
  .array()
  .max(requestLimits.followUps);
/** Bugs earlier checks filed that a Pass closes. */
const closes = id.array().max(requestLimits.closes);
/** The bug a Fail files. */
const bug = z.strictObject({ id, title, note: prose(textLimits.note).optional() });
const unique = (ids: readonly unknown[]) => new Set(ids).size === ids.length;
const action = z.discriminatedUnion("type", [
  /**
   * `ownerCheck` files it with the owner's mark, in one write. Only the owner
   * sends it (B60). `cites` links it to requirements from the start (B62).
   * With `suggest` it waits in triage. An idea the owner adds for later is parked from the
   * start with `"park"`, and a bug they need first is planned with `first`, on top of the backlog.
   * Neither is for an agent, which sends `origin` only with `suggest` (B64).
   * `images` are the owner's pictures of a bug, as Hub wrote them. Like those of
   * a review they are part of the command, and nobody sends them (B64).
   */
  z.strictObject({
    type: z.literal("create"),
    fields: workFields,
    creator: actor.optional(),
    suggest: z
      .union([z.literal(true), z.literal("park")])
      .optional()
      .describe(
        'true puts it in triage. Only the owner parks something from the start with "park".',
      ),
    first: z
      .literal(true)
      .optional()
      .describe("Only the owner puts a bug first in the backlog from the start."),
    ownerCheck: z.literal(true).optional(),
    cites: cited.optional(),
    origin: origin
      .optional()
      .describe("Whether what waits in triage is a report or an idea. Goes with suggest."),
    images: reported
      .optional()
      .describe(
        "Not through work: only the owner adds pictures to a bug, in Hub's window. Hub refuses them here.",
      ),
  }),
  z.strictObject({ type: z.literal("accept"), id }),
  z.strictObject({ type: z.literal("dismiss"), id }),
  z.strictObject({ type: z.literal("order"), ids: order }),
  /** One small change by a coordinator, kept as an `order` or an `edit` (B115). */
  groomAction,
  z.strictObject({ type: z.literal("edit"), id, fields: workFields }),
  /** `resources` declares what this claim will write, replacing the item's list (B72). */
  /** `note` is a kickoff note: who is working, on which branch and where (B73). */
  z.strictObject({
    type: z.literal("claim"),
    id,
    worker: actor,
    resources: resources.optional(),
    note: text.optional(),
  }),
  /** With `wait` the claim stays until what it waits for is due, without a report in between (B182). */
  z.strictObject({
    ...{ type: z.literal("progress"), id, note: text },
    // `ends` is when the access of the agent does. Hub says that, and never the agent (B182).
    wait: keepsWaiting.extend({ ends: z.iso.datetime().optional() }).optional(),
  }),
  /**
   * `release` ends the claim in the same write (B73). `candidate` is the commit
   * or digest this review delivers, which its retests are tied to (B74).
   */
  /**
   * On the owner's work, an agent's review opens the owner's Verify, or the
   * named agent reviewer's Review first. `verify` fills the Verify beside the
   * note, and `concerns` send it to the owner, whoever reviews (B60).
   */
  z.strictObject({
    type: z.literal("review"),
    id,
    note: text,
    release: z.boolean().optional(),
    candidate: candidate.optional(),
    verify: verifyFields.optional(),
    concerns: concernList.optional(),
    images,
  }),
  z.strictObject({ type: z.literal("handoff"), id, worker: actor, note: text }),
  /**
   * `note` is a checkpoint recorded with the release. The stage does not move (B73). With `wait`
   * someone has to wake an agent for it, "owner" or the agent of that name (B182).
   */
  z.strictObject({
    type: z.literal("release"),
    id,
    note: text.optional(),
    wait: wantsWaking.optional(),
  }),
  /**
   * That what released work waits for is over, so that someone can continue it (B182). `since` is
   * when the one wait began that this is about, and any other is left alone (B186).
   */
  z.strictObject({
    type: z.literal("endWait"),
    id,
    note: visible(waitLimits.note).optional(),
    outcome: z.enum(waitOutcomes).optional(),
    since: waitBegan.optional(),
    command: z.literal(true).optional().describe("Not for agents."),
  }),
  /**
   * Move one retest of an item that has not started to another candidate. `was`
   * is the candidate the caller read, `null` for an ordinary prerequisite, and
   * the write is refused if it is no longer current. A `null` candidate makes
   * the prerequisite ordinary again. No other field changes (B75).
   */
  z.strictObject({
    type: z.literal("retest"),
    id,
    dependency: id,
    was: candidate.nullable(),
    candidate: candidate.nullable(),
    note: text.optional(),
  }),
  /** Set what an item writes, or `null` for unknown. No other field changes (B75). */
  z.strictObject({
    type: z.literal("writes"),
    id,
    resources: resources.nullable(),
    note: text.optional(),
  }),
  /**
   * Give an item to a worker for a work session, with a time limit (PH-3). `to`
   * becomes its assignee. `was` is the time allowed the caller read, `null` for
   * none, and the write is refused if that has changed. `terms: null` takes away
   * an assignment that has not started. Stage, claim and reservation stay.
   */
  z.strictObject({
    type: z.literal("assign"),
    id,
    to: actor.nullable(),
    was: allowance.shape.from,
    terms: assignmentTerms.nullable(),
    note: text.optional(),
  }),
  /**
   * Send work in Review back to Doing for corrections, with the reason (B73).
   * With `request` it is the verdict on that check: a failed Verify, which can
   * file `bug` under the work, or a Review's changes (B60).
   */
  z
    .strictObject({
      type: z.literal("return"),
      id,
      note: text,
      request: id.optional(),
      bug: bug.optional(),
    })
    .refine((a) => !a.request || a.note.length <= textLimits.note)
    .refine((a) => !a.bug || !!a.request),
  /**
   * Accept work in Review as Done, keeping every field. Not `accept`, which
   * takes an agent's idea into the plan (B73). With `request` it passes that
   * Verify, adding `followUps` and closing the bugs in `closes`, or closes on a
   * Review (B60), which the owner does on one that waits for a coordinator (B63). With `doneBy` an agent says that a helper of its own did what
   * its session sent, which Hub can't see (B63).
   */
  z
    .strictObject({
      type: z.literal("close"),
      id,
      note: text.optional(),
      request: id.optional(),
      followUps: followUps.optional(),
      closes: closes.optional(),
      doneBy: helperNamed
        .optional()
        .describe(
          "Where the level is delegated: the name of the helper of yours that did what your own session sent. Hub records it as your word.",
        ),
    })
    .refine((a) => !a.request || (a.note?.length ?? 0) <= textLimits.note)
    .refine((a) => !!a.request || (!a.followUps?.length && !a.closes?.length)),
  /**
   * The owner checks whole requirements in one write (B62). `requests` are the
   * open Verifies on their work that it settles, none when all the work is Done.
   * Each requirement is met or not. When one isn't, the pieces in `back` go back
   * with the note, the others are accepted, and `bug` is filed under the first
   * sent back, or as an issue of its own when none is.
   */
  z
    .strictObject({
      type: z.literal("verify"),
      requests: id.array().max(requirementLimits.pieces).refine(unique),
      requirements: requirementAnswer
        .array()
        .min(1)
        .max(requirementLimits.together)
        .refine((all) => unique(all.map((r) => r.id))),
      note: prose(textLimits.note).optional(),
      followUps: followUps.optional(),
      closes: closes.optional(),
      back: id.array().max(requirementLimits.pieces).refine(unique).optional(),
      bug: bug.optional(),
    })
    .refine((a) => a.back?.every((r) => a.requests.includes(r)) ?? true)
    .refine((a) => (a.requirements.every((r) => r.met) ? !a.back?.length && !a.bug : !!a.note))
    .describe("Only the owner reviews a requirement."),
  /**
   * What should become of a report or an idea in triage (B64). `into` is the item it is merged
   * into, and `under` the one it is accepted under. Core says what goes with what, and who may:
   * an agent sends the same at every level, and Hub keeps it as advice where it can't decide.
   * With `leave` it leaves the entry to the owner, with what it would do or that it can't tell.
   * `doneBy` names the helper of its own that reported it, as in `close`. With accept the owner
   * may say whether it is an epic or an issue, which is under nothing then that `under` doesn't
   * name, which lane an epic goes to, and its priority (B132, B153). None of these is for an agent.
   */
  z.strictObject({
    type: z.literal("triage"),
    id,
    outcome: z.enum(triageOutcomes).optional(),
    into: id.optional(),
    under: id.optional(),
    note: visible(textLimits.note).optional(),
    leave: z.literal(true).optional(),
    doneBy: helperNamed.optional(),
    kind: z
      .enum(["Epic", "Issue"])
      .optional()
      .describe("Not for agents: only the owner makes an epic of an idea, in Hub's window."),
    lane: z
      .enum(lanes)
      .optional()
      .describe("Not for agents: only the owner chooses the lane, in Hub's window."),
    priority: workFields.shape.priority.describe(
      "Not for agents: only the owner gives a priority with this, in Hub's window.",
    ),
  }),
  z.strictObject({ type: z.literal("comment"), id, note: text }),
  z.strictObject({ type: z.literal("hold"), id, reason: hold }),
  z.strictObject({ type: z.literal("unhold"), id, note: text.optional() }),
  /** Release what an item reserves without closing it, once its work is reconciled (B72). */
  z.strictObject({ type: z.literal("unreserve"), id, note: text.optional() }),
  /**
   * An agent asks: a Decide for the owner, which `blocks` the work while the
   * caller holds it by a live claim, or a full-access agent adds a Review for
   * the agent named in `for`. Nobody asks for a Verify or an Approve (B60). Only
   * a Decide names images (B61).
   */
  z
    .strictObject({
      type: z.literal("ask"),
      id,
      kind: z.enum(["decide", "review"]),
      blocks: z.boolean().optional(),
      decide: decide.optional(),
      for: agentNamed.optional(),
      note: prose(textLimits.note).optional(),
      images,
    })
    .refine((a) =>
      a.kind === "decide" ? !!a.decide && !a.for : !!a.for && !a.decide && !a.blocks && !a.images,
    ),
  /**
   * The owner answers or dismisses a Decide; the owner or the named reviewer, or
   * another in its place while that isn't there (B89), approves a Review, which
   * passes the work on to the owner's Verify (B60).
   * An answer writes the Decision document `decision` names. `against` is a reviewer's advice
   * against approving what it passes on, which core writes into the note (PH-80).
   */
  z.strictObject({
    type: z.literal("answer"),
    id,
    request: id,
    outcome: z.enum(["answered", "dismissed", "approved"]),
    choice: z
      .int()
      .min(0)
      .max(requestLimits.options - 1)
      .optional(),
    note: prose(textLimits.note).optional(),
    against: line(textLimits.against)
      .refine((text) => !drawsNothing(text))
      .optional()
      .describe(
        "With approved, when you advise the owner against approving this: the main reason, in one sentence. They see it first.",
      ),
    decision: z.strictObject({ id, title: title.optional() }).optional(),
  }),
  /**
   * The owner keeps an image one of this item's requests names (B61), or one
   * they added when they reported it (B64). Only the catalog's own `keep` takes
   * it, with the image's bytes: `work` refuses it.
   */
  z
    .strictObject({ type: z.literal("keep"), id, kept })
    .describe("Not through work: only the owner keeps an image, in Hub's window."),
  /** The owner marks an item to check it themselves, or clears the mark (B60). */
  z.strictObject({ type: z.literal("ownerCheck"), id, on: z.boolean() }),
  requirementAction,
  proposeAction,
  settleAction,
  citeAction,
  /** Whether work in this project must declare its resources before it starts (B72). */
  z.strictObject({ type: z.literal("scope"), required: z.boolean() }),
  levelAction.describe("Only the owner sets the review level, and who coordinates."),
  /** The owner starts, pauses, resumes, extends or finishes a work session (PH-2). */
  z.strictObject({ type: z.literal("session"), action: sessionAction }),
  z.strictObject({ type: z.literal("attach"), id, attachment }),
  z.strictObject({ type: z.literal("document"), id: id.optional(), fields: docFields }),
  z.strictObject({ type: z.literal("snooze"), date: z.iso.date() }),
  /**
   * The owner takes back an answer of theirs, whole (B166). `event` is the revision of any entry of
   * it, and Hub finds the others.
   */
  z.strictObject({ type: z.literal("undo"), event: revision }).describe("Only for the owner."),
]);
export const workCommand = z.strictObject({
  requestId: id,
  projectId: z.string().min(1),
  expectedRevision: revision,
  action,
  part: id.optional().describe("Not for agents."),
});
const itemEvent = {
  item,
  note: text.optional(),
  attachment: attachment.optional(),
  /** Opens a request on this item (B60). */
  raise: raise.optional(),
  /** Settles requests on this item (B60). */
  resolve: resolution.array().min(1).max(requestLimits.resolves).optional(),
  /** What the review reported, which sends it to the owner (B60). */
  concerns: concernList.optional(),
  /** Closed by the entry's agent, not checked by the owner (B60). */
  unchecked: z.literal(true).optional(),
  /**
   * On a close the helper that did the work (B63), and on a `triage` entry the one that
   * reported it (B64), both on the word of the entry's agent.
   */
  doneBy: helperNamed.optional(),
  /** For `triage`: what was decided or advised (B64). */
  triage: triaged.optional(),
  /** The owner's pictures of a bug, on its `create` entry and never on the item (B64). */
  images: reported.optional(),
  /** An image the owner kept from a request (B61). */
  kept: kept.optional(),
  /** For `retest`: the prerequisite, and its candidate before and after (B75). */
  retest: z
    .strictObject({ dependency: id, from: candidate.nullable(), to: candidate.nullable() })
    .optional(),
  /** For `assign`: the minutes allowed before and after (PH-3). */
  assigned: allowance.optional(),
  /**
   * Links an agent had made or brought back into play that the owner added
   * again, which makes them the owner's (B62).
   */
  confirms: cited.optional(),
};
type ItemEvent = z.infer<z.ZodObject<typeof itemEvent>>;
/** Whether an entry on an item has only what its type can have. */
const sound = (e: Omit<ItemEvent, "note"> & { type: string }) =>
  (e.type === "keep") === (e.kept !== undefined) &&
  (!e.doneBy ||
    (e.type === "close" && !!e.unchecked) ||
    (e.type === "triage" && !e.triage?.advice)) &&
  (e.type === "triage") === (e.triage !== undefined) &&
  (!e.triage?.left || !!e.triage.advice) &&
  (!e.triage || !!e.triage.left || e.triage.outcome !== undefined) &&
  (!e.images || e.type === "create") &&
  (!e.confirms || e.type === "cite") &&
  (e.confirms?.every((id) => e.item.cites?.includes(id)) ?? true);
export const workEvent = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("document"), document }),
  z.strictObject({ type: z.literal("snooze"), date: z.iso.date() }),
  /**
   * The owner took back the answer whose last entry is `answer`: those of its entries, by revision,
   * that count as never written (B166). What it made stays, and is put away beside this.
   */
  z.strictObject({
    type: z.literal("undo"),
    answer: revision,
    takes: revision.array().refine(unique),
  }),
  z.strictObject({ type: z.literal("order"), ids: order }),
  z.strictObject({ type: z.literal("scope"), required: z.boolean() }),
  sessionEvent,
  requirementEvent,
  levelAction,
  z
    .strictObject({
      ...itemEvent,
      type: z.enum([
        "accept",
        "dismiss",
        "create",
        "edit",
        "review",
        "handoff",
        "release",
        "return",
        "close",
        "comment",
        "hold",
        "unhold",
        "endWait",
        "unreserve",
        "attach",
        "ask",
        "answer",
        "ownerCheck",
        "keep",
        "retest",
        "writes",
        "assign",
        "cite",
        "triage",
      ]),
    })
    .refine(sound),
  /** Three quarters of a long history, so the saved state has only the start of a long note (B160). */
  z
    .strictObject({
      ...itemEvent,
      type: z.enum(["claim", "progress"]),
      note: z.union([text, cutNote]).optional(),
    })
    .refine(sound),
]);
export type WorkCommand = z.infer<typeof workCommand>;
export type WorkInput = z.input<typeof action>;
export type WorkEvent = z.infer<typeof workEvent>;
export type Item = z.infer<typeof item>;
/** What work waits for, as it is stored (B182). */
export type Wait = NonNullable<Item["wait"]>;
export type ClaimWait = Extract<Wait, { kind: "claim" }>;
export type WakeWait = Extract<Wait, { kind: "wake" }>;
export type DocumentEntry = z.infer<typeof document>;
export type Participant = z.infer<typeof actor>;
