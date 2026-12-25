import { z } from "zod";
import { agentNamed, drawsNothing, hiddenText, line, visible } from "./requests";

/**
 * What can be written in a discussion (PH-12, ADR 0052). Apart from what is
 * stored, so the agents' tools can use it without the project's contract (PH-13).
 */

/** An ID made here, kept in lower case, as links and events have it, however it was sent. */
export const madeId = z.uuid().toLowerCase();
const id = madeId;
const subjectLimit = 160;
/** One line that shows something. */
const subject = line(subjectLimit).refine(
  (text) => !drawsNothing(text) && !/[\p{Zl}\p{Zp}]/u.test(text),
  hiddenText,
);

export const discussionLimits = {
  subject: subjectLimit,
  body: 8000,
  outcome: 4000,
  /** Messages in one discussion, the opening one included. */
  messages: 500,
  /** Items linked to one discussion. */
  items: 50,
  /** Times one discussion is resolved. */
  resolutions: 50,
  /** Times one discussion is shared, those that ended included. */
  shares: 50,
  /** Times agents move one discussion. The owner can always put it back (B150). */
  moves: 20,
} as const;
export const discussionKinds = ["update", "question", "decision"] as const;
export type DiscussionKind = (typeof discussionKinds)[number];
/** Who a discussion is put to. It shows who should answer and bars no reply. */
const addressee = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("Owner") }),
  z.strictObject({ kind: z.literal("Human"), name: agentNamed }),
  z.strictObject({ kind: z.literal("Agent"), name: agentNamed }),
]);
/**
 * Who can read it: everyone with access to the project. The writer states it,
 * so a form has to show it before posting. It is shared later, if at all (PH-14).
 */
const audience = z.literal("project");
/** Who the writer thinks can read it. `shared` once others can too, or it is refused. */
const known = z.enum(["project", "shared"]).optional();

export const open = {
  type: z.literal("start"),
  kind: z.enum(discussionKinds),
  /** Left out on an issue, where the first line of the message will do (B150). */
  subject: subject.optional(),
  body: visible(discussionLimits.body),
  to: addressee.nullable(),
  audience,
};
/** Why a topic was refused that says too little of itself. */
export const startText =
  "A topic that isn't on an issue needs kind, subject, body, to and audience. On an issue, item and body will do.";
/**
 * How one is started. With `item` it is about that one issue and stands there, so it needs nothing
 * else but what it says (B150, ADR 0079). An agent can name the issue by its key.
 */
export const starting = <T extends z.ZodType<string>>(item: T) =>
  z
    .strictObject({
      type: open.type,
      item: item.optional(),
      kind: open.kind.optional(),
      subject: open.subject,
      body: open.body,
      to: open.to.optional(),
      audience: open.audience.optional(),
    })
    .refine((a) => a.item || (a.kind && a.subject && a.to !== undefined && a.audience), startText);
export const reply = {
  type: z.literal("reply"),
  body: visible(discussionLimits.body),
  /** The reply answers the question. It is still for someone to resolve. */
  answer: z.literal(true).optional(),
};
/** "I have seen this message." It answers and settles nothing. */
export const acknowledge = { type: z.literal("acknowledge"), message: id };
export const resolve = {
  type: z.literal("resolve"),
  /** The answer or the decision, in full. */
  text: visible(discussionLimits.outcome),
  rationale: visible(discussionLimits.outcome),
  /** The reply it adopts. */
  answer: id.optional(),
  /** The standing resolution it replaces, which stays on record. */
  replaces: id.optional(),
};
export const reopen = {
  type: z.literal("reopen"),
  resolution: id,
  reason: visible(discussionLimits.outcome),
};
/** An item keeps its ID as it is. */
export const link = { type: z.literal("link"), item: z.uuid() };
/** Puts the whole topic on an issue, or with null among those about the whole project (B150). */
export const move = { type: z.literal("move"), item: z.uuid().nullable() };
/** Lets another project read and answer this one discussion (PH-14, ADR 0060). */
export const share = {
  type: z.literal("share"),
  /** The project, and one agent there by name, or null for everyone with access to it. */
  guest: z.strictObject({ project: z.string().min(1).max(128), name: agentNamed.nullable() }),
  /** The first message they can read, or null for only what is written from now on. */
  from: id.nullable(),
};
export const unshare = { type: z.literal("unshare"), share: id };
/** What a reader is told of one discussion: everything, only what names them, or null for the usual. */
export const watching = z.enum(["follow", "mute"]);

/** `to` is the message being answered, or null for the opening one. */
export const replying = { ...reply, to: id.nullable(), audience: known };
/** What the owner and agents can both do, apart from naming work (PH-13) and replying. */
export const otherWrites = [
  z.strictObject(acknowledge),
  /** `seen` is the discussion's revision the writer read, so no resolution misses a reply. */
  z.strictObject({ ...resolve, seen: z.int().positive() }),
  z.strictObject({ ...reopen, audience: known }),
  /** Here `seen` keeps a message the writer has not read from being shared with the rest. */
  z.strictObject({ ...share, seen: z.int().positive() }),
  z.strictObject(unshare),
] as const;
