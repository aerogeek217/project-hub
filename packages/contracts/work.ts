import { z } from "zod";

const id = z.uuid();
const title = z.string().trim().min(1).max(160);
const text = z.string().trim().min(1).max(16000);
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
export const workFields = z.strictObject({
  kind: z.enum(kinds),
  kindId: id.optional(),
  stageId: id.optional(),
  priority: z.union([z.enum(["Low", "Normal", "High"]), id]).optional(),
  title,
  description: z.string().max(8000).default(""),
  parent: id.nullable().default(null),
  milestone: id.nullable().default(null),
  dependencies: id.array().max(64).default([]),
  retests: retest.array().max(64).default([]),
  lane: z.union([z.enum(lanes), id]).default("Now"),
  stage: z.enum(stages).default("To do"),
  start: z.iso.date().nullable().default(null),
  due: z.iso.date().nullable().default(null),
  assignee: actor.nullable().default(null),
  worker: actor.nullable().default(null),
  reviewer: actor.nullable().default(null),
});
const revision = z.number().int().positive();
/** Agent ideas wait for the owner (ADR 0027): open until accepted or dismissed. */
export const suggestions = ["open", "accepted", "dismissed"] as const;
const item = workFields.extend({
  id,
  revision,
  lease: z.strictObject({ client: z.string().min(1).max(128), until: z.iso.datetime() }).nullable(),
  creator: actor.optional(),
  suggestion: z.enum(suggestions).optional(),
  hold: hold.optional(),
});
/** Explicit Next up order, newest event wins. Reordering changes no priority. */
const order = id
  .array()
  .max(50)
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
const action = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("create"),
    fields: workFields,
    creator: actor.optional(),
    suggest: z.literal(true).optional(),
  }),
  z.strictObject({ type: z.literal("accept"), id }),
  z.strictObject({ type: z.literal("dismiss"), id }),
  z.strictObject({ type: z.literal("order"), ids: order }),
  z.strictObject({ type: z.literal("edit"), id, fields: workFields }),
  z.strictObject({ type: z.literal("claim"), id, worker: actor }),
  z.strictObject({ type: z.literal("progress"), id, note: text }),
  z.strictObject({ type: z.literal("review"), id, note: text }),
  z.strictObject({ type: z.literal("handoff"), id, worker: actor, note: text }),
  z.strictObject({ type: z.literal("release"), id }),
  z.strictObject({ type: z.literal("comment"), id, note: text }),
  z.strictObject({ type: z.literal("hold"), id, reason: hold }),
  z.strictObject({ type: z.literal("unhold"), id, note: text.optional() }),
  z.strictObject({ type: z.literal("attach"), id, attachment }),
  z.strictObject({ type: z.literal("document"), id: id.optional(), fields: docFields }),
  z.strictObject({ type: z.literal("snooze"), date: z.iso.date() }),
]);
export const workCommand = z.strictObject({
  requestId: id,
  projectId: z.string().min(1),
  expectedRevision: revision,
  action,
});
export const workEvent = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("document"), document }),
  z.strictObject({ type: z.literal("snooze"), date: z.iso.date() }),
  z.strictObject({ type: z.literal("order"), ids: order }),
  z.strictObject({
    type: z.enum([
      "accept",
      "dismiss",
      "create",
      "edit",
      "claim",
      "progress",
      "review",
      "handoff",
      "release",
      "comment",
      "hold",
      "unhold",
      "attach",
    ]),
    item,
    note: text.optional(),
    attachment: attachment.optional(),
  }),
]);
export type WorkCommand = z.infer<typeof workCommand>;
export type WorkInput = z.input<typeof action>;
export type WorkEvent = z.infer<typeof workEvent>;
export type Item = z.infer<typeof item>;
export type DocumentEntry = z.infer<typeof document>;
export type Participant = z.infer<typeof actor>;
