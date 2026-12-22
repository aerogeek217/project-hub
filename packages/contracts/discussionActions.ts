import { z } from "zod";
import { agentNamed, line, prose } from "./requests";

/**
 * What can be written in a discussion (PH-12, ADR 0052). Apart from what is
 * stored, so the agents' tools can use it without the project's contract (PH-13).
 */

const id = z.uuid();

export const discussionLimits = {
  subject: 160,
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
  subject: line(discussionLimits.subject),
  body: prose(discussionLimits.body),
  to: addressee.nullable(),
  audience,
};
export const reply = {
  type: z.literal("reply"),
  body: prose(discussionLimits.body),
  /** The reply answers the question. It is still for someone to resolve. */
  answer: z.literal(true).optional(),
};
/** "I have seen this message." It answers and settles nothing. */
export const acknowledge = { type: z.literal("acknowledge"), message: id };
export const resolve = {
  type: z.literal("resolve"),
  /** The answer or the decision, in full. */
  text: prose(discussionLimits.outcome),
  rationale: prose(discussionLimits.outcome),
  /** The reply it adopts. */
  answer: id.optional(),
  /** The standing resolution it replaces, which stays on record. */
  replaces: id.optional(),
};
export const reopen = {
  type: z.literal("reopen"),
  resolution: id,
  reason: prose(discussionLimits.outcome),
};
export const link = { type: z.literal("link"), item: id };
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

/** What the owner and agents can both do, apart from naming work (PH-13). */
export const discussionWrites = [
  z.strictObject(open),
  /** `to` is the message being answered, or null for the opening one. */
  z.strictObject({ ...reply, to: id.nullable(), audience: known }),
  z.strictObject(acknowledge),
  /** `seen` is the discussion's revision the writer read, so no resolution misses a reply. */
  z.strictObject({ ...resolve, seen: z.int().positive() }),
  z.strictObject({ ...reopen, audience: known }),
  z.strictObject(share),
  z.strictObject(unshare),
] as const;
