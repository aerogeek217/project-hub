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
  /** What finished, stopped or needs somebody, in the work that it coordinates. */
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

/** One line of news: which work or discussion, what happened and who did it. No text of theirs. */
export type News = { about: string; what: string; by: string | null; count?: number };
/** Where to go on from: everything up to here was looked at. */
export type NewsPlace = {
  after: string;
  message: string;
  /** For work that stopped, which writes no entry: until when that was looked at. */
  looked: number;
};
/** Without that, work that stopped this long before the command was started is told as well. */
export const lookedMs = 10 * 60_000;
export type WaitReply =
  | { ok: true; requestId: string; title: string; news: News[]; more: number; place: NewsPlace }
  /** The owner has paused the agents, so nothing is news until they go on. */
  | { ok: true; requestId: string; paused: true }
  | { ok: false; reason: string; why?: string; requestId?: string };
