/*
 * What an agent can wait for (B180, ADR 0087), without the libraries of the other contracts: the
 * waiting command runs for hours, several at a time, and loads nothing that it doesn't need.
 */

/** A harness session's name, as `session` in clients.ts takes it (ADR 0043). */
export const sessionPattern = /^[A-Za-z0-9._:-]{1,64}$/;
/** A place in a project's history, as `feed` gives it: a revision, and the time it was written. */
export const placePattern = /^\d{1,15}:\d{1,15}$/;
/** A place in its discussions, as `discussions` gives it: an entry, or `start` where there is none. */
export const messagePattern = /^(?:start|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

/** A moment in milliseconds, to begin there without a place (B188). */
export const momentPattern = /^\d{13}$/;

export const newsKinds = [
  /** Finished work that waits for this agent to check it. */
  "checks",
  /** Work sent back to it, handed over to it or given to it. */
  "returned",
  /** Reports and ideas that it may sort. */
  "reports",
  /** The owner's answers to what it asked, and answers they took back. */
  "answers",
  /** What is for it in discussions. */
  "messages",
  /** What finished, stopped, is late or needs someone, in the work that it coordinates. */
  "work",
  /** Each progress note there. */
  "notes",
] as const;
export type NewsKind = (typeof newsKinds)[number];
/** Without a choice. The others are for whoever coordinates, and notes come often. */
export const usualKinds: readonly NewsKind[] = [
  "checks",
  "returned",
  "reports",
  "answers",
  "messages",
];

/** How long the command waits, without being told and at the most. */
export const waitMinutes = { usual: 240, most: 1440 };

/**
 * How a wait came out, where whoever ends it says so (B186). A run that finished has a result, also
 * when it found faults. One that was stopped, ran out of memory or never started has none.
 */
export const waitOutcomes = ["result", "no-result"] as const;
export type WaitOutcome = (typeof waitOutcomes)[number];
/** When a wait began, as Hub writes it, which is the name of that one wait (B186). */
export const sincePattern = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
/**
 * Why a call that ends a wait changed nothing, though nothing was wrong with it: nothing waits here,
 * the wait that was meant is over and another one began, or someone has said it already (B186).
 */
export const waitEnds = ["no-wait", "other-wait", "over"] as const;
export type WaitEnds = (typeof waitEnds)[number];
/**
 * What the command that ends a wait says it is, instead of a connector (B186). A program runs
 * it, so its call isn't a word or a look of the agent whose access it has. A Hub from before takes
 * it for an old connector.
 */
export const commandClient = { version: "command", tools: 0 };

/** One line of news: which work or discussion, what happened and who did it. No text of theirs. */
export type News = { about: string; what: string; by: string | null; count?: number };
/** Where to go on from: everything up to here was looked at. */
export type NewsPlace = {
  after: string;
  /** Not there for whoever waits for no messages and gave no place. */
  message?: string;
  /** When that was, for what comes with the time and writes no entry, as work that stops. */
  looked: number;
};
export type WaitReply =
  | {
      ok: true;
      requestId: string;
      title: string;
      news: News[];
      more: number;
      place: NewsPlace;
      /** The place at the moment that the call named, to ask from the next time (B188). */
      began?: NewsPlace;
    }
  /** The owner has paused the agents, so nothing is news until they go on. */
  | { ok: true; requestId: string; paused: true }
  | { ok: false; reason: string; why?: string; requestId?: string };
