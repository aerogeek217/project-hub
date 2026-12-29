import { z } from "zod";
import { session, type tools } from "./clients";
import { home, reached } from "./sync";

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
/** How far a project is on the server, and whether its first copy is complete. */
export const standing = reached.extend({
  /** The newest kind of entry in it, as a catalog's format number (format.ts). */
  format: z.int().positive(),
  whole: z.boolean(),
  /** The ID of the copy, once it's complete (sync.ts). */
  copy: z.uuid().optional(),
  /** The computer that has it to itself. Until it's back, nobody else writes to it. */
  home: home.optional(),
});
export type Standing = z.infer<typeof standing>;
