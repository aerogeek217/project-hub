import { z } from "zod";
import { agentNamed } from "./requests";

/**
 * Grooming (B115, ADR 0065): a coordinator keeps the backlog in shape, one small
 * change at a time. It is stored as the `order` and `edit` entries history has always had, so
 * nothing about a project's history is new. Imports nothing from work.ts, which uses this file.
 */
const id = z.uuid();
const note = z.string().trim().min(1).max(2000);
/** Where an item goes in the backlog: first, or right before or after another one. */
export const groomPlace = z.union([
  z.literal("top"),
  z.strictObject({ before: id }),
  z.strictObject({ after: id }),
]);
/** The fields a coordinator changes one at a time. Nothing else about the item changes. */
const lane = z.union([z.enum(["Now", "Next", "Later"]), id]);
const priority = z.union([z.enum(["Low", "Normal", "High"]), id]).nullable();
const due = z.iso.date().nullable();
const parent = id.nullable();
const dependencies = id.array().max(64);
/** The agent that checks the work, by the name of its access, or null for none (B155). */
const reviewer = agentNamed.nullable();
/**
 * One field: what the caller read, and what it should be. A write whose `from` is no longer
 * what is there is refused, so nobody overwrites a change they haven't seen.
 */
export const groomChange = z.discriminatedUnion("field", [
  z.strictObject({ field: z.literal("lane"), from: lane, to: lane }),
  z.strictObject({ field: z.literal("priority"), from: priority, to: priority }),
  z.strictObject({ field: z.literal("due"), from: due, to: due }),
  z.strictObject({ field: z.literal("parent"), from: parent, to: parent }),
  z.strictObject({ field: z.literal("dependencies"), from: dependencies, to: dependencies }),
  z.strictObject({ field: z.literal("reviewer"), from: reviewer, to: reviewer }),
  z.strictObject({ field: z.literal("computerOnly"), from: z.boolean(), to: z.boolean() }),
]);
export type GroomChange = z.infer<typeof groomChange>;
export const groomFields = [
  "lane",
  "priority",
  "due",
  "parent",
  "dependencies",
  "reviewer",
  "computerOnly",
] as const;
export type GroomField = (typeof groomFields)[number];
/** Either `place` or `change`, never both: core says so in words. `note` is why. */
export const groomAction = z.strictObject({
  type: z.literal("groom"),
  id,
  place: groomPlace.optional(),
  change: groomChange.optional(),
  note,
});
export type GroomAction = z.infer<typeof groomAction>;
