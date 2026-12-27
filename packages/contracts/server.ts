import { z } from "zod";
import { projectKey } from ".";
import { session, type tools } from "./clients";
import { preferences } from "./preferences";
import { returns } from "./runs";

/*
 * What the server takes and gives (B102, ADR 0094). A computer and the server both read it from here.
 */

/** What an agent's key lets it do in the projects it is for. packages/core/cloud.ts has the lists. */
export const level = z.enum(["read", "work", "coordinate"]);
export type Level = z.infer<typeof level>;
/** One call of an agent, as `envelope` has it on a computer, with the session it comes from. */
export const agentCall = z.strictObject({ session: session.optional(), call: z.unknown() });
/** The calls that change nothing. Any other has to say which session it comes from. */
export const looking: ReadonlySet<keyof typeof tools> = new Set([
  ...(["list", "search", "standard", "inspect", "next", "queue"] as const),
  ...(["requests", "feed", "closing", "discussions", "images", "requirements"] as const),
  ...(["projects", "project", "schema", "rules"] as const),
]);
/**
 * What the rules go by that isn't in a project: the owner's lists and defaults, and after how many
 * returns by agents its work goes to the owner. Only a computer sends them.
 */
export const settings = z.strictObject({
  lists: preferences,
  returns: returns.optional(),
});
export type Settings = z.infer<typeof settings>;
/**
 * What ends a first copy: how far it goes, the owner's settings, without which no rule applies, and
 * the short names that the project had before, by which agents still find its work.
 */
export const copied = z.strictObject({
  revision: z.int().positive(),
  chain: z.string().max(100),
  settings,
  former: projectKey.array().max(1000).optional(),
});
/** How far a project is on the server, and whether its first copy is complete. */
export const standing = z.strictObject({
  revision: z.int().nonnegative(),
  chain: z.string(),
  format: z.int().positive(),
  whole: z.boolean(),
});
export type Standing = z.infer<typeof standing>;
