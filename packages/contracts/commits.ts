import { z } from "zod";
import { location } from "./locations";

/**
 * Whether the commit an issue delivered is in the main branch, on a remote and all committed
 * (B164, ADR 0081). Hub reads the project's linked Git folders itself, off the main thread, and
 * never runs Git. Nothing here is stored. The page names a project and an issue, never a path, and
 * agents get the list of a project they may read.
 */
export const commitLimits = {
  /** Issues looked at in one project, those handed in last first. */
  issues: 300,
  /** Rows an agent gets at a time. */
  page: 25,
  /** What the reader takes for all folders of a project, under the 20 seconds of its worker. */
  milliseconds: 12_000,
} as const;

/** Why Hub can't tell. The words for each are in packages/core/merged.ts. */
export const unsure = z.enum([
  /** The folder can't be reached, or isn't the one that was linked. */
  "away",
  /** The folder keeps its history in a way that Hub can't read. */
  "format",
  /** Something in it can't be read or isn't what it should be. */
  "broken",
  /** More than Hub reads, in size, number or time. */
  "big",
  /** It changed while Hub read it. */
  "moving",
  /** The history was cut off when it was fetched. */
  "shallow",
  /** No such commit in the folder. */
  "gone",
  /** The short ID fits several commits. */
  "several",
  /** The folder has no main branch that Hub can make out. */
  "nameless",
  /** There is a remote, but nothing here says how its main branch stands. */
  "unfetched",
]);
export type Unsure = z.infer<typeof unsure>;

/** A commit by its full ID, or by the start of it as an agent wrote it. */
export const commitName = z.string().regex(/^[a-f0-9]{7,40}$/);
const full = z.string().regex(/^[a-f0-9]{40}$/);

/** One main branch, asked about one commit. */
export const standing = z.enum([
  /** The commit is in it. */
  "in",
  /** It isn't, but one that came after the two parted has exactly the same files, as a squash makes. */
  "same",
  /** It isn't, and nothing went into the branch since the two parted, so nothing brought its changes. */
  "no",
  /** It isn't, but the branch went on, so a squash or a rebase may have brought its changes. */
  "moved",
  /** There is no such branch. */
  "none",
  ...unsure.options,
]);
export type Standing = z.infer<typeof standing>;

export const filesState = z.enum([
  "clean",
  /** Files that Git keeps differ from the commit. */
  "changed",
  /** There are files that aren't in Git, and nothing says to ignore them. */
  "new",
  "both",
  /** It is checked out in a folder that isn't linked, so Hub didn't look. */
  "unlinked",
  ...unsure.options,
]);
export type FilesState = z.infer<typeof filesState>;

export const commitFacts = z.strictObject({
  name: commitName,
  /** Its full ID, when the folder has it. */
  id: full.optional(),
  /** Why not, when it doesn't. */
  why: unsure.optional(),
  /** The main branch on this computer, and the same as the remote had it when it was last asked. */
  here: standing,
  there: standing,
  /** Whether a branch of a remote has it, as far as this computer knows. */
  pushed: z.union([z.boolean(), unsure]),
  /** Missing when it is checked out nowhere. */
  files: filesState.optional(),
});
export type CommitFacts = z.infer<typeof commitFacts>;

const branch = z.string().min(1).max(200);
export const folderFacts = z.strictObject({
  /** The linked folder. */
  id: z.uuid(),
  /** Why nothing of it could be read. */
  why: unsure.optional(),
  /** The branch it was compared with. */
  main: branch.optional(),
  /** What the remotes are called: all on GitHub, another one, or several. Missing without any. */
  remote: z.enum(["github", "one", "several"]).optional(),
  /** When this computer last heard from the remote about its main branch, if that can be told. */
  heard: z.int().nonnegative().optional(),
  commits: commitFacts.array().max(commitLimits.issues),
});
export type FolderFacts = z.infer<typeof folderFacts>;
export const foldersFacts = folderFacts.array().max(100);

/** What the reader's worker is asked. Only main sends it, with folders the owner linked. */
export const commitsTask = z.strictObject({
  /** The project's Git folders. */
  folders: location.array().max(100),
  /** Every folder the owner linked to it: a working folder of Git's is only looked into inside one. */
  linked: location.array().max(100),
  names: commitName.array().max(commitLimits.issues),
  milliseconds: z.int().positive(),
});
export type CommitsTask = z.infer<typeof commitsTask>;

/** What Hub can say of one issue's commit. packages/core/merged.ts puts it in words. */
export const commitRow = z.strictObject({
  item: z.uuid(),
  /** The start of its ID. */
  commit: commitName,
  /**
   * The main branch: the commit isn't in it, is only in the one on this computer, or Hub can't tell.
   * Missing when it is in.
   */
  main: z.enum(["no", "here", "unsure"]).optional(),
  /** It may have come in as another commit, which Hub can't tell. */
  maybe: z.literal(true).optional(),
  /** The branch's name. */
  branch: branch.optional(),
  /** No branch of a remote has it, or there is no remote at all. */
  away: z.enum(["remote", "alone", "unsure"]).optional(),
  files: z.enum(["changed", "new", "both", "unlinked", "unsure"]).optional(),
  /** Why Hub can't tell about the main branch. */
  why: unsure.optional(),
  remote: folderFacts.shape.remote,
  heard: folderFacts.shape.heard,
});
export type CommitRow = z.infer<typeof commitRow>;

export const commitsRequest = z.strictObject({
  projectId: z.string().min(1).max(200),
  /** One issue, or the project's whole list without it. */
  item: z.uuid().optional(),
  /** Read the folders again, at most every few seconds. */
  again: z.literal(true).optional(),
});
export type CommitsRequest = z.infer<typeof commitsRequest>;
export const commitsResult = z.strictObject({
  /** Issues with something to say, those handed in last first. One where all is well has no row. */
  rows: commitRow.array().max(commitLimits.issues),
  /** How many issues name a commit that Hub looked for. */
  looked: z.int().nonnegative(),
  /** How many older ones it left out, because there are too many. */
  more: z.int().nonnegative(),
  /** No Git folder is linked. */
  none: z.literal(true).optional(),
  /** None of them could be read, and why. */
  why: unsure.optional(),
  /** None of them has a remote. The list says it once, and the issue says it itself. */
  alone: z.literal(true).optional(),
  /** When Hub read the folders. */
  at: z.int().nonnegative().optional(),
  /** The remotes, and when this computer last heard from the one it heard from longest ago. */
  remote: folderFacts.shape.remote,
  heard: folderFacts.shape.heard,
});
export type CommitsResult = z.infer<typeof commitsResult>;
