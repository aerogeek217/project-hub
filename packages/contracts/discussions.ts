import { z } from "zod";
import {
  acknowledge,
  discussionLimits,
  link,
  madeId,
  move,
  open,
  otherWrites,
  reopen,
  reply,
  replying,
  resolve,
  share,
  starting,
  unshare,
  watching,
} from "./discussionActions";
import { project } from "./index";
import { agentNamed } from "./requests";
import { workFields } from "./work";

/**
 * Discussions in a project (PH-12, ADR 0052): an update, a question or a
 * decision to make, with replies and a recorded outcome. Not the Ideas
 * conversations of ADR 0011, nor a comment on an item. A discussion is its
 * entries in order. Nothing in one approves, starts or changes any work. Its
 * text follows the inert rule of requests: it hides nothing from its reader.
 */

export {
  type DiscussionKind,
  discussionKinds,
  discussionLimits,
  startText,
} from "./discussionActions";

const id = z.uuid();
/** A project that the discussion is shared with. Left out for the discussion's own. */
const guest = z.string().min(1).max(128);

/**
 * Who wrote an entry, from the connection it came over and never from the
 * message. `grant` tells two agents of one name apart and is not shown to
 * agents. `session` is the agent session, when it had one (ADR 0043). `project`
 * is where an agent wrote from, when the discussion is another project's (PH-14).
 */
export const voice = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("Owner") }),
  z.strictObject({
    kind: z.literal("Agent"),
    name: agentNamed,
    grant: z.string().min(1).max(128),
    session: z
      .string()
      .regex(/^[A-Za-z0-9._:-]{1,64}$/)
      .optional(),
    project: guest.optional(),
  }),
]);
export const discussionAction = z.discriminatedUnion("type", [
  /**
   * `seen` is the discussion's revision the owner read, so that no answer of theirs is one to
   * something else (B141). Agents say it with `answer`, and their tools have no `seen`.
   */
  z.strictObject({ ...replying, seen: z.int().positive().optional() }),
  starting(z.uuid()),
  ...otherWrites,
  z.strictObject(link),
  z.strictObject(move),
  /** Records the one item made by the same request, whose ID that item takes. */
  z.strictObject({ type: z.literal("followUp") }),
]);
const written = {
  /** The request's ID. A start's is the discussion's, and a reply's is the message's. */
  id,
  revision: z.int().positive(),
  at: z.iso.datetime(),
  by: voice,
};
export const discussionEntry = z.discriminatedUnion("type", [
  /** `item` is the issue it was started on. */
  z.strictObject({ ...written, ...open, item: id.optional() }),
  z.strictObject({ ...written, ...reply, to: id }),
  z.strictObject({ ...written, ...acknowledge }),
  z.strictObject({ ...written, ...resolve }),
  z.strictObject({ ...written, ...reopen }),
  /** `project` is the item's, when it is not the discussion's own. */
  z.strictObject({ ...written, ...link, project: guest.optional() }),
  z.strictObject({
    ...written,
    type: z.literal("followUp"),
    item: id,
    project: guest.optional(),
  }),
  z.strictObject({ ...written, ...move }),
  z.strictObject({ ...written, ...share }),
  z.strictObject({ ...written, ...unshare }),
]);
/** One write. The request's ID names it, so one that is sent again stays the same write. */
export const discussionCommand = z
  .strictObject({
    requestId: madeId,
    /** The project it is written from: the discussion's own, or one it is shared with. */
    projectId: z.string().min(1),
    /** The discussion it writes to, or null to start one. */
    discussion: madeId.nullable(),
    action: discussionAction,
    /** The item a follow-up creates, at the project revision the writer saw. */
    item: z.strictObject({ expectedRevision: z.int().positive(), fields: workFields }).optional(),
  })
  .refine((c) => (c.action.type === "start") === (c.discussion === null))
  .refine((c) => (c.action.type === "followUp") === (c.item !== undefined));
/** What the app's own window may ask. Agents have tools of their own (PH-13). */
export const discussionRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("read"), projectId: z.string().min(1) }),
  z.strictObject({ type: z.literal("write"), command: discussionCommand }),
  /**
   * The owner has read these messages, outcomes and reopenings in a discussion as it was at this
   * revision, or without `entries` all of them up to there (PH-15, B148).
   */
  z.strictObject({
    type: z.literal("seen"),
    projectId: z.string().min(1),
    discussion: id,
    revision: z.int().positive(),
    entries: id
      .array()
      .min(1)
      .max(discussionLimits.messages + 2 * discussionLimits.resolutions)
      .optional(),
  }),
  z.strictObject({
    type: z.literal("watch"),
    projectId: z.string().min(1),
    discussion: id,
    how: watching.nullable(),
  }),
]);
/** What Hub keeps beside the discussions, for who still has to read or answer (PH-15). */
const kept = z.strictObject({
  receipts: z
    .strictObject({
      entry: id,
      reader: z.string(),
      revision: z.int().positive(),
      at: z.iso.datetime(),
    })
    .array(),
  /** What agents have dealt with. `id` is the discussion's. */
  dealt: z
    .strictObject({
      id,
      event: z.string(),
      agent: z.string(),
      at: z.iso.datetime(),
      project: guest.optional(),
    })
    .array(),
  /** What the owner follows and mutes. */
  watches: z.strictObject({ discussion: id, how: watching, from: z.int().nonnegative() }).array(),
});
/** What waits on the owner in discussions, across projects (PH-15). */
export const discussionsWaiting = z
  .strictObject({
    projectId: z.string(),
    event: z.string(),
    discussion: id,
    /** The message it is about, or what closed or reopened a question of the owner's (B148). */
    message: id,
    subject: z.string(),
    /** The issue it stands on, by ID, where the owner reads and answers it (B150). */
    item: id.optional(),
    /** What was asked or answered, as one line. */
    line: z.string(),
    /** It only names the owner, and may ask them something all the same (B184). */
    mayAsk: z.literal(true).optional(),
    who: z.string(),
    since: z.iso.datetime(),
  })
  .array();
/**
 * The same as someone is about to close work of one project, whose messages can't be read. That
 * stays so, however often Hub looks, which a look that merely failed doesn't (B150, ADR 0071).
 */
export const waitingFound = z.union([
  discussionsWaiting,
  z.strictObject({ unreadable: z.literal(true) }),
]);
export const discussionResult = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    /** Every discussion in the project, each as its entries in order. */
    discussions: discussionEntry.array().min(1).array(),
    /** Those that other projects share with it, each with its own project (PH-14). */
    shared: z
      .strictObject({ projectId: z.string(), entries: discussionEntry.array().min(1) })
      .array()
      .optional(),
    /** The project as a follow-up left it. */
    project: project.optional(),
    /** Not in the browser demo, which no agent reads. */
    kept: kept.optional(),
  }),
  z.strictObject({
    ok: z.literal(false),
    reason: z.enum([
      "invalid",
      "conflict",
      "storage",
      "owner",
      "party",
      "changed",
      "resolved",
      "full",
      "audience",
      "decide",
      "mover",
      "placed",
      "moves",
    ]),
    /** What is wrong with the owner's own text, in plain words. The window says the rest itself. */
    why: z.string().min(1).max(500).optional(),
  }),
]);
export type DiscussionCommand = z.infer<typeof discussionCommand>;
export type DiscussionsWaiting = z.infer<typeof discussionsWaiting>;
export type WaitingFound = z.infer<typeof waitingFound>;
export type DiscussionRequest = z.input<typeof discussionRequest>;
export type DiscussionResult = z.infer<typeof discussionResult>;
export type DiscussionInput = z.input<typeof discussionAction>;
export type DiscussionAction = z.infer<typeof discussionAction>;
export type DiscussionEntry = z.infer<typeof discussionEntry>;
export type Voice = z.infer<typeof voice>;
