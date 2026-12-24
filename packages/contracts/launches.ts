import { z } from "zod";

const name = z.string();
/**
 * What named launches left in a project's history (ADR 0067). Nothing writes one any more, but a
 * history that has one must open. This checks what its line needs and lets the rest through.
 */
export const launchEvent = z.discriminatedUnion("action", [
  z.looseObject({
    action: z.literal("add"),
    data: z.looseObject({ launches: z.looseObject({ name }).array() }),
  }),
  z.looseObject({ action: z.literal("remove"), name }),
  z.looseObject({ action: z.literal("run"), name, exit: z.union([z.number(), z.string()]) }),
]);
export type LaunchEvent = z.infer<typeof launchEvent>;
