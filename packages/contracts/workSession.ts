import { z } from "zod";
import { workPackage } from "./levels";
import { line, prose } from "./requests";

/**
 * A work session: a stretch of time the owner sets for a project, with a fixed
 * deadline (PH-2, ADR 0051). Not the `session` of a history entry, which names
 * the agent session that wrote it (ADR 0043). Imports nothing from work.ts,
 * which builds its events from this file.
 */

const id = z.uuid();
const instant = z.iso.datetime();
const note = prose(2000);

export const sessionLimits = {
  /** Seven days. It catches a slip in a date, and is not a suggested length. */
  minutes: 7 * 24 * 60,
  objectives: 10,
  objective: 300,
};
/** The participant rule of work.ts, which imports this file and so cannot be imported here. */
const coordinator = z.strictObject({ kind: z.enum(["Human", "Agent"]), name: line(80) });
/**
 * An IANA zone name by its shape only. Runtimes know different zones, and a
 * stored name one of them does not know must not make a project unreadable.
 * Core checks the name when a session starts.
 */
const timeZone = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/);
const objectives = line(sessionLimits.objective).array().min(1).max(sessionLimits.objectives);
/** The owner gives one or the other. There is no default length. */
const length = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("minutes"),
    minutes: z.int().positive().max(sessionLimits.minutes),
  }),
  z.strictObject({ type: z.literal("until"), at: instant }),
]);
/**
 * For a package of work the session has a level and a coordinator of its own (B138): that agent
 * alone closes what others finish there, so it has to name one.
 */
const led = (s: { coordinator: { kind: "Human" | "Agent" } | null; package?: unknown }) =>
  !s.package || s.coordinator?.kind === "Agent";
export const sessionAction = z.discriminatedUnion("type", [
  /**
   * Starts now: a session is never scheduled to start by itself. The package never changes. For
   * another one the owner finishes this session and starts a new one.
   */
  z
    .strictObject({
      type: z.literal("start"),
      objectives,
      coordinator: coordinator.nullable(),
      timeZone,
      length,
      package: workPackage.optional(),
    })
    .refine(led),
  z.strictObject({ type: z.literal("pause"), id, note: note.optional() }),
  z.strictObject({ type: z.literal("resume"), id, note: note.optional() }),
  /**
   * `was` is the deadline the owner saw and `end` the one they confirmed, so a
   * confirmation can only do what was shown.
   */
  z.strictObject({
    type: z.literal("extend"),
    id,
    was: instant,
    end: instant,
    note: note.optional(),
  }),
  z.strictObject({ type: z.literal("finish"), id, note: note.optional() }),
]);
export const workSession = z
  .strictObject({
    id,
    revision: z.int().positive(),
    objectives,
    coordinator: coordinator.nullable(),
    timeZone,
    start: instant,
    /** The deadline. Only an extension moves it. */
    end: instant,
    /** The deadline the owner first set, and how they gave it. Never changes. */
    original: z.strictObject({ chosen: z.enum(["minutes", "until"]), end: instant }),
    /**
     * What the owner last did. Reaching the deadline writes nothing, so whether
     * the session is over is worked out from the clock (`sessionClock`).
     */
    state: z.enum(["running", "paused", "finished"]),
    finished: instant.nullable(),
    /** The work it sets a level and who closes it for, while it is open (B138). Never changes. */
    package: workPackage.optional(),
  })
  .refine(led);
/** Each entry holds the whole session as it then stood, as an item's entries do. */
export const sessionEvent = z.strictObject({
  type: z.literal("session"),
  act: z.enum(["start", "pause", "resume", "extend", "finish"]),
  session: workSession,
  note: note.optional(),
});
export type SessionInput = z.input<typeof sessionAction>;
export type SessionAction = z.infer<typeof sessionAction>;
export type SessionEvent = z.infer<typeof sessionEvent>;
export type WorkSession = z.infer<typeof workSession>;
