import { z } from "zod";

/** Links from a chat that open an issue in Hub (B128, W24, ADR 0066). */

/** The event main fires on the page when the owner opens such a link. Its detail is the key, and nothing else. */
export const linkEvent = "portfolio:link";
export const linksRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("status") }),
  z.strictObject({ type: z.literal("open"), on: z.boolean() }),
]);
export type LinksRequest = z.infer<typeof linksRequest>;
export const linksState = z.strictObject({
  /** What the owner chose, on this computer. */
  on: z.boolean(),
  /**
   * What comes of it: links open, or they don't because they are off, because another program has
   * the address, or because this copy of Hub isn't the one the owner uses every day.
   */
  state: z.enum(["listening", "off", "taken", "elsewhere"]),
});
export type LinksState = z.infer<typeof linksState>;
