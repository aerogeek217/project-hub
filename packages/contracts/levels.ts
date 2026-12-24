import { z } from "zod";
import { agentNamed } from "./requests";

/**
 * How much the owner checks, and who may close what others finish (H36, B63, B138). Apart from
 * work.ts, since a work session sets both for its package and work.ts builds on that file.
 */

/** How closely the owner follows the work on something, loosest last (H36, B63). */
export const reviewLevels = ["hands-on", "checkpoints", "delegated"] as const;
export const level = z.enum(reviewLevels);
export type ReviewLevel = z.infer<typeof level>;
/**
 * The one agent that may close what others finish, by the name of its access, compared exactly
 * (B138, W25). Absent means that any agent with full access may, by the rules of the level.
 */
const coordinator = agentNamed;
/** What holds for every project without its own (B63), and who closes work there. */
export const reviewSetting = z.strictObject({ level, coordinator: coordinator.optional() });
export type ReviewSetting = z.infer<typeof reviewSetting>;
/**
 * A level for the project, or for the area `capability`. `null` follows the level above again.
 * `coordinator` is for the project alone: a name, `null` for the one of the other projects, or
 * left out when that stays as it is, as in every entry from before schema 37.
 */
export const levelAction = z
  .strictObject({
    type: z.literal("level"),
    level: level.nullable(),
    capability: z.uuid().optional(),
    coordinator: coordinator.nullable().optional(),
  })
  .refine((a) => a.coordinator === undefined || a.capability === undefined);
/** How many issues a work session's package may name. */
export const packageMost = 20;
/**
 * The work a session sets this for itself: one epic with all that is under it, or a few issues,
 * by ID. What they are is for core to check, when the session starts.
 */
export const workPackage = z.strictObject({
  level,
  items: z
    .uuid()
    .array()
    .min(1)
    .max(packageMost)
    .refine((ids) => new Set(ids).size === ids.length),
});
export type WorkPackage = z.infer<typeof workPackage>;
