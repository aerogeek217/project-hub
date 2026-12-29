import { z } from "zod";
import { modelWord } from "./crew";

/**
 * Agent runs, as whatever starts them reports them (B116, ADR 0065). Hub starts none. A report
 * holds IDs, times and words from these lists: never a title, a note, a path or a sign-in. They
 * are kept in a file of the device's profile, so a report changes no project and makes no other
 * agent's write stale.
 */
export const runRoles = ["worker", "reviewer", "coordinator"] as const;
/** How a run stands. `running` is also the sign of life; the others end it. */
export const runStates = [
  "running",
  /** The program ended by itself. What came of the work is in the item. */
  "finished",
  /** Stopped on purpose: by the owner, or because the item was taken over or put on hold. */
  "stopped",
  /** It gave no sign of life for too long, and was stopped. */
  "silent",
  "failed",
  /** It met a usage limit. `until` is when that lifts, if the service said. */
  "limited",
] as const;
export type RunState = (typeof runStates)[number];
export const service = z.string().regex(/^[a-z0-9][a-z0-9-]{0,19}$/);
export const runReport = z.strictObject({
  run: z.uuid(),
  projectId: z.string().min(1).max(200),
  /** The item it works on, by ID. A coordinator's run has none. */
  item: z.uuid().optional(),
  role: z.enum(runRoles),
  service,
  state: z.enum(runStates),
  until: z.iso.datetime().optional(),
  /** The model its settings name, for the owner to read (B130). A Hub before tools level 24 refuses it. */
  model: modelWord.optional(),
});
export type RunReport = z.infer<typeof runReport>;
/** As it is kept. The model is kept beside what agents say of themselves, in their own file. */
export const run = runReport.omit({ model: true }).extend({
  /** The name of the grant that reported it. */
  by: z.string().min(1).max(50),
  started: z.int().nonnegative(),
  /** When it last gave a sign of life. */
  seen: z.int().nonnegative(),
  ended: z.int().nonnegative().optional(),
});
export type Run = z.infer<typeof run>;
/** How many runs are kept, the newest first, and for how long after they ended. */
export const runsKept = 200;
export const runsKeptMs = 7 * 24 * 60 * 60 * 1000;
/** A run that says nothing for this long is shown as silent, whatever its last report was. */
export const runSilentMs = 15 * 60 * 1000;

/** The most times work may be sent back before it comes to the owner (B117). */
export const returnsMost = 9;
export const returns = z.int().min(1).max(returnsMost);
/**
 * What the owner has switched on for working with agents, on this computer (B117, B118). All of
 * it is off until they choose it. Only the owner's window changes it.
 */
export const workflowSettings = z.strictObject({
  /** Closing the window leaves Hub open, so agents stay connected. */
  stayOpen: z.boolean().default(false),
  /** By project ID: after this many returns by agents, the next review goes to the owner. */
  returns: z.record(z.string().min(1).max(200), returns).default({}),
});
export type WorkflowSettings = z.infer<typeof workflowSettings>;
export const workflowChange = z.union([
  z.strictObject({ stayOpen: z.boolean() }),
  z.strictObject({
    projectId: z.string().min(1).max(200),
    returns: returns.nullable(),
  }),
]);
export type WorkflowChange = z.infer<typeof workflowChange>;
