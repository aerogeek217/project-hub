import { z } from "zod";
import { agentNamed, line, prose } from "./requests";

/**
 * Discussions in a project (PH-12, ADR 0052): an update, a question or a
 * decision to make, with replies and a recorded outcome. Not the Ideas
 * conversations of ADR 0011, nor a comment on an item. A discussion is its
 * entries in order. Nothing in one approves, starts or changes any work. Its
 * text follows the inert rule of requests: it hides nothing from its reader.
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
 * Who wrote an entry, from the connection it came over and never from the
 * message. `grant` tells two agents of one name apart and is not shown to
 * agents. `session` is the agent session, when it had one (ADR 0043).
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
  }),
]);
/**
 * Who can read it: everyone with access to the project. The writer states it,
 * so a form has to show it before posting. PH-14 adds shared ones.
 */
const audience = z.literal("project");

const open = {
  type: z.literal("start"),
  kind: z.enum(discussionKinds),
  subject: line(discussionLimits.subject),
  body: prose(discussionLimits.body),
  to: addressee.nullable(),
  audience,
};
const reply = {
  type: z.literal("reply"),
  body: prose(discussionLimits.body),
  /** The reply answers the question. It is still for someone to resolve. */
  answer: z.literal(true).optional(),
};
/** "I have seen this message." It answers and settles nothing. */
const acknowledge = { type: z.literal("acknowledge"), message: id };
const resolve = {
  type: z.literal("resolve"),
  /** The answer or the decision, in full. */
  text: prose(discussionLimits.outcome),
  rationale: prose(discussionLimits.outcome),
  /** The reply it adopts. */
  answer: id.optional(),
  /** The standing resolution it replaces, which stays on record. */
  replaces: id.optional(),
};
const reopen = {
  type: z.literal("reopen"),
  resolution: id,
  reason: prose(discussionLimits.outcome),
};
const link = { type: z.literal("link"), item: id };

export const discussionAction = z.discriminatedUnion("type", [
  z.strictObject(open),
  /** `to` is the message being answered, or null for the opening one. */
  z.strictObject({ ...reply, to: id.nullable() }),
  z.strictObject(acknowledge),
  /** `seen` is the discussion's revision the writer read, so no resolution misses a reply. */
  z.strictObject({ ...resolve, seen: z.int().positive() }),
  z.strictObject(reopen),
  z.strictObject(link),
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
  z.strictObject({ ...written, ...open }),
  z.strictObject({ ...written, ...reply, to: id }),
  z.strictObject({ ...written, ...acknowledge }),
  z.strictObject({ ...written, ...resolve }),
  z.strictObject({ ...written, ...reopen }),
  z.strictObject({ ...written, ...link }),
  z.strictObject({ ...written, type: z.literal("followUp"), item: id }),
]);
export type DiscussionInput = z.input<typeof discussionAction>;
export type DiscussionAction = z.infer<typeof discussionAction>;
export type DiscussionEntry = z.infer<typeof discussionEntry>;
export type Voice = z.infer<typeof voice>;
