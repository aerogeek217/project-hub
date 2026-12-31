import { z } from "zod";

/**
 * Owner inbox (ADR 0032). An agent's gated request waits here, in memory only,
 * until the owner approves it through the native confirmation, denies it, or it
 * expires. Every text field is inert display text.
 */
const line = (max: number) =>
  z
    .string()
    .max(max)
    .transform((s) => s.replace(/[\p{Cc}\p{Cf}]/gu, " "));
export const pendingRequest = z.strictObject({
  id: z.uuid(),
  agent: line(80),
  action: line(120),
  message: line(500),
  /** Up to 16 KiB of a harness request's input, with a short header (ADR 0036). */
  detail: z.string().max(20_000),
  projectId: z.string().max(80).nullable(),
  project: line(160).nullable(),
  created: z.number().int().nonnegative(),
  expires: z.number().int().nonnegative(),
  /** True while the native confirmation for this request is open. */
  confirming: z.boolean(),
  /** The owner chooses a folder or a program in the window that opens (PH-183). */
  choose: z.literal(true).optional(),
});
export type PendingRequest = z.infer<typeof pendingRequest>;
export const inboxState = z.strictObject({ pending: pendingRequest.array().max(100) });
export const inboxRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("list") }),
  z.strictObject({ type: z.literal("approve"), id: z.uuid() }),
  z.strictObject({
    type: z.literal("deny"),
    id: z.uuid(),
    comment: z.string().trim().max(1000).optional(),
  }),
]);
export type InboxRequest = z.infer<typeof inboxRequest>;
export const inboxResult = z.strictObject({
  state: inboxState,
  /** What happened to the request named by approve or deny. */
  outcome: z.enum(["approved", "cancelled", "denied", "gone"]).optional(),
});
export type InboxResult = z.infer<typeof inboxResult>;
/** Why a held request ended without approval, as the agent sees it. */
export type Decision = "approved" | "denied" | "expired" | "paused";
