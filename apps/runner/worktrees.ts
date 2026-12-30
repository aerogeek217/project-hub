import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";
import {
  asCommitted,
  changedSettings,
  type Files,
  filesIn,
  inside,
  isSettings,
  isTooMuch,
  settingsFolder,
  TooMuch,
} from "./agentFiles";
import { command, type Reply } from "./command";
import { findProgram } from "./find";
import { askPrograms, gitEnv, gitWords, nowhere, type Programs, programsIn, shown } from "./git";
import { branchOf } from "./programs";
import type { ProjectSettings } from "./settings";

/**
 * A folder for each run (B122). Git is started without a shell and starts nothing itself that a
 * repository names (B212), and it never fetches, pushes, merges or deletes a branch.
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
  /** The commit a check began at. Something committed on top of it is kept. */
  at?: string;
};
/**
 * Git said no, or a folder is not what it should be. Its message is for the owner. One that `stays` is
 * the same at the next try, until one of the things in `stand` is another.
 */
export class WorktreeError extends Error {
  /** A worktree was made for this and removed again, so it isn't worth another try at once. */
  made = false;
  constructor(
    message: string,
    readonly stays = false,
  ) {
    super(message);
  }
}

type Git = (
  folder: string,
  args: string[],
  o?: { whole?: boolean; input?: string; bytes?: boolean },
) => Promise<Reply>;
/** Git itself is never taken from a folder in `never`. */
const gitWithout =
  (stop: AbortSignal, never: readonly string[]): Git =>
  (folder, args, o) =>
    command("git", ["-C", folder, ...gitWords, ...args], {
      // A first checkout of a large repository takes a while.
      ...{ env: gitEnv(), timeout: 600_000, stop, never, ...o },
    });
/** What Git's settings start in a folder. A command that reads or writes files there goes after `off`. */
async function programs(git: Git, folder: string): Promise<Programs> {
  const { ok, out } = await git(folder, askPrograms);
  if (!ok) throw new WorktreeError("Git can't read the project's Git settings.");
  const all = programsIn(out);
  if (all.why) throw new WorktreeError(all.why);
  return all;
}
/** Where a path leads, also when the folder itself was deleted. */
const real = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(real(up), basename(path));
  }
};
const windows = process.platform === "win32";
/**
 * Whether `one`, which Git says, is the runner's own path. Windows is asked only about one on the same
 * drive. Nothing else goes on until it has answered, and another computer may never do.
 */
const same = (one: string, own: string) => {
  const at = real(own);
  if (!windows) return real(one) === at;
  const drive = (path: string) => path.slice(0, 2).replaceAll("\\", "/").toLowerCase();
  if (drive(one) !== drive(own) && drive(one) !== drive(at)) return false;
  return real(one).toLowerCase() === at.toLowerCase();
};

/** `half` as long as Git is still making it, and for good when it was ended in that. */
type Listed = { path: string; head?: string; branch?: string; half?: boolean };
async function listed(git: Git, folder: string): Promise<Listed[]> {
  const { ok, out } = await git(folder, ["worktree", "list", "--porcelain", "-z"]);
  if (!ok) throw new WorktreeError("Git can't list the worktrees of the project's folder.");
  const all: Listed[] = [];
  for (const line of out.split("\0")) {
    if (line.startsWith("worktree ")) all.push({ path: line.slice("worktree ".length) });
    const last = all.at(-1);
    if (last && line.startsWith("HEAD ")) last.head = line.slice("HEAD ".length);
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
async function clean(git: Git, path: string, off: string[]) {
  // To look into a submodule Git would go by the settings in there.
  const how = ["--porcelain", "--untracked-files=all", "--ignore-submodules=dirty"];
  const { ok, out } = await git(path, [...off, "status", ...how]);
  return ok && !out.trim();
}
/**
 * Whether a file of attributes has a line like this one. An agent can write anything there and name
 * any path, and to read a pipe or from another computer would hold up the whole runner. So what isn't
 * a small file on a disk of this computer counts as having one.
 */
function says(file: string, what: RegExp) {
  if (windows && !/^[a-z]:[\\/]/i.test(file)) return true;
  const is = lstatSync(file, { throwIfNoEntry: false });
  if (!is) return false;
  // Node calls a pipe of Windows a file too, but only a disk has a number.
  if (!is.isFile() || (windows && !is.dev) || is.size > 100_000) return true;
  return what.test(readFileSync(file, "utf8"));
}
/** How a file is that an agent may have named, without opening it. */
function looks(file: string) {
  if (!file || (windows && !/^[a-z]:[\\/]/i.test(file))) return "";
  try {
    const is = lstatSync(file, { throwIfNoEntry: false });
    return is ? `${is.size} ${is.mtimeMs}` : "";
  } catch {
    return "";
  }
}
/**
 * Whether Git answers from the project when it's asked in a worktree, with what all of them share and
 * with the worktree's own part. A file in there says where both are, and an agent can write in it.
 */
async function leadsTo(git: Git, folder: string, path: string) {
  const ask = ["rev-parse", "--path-format=absolute", "--git-common-dir", "--git-dir"];
  const [own, one] = [await git(folder, ask), await git(path, ask)];
  const [common = ""] = own.out.trim().split(/\r?\n/);
  const [to = "", at = ""] = one.out.trim().split(/\r?\n/);
  // Its own part is in the project as well. Otherwise the list of its files can be anybody's.
  return own.ok && one.ok && same(to, common) && same(dirname(at), join(common, "worktrees"));
}
/** The files of a commit. */
async function files(git: Git, folder: string, commit: string): Promise<Files> {
  const { ok, out } = await git(folder, ["ls-tree", "-r", "-z", "--full-tree", commit]);
  if (!ok) throw new WorktreeError("Git can't list the files of the project.");
  return filesIn(out);
}
/**
 * A commit needs a filter when some file has one that the settings know, such as Git LFS. Without it
 * that file would be wrong in the worktree, so there is none then. An unknown one Git leaves out too.
 */
async function withoutFilters(git: Git, folder: string, commit: string, has: Files) {
  const { filters, off } = await programs(git, folder);
  if (!filters.size || !has.size) return off;
  const ask = ["check-attr", "-z", `--source=${commit}`, "--stdin", "filter"];
  const { ok, out } = await git(folder, ask, { input: [...has.keys()].join("\0") });
  if (!ok) throw new WorktreeError("Git can't say which filters the project's files need.");
  // Three words for each file: its name, `filter` and which one.
  const needs = out.split("\0").find((word, i) => i % 3 === 2 && filters.has(word));
  if (needs !== undefined)
    throw new WorktreeError(
      `Some files need the Git filter “${shown(needs)}”. The runner starts no filters, because an agent could have changed them, and without it those files would be wrong.`,
    );
  return off;
}

/** `never` are the folders where agents work, the projects' own among them. */
export function worktrees(state: string, make = true, never: readonly string[] = [state]) {
  const root = join(state, "worktrees");
  if (make) mkdirSync(root, { recursive: true, mode: 0o700 });
  const stopped = new AbortController();
  const git = gitWithout(stopped.signal, never);
  const commitOf = (folder: string, ref: string) => commitIn(git, folder, ref);
  /** Git may still be at work in it from an earlier start, or was ended before it was done. */
  const notHalf = (one: Listed | undefined, key: string) => {
    if (one?.half)
      throw new WorktreeError(
        `The worktree of ${key} is only half made. docs/runner.md says how to remove it.`,
      );
  };
  type Began = { at: string; files: Files };
  const leftOut = (name: string, where: string, stays: boolean) =>
    new WorktreeError(
      `The sparse checkout ${where} leaves out ${shown(name)}, which agents start with. Add its folder to it with git sparse-checkout add.`,
      stays,
    );
  /** Whether a commit alone has more settings than the runner compares. */
  const tooMuch = async (folder: string, has: Files) => {
    const hashes = [...has].flatMap(([name, hash]) => (isSettings(name) ? hash : []));
    if (!hashes.length) return false;
    const ask = ["cat-file", "--batch-check=%(objectsize)"];
    const { ok, out } = await git(folder, ask, { input: `${hashes.join("\n")}\n` });
    if (!ok) throw new WorktreeError("Git can't say how large the files of the project are.");
    return isTooMuch(
      has,
      out.split("\n").reduce((sum, size) => sum + (Number(size) || 0), 0),
    );
  };
  const most = "more than 1,000 files, 20 MB or 20 folders in each other";
  const tooMuchOn = (base: string) =>
    `The branch ${base} itself has ${most} in .claude and the other folders with settings that agents start with, and the runner doesn't compare that many. Move what isn't a setting out of there, such as large files.`;
  /**
   * Adds the settings to the sparse checkout of a new worktree. An agent without them would start with
   * other limits than the owner's, and nobody can say whether the owner or an agent chose what is left
   * out. Only in a new one, since Git would follow a link that an agent has put into its own.
   */
  const withSettings = async (path: string, names: string[]) => {
    const { off } = await programs(git, path);
    const ask = ["config", "--type=bool", "--get", "core.sparseCheckoutCone"];
    const cone = (await git(path, ask)).out.trim() === "true";
    const folders = [".claude", ".codex", ".agents", ".gemini"];
    // In cone mode it takes whole folders, and has all files at the top anyway. Else it takes
    // patterns, which count at any depth.
    const add = cone
      ? new Set([...folders, ...names.map(settingsFolder).filter((name) => name !== ".")])
      : [...folders.map((name) => `${name}/`), ".mcp.json"];
    const mode = ["-c", `core.sparseCheckoutCone=${cone}`];
    const words = [...off, ...mode, "sparse-checkout", "add", "--skip-checks", "--stdin"];
    const { ok } = await git(path, words, { input: `${[...add].join("\n")}\n` });
    const gone = names.find((name) => !existsSync(join(path, name)));
    if (gone !== undefined) throw leftOut(gone, "of the project", ok);
  };
  /**
   * Those of the files that aren't just as Git writes the owner's: with an ident, an encoding or line
   * ends by the .gitattributes of the same commit. What the work has in its own doesn't count, so Git
   * is asked in the project's folder. The other way round, from the file to its hash, Git would leave
   * out whatever stands in an ident. `failed` says that Git gave no answer to something.
   */
  const otherThanGitWrites = async (
    folder: string,
    path: string,
    names: string[],
    were: Began[],
  ) => {
    const { off } = await programs(git, folder);
    let failed = false;
    const asks: Git = async (...args) => {
      const reply = await git(...args);
      failed ||= !reply.ok;
      return reply;
    };
    const real = new Map<string, Promise<boolean>>();
    /** Git makes sure here that it has the right file under that hash, and doesn't when it writes it. */
    const isReal = (blob: string) => {
      const words = ["rev-parse", "--verify", "--quiet", `${blob}^{blob}`];
      const ok = real.get(blob) ?? asks(folder, words).then((reply) => reply.ok);
      real.set(blob, ok);
      return ok;
    };
    const same = async (name: string, { at, files }: Began) => {
      const blob = files.get(name);
      if (!blob) return false;
      const above = name.split("/").map((_, i, all) => all.slice(0, i).join("/"));
      for (const one of above) {
        const attributes = files.get(posix.join(one, ".gitattributes"));
        if (attributes && !(await isReal(attributes))) return false;
      }
      if (!(await isReal(blob))) return false;
      const by = ["-c", `core.attributesFile=${nowhere}`, `--attr-source=${at}`];
      const words = [...off, ...by, "cat-file", "--filters", `--path=${name}`, blob];
      const { ok, out } = await asks(folder, words, { bytes: true });
      return ok && Buffer.from(out, "latin1").equals(readFileSync(join(path, name)));
    };
    const others: string[] = [];
    const look = async (name: string) => {
      for (const one of were) if (await same(name, one)) return;
      others.push(name);
    };
    // Git is started for each file, so a few at a time.
    for (let i = 0; i < names.length; i += 8) await Promise.all(names.slice(i, i + 8).map(look));
    return { others: others.sort(), failed };
  };
  /**
   * Refuses work that changed what an agent program reads as its settings, since the next agent would
   * start among them: in a commit, or in the worktree when there is one. What is on the main branch by
   * now is the owner's word too. One that is `new` has nothing yet that Git may ignore, such as packages.
   */
  const sameSettings = async (
    { folder, base }: ProjectSettings,
    key: string,
    commit: string,
    now: Files | string,
    isNew = false,
  ) => {
    const main = await commitOf(folder, head(base));
    if (!main) throw new WorktreeError(`The project's folder has no branch ${base}.`);
    const { ok, out } = await git(folder, ["merge-base", commit, main]);
    const were: Began[] = [];
    for (const at of new Set([main, ok ? out.trim() : main]))
      were.push({ at, files: await files(git, folder, at) });
    const where = typeof now === "string" && !isNew ? `, in ${now}` : "";
    const refuse = (message: string, stays = true) => new WorktreeError(message, stays && !where);
    const ofMain = were[0]?.files ?? new Map();
    const refuseTooMuch = async () =>
      refuse(
        (await tooMuch(folder, ofMain))
          ? tooMuchOn(base)
          : `The settings that agents start with are ${most}, and the runner doesn't compare that many. Look at those of ${key}${where}.`,
      );
    const modules = new Set<string>();
    let left: string[] = [];
    let there: Parameters<typeof changedSettings>[1];
    if (typeof now === "string") {
      if (!isNew && !(await leadsTo(git, folder, now)))
        throw new WorktreeError(
          `The worktree of ${key} doesn't lead to the project any more. Run git worktree repair in the project's folder.`,
        );
      const list = async () => {
        const words = ["ls-files", "-t", "-z", "--cached", "--others"];
        const { ok, out } = await git(now, isNew ? words : [...words, "--exclude-standard"]);
        if (!ok) throw new WorktreeError(`Git can't list the files in the worktree of ${key}.`);
        return out.split("\0");
      };
      // Each name comes after a letter, which is an S for what a sparse checkout leaves out.
      let all = await list();
      const named = (letters: RegExp) =>
        all.flatMap((line) => (letters.test(line) ? line.slice(2) : [])).filter(isSettings);
      const theirs = (name: string) => were.some((one) => one.files.has(name));
      left = named(/^S/).filter(theirs);
      if (isNew && all.some((line) => line.startsWith("S "))) {
        await withSettings(now, left);
        // Whole folders may have come with them, so the names are new.
        all = await list();
      }
      // Git lists a submodule like a file, and it isn't one of the owner's files.
      for (const name of named(/^[^?]/)) if (!theirs(name)) modules.add(name);
      there = { folder: now, listed: all.map((line) => line.slice(2)) };
    } else there = now;
    let changed: string[];
    /** Whether another try would come to the same. */
    let sure = ok;
    try {
      const found = changedSettings(
        were.map((one) => one.files),
        there,
      );
      changed = found.changed;
      sure &&= !found.unread;
      const [some] = found.unsure;
      if (typeof now === "string" && some) {
        const unsure = (name: string, file: string) =>
          refuse(
            `The runner can't tell whether the work changed ${shown(name)}${where}, because ${file} has a say in how Git writes files. Move what it says to .gitattributes on ${base}.`,
          );
        // This one is in no commit, an agent can write there, and Git always goes by it.
        const ask = ["rev-parse", "--path-format=absolute", "--git-path", "info/attributes"];
        const own = await git(folder, ask);
        const free = own.ok && !says(own.out.trim(), /^[ \t]*[^ \t\r\n#]/m);
        if (!free && !changed.length) throw unsure(some, ".git/info/attributes in the project");
        const { others, failed } = free
          ? await otherThanGitWrites(folder, now, found.unsure, were)
          : { others: [], failed: false };
        sure &&= !failed;
        const [first, ...more] = others;
        if (first && !changed.length) {
          // Git's settings can name one more. It isn't asked above, but may be why the file is different.
          const [file = ""] = (await git(folder, ["var", "GIT_ATTR_GLOBAL"])).out.split(/\r?\n/);
          const how = /^[ \t]*[^#\s].*[ \t](?:ident|working-tree-encoding|eol)\b/m;
          if (file && says(file, how)) throw unsure(first, shown(file, 300));
        }
        if (first) changed = [...changed, first, ...more].sort();
      }
    } catch (error) {
      if (error instanceof WorktreeError) throw error;
      // It stops this item, and nothing else.
      if (error instanceof TooMuch) throw await refuseTooMuch();
      throw new WorktreeError(`The runner can't read the worktree of ${key}${where}.`);
    }
    const [first, ...more] = changed;
    // Before there is a folder, since it would only be made to be removed again.
    if (!first && typeof now !== "string" && (await tooMuch(folder, now)))
      throw await refuseTooMuch();
    if (
      first &&
      left.includes(first) &&
      typeof now === "string" &&
      inside(now, first) === undefined
    )
      throw leftOut(first, `in ${now}`, !where);
    if (first && typeof now === "string" && modules.has(first))
      if (inside(now, first)?.isDirectory())
        throw refuse(
          `The runner can't compare what is in ${shown(first)}${where}, because that is a submodule. Empty the folder first.`,
        );
    if (first)
      throw refuse(
        `The work changed settings that agents start with: ${shown(first)}${more.length ? ` and ${more.length} more` : ""}. Look at them first. If you want the change, commit the same files on ${base}. If you don't, undo it on the branch ${branchOf(key)}${where}.`,
        sure,
      );
  };
  /**
   * The same for a worktree that was only just made, since a commit doesn't say all of it: Windows can
   * take a folder CLAUDE~1 for `.claude`. One that is refused goes again.
   */
  const asMade = async (
    project: ProjectSettings,
    key: string,
    at: string,
    path: string,
    off: string[],
  ) => {
    try {
      await sameSettings(project, key, at, path, true);
    } catch (error) {
      const words = [...off, "worktree", "remove", "--force", "--", path];
      await git(project.folder, words, { whole: true });
      if (!(error instanceof WorktreeError)) throw error;
      const more = existsSync(path) ? ` The folder is still there: ${path}` : "";
      const why = new WorktreeError(`${error.message}${more}`, error.stays);
      why.made = true;
      throw why;
    }
  };
  /**
   * Git forgets a worktree also when it couldn't delete all of it, such as while a program has something
   * in there open. What is left goes too, once each file in there is one of the commit's.
   */
  const removeRest = async ({ path, folder, base, at, key }: Made) => {
    if (dirname(path) !== root || lstatSync(path).isSymbolicLink()) return false;
    const commit =
      at ?? (await commitOf(folder, head(branchOf(key)))) ?? (await commitOf(folder, head(base)));
    try {
      if (!commit || !(await asCommitted(path, await files(git, folder, commit)))) return false;
      await rm(path, { recursive: true, force: true });
      return true;
    } catch {
      // A program is still in there, or it can't be read. The runner tries again later.
      return false;
    }
  };
  const withoutGit = () => {
    const { why } = findProgram("git", process.env, never);
    return why && `${why} Install Git, or add its folder to your PATH.`;
  };
  return {
    /** Waits for Git no longer, because the runner stops. It starts no other command either. */
    stop: () => stopped.abort(),
    /** Where an item's work is done. */
    workPath: (key: string) => join(root, key),
    checkPath: (key: string, run: string) => join(root, `${key}-check-${run.slice(0, 8)}`),
    /**
     * What a refusal of an item hangs on: the commits of its branch and of the main branch, and what the
     * owner may have changed in the project's Git settings. A branch that isn't there yet starts at main.
     */
    async stand({ folder, base }: ProjectSettings, key: string) {
      const names = ["info/attributes", "info/sparse-checkout"].flatMap((one) => [
        "--git-path",
        one,
      ]);
      const [branch, main, settings, own, theirs] = await Promise.all([
        commitOf(folder, head(branchOf(key))),
        commitOf(folder, head(base)),
        git(folder, ["config", "--list", "-z"]),
        git(folder, ["rev-parse", "--path-format=absolute", ...names]),
        git(folder, ["var", "GIT_ATTR_GLOBAL"]),
      ]);
      const files = `${own.out}\n${theirs.out}`.split(/\r?\n/).map(looks);
      return JSON.stringify([branch ?? main, main, settings.out, ...files]);
    },
    /** The worktree of an item's work, made when it is missing and used again when it is there. */
    async work(project: ProjectSettings, key: string) {
      const { folder, base } = project;
      const path = join(root, key);
      const branch = head(branchOf(key));
      const all = await listed(git, folder);
      const here = all.find((w) => same(w.path, path));
      // Also when its folder was deleted by hand, since Git goes by what it wrote down itself.
      notHalf(here, key);
      if (existsSync(path)) {
        if (here?.branch === branch) {
          const at = (await commitOf(folder, branch)) ?? head(base);
          await sameSettings(project, key, at, path);
          return path;
        }
        throw new WorktreeError(
          here
            ? `The worktree of ${key} is on another branch than ${branchOf(key)}.`
            : `A folder that isn't a worktree of the project is where the worktree of ${key} should be.`,
        );
      }
      if (all.some((w) => w.branch === branch && w !== here))
        throw new WorktreeError(`${branchOf(key)} is checked out in another folder.`);
      const there = await commitOf(folder, branch);
      const from = there ?? (await commitOf(folder, head(base)));
      if (!from) throw new WorktreeError(`The project's folder has no branch ${base}.`);
      const has = await files(git, folder, from);
      const off = await withoutFilters(git, folder, from, has);
      await sameSettings(project, key, from, has);
      // With -f only when our own folder was deleted by hand and Git still knows it.
      const { ok } = await git(folder, [
        ...off,
        "worktree",
        "add",
        ...(here ? ["-f"] : []),
        ...(there ? ["--", path, branchOf(key)] : ["-b", branchOf(key), "--", path, head(base)]),
      ]);
      if (!ok) throw new WorktreeError(`Git can't make a worktree for ${key}.`);
      await asMade(project, key, from, path, off);
      return path;
    },
    /**
     * A worktree to check an item's work in, on no branch, at the work or else at the main branch.
     * `making` hears the commit right before there is one, so that it can be noted down first.
     */
    async check(project: ProjectSettings, key: string, run: string, making?: (at: string) => void) {
      const { folder, base } = project;
      const path = this.checkPath(key, run);
      const all = await listed(git, folder);
      const here = all.find((w) => same(w.path, path));
      notHalf(here, key);
      if (existsSync(path)) {
        const at = here?.head && (await commitOf(folder, here.head));
        if (at) {
          await sameSettings(project, key, at, path);
          return { path, at };
        }
        throw new WorktreeError(`There's already a folder where the review of ${key} would go.`);
      }
      const at =
        (await commitOf(folder, head(branchOf(key)))) ?? (await commitOf(folder, head(base)));
      if (!at) throw new WorktreeError(`The project's folder has no branch ${base}.`);
      const has = await files(git, folder, at);
      const off = await withoutFilters(git, folder, at, has);
      await sameSettings(project, key, at, has);
      making?.(at);
      const { ok } = await git(folder, [...off, "worktree", "add", "--detach", "--", path, at]);
      if (!ok) throw new WorktreeError(`Git can't make a worktree to review ${key}.`);
      await asMade(project, key, at, path, off);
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
     * Gives false when it stays. One that is `used` goes only when it's no worktree any more.
     */
    async remove(made: Made, used = false): Promise<boolean> {
      const { path, folder, base, kind, at, key } = made;
      const all = await listed(git, folder);
      if (!existsSync(path)) return true;
      const here = all.find((w) => same(w.path, path));
      if (!here) return removeRest(made);
      // No longer what the runner made, so it isn't the runner's to remove.
      if (used || !here.head || !(await leadsTo(git, folder, path))) return false;
      const now = await commitOf(folder, here.head);
      // Git looks at the files once more before it removes them, by the settings in there.
      const { off } = await programs(git, path);
      if (!now || !(await clean(git, path, off))) return false;
      if (kind === "check") {
        if (now !== at) return false;
      } else {
        const tip = await commitOf(folder, head(branchOf(key)));
        for (const commit of new Set([now, tip ?? now]))
          if (!(await git(folder, ["merge-base", "--is-ancestor", commit, head(base)])).ok)
            return false;
      }
      const words = [...off, "worktree", "remove", "--", path];
      return (await git(folder, words, { whole: true })).ok;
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
    /** Why no project can be used, for the owner, or nothing. */
    withoutGit,
    /** What is wrong with a project's folder, for the owner, or nothing. */
    async wrong({ id, folder, base }: ProjectSettings) {
      const none = withoutGit();
      if (none) return none;
      if (!existsSync(folder)) return `The folder of project ${id} isn't there: ${folder}`;
      if (!(await git(folder, ["rev-parse", "--git-dir"])).ok)
        return `The folder of project ${id} isn't a Git repository: ${folder}`;
      const at = await commitOf(folder, head(base));
      if (!at)
        return `The folder of project ${id} has no branch ${base}. Set base to its main branch.`;
      try {
        const has = await files(git, folder, at);
        await withoutFilters(git, folder, at, has);
        if (await tooMuch(folder, has)) throw new WorktreeError(tooMuchOn(base));
      } catch (error) {
        if (!(error instanceof WorktreeError)) throw error;
        return `The runner can't work in project ${id}. ${error.message}`;
      }
      return undefined;
    },
  };
}
export type Worktrees = ReturnType<typeof worktrees>;
