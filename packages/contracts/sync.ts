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
export const projectId = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,200}$/)
  .refine((id) => id !== "__proto__");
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

/** How many times a project was sent as a whole, up to this one. So the newer of two is known. */
const times = z.int().positive();
/**
 * Which copy of a project a signature is for: that one on that server. Each first copy gets an ID
 * that nobody could know before, so what was signed for one says nothing in another.
 */
export const copyOf = z.strictObject({
  ...{ address: z.string().min(1).max(300), id: z.uuid(), n: times },
});
export type CopyOf = z.infer<typeof copyOf>;
/**
 * The copy that the server has, as the computer signed it that sent it: this is what I have. It
 * doesn't say that this one wrote any of it.
 */
export const copied = z.strictObject({ of: copyOf, to: reached, key: computerKey, signature });
export type Copied = z.infer<typeof copied>;

/** The same without the chains, which whoever has the entries works out. */
const place = z.tuple([count, count]);
const kinds = z.int().positive();
/**
 * What a computer wrote at once, from one place to another, with its signature: after how many
 * entries and messages it begins and ends. Whatever lies between two of these was written on the
 * server for an agent with a key.
 */
export const written = z.strictObject({
  from: place,
  to: place,
  key: computerKey,
  /** The newest kind of entry in it (format.ts). */
  format: kinds,
  /** The copy it was written in, where that was an earlier one than the one it's in now. */
  of: copyOf.optional(),
  signature,
});
export type Written = z.infer<typeof written>;

/** What is sent at once: no more than the server takes in one request. */
const texts = z.string().max(1_000_000).array().max(5_000);
/** A change from a computer, finished and signed. It fits at that one point and nowhere else. */
export const adding = z.strictObject({
  /** The ID of the copy it's for. */
  copy: z.uuid(),
  from: reached,
  to: reached,
  signature,
  format: kinds,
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
export const moving = z.strictObject({
  type: z.enum(["away", "back", "take"]),
  at: reached,
  /**
   * With `away`: the key by which this computer had the project to itself before it left the server
   * and joined again. It proves nothing and needs no proof, since any of them can take a project back.
   */
  was: computerKey.optional(),
});

/** What ends a first copy: the ID it gets, and the signature that this is what the computer has. */
export const copying = z.strictObject({
  copy: z.uuid(),
  n: times,
  to: reached,
  signature,
  format: kinds,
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
  /** The ID of the copy, so that one that was sent anew is known. */
  copy: z.uuid(),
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
  copy: copied,
  /** How far the project is. That is further than these where there is more. */
  at: reached,
  entries: texts,
  messages: texts,
  /** Also of a change that is only partly in it, as the last one. */
  written: written.array().max(5_000),
  home: home.optional(),
});
export type Newer = z.infer<typeof newer>;

/** Which number something signed has, and its hash, so that nobody can give an older one for it. */
export const numbered = z.strictObject({ n: z.int().positive(), hash });
export type Numbered = z.infer<typeof numbered>;

/**
 * Up to where a project has in it what a removed computer signed. `decided`: when the owner said
 * that this version of the project is the one, with all that's in it.
 */
const upTo = reached.extend({ decided: moment.optional() });
export type UpTo = z.infer<typeof upTo>;
export const mostWith = 200;
/**
 * What one computer says of another (ADR 0098): the owner compared its code there, so it's one of
 * theirs, or they removed it.
 */
const said = z.strictObject({
  kind: z.enum(["trusts", "removes"]),
  about: computerKey,
  name: computerName,
  at: moment,
  /** For one that was removed: how far each project was, up to where what it signed counts. */
  counts: z.record(projectId, upTo).optional(),
  /**
   * For one that was removed: the settings that counted then. Later ones that it signed don't.
   * `with`: the ones that whoever removed it had gone by until then, the latest ones last. Where a
   * server was put back, others can be put on top of any of those.
   */
  settings: numbered.extend({ with: numbered.array().max(mostWith).optional() }).optional(),
  /** For one that was removed: it counted there until then. */
  counted: z.literal(true).optional(),
  /** For one that was removed: another one that is out by now said so, and not the owner here. */
  taken: z.literal(true).optional(),
});
export type Said = z.infer<typeof said>;
export type Statement = Said & { by: string };
/**
 * All that one computer says of the others, signed as a whole, so that nobody can leave out a part
 * of it. `n` goes up by one with each new list, which takes the place of the one before.
 */
export const saying = z.strictObject({
  by: computerKey,
  n: z.int().positive(),
  at: moment,
  /** The last word on each. */
  all: said
    .array()
    .max(1_000)
    .refine((all) => new Set(all.map(({ about }) => about)).size === all.length),
  signature,
});
export type Saying = z.infer<typeof saying>;

/** How far a computer is with a project, in which copy of it. */
const seen = z.strictObject({ copy: z.uuid(), n: times, at: reached });
export type Seen = z.infer<typeof seen>;
/**
 * How far a computer was with each project at a time, what it said last of the others, and which
 * settings it went by, so that nobody is given an older state of any of these.
 */
export const mark = z.strictObject({
  key: computerKey,
  at: moment,
  projects: z.record(projectId, seen),
  says: numbered.optional(),
  settings: numbered.optional(),
  signature,
});
export type Mark = z.infer<typeof mark>;

/**
 * Pause all agents. Each time the owner pauses them has an ID, in `on`. Letting them go on moves
 * those that this computer knew of to `off`. So one that it didn't know of still counts, whichever
 * of the two came first, and none comes back once it's over.
 */
export const mostPauses = 20;
/** Of the ones that are over, `off` has more than pauses: see `holds` in apps/desktop/trusting.ts. */
export const pause = z.strictObject({
  on: z.uuid().array().max(mostPauses),
  off: z.uuid().array().max(200),
});
export type Pause = z.infer<typeof pause>;
/**
 * What the owner set for a project (latest.ts). Each time they set it has an ID. `on`: those that
 * count, more than one only where they set it on two computers and neither knew of the other. `off`:
 * those that one of these came after.
 */
export const mostTimes = 20;
/** So many that others came after are kept. Where two versions differ by more, both count as new. */
export const mostOver = 100;
const changeId = z.string().regex(/^[\w-]{8}$/);
const change = <T extends z.ZodType>(to: T) =>
  z.strictObject({
    on: z.strictObject({ id: changeId, to }).array().min(1).max(mostTimes),
    off: changeId.array().max(mostOver),
  });
export type Change<T> = { on: { id: string; to: T }[]; off: string[] };
/** After how many returns by agents the work of each project goes to the owner. `null` is never. */
export const allLimits = z.record(projectId, change(returns.nullable()));
/** Which computers the owner said to get a copy of each project. */
export const mostCopies = 500;
export const allCopies = z.record(projectId, change(computerKey.array().max(mostCopies)));
/**
 * What the rules go by that isn't in a project: the owner's lists and defaults, the limits on
 * returns, and whether all agents are paused. And which computers get a copy of which project. One
 * computer after the other can change it, and `n` goes up by one each time.
 *
 * Each has all of the ones before in it, but not always: a server that was put back can have others
 * than a computer went by, and one that was taken over takes them from anybody.
 */
export const mostAfter = 40;
export const shared = z.strictObject({
  n: z.int().positive(),
  lists: preferences,
  returns: allLimits.optional(),
  pause,
  copies: allCopies.optional(),
  /** Those that are in these as well, though the server doesn't have them before these. */
  joined: numbered.array().max(200).optional(),
  /** Those before that aren't in these, from one number to another. */
  skips: z.tuple([z.int().positive(), z.int().positive()]).array().max(200).optional(),
  /**
   * The last ones of other computers that these came after, by who signed them. One of those can have
   * been removed by then, and whoever made these may not know that. The ones that came in last are at
   * the end, so whatever somebody makes up doesn't put those out.
   */
  after: numbered.extend({ by: computerKey }).array().max(mostAfter).optional(),
  /** Whose those are, where they don't count for the computer that made these. */
  over: computerKey.optional(),
  /**
   * Whoever made these takes back the ones of its own among those. It had put them on top of others
   * before it heard that those don't count.
   */
  takesBack: z.literal(true).optional(),
});
export type Shared = z.infer<typeof shared>;
export const signedShared = z.strictObject({
  settings: shared,
  /** The chain of all the ones before these. Empty for the first. */
  before: chain,
  key: computerKey,
  at: moment,
  signature,
});
export type SignedShared = z.infer<typeof signedShared>;
/** So many of those before are kept along with the settings that count. */
export const mostPassed = 2_000;
/**
 * The same with the digest of each of those before, so that a computer that missed some sees that
 * these stand on top of its own. `since` is what the first of them came after, once there were more.
 */
export const settled = z.strictObject({
  settings: signedShared,
  passed: hash.array().max(mostPassed),
  since: numbered.optional(),
});
