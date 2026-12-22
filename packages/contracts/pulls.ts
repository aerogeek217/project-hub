import { z } from "zod";
import { repoName } from "./discovery";
import { agentNamed, unseen } from "./requests";

/**
 * Pull request evidence (H41, D03; ADR 0044, B67). When the owner opens a check
 * or an issue, Hub reads the matching pull requests of the project's linked
 * public repository from GitHub, without signing in, and shows their state and
 * checks with their age. Read-only, and desktop only: not a client method, so
 * agents cannot make Hub connect. The window names a project and items, never a
 * repository, an address or a pull request. Nothing here is in the catalog.
 */
export const pullLimits = {
  /** Pull requests in one list, the latest updated first. */
  list: 30,
  /** Pull requests shown for the items asked about. The rest are counted. */
  shown: 3,
  /** Links taken from one delivered review. */
  links: 10,
  /** Items one pull request can name. */
  names: 20,
  /** Pull requests kept per project. */
  kept: 50,
  /** Check runs, and commit statuses, read per commit: the most GitHub gives in one answer. */
  checks: 100,
  /** Checks that did not pass, by name. The rest are counted. */
  failing: 5,
  /** Characters kept of GitHub's text. */
  title: 200,
  author: 60,
  branch: 255,
  check: 100,
  /** Marks kept on one character, so a pile of them can't cover other lines. */
  marks: 4,
  /** Bytes read of one answer, once unpacked. */
  listBytes: 4 * 1024 * 1024,
  pullBytes: 1024 * 1024,
  checkBytes: 2 * 1024 * 1024,
  /** Time for one request, and for everything one read sends. */
  requestMs: 10_000,
  readMs: 20_000,
  /** What was read this recently is not read again, except on Refresh. */
  freshMs: 2 * 60_000,
  /** Later jobs can start after a merge. Checks read this long after it are taken as final. */
  settleMs: 60 * 60_000,
  /** How far this computer's clock may be from GitHub's. */
  clockMs: 2 * 60_000,
  /** The shortest and longest wait after GitHub says its limit is reached. */
  minWaitMs: 60_000,
  maxWaitMs: 60 * 60_000,
} as const;
export type PullLimits = { [K in keyof typeof pullLimits]: number };

const projectId = z.string().min(1).max(200);
/** The items on screen: one for a check or an issue, more for a requirement (B62). */
const itemIds = z.uuid().array().min(1).max(50);
export const pullNumber = z.int().min(1).max(999_999_999);
const count = z.int().nonnegative();
/** Milliseconds since 1970, by this computer's clock unless it says otherwise. */
const time = z.int().nonnegative();
/**
 * GitHub's text, already made plain: one line, and nothing `unseen` in it, which
 * takes in line breaks and every character that draws nothing.
 */
const plain = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((s) => !unseen.test(s), "No hidden characters or line breaks");

/** How a check that did not pass ended. */
export const failedHow = z.enum(["failed", "cancelled", "timed out", "needs action", "stale"]);
/**
 * A commit's check runs and commit statuses together. `failed` counts every
 * check that ended without passing, a cancelled or timed-out one included.
 */
export const pullChecks = z
  .strictObject({
    /** When Hub read them. */
    at: time,
    passed: count,
    skipped: count,
    neutral: count,
    running: count,
    failed: count,
    failing: z
      .strictObject({ name: plain(pullLimits.check), how: failedHow })
      .array()
      .max(pullLimits.failing),
    /** Some were not read, or said something Hub does not know. Never reads as passed. */
    partial: z.literal(true).optional(),
  })
  .refine((c) => c.failing.length <= c.failed);
export type PullChecks = z.infer<typeof pullChecks>;

export const pullState = z.enum(["open", "draft", "merged", "closed"]);
export type PullState = z.infer<typeof pullState>;
/** One pull request as Hub keeps it. Its description is matched and dropped, never kept. */
export const savedPull = z
  .strictObject({
    number: pullNumber,
    title: plain(pullLimits.title),
    /** Missing when GitHub names nobody, as for a deleted account. */
    author: plain(pullLimits.author).optional(),
    branch: plain(pullLimits.branch),
    state: pullState,
    /** From another repository, or one since deleted. Anyone can open one, so it matches no item. */
    fork: z.literal(true).optional(),
    /** Its latest commit. */
    sha: z.string().regex(/^[a-f0-9]{40}$/),
    /** When it was merged or closed, by GitHub's clock. */
    closedAt: time.optional(),
    /** The items its title, branch or description names, by ID. */
    items: z.uuid().array().max(pullLimits.names),
    /** When Hub read it. */
    at: time,
    /** Missing until read for this commit. */
    checks: pullChecks.optional(),
  })
  .refine((p) => !p.fork || !p.items.length);
export type SavedPull = z.infer<typeof savedPull>;

/**
 * Why a read fell short: no answer; GitHub does not show the repository; its
 * hourly limit is reached; no answer in time; or an answer too large or not as
 * documented.
 */
export const pullReason = z.enum(["offline", "denied", "limited", "slow", "unreadable"]);
export type PullReason = z.infer<typeof pullReason>;
export const pullProblem = z.strictObject({
  reason: pullReason,
  at: time,
  /** When GitHub may be asked again, for `limited`. */
  until: time.optional(),
});
export type PullProblem = z.infer<typeof pullProblem>;

/** What was last read for one project. Kept in a file of this device, never in the catalog. */
export const savedPulls = z.strictObject({
  /** The repository it was read from. Another one's results are never shown. */
  repo: repoName,
  /** When the list was last read. Missing until it has been. */
  at: time.optional(),
  pulls: savedPull.array().max(pullLimits.kept),
  /** Linked numbers GitHub has no pull request for. */
  missing: pullNumber.array().max(pullLimits.links),
  /** The last read's problem. What was read before stays, with its own times. */
  problem: pullProblem.optional(),
});
export type SavedPulls = z.infer<typeof savedPulls>;
/**
 * One project's permission, with what was last read. It is for one repository,
 * linked once: `link` is the project revision that linked it, so unlinking ends
 * it for good, even when the same repository is linked again.
 */
export const pullsPermission = z.strictObject({
  repo: repoName,
  link: z.int().positive(),
  allowedAt: time,
  saved: savedPulls.optional(),
});
export type PullsPermission = z.infer<typeof pullsPermission>;
/** The projects the owner allowed, by ID. */
export const pullsFile = z.strictObject({
  version: z.literal(1),
  projects: z.record(projectId, pullsPermission),
});
export type PullsFile = z.infer<typeof pullsFile>;

export const pullsRequest = z.discriminatedUnion("type", [
  /** What was last read. Sends nothing. */
  z.strictObject({ type: z.literal("status"), projectId, itemIds }),
  /** Read what is not fresh, once the owner has allowed it. `refresh` reads it all again. */
  z.strictObject({
    type: z.literal("check"),
    projectId,
    itemIds,
    refresh: z.boolean().optional(),
  }),
  /** Ask the owner, in a native prompt, to allow this project's linked repository. */
  z.strictObject({ type: z.literal("allow"), projectId }),
  /** Withdraw that and delete what was read. */
  z.strictObject({ type: z.literal("forget"), projectId }),
]);
export type PullsRequest = z.infer<typeof pullsRequest>;

/** One line on screen: a pull request that a delivered review links, or that names an item. */
export const pullRow = z.strictObject({
  number: pullNumber,
  /** A delivered review links it, `by` the agent that wrote the review. */
  linked: z.strictObject({ by: agentNamed.optional() }).optional(),
  /** What GitHub said. Missing for a linked one not read yet. */
  pull: savedPull.optional(),
  /** Linked, but GitHub has no pull request with this number. */
  missing: z.literal(true).optional(),
  /** Its latest commit is not the one the review delivered. */
  changed: z.literal(true).optional(),
});
export type PullRow = z.infer<typeof pullRow>;
export const pullsResult = z
  .strictObject({
    /** No repository linked, not allowed for the linked one, or allowed. */
    access: z.enum(["unlinked", "off", "on"]),
    repo: repoName.optional(),
    rows: pullRow.array().max(pullLimits.shown),
    /** How many more there are than `rows` holds. */
    more: count,
    /** A delivered review links a pull request Hub can show, so a check may offer to set this up. */
    linked: z.literal(true).optional(),
    /** A delivered review links a pull request of another repository, which is never read. */
    elsewhere: z.literal(true).optional(),
    /** When the list was last read. */
    at: time.optional(),
    problem: pullProblem.optional(),
  })
  .refine((r) => (r.access === "unlinked") === (r.repo === undefined))
  .refine((r) => r.access === "on" || (!r.rows.length && !r.more));
export type PullsResult = z.infer<typeof pullsResult>;
