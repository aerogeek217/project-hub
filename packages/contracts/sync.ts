import { z } from "zod";
import { computerKey, computerName, moment } from "./computers";
import { preferences } from "./preferences";
import { returns } from "./runs";

/*
 * What a computer and the server tell each other about projects that sync (B106, ADR 0098). A
 * project has two lists that only get longer: the entries of its history, and what is said in its
 * topics. Each has a chain, which is a hash over all of it so far. So where two have the same
 * numbers and the same chains, they have the same project.
 */
const hash = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
/** Empty before the first one. */
const chain = z.union([z.literal(""), hash]);
export const signature = z.string().regex(/^[A-Za-z0-9_-]{86}$/);
export const projectId = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
const count = z.int().nonnegative();

/** How far a project is. */
export const reached = z.strictObject({
  revision: count,
  chain,
  /** How many messages, and the chain of those. */
  said: count,
  saidChain: chain,
});
export type Reached = z.infer<typeof reached>;

/** The same without the chains, which whoever has the entries works out. */
const place = z.tuple([count, count]);
/**
 * What a computer wrote at once, from one place to another, with its signature: after how many
 * entries and messages it begins and ends. Whatever lies between two of these was written on the
 * server for an agent with a key.
 */
export const written = z.strictObject({ from: place, to: place, key: computerKey, signature });
export type Written = z.infer<typeof written>;

/** What is sent at once: no more than the server takes in one request. */
const texts = z.string().max(1_000_000).array().max(5_000);
/** A change from a computer, finished and signed. It fits at that one point and nowhere else. */
export const adding = z.strictObject({
  from: reached,
  to: reached,
  signature,
  /** The newest kind of entry in it (format.ts). */
  format: z.int().positive(),
  /** Each entry as the text that is stored, and each message with its topic. */
  entries: texts,
  messages: texts,
});
export type Adding = z.infer<typeof adding>;
/** A message as a line of its list: the topic it's in, and what the catalog stores of it. */
export const message = z.tuple([z.uuid(), z.unknown()]);

/** The one computer that has a project to itself for a while, and since when. */
export const home = z.strictObject({
  key: computerKey,
  name: computerName,
  at: moment,
});
export type Home = z.infer<typeof home>;

/**
 * What a computer asks about where a project is worked on: that it has the project to itself from now
 * on, that it's done with that, or that it takes the project back from one that is lost.
 */
export const moving = z.strictObject({ type: z.enum(["away", "back", "take"]), at: reached });

/** What ends a first copy. */
export const copying = z.strictObject({
  to: reached,
  signature,
  format: z.int().positive(),
  /** The short names it had before, by which agents still find its work. */
  former: z
    .string()
    .regex(/^[A-Z][A-Z0-9]{1,5}$/)
    .array()
    .max(1000),
});
export type Copying = z.infer<typeof copying>;

/** A project as the server lists it, so that a computer sees at once where there's something new. */
export const listed = z.strictObject({
  id: projectId,
  title: z.string().max(400),
  prefix: z.string().max(10).optional(),
  at: reached,
  format: z.int().positive(),
  home: home.optional(),
  /** Goes up with everything that changes in it, so that the older of two is known. */
  n: count,
});
export type Listed = z.infer<typeof listed>;

/**
 * What is new in a project, or the next part of it. A part ends where a change of a computer ends,
 * unless that change alone is more than a part holds. Then the rest of it comes next.
 */
export const newer = z.strictObject({
  ok: z.literal(true),
  /** How far the project is. That is further than these where there is more. */
  at: reached,
  entries: texts,
  messages: texts,
  /** Also of a change that is only partly in it, as the last one. */
  written: written.array().max(5_000),
  home: home.optional(),
});
export type Newer = z.infer<typeof newer>;

/**
 * What one computer says of another (ADR 0098). The owner compared its code there, so it's one of
 * theirs, or they removed it. The server only passes these on.
 */
export const statement = z.strictObject({
  kind: z.enum(["trusts", "removes"]),
  about: computerKey,
  name: computerName,
  by: computerKey,
  at: moment,
  /** For one that was removed: how far each project was, up to where what it signed counts. */
  counts: z.record(projectId, reached).optional(),
  /** And the computers that it had let in by then, which stay. */
  vouched: computerKey.array().max(500).optional(),
  signature,
});
export type Statement = z.infer<typeof statement>;

/** How far a computer was with each project at a time, so that nobody is given an older state. */
export const mark = z.strictObject({
  key: computerKey,
  at: moment,
  projects: z.record(projectId, reached),
  signature,
});
export type Mark = z.infer<typeof mark>;

/**
 * What the rules go by that isn't in a project: the owner's lists and defaults, after how many
 * returns by agents its work goes to the owner, and whether all agents are paused. One computer
 * after the other can change it, and `n` goes up by one each time.
 */
export const shared = z.strictObject({
  n: z.int().positive(),
  lists: preferences,
  returns: returns.optional(),
  paused: z.boolean(),
});
export type Shared = z.infer<typeof shared>;
export const signedShared = z.strictObject({
  settings: shared,
  key: computerKey,
  at: moment,
  signature,
});
export type SignedShared = z.infer<typeof signedShared>;
