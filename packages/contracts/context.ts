import { z } from "zod";

/** The shared context folder (ADR 0037). Settings are device-local; the catalog stays the record. */
export const contextSettings = z.strictObject({
  enabled: z.boolean(),
  folder: z.string().min(1).max(4096),
  /** Projects left out of the folder, by ID. */
  excluded: z.string().min(1).max(200).array().max(1000),
});
export type ContextSettings = z.infer<typeof contextSettings>;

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
]);
export type ContextRequest = z.infer<typeof contextRequest>;
export const contextResult = z.strictObject({
  state: contextState,
  /** The folder the picker returned, for the owner to confirm. */
  chosen: z.string().optional(),
});
export type ContextResult = z.infer<typeof contextResult>;
