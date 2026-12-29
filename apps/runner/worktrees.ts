import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { command, type Reply } from "./command";
import { findProgram } from "./find";
import { branchOf } from "./programs";
import type { ProjectSettings } from "./settings";

/**
 * A folder for each run (B122). Git is started without a shell and with the repository's hooks
 * off, and it never fetches, pushes, merges or deletes a branch.
 */
/** A worktree the runner made. Only one that is written down like this is ever removed (rule 10). */
export type Made = {
  path: string;
  /** The project's folder and main branch. */
  folder: string;
  base: string;
  key: string;
  /** The item's ID, to know whether a run still needs it. */
  id: string;
  kind: "work" | "check";
  /** Where a check began. Something committed on top of it is kept. */
  at?: string;
};
/** Git said no, or a folder is not what it should be. Its message is for the owner. */
export class WorktreeError extends Error {}

type Git = (folder: string, args: string[], whole?: boolean) => Promise<Reply>;
/**
 * Git for one state folder. `noHooks` is a folder that never exists, so no hook is found there, and
 * Git itself is never taken from a folder in `never`.
 */
const gitWithout =
  (noHooks: string, stop: AbortSignal, never: readonly string[]): Git =>
  (folder, args, whole) => {
    const env: NodeJS.ProcessEnv = {};
    // What points Git at another repository would send this to the wrong place.
    for (const [name, value] of Object.entries(process.env))
      if (!/^GIT_/i.test(name)) env[name] = value;
    return command(
      "git",
      ["-C", folder, "-c", `core.hooksPath=${noHooks}`, "-c", "core.fsmonitor=false", ...args],
      {
        env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
        // A first checkout of a large repository takes a while.
        timeout: 600_000,
        stop,
        whole,
        never,
      },
    );
  };
/** Where a path leads, also when the folder itself was deleted. */
const real = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(real(up), basename(path));
  }
};
const same = (a: string, b: string) =>
  process.platform === "win32"
    ? real(a).toLowerCase() === real(b).toLowerCase()
    : real(a) === real(b);

/** `half` as long as Git is still making it, and for good when it was ended in that. */
type Listed = { path: string; branch?: string; half?: boolean };
async function listed(git: Git, folder: string): Promise<Listed[]> {
  const { ok, out } = await git(folder, ["worktree", "list", "--porcelain", "-z"]);
  if (!ok) throw new WorktreeError("Git can't list the worktrees of the project's folder.");
  const all: Listed[] = [];
  for (const line of out.split("\0")) {
    if (line.startsWith("worktree ")) all.push({ path: line.slice("worktree ".length) });
    const last = all.at(-1);
    if (last && line.startsWith("branch ")) last.branch = line.slice("branch ".length);
    if (last && line === "locked initializing") last.half = true;
  }
  return all;
}
const commitIn = async (git: Git, folder: string, ref: string) => {
  const { ok, out } = await git(folder, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  return ok ? out.trim() : undefined;
};
const head = (branch: string) => `refs/heads/${branch}`;
/** Whether nothing in a worktree is uncommitted. When Git can't say, it isn't clean. */
async function clean(git: Git, path: string) {
  const { ok, out } = await git(path, ["status", "--porcelain", "--untracked-files=all"]);
  return ok && !out.trim();
}

/** `never` are the folders where agents work, the projects' own among them. */
export function worktrees(state: string, make = true, never: readonly string[] = [state]) {
  const root = join(state, "worktrees");
  if (make) mkdirSync(root, { recursive: true, mode: 0o700 });
  const stopped = new AbortController();
  const git = gitWithout(join(root, "no-hooks"), stopped.signal, never);
  const commitOf = (folder: string, ref: string) => commitIn(git, folder, ref);
  /** Git may still be at work in it from an earlier start, or was ended before it was done. */
  const notHalf = (one: Listed | undefined, key: string) => {
    if (one?.half)
      throw new WorktreeError(
        `The worktree of ${key} is only half made. docs/runner.md says how to remove it.`,
      );
  };
  return {
    /** Waits for Git no longer, because the runner stops. It starts no other command either. */
    stop: () => stopped.abort(),
    /** Where an item's work is done. */
    workPath: (key: string) => join(root, key),
    checkPath: (key: string, run: string) => join(root, `${key}-check-${run.slice(0, 8)}`),
    /** The worktree of an item's work, made when it is missing and used again when it is there. */
    async work({ folder, base }: ProjectSettings, key: string) {
      const path = join(root, key);
      const branch = head(branchOf(key));
      const all = await listed(git, folder);
      const here = all.find((w) => same(w.path, path));
      // Also when its folder was deleted by hand, since Git goes by what it wrote down itself.
      notHalf(here, key);
      if (existsSync(path)) {
        if (here?.branch === branch) return path;
        throw new WorktreeError(
          here
            ? `The worktree of ${key} is on another branch than ${branchOf(key)}.`
            : `A folder that isn't a worktree of the project is where the worktree of ${key} should be.`,
        );
      }
      if (all.some((w) => w.branch === branch && w !== here))
        throw new WorktreeError(`${branchOf(key)} is checked out in another folder.`);
      const there = await commitOf(folder, branch);
      if (!there && !(await commitOf(folder, head(base))))
        throw new WorktreeError(`The project's folder has no branch ${base}.`);
      // With -f only when our own folder was deleted by hand and Git still knows it.
      const { ok } = await git(folder, [
        "worktree",
        "add",
        ...(here ? ["-f"] : []),
        ...(there ? ["--", path, branchOf(key)] : ["-b", branchOf(key), "--", path, head(base)]),
      ]);
      if (!ok) throw new WorktreeError(`Git can't make a worktree for ${key}.`);
      return path;
    },
    /** A worktree to check an item's work in, on no branch, at the work or else at the main branch. */
    async check({ folder, base }: ProjectSettings, key: string, run: string) {
      const path = this.checkPath(key, run);
      const all = await listed(git, folder);
      const here = all.find((w) => same(w.path, path));
      notHalf(here, key);
      if (existsSync(path)) {
        const at = here && (await commitOf(path, "HEAD"));
        if (at) return { path, at };
        throw new WorktreeError(`There's already a folder where the review of ${key} would go.`);
      }
      const at =
        (await commitOf(folder, head(branchOf(key)))) ?? (await commitOf(folder, head(base)));
      if (!at) throw new WorktreeError(`The project's folder has no branch ${base}.`);
      const { ok } = await git(folder, ["worktree", "add", "--detach", "--", path, at]);
      if (!ok) throw new WorktreeError(`Git can't make a worktree to review ${key}.`);
      return { path, at };
    },
    /**
     * An empty folder for a coordinator, which works on no files. Codex starts only in a Git
     * repository, so it gets an empty one, instead of a flag that turns its check off.
     */
    async empty(run: string, repository: boolean) {
      const path = join(state, "empty", run);
      mkdirSync(path, { recursive: true, mode: 0o700 });
      if (repository && !existsSync(join(path, ".git"))) await git(path, ["init", "--quiet"]);
      return path;
    },
    /**
     * Removes a worktree the runner made when nothing in it can be lost: nothing uncommitted,
     * and every commit in the main branch, or none since the check began. Its branch stays.
     * Gives false when it stays.
     */
    async remove(made: Made): Promise<boolean> {
      const { path, folder, base, kind, at, key } = made;
      const all = await listed(git, folder);
      if (!existsSync(path)) return true;
      const here = all.find((w) => same(w.path, path));
      // No longer what the runner made, so it isn't the runner's to remove.
      if (!here) return false;
      const now = await commitOf(path, "HEAD");
      if (!now || !(await clean(git, path))) return false;
      if (kind === "check") {
        if (now !== at) return false;
      } else {
        const tip = await commitOf(folder, head(branchOf(key)));
        for (const commit of new Set([now, tip ?? now]))
          if (!(await git(folder, ["merge-base", "--is-ancestor", commit, head(base)])).ok)
            return false;
      }
      return (await git(folder, ["worktree", "remove", "--", path], true)).ok;
    },
    /** Removes a coordinator's folder, unless something was put in it. */
    leave(run: string) {
      const path = join(state, "empty", run);
      try {
        if (readdirSync(path).every((name) => name === ".git"))
          rmSync(path, { recursive: true, force: true });
      } catch {
        // It is gone already, or in use. docs/runner.md says how to clean up.
      }
    },
    /** What is wrong with a project's folder, for the owner, or nothing. */
    async wrong({ id, folder, base }: ProjectSettings) {
      const { why } = findProgram("git", process.env, never);
      if (why) return `${why} Install Git, or add its folder to your PATH.`;
      if (!existsSync(folder)) return `The folder of project ${id} isn't there: ${folder}`;
      if (!(await git(folder, ["rev-parse", "--git-dir"])).ok)
        return `The folder of project ${id} isn't a Git repository: ${folder}`;
      return (await commitOf(folder, head(base)))
        ? undefined
        : `The folder of project ${id} has no branch ${base}. Set base to its main branch.`;
    },
  };
}
export type Worktrees = ReturnType<typeof worktrees>;
