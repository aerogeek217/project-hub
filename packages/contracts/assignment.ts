import { z } from "zod";
import { line, prose } from "./requests";
import { sessionLimits } from "./workSession";

/**
 * A timed assignment: what one item is to deliver inside a work session, and
 * how long that may take (PH-3, ADR 0054). It is kept on the item. Imports
 * nothing from work.ts, which builds its items from this file.
 */

const id = z.uuid();
const instant = z.iso.datetime();
/** Whole minutes, up to the longest session. Hub suggests no number. */
const minutes = z.int().positive().max(sessionLimits.minutes);

export const assignmentTerms = z.strictObject({
  /** The work session it belongs to, which must be open when it is assigned. */
  session: id,
  objective: line(300),
  /** What will show that it is done. */
  verification: prose(1000),
  /** The time allowed, counted from the first claim. */
  minutes,
  /** How often whoever holds the item reports. */
  checkpoint: minutes.nullable().default(null),
  /** When the coordinator looks at the plan again, counted from the last `assign`. */
  reassess: minutes.nullable().default(null),
  /** An item the worker may take next. */
  followUp: id.nullable().default(null),
});
export const assignment = assignmentTerms.extend({
  /** The request that first assigned it in this session. */
  id,
  /** When it was last assigned. */
  assigned: instant,
  /** When its time began. It never moves within a session. */
  started: instant.nullable(),
});
/** The time allowed before and after an `assign`: null when there was, or is, none. */
export const allowance = z.strictObject({ from: minutes.nullable(), to: minutes.nullable() });
export type Assignment = z.infer<typeof assignment>;
export type AssignmentTerms = z.infer<typeof assignmentTerms>;
