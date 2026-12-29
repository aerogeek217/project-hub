import { z } from "zod";

/**
 * Answering Claude Code permission requests (ADR 0036). The hook sends what
 * Claude Code gave it; Hub answers allow, deny with a comment, or nothing.
 */

/** A request is held at most this long, under the hook's ten-minute limit. */
export const approvalHoldMs = 9 * 60_000;
/** The hook's own limit, as written into its manifest, in seconds. */
export const hookTimeoutSeconds = 600;
/** Tool input is shown up to this many characters, with the full length. */
export const approvalDetailMax = 16 * 1024;
/** The most a hook may send. */
export const hookInputLimit = 1024 * 1024;

/** The fixed sentence that starts every denial Claude Code passes to the model. */
export const denySentence =
  "The owner denied this in Project Hub. It was their choice, not a problem with a hook or a setting, so do not look for one. Do not try it again unless they ask.";

/** Claude Code session ids are letters, digits and dashes. */
export const claudeSessionId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,99}$/);

/** The fields of Claude Code's PermissionRequest hook input that Hub reads. */
export const hookRequest = z.object({
  hook_event_name: z.literal("PermissionRequest"),
  session_id: claudeSessionId,
  cwd: z.string().max(4096).optional(),
  tool_name: z.string().min(1).max(200),
  tool_input: z.unknown().optional(),
});

/** Hub's answer over the channel. Anything else, or none, leaves the prompt to Claude Code. */
export const hookAnswer = z.discriminatedUnion("decision", [
  z.strictObject({ decision: z.literal("allow") }),
  z.strictObject({ decision: z.literal("deny"), comment: z.string().max(1000).optional() }),
]);
export type HookAnswer = z.infer<typeof hookAnswer>;

/** What Sources shows about answering (ADR 0036). */
export const answeringState = z.strictObject({
  /** The app whose requests these are. */
  app: z.string(),
  enabled: z.boolean(),
  /** The channel is open and the plugin files are written. */
  listening: z.boolean(),
  /** Commands the owner copies to install and uninstall the plugin; Hub never runs them. */
  install: z.string().array(),
  uninstall: z.string().array(),
  /** Why answering is unavailable, when it is. */
  problem: z.string().optional(),
});
export type AnsweringState = z.infer<typeof answeringState>;
