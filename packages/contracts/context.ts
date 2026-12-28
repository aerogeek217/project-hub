import { z } from "zod";

/** The shared context folder (ADR 0037). Settings are device-local; the catalog stays the record. */
export const contextSettings = z.strictObject({
  enabled: z.boolean(),
  folder: z.string().min(1).max(4096),
  /** Projects left out of the folder, by ID. */
  excluded: z.string().min(1).max(200).array().max(1000),
});
export type ContextSettings = z.infer<typeof contextSettings>;

/**
 * A note an agent left in a project's handoffs folder (ADR 0037). Its author is
 * unverified and its text is inert; it counts only once the owner accepts it.
 */
export const droppedNote = z.strictObject({
  id: z.string().regex(/^[a-f0-9]{32}$/),
  projectId: z.string(),
  project: z.string(),
  itemId: z.string().optional(),
  key: z.string().optional(),
  file: z.string().max(255),
  text: z.string().max(64 * 1024),
  size: z.number().int().nonnegative(),
  receivedAt: z.number().int().nonnegative(),
});
export type DroppedNote = z.infer<typeof droppedNote>;

export const contextState = z.strictObject({
  enabled: z.boolean(),
  folder: z.string(),
  excluded: z.string().array(),
  /** The sync service the folder sits in, for the warning that the files are plain text. */
  synced: z.string().optional(),
  writtenAt: z.number().int().nonnegative().optional(),
  /** Pages, by path in the folder, that someone edited or Hub did not write: left alone. */
  edited: z.string().array(),
  problem: z.string().optional(),
  /** Notes waiting in the inbox, oldest first. */
  drops: droppedNote.array().max(500),
  /** Notes Hub would not take, by path in the folder: too large, oddly named or not plain files. */
  skipped: z.string().array(),
});
export type ContextState = z.infer<typeof contextState>;

export const contextRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("status") }),
  z.strictObject({
    type: z.literal("configure"),
    enabled: z.boolean(),
    folder: z.string().trim().min(1).max(4096),
  }),
  z.strictObject({
    type: z.literal("exclude"),
    projectId: z.string().min(1).max(200),
    excluded: z.boolean(),
  }),
  /** Choose a folder with the system's folder picker; nothing changes until configure. */
  z.strictObject({ type: z.literal("choose") }),
  /** Write the pages now. */
  z.strictObject({ type: z.literal("write") }),
  /** Record a dropped note with the work commands, then move it to done/. */
  z.strictObject({ type: z.literal("accept"), id: z.string().regex(/^[a-f0-9]{32}$/) }),
  /** Discard a dropped note: it moves to done/ and nothing is recorded. */
  z.strictObject({ type: z.literal("dismiss"), id: z.string().regex(/^[a-f0-9]{32}$/) }),
  /** Take that back: its file moves out of done/ again, so the note waits as it did (B166). */
  z.strictObject({ type: z.literal("back"), id: z.string().regex(/^[a-f0-9]{32}$/) }),
]);
export type ContextRequest = z.infer<typeof contextRequest>;
export const contextResult = z.strictObject({
  state: contextState,
  /** The folder the picker returned, for the owner to confirm. */
  chosen: z.string().optional(),
  /** `unsure` when it was sent to the owner's server without an answer. Accepted again, it counts once. */
  outcome: z.enum(["accepted", "dismissed", "back", "gone", "failed", "unsure"]).optional(),
  /** The entry an accepted note was recorded as, for taking that back. */
  event: z.number().int().positive().optional(),
});
export type ContextResult = z.infer<typeof contextResult>;
