import { z } from "zod";
import { drawsNothing, line } from "./requests";

/**
 * What an agent says of itself, once in a session (B130, W24, ADR 0066): which model it is, in
 * its own words, and who coordinates it, if it knows. It is for display and gives no right. Hub
 * keeps it in a file of the device's profile, like runs, and in no project.
 */
const shown = (max: number) => line(max).refine((text) => !drawsNothing(text));
export const modelMost = 60;
export const modelWord = shown(modelMost);
const leadName = shown(80);
export const me = z.strictObject({
  model: modelWord.optional(),
  /** Null takes back what was said before. */
  coordinator: leadName.nullable().optional(),
  /** With full access: the project whose agents the reply lists. A project grant has its own. */
  projectId: z.string().min(1).max(200).optional(),
});
export type Me = z.infer<typeof me>;
export const told = z.strictObject({
  /** The name of the grant it came through, and the session. Both are how history names agents. */
  by: z.string().min(1).max(50),
  session: z
    .string()
    .regex(/^[A-Za-z0-9._:-]{1,64}$/)
    .optional(),
  model: modelWord.optional(),
  coordinator: leadName.optional(),
  /** Whatever started the run said it, from its settings, and not the agent. */
  from: z.literal("run").optional(),
  at: z.int().nonnegative(),
});
export type Told = z.infer<typeof told>;
/** How much is kept, the newest first: in all, for one name, and for how long. */
export const toldKept = 200;
export const toldPerName = 50;
export const toldKeptMs = 7 * 24 * 60 * 60 * 1000;
