import { z } from "zod";

const id = z.uuid();
const role = z.enum(["Planner", "Reviewer"]);
const brief = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
const proposal = z.strictObject({ title: brief.max(160), evidence: brief });
const budget = z.int().min(1).max(6);
export const teamCommand = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("open"), goal: brief, evidence: brief, budget }),
  z.strictObject({ type: z.literal("delegate"), id, role }),
  z.strictObject({ type: z.literal("handoff"), id }),
  z.strictObject({ type: z.literal("override"), id, proposal }),
  z.strictObject({ type: z.literal("revoke"), id, role }),
  z.strictObject({ type: z.literal("publish"), id }),
]);
const grant = z.strictObject({ id, role, expires: z.iso.datetime(), revoked: z.boolean() });
const event = z.strictObject({
  actor: z.enum(["Owner", "Planner", "Reviewer"]),
  at: z.iso.datetime(),
  message: z.string().max(1500),
  authority: id,
  spent: z.int().nonnegative(),
});
export const team = z.strictObject({
  id,
  goal: brief,
  evidence: brief,
  budget,
  spent: z.int().min(0).max(6),
  grants: z.tuple([grant, grant]),
  stage: z.enum([
    "Assigned",
    "Owner review",
    "Handed off",
    "Changes requested",
    "Reviewed",
    "Published",
    "Revoked",
  ]),
  proposal: proposal.optional(),
  reviewed: z.string().optional(),
  audit: event.array().min(1).max(64),
  issue: id.optional(),
});
export type Team = z.infer<typeof team>;
export type Proposal = z.infer<typeof proposal>;
export type TeamCommand = z.infer<typeof teamCommand>;
