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
    /** Where the agent has read to. Without them it hears what waits for it now. */
    after: z.string().regex(placePattern).optional(),
    message: z.string().regex(messagePattern).optional(),
    kinds: z.enum(newsKinds).array().min(1).max(newsKinds.length),
    /** When the command was started. Work that stopped long before then is no news. */
    began: z.int().nonnegative(),
  }),
  session: session.optional(),
});
export type WaitCall = z.infer<typeof waitCall>;
