import { z } from "zod";
import { session } from "./clients";
import { agentName } from "./index";
import { lanes } from "./work";

const id = z.uuid();
const title = z.string().trim().min(1).max(160);
/** How long a message can be, and each part of what a project starts with. */
export const messageMost = 4000;
const text = z.string().trim().min(1).max(messageMost);
/** How long the source of a message can be, and what shows that a step is done. */
export const sourceMost = 500;
export const evidenceMost = 1000;
export const topics = ["Note", "Alternative", "Research", "Feasibility", "Requirement"] as const;
const idea = z.strictObject({
  type: z.literal("idea"),
  title,
  category: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^,\r\n]+$/),
  prompt: z.string().trim().max(1000),
  text,
  templateId: id.optional(),
});
const turn = z.strictObject({
  type: z.literal("turn"),
  ideaId: id,
  kind: z.enum(topics),
  text,
  source: z.string().trim().max(sourceMost),
});
export const instructions = z.strictObject({
  title,
  purpose: text,
  steps: z
    .array(
      z.strictObject({
        instruction: text,
        gate: z.boolean(),
        evidence: z.string().trim().min(1).max(evidenceMost),
        skillId: id.optional(),
      }),
    )
    .min(1)
    .max(20),
});
const publish = z.strictObject({
  type: z.literal("publish"),
  kind: z.enum(["Skill", "Workflow"]),
  previous: id.optional(),
  content: instructions,
});
export const proposal = z.strictObject({
  title,
  brief: text,
  requirement: text,
  prototype: text,
  knowledge: text,
  milestone: title,
  issues: z
    .array(z.strictObject({ title, lane: z.enum(lanes) }))
    .min(1)
    .max(12),
  workflow: instructions,
});
const promote = z.strictObject({ type: z.literal("promote"), ideaId: id, draft: proposal });
const projectId = z.string().min(1);
/**
 * What else can become of an idea that belongs to no project (B65, ADR 0064): the owner puts it
 * in a project they have, drops it, or puts a dropped one back. Only the owner sends any of them.
 */
const move = z.strictObject({ type: z.literal("move"), ideaId: id, projectId });
const drop = z.strictObject({ type: z.literal("drop"), ideaId: id });
const back = z.strictObject({ type: z.literal("back"), ideaId: id });
export const planningCommand = z.strictObject({
  requestId: id,
  expected: z.number().int().nonnegative(),
  action: z.discriminatedUnion("type", [idea, turn, publish, promote, move, drop, back]),
});
/** Who wrote an entry. One from before schema 36 has none, and then nobody guesses (B65). */
const by = z.discriminatedUnion("actor", [
  z.strictObject({ actor: z.literal("Owner") }),
  z.strictObject({
    actor: z.literal("Agent"),
    agent: agentName,
    session: session.optional(),
  }),
]);
export const planningEntry = planningCommand
  .extend({
    at: z.iso.datetime(),
    by: by.optional(),
    /**
     * Where a `move` put the idea, and the item it is there. Not in `projectId`, which is the
     * project a promotion made and names one entry only.
     */
    into: z.strictObject({ projectId, item: id }).optional(),
    reply: z.string().max(1500).optional(),
    projectId: id.optional(),
    children: id.array().optional(),
    publication: z
      .strictObject({
        schemaVersion: z.literal(1),
        owner: z.literal("Owner"),
        series: id,
        version: z.string().regex(/^[1-9]\d*\.0\.0$/),
        digest: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .optional(),
  })
  .refine((e) => (e.action.type === "move") === (e.into !== undefined), {
    message: "Only a move says where the idea went",
    path: ["into"],
  });
export type PlanningEntry = z.infer<typeof planningEntry>;
export type Writer = z.infer<typeof by>;
export type Command = z.infer<typeof planningCommand>;
export type Action = Command["action"];
export type Instructions = z.infer<typeof instructions>;
export type Proposal = z.infer<typeof proposal>;
export type Idea = Extract<Action, { type: "idea" }>;
export type Turn = Extract<Action, { type: "turn" }>;
export const planningResult = z.discriminatedUnion("ok", [
  z.strictObject({ ok: z.literal(true), entry: planningEntry }),
  z.strictObject({
    ok: z.literal(false),
    // `forbidden` is an agent's only, with `why` in plain words (B63). `storage` has one when
    // nothing was saved for certain, as on a full disk.
    reason: z.enum(["invalid", "conflict", "storage", "forbidden"]),
    why: z.string().optional(),
  }),
]);
export type PlanningResult = z.infer<typeof planningResult>;
