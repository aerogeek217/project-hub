import { z } from "zod";
export const draftRequest = z.strictObject({
  projectId: z.string().min(1),
  expectedRevision: z.number().int().positive(),
  task: z.enum(["resume", "nextAction"]),
  model: z.enum(["fake", "anthropic-sim"]),
  sources: z
    .array(z.union([z.enum(["brief", "nextAction", "resumeConditions"]), z.uuid()]))
    .min(1)
    .max(4)
    .refine((ids) => new Set(ids).size === ids.length),
});
export type DraftRequest = z.infer<typeof draftRequest>;
export const draftResult = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    text: z.string().min(1).max(16000),
    actual: z.number().int().nonnegative(),
  }),
  z.strictObject({
    ok: z.literal(false),
    reason: z.enum(["invalid", "conflict", "budget", "interrupted", "storage"]),
  }),
]);
export type DraftResult = z.infer<typeof draftResult>;
