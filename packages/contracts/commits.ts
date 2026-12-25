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
  /** Hub's reader stopped before it had an answer. */
  "failed",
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
  /** There is a remote, but nothing here says where it is. */
  "unplaced",
  /** Only a folder without a remote has it, and another folder of the project has one. */
  "apart",
  /** The commit is from before the work began, so it can't be the work's. */
  "early",
  /** Its files went in, and since then at least one of them is as it was before. */
  "back",
  /** The files that the work changed are in the main branch in another way. */
  "changed",
  /** The same, and no file of its own was ever there as the work left it. */
  "unseen",
  /** The folders of one repository don't agree, and none is sure to know the latest. */
  "mixed",
  /** Nothing shows one place where the work left the main branch. */
  "crossed",
  /** It changes no file. */
  "empty",
]);
export type Unsure = z.infer<typeof unsure>;

/** A commit by its full ID, or by the start of it as an agent wrote it. */
export const commitName = z.string().regex(/^[a-f0-9]{7,40}$/);
const full = z.string().regex(/^[a-f0-9]{40}$/);

/** One main branch, asked about one commit. */
export const standing = z.enum([
  /** The commit is in it. */
  "in",
  /** It isn't, but every file it changed once was in the branch just as it left them, as after a squash. */
  "same",
  /** The same, and since then all of them are back as they were before. */
  "undone",
  /** It isn't, and the branch lacks what it did to each file. */
  "no",
  /** The branch lacks what it did to some of them. */
  "part",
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
  /** When it was made, by its own clock. */
  at: z.int().positive().optional(),
  /** The main branch on this computer, and the same as the remote had it when it was last asked. */
  here: standing,
  there: standing,
  /** The one of the repository this one was copied from. */
  inSource: standing.optional(),
  /** When the files went in, for what is there as another commit. */
  cameHere: z.int().nonnegative().optional(),
  cameThere: z.int().nonnegative().optional(),
  cameSource: z.int().nonnegative().optional(),
  /** Whether a branch of a remote has it, as far as this computer knows. */
  pushed: z.union([z.boolean(), unsure]),
  /** Missing when it is checked out nowhere. */
  files: filesState.optional(),
  /** The same, only where another branch than the main one is checked out. */
  aside: filesState.optional(),
});
export type CommitFacts = z.infer<typeof commitFacts>;

const branch = z.string().min(1).max(1024);
/** What a repository is called where it is, such as "me/app". Only plain letters. */
const repository = z.string().regex(/^[\w.-]{1,100}\/[\w.-]{1,100}$/);
export const folderFacts = z.strictObject({
  /** The linked folder. */
  id: z.uuid(),
  /** Why nothing of it could be read. */
  why: unsure.optional(),
  /** The branch it was compared with. */
  main: branch.optional(),
  /**
   * Where that branch's remote is, written the same way for each folder, without a user's name or
   * a key. It only tells whether two are about the same one, and no answer holds it.
   */
  address: z.string().min(1).max(2048).optional(),
  repo: repository.optional(),
  /**
   * What the remotes are called: all on GitHub, another one, or several. One that is a folder on
   * this computer isn't among them. Missing without any.
   */
  remote: z.enum(["github", "one", "several"]).optional(),
  /** It has none but one that is a folder. */
  near: z.literal(true).optional(),
  /** When this computer last heard from the remote about its main branch, if that can be told. */
  heard: z.int().nonnegative().optional(),
  /** The main branch of the repository this one was copied from, which its remote "upstream" says. */
  source: z
    .strictObject({
      main: branch,
      address: z.string().min(1).max(2048).optional(),
      repo: repository.optional(),
      heard: z.int().nonnegative().optional(),
    })
    .optional(),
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

/** What Hub can say of one issue's commit. packages/core/mergedWords.ts puts it in words. */
export const commitRow = z.strictObject({
  item: z.uuid(),
  /** The start of its ID, or all of what was written when that fits several. */
  commit: commitName,
  /** The main branch of the remote, and where that doesn't say, the one on this computer. */
  main: z.enum([
    /** The commit is in it, or every file it changed went in just as it left them. */
    "in",
    "same",
    /** GitHub said that the pull request with this commit was merged into it. */
    "pull",
    /** The same two, but only in the main branch on this computer. */
    "here",
    "sameHere",
    "no",
    /** Only some of its files aren't in it. */
    "part",
    /** It went in, and all of it was taken out again. */
    "undone",
    "unsure",
  ]),
  /** Why Hub can't tell, or can't tell more than what is so on this computer. */
  why: unsure.optional(),
  /** The branch's name, when it can be shown. */
  branch: z.string().min(1).max(60).optional(),
  /** When its files went in, for what is there as another commit. */
  came: z.int().nonnegative().optional(),
  /** The issue is in Review, so nobody should merge anything yet. */
  waits: z.literal(true).optional(),
  /** The folder that says it is in, and one with another remote whose main branch doesn't. */
  folder: z.uuid().optional(),
  other: z
    .strictObject({
      folder: z.uuid(),
      branch: z.string().min(1).max(60).optional(),
      main: z.enum(["no", "unsure"]),
    })
    .optional(),
  /**
   * The repository this one was copied from, by its name: whether its main branch is the one that
   * has it, or lacks what the project's own has. `repo` is then what that one is called.
   */
  source: z
    .strictObject({ repo: repository.optional(), is: z.enum(["in", "no", "unsure"]) })
    .optional(),
  repo: repository.optional(),
  /** No branch of a remote has it, or there is no remote at all. */
  away: z.enum(["remote", "alone", "unsure"]).optional(),
  /**
   * Of folders that are at this very commit. In Done only of those on another branch than the main
   * one, since in that one they are most likely later work.
   */
  files: z.enum(["changed", "new", "both", "unlinked", "unsure"]).optional(),
  /** Files wait there after all, so Hub doesn't say that nothing is left to do. */
  later: z.literal(true).optional(),
  remote: folderFacts.shape.remote,
  near: folderFacts.shape.near,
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
  /**
   * For one issue what Hub knows of its commit. For a project the issues with something missing and
   * then those where Hub can't tell, each with those handed in last first.
   */
  rows: commitRow.array().max(commitLimits.issues),
  /** How many of the finished issues name a commit that Hub looked for. */
  looked: z.int().nonnegative(),
  finished: z.int().nonnegative(),
  /** How many older ones it left out, because there are too many. */
  more: z.int().nonnegative(),
  /** No Git folder is linked. */
  none: z.literal(true).optional(),
  /** None of them could be read, and why. */
  why: unsure.optional(),
  /** None of them has a remote. The list says it once, and the issue says it itself. */
  alone: z.literal(true).optional(),
  near: folderFacts.shape.near,
  /** When Hub read the folders. */
  at: z.int().nonnegative().optional(),
  /** The remotes, and when this computer last heard from the one it heard from longest ago. */
  remote: folderFacts.shape.remote,
  heard: folderFacts.shape.heard,
});
export type CommitsResult = z.infer<typeof commitsResult>;
