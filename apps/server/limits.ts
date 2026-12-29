import { soundMost } from "../../packages/core/arriving";

/*
 * How much the server takes, each in one place. Cloudflare's own limits are the reason for most of
 * them: 2 MB for a row, 128 MB of memory for a project, and what the free plan gives in a day
 * (docs/b101-trial-2026-12-26.md).
 */
export const limits = {
  /** Bytes of a call by an agent. The largest text Hub takes is far smaller. */
  call: 256_000,
  /** Characters of such a call outside its texts. The longest that an agent has use for has some 3,000. */
  values: 20_000,
  /** How deep a call or a change is nested. What Hub sends has less than ten levels. */
  deep: soundMost.deep,
  /** Bytes of one part of a project's first copy, packed, and what it may be once it's unpacked. */
  part: 4_000_000,
  unpacked: 12_000_000,
  /** Bytes of what a computer says of a new key, with all its projects. */
  key: 20_000,
  /**
   * Letters of a whole project as one answer. Cloudflare passes on 32 MB at the most, each letter can
   * take two bytes, and the answer is in memory several times on its way. An agent has no use for a
   * longer one either.
   */
  reply: 2_000_000,
  /** Letters of a part of what is new in a project, which one entry or message can go past. */
  page: 1_000_000,
  /** So many changes that computers signed are in one part. */
  signed: 2_000,
  /** Bytes of a finished change from a computer. A single entry can be large. */
  adding: 4_000_000,
  /** Bytes of the owner's lists and defaults, of their rules for agents, and of what a computer asks. */
  settings: 1_000_000,
  rules: 4_000_000,
  news: 1_000_000,
  says: 1_000_000,
  /**
   * Of the settings, the lists and what is set for projects have so much. The rest is for what comes
   * with them, so that a pause of all agents always fits, whoever filled them.
   */
  lists: 800_000,
  /** So many projects, with those that are on one computer for now and can be read here. */
  projects: 1_000,
  /** Of those with nothing left here, so many that one computer took, and so many in all. */
  left: { each: 300, all: 4_000 },
  /** Letters of what the computers say of each other, in one answer. */
  said: 4_000_000,
  /** Bytes of one entry of a history, as text. */
  entry: soundMost.bytes,
  /**
   * So many milliseconds after a key was looked at it's looked at again before a call runs. A call can
   * wait for the rest of what came with it, or for others in front of a project.
   */
  seen: 200,
  /**
   * So many calls are under way at once, of one key and of all together, at the way in and in front of
   * each project. With 256 kB for each and what is made of it, all of them take some 30 MB of the
   * memory.
   */
  atOnce: { key: 8, all: 32 },
  /** So many milliseconds the rest of a call by an agent can take to arrive. */
  arrives: 20_000,
  /**
   * A key that has used up its share is only told so. Its program has to say first which of its calls
   * that is for, so this much of it is read, for so long, and of so many at once.
   */
  over: { most: 64_000, arrives: 1_000, atOnce: { key: 2, all: 8 } },
  /**
   * What still comes after the answer is thrown away, so many bytes for so many milliseconds. That's
   * more than any request but a picture may have, so a computer that sent a little too much hears it.
   */
  unread: { most: 5_000_000, arrives: 2_000 },
  /** Calls with one key in a minute. */
  minute: 120,
  /**
   * Searches in a project in a minute, with one key and with all of them. In a long project one takes
   * a second or more, and nobody else is answered meanwhile.
   */
  searches: { key: 10, all: 20 },
  /**
   * Bytes of the memory for which messages the sessions of one key were given in a project. Past it,
   * the one that was given nothing for the longest is forgotten, and hears of them once more if it's
   * still there. That's some 70 sessions with 50 messages each.
   */
  given: 1_000_000,
} as const;

/** What something takes from the host. */
export type Cost = {
  /** Requests to an object. A call is one to the store for access and one to a project, or more. */
  requests: number;
  /** Rows read and written. A row in an index counts as well. */
  read: number;
  written: number;
  /** Bytes that stay, as text, which is more than they take once they're packed. */
  bytes: number;
};
/** What Cloudflare's free plan gives a whole account in a day, from midnight to midnight UTC. */
export const plan = { requests: 100_000, read: 5_000_000, written: 100_000 } as const;
/** And the bytes it keeps for the account, of all projects together. */
export const planStores = 5_000_000_000;
/** The plan has no limit for the bytes of a day, so this one is Hub's. */
const day = { ...plan, bytes: 160_000_000 } as const;
const part = (share: number): Cost => ({
  ...{ requests: day.requests * share, read: day.read * share },
  ...{ written: day.written * share, bytes: day.bytes * share },
});
/**
 * What keys can use of a day. All of them together get half of the plan's day, so the other half is
 * left for the owner's computers, whatever is done with keys. One key gets a quarter of what all of
 * them get, so that no single one stops the others. In numbers, one key has 12,500 requests, 12,500
 * rows written, 625,000 rows read and 20 MB, and all together have four times that.
 */
export const days = { all: part(1 / 2), key: part(1 / 8) } as const;
/**
 * What a call pays before anything runs, so that no number of calls side by side gets past a limit.
 * tests/server/measured.test.ts compares it with what each tool really takes, as Cloudflare's own
 * program counts that, and fails when one takes more than it paid.
 *
 * One that only looks pays `look`, and one that writes pays `write` and the rows in `changes` on
 * top. A key's day is then 6,250 looks by its requests, or 781 writes by its rows. What costs more,
 * such as the first look at a long project after a quiet moment, is asked for by the project before
 * it does it, and paid for in the same way (meter.ts).
 */
export const prices = {
  /** The way in and one project. The written row is this very count. */
  look: { requests: 2, read: 80, written: 1, bytes: 0 },
  /** The second count, how the project is listed afterwards, and what short texts take. */
  write: { requests: 2, read: 5, written: 3, bytes: 20_000 },
  /** Another look at a key in the store for access. */
  again: { requests: 1, read: 0, written: 1, bytes: 0 },
  /** Asking a project whether it has a short name. */
  find: { requests: 1, read: 20, written: 0, bytes: 0 },
} as const satisfies Record<string, Cost>;
/**
 * So many rows of a project a call can change: one that writes, and one that looks and is given
 * news. Most writes change 5 of them. A full row that ends and the next one that begins are two.
 */
export const changes = { write: 14, look: 6 } as const;
/**
 * What a project can have: bytes of its database, and of the memory it takes while somebody works
 * with it (weigh.ts). There are three steps for each. A first copy leaves room for agents, and keys
 * stop where the owner's computers can still write. A made-up project of 50,000 entries has 53 MB
 * and counts as 60 MB of the memory.
 *
 * Cloudflare ends the program at 128 MB of memory, and what a call makes and throws away comes on
 * top. All projects that are in one program together stay under the last of these three as well.
 */
export const stored = {
  bytes: { copy: 80_000_000, keys: 85_000_000, all: 110_000_000 },
  memory: { copy: 80_000_000, keys: 84_000_000, all: 92_000_000 },
} as const;

/** How full a row gets: so many entries, or this many bytes, whichever comes first. */
export const rows = {
  history: { entries: 64, bytes: 250_000 },
  state: { entries: 256, bytes: 250_000 },
  /** What is said in a project, and what each reader was given of it. */
  talk: { entries: 256, bytes: 250_000 },
} as const;
/** Of so many entries, the newest, the notes stay in memory. Older ones are read when a rule asks. */
export const recent = 1000;
