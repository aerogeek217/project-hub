import { z } from "zod";
import { session } from "./clients";
import { messagePattern, newsKinds, placePattern } from "./news";

/**
 * What the waiting command asks, again and again until there is an answer (B180, ADR 0087). It is no
 * tool: an agent starts the command, and Hub answers it with nothing that `feed`, `queue` and
 * `discussions` don't give the same access.
 */
export const waitCall = z.strictObject({
  schemaVersion: z.literal(1),
  requestId: z.uuid(),
  operation: z.literal("wait"),
  payload: z.strictObject({
    /** Left out by an access to one project. */
    projectId: z.string().min(1).optional(),
    /** Where the agent has read to. Without any of them it hears what waits for it now. */
    after: z.string().regex(placePattern).optional(),
    message: z.string().regex(messagePattern).optional(),
    /** Or a moment, of which it doesn't know the place. What was there before isn't told (B188). */
    since: z.int().nonnegative().optional(),
    kinds: z.enum(newsKinds).array().min(1).max(newsKinds.length),
    /** When it read that. Without it that was when the entry at `after` was written. */
    looked: z.int().nonnegative().optional(),
  }),
  session: session.optional(),
});
export type WaitCall = z.infer<typeof waitCall>;
