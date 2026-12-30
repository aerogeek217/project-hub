import { randomBytes } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { rename, statfs } from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";
import {
  asCommitted,
  changedSettings,
  type Files,
  filesIn,
  inside,
  isBlob,
  isEmpty,
  isSettings,
  isTooMuch,
  leadsAway,
  pointerBytes,
  readPointer,
  settingsFolder,
  sha256,
  TooMuch,
} from "./agentFiles";
import type { Reply } from "./command";
import { erase } from "./erase";
import { findProgram } from "./find";
import { nowhere, shown } from "./git";
import { fill, type Large, LargeError, stored } from "./large";
import {
  type Git,
  gitWithout,
  isNear,
  isSmall,
  type Own,
  ownGit,
  programs,
  WorktreeError,
  windows,
} from "./ownGit";
import { branchOf } from "./programs";
import type { ProjectSettings } from "./settings";

export { WorktreeError };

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
/** Where a path leads, also when the folder itself was deleted. */
const real = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    const up = dirname(path);
    return up === path ? path : join(real(up), basename(path));
  }
};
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

/**
 * `half` as long as Git is still making it, and for good when it was ended in that. Such a one is `locked`
 * as well, and so is one that the owner wants to keep.
 */
type Listed = { path: string; head?: string; branch?: string; half?: boolean; locked?: boolean };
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
    if (last && /^locked(?: |$)/.test(line)) last.locked = true;
  }
  return all;
}
const commitIn = async (git: Git, folder: string, ref: string) => {
  const { ok, out } = await git(folder, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  return ok ? out.trim() : undefined;
};
const head = (branch: string) => `refs/heads/${branch}`;
/**
 * Whether a file of attributes has a line like this one. An agent can write anything there and name
 * any path, so what isn't a small file on a disk of this computer counts as having one.
 */
function says(file: string, what: RegExp) {
  if (isNear(file) && !lstatSync(file, { throwIfNoEntry: false })) return false;
  return !isSmall(file, 100_000) || what.test(readFileSync(file, "utf8"));
}
/** How a file is that an agent may have named, without opening it. */
function looks(file: string) {
  if (!file || !isNear(file)) return "";
  try {
    const is = lstatSync(file, { throwIfNoEntry: false });
    return is ? `${is.size} ${is.mtimeMs} ${is.ctimeMs}` : "";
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
 * What small files of the project have in them, by hash. Those that are larger or gone are left out.
 * `null` is for one that has something else in it than its hash says, which Git doesn't notice.
 */
async function smallFiles(git: Git, folder: string, hashes: string[]) {
  const all = new Map<string, string | null>();
  const ask = async (words: string[], names: string[]) => {
    const o = { input: `${names.join("\n")}\n`, bytes: true };
    const { ok, out } = await git(folder, ["cat-file", ...words], o);
    if (!ok) throw new WorktreeError("Git can't read the files of the project.");
    return out;
  };
  if (!hashes.length) return all;
  const sizes = await ask(["--batch-check=%(objectname) %(objectsize)"], [...new Set(hashes)]);
  const small = sizes.split("\n").flatMap((line) => {
    const [name = "", size = ""] = line.split(" ");
    return /^\d+$/.test(size) && Number(size) < pointerBytes ? name : [];
  });
  if (!small.length) return all;
  let out = await ask(["--batch=%(objectname) %(objectsize)"], small);
  while (out) {
    const end = out.indexOf("\n");
    const [name = "", size = ""] = out.slice(0, end).split(" ");
    const text = out.slice(end + 1, end + 1 + Number(size));
    if (end < 0 || !/^\d+$/.test(size))
      throw new WorktreeError("Git can't read the files of the project.");
    all.set(name, isBlob(Buffer.from(text, "latin1"), name) ? text : null);
    out = out.slice(end + 2 + Number(size));
  }
  return all;
}
/**
 * What a commit needs of the filters that the settings know: `lfs` are the files for Git LFS, and `needs`
 * is another one that some file has. An unknown one Git leaves out.
 */
async function filtersFor(git: Git, folder: string, commit: string, has: Files) {
  const { filters, off } = await programs(git, folder);
  // Among the settings of agents a pointer always is one, whatever the project says by now.
  const settings = [...has.keys()].filter(isSettings);
  if (!filters.size || !has.size) return { off, lfs: settings };
  const ask = ["check-attr", "-z", `--source=${commit}`, "--stdin", "filter"];
  const { ok, out } = await git(folder, ask, { input: [...has.keys()].join("\0") });
  if (!ok) throw new WorktreeError("Git can't say which filters the project's files need.");
  // Three words for each file: its name, `filter` and which one.
  const words = out.split("\0");
  const needs = words.find((word, i) => i % 3 === 2 && filters.has(word) && word !== "lfs");
  const isLfs = (name: string, i: number) => i % 3 === 0 && !!name && words[i + 2] === "lfs";
  const lfs = filters.has("lfs") ? words.filter(isLfs) : [];
  return { off, lfs: [...new Set([...settings, ...lfs])], needs };
}
/**
 * Without its filter a file would be wrong in the worktree, so there is none then. What Git LFS does the
 * runner can do itself.
 */
async function withoutFilters(git: Git, folder: string, commit: string, has: Files) {
  const { off, lfs, needs } = await filtersFor(git, folder, commit, has);
  if (needs !== undefined)
    throw new WorktreeError(
      `Some files need the Git filter “${shown(needs)}”. The runner starts no filters, because an agent could have changed them, and without it those files would be wrong.`,
    );
  return { off, lfs };
}
/** What Git says about a line in a list of patterns or attributes. It leaves out that line and goes on. */
const ofLists =
  /^(?:warning: (?:unrecognized (?:negative )?pattern|disabling cone pattern matching|your sparse-checkout file may|ignoring overly l|negative patterns are)|use '\\!' for |(?!warning: |error: |fatal: ).* (?:is not a valid attribute name|not allowed): .*:\d+$)/i;
/**
 * Whether Git warned of something else. What it can't open it leaves out of its answer, and only a warning
 * says so. So after one that isn't known here nobody can say that nothing is missing. A hint is advice.
 */
const isBlind = ({ said = "" }: Reply) =>
  said.split(/\r?\n/).some((line) => line && !line.startsWith("hint: ") && !ofLists.test(line));
/** Windows has files with longer paths than Git opens by itself, and it should see those too. */
const longToo = ["-c", "core.longpaths=true"];
/**
 * A file's name for a line that the owner reads. An agent may have made it up, and one that isn't plain
 * could pass for a part of the sentence.
 */
const plainly = (name: string) =>
  /^[\w.+/-]{1,100}$/.test(name) ? name : "a file with an unusual name";
/** Free space on the disk of a folder, for this user. */
const freeOn = async (folder: string) => {
  const { bavail, bsize } = await statfs(folder);
  return bavail * bsize;
};
/** The runner stops when it can't write its notes, so large files leave this much. */
const reserve = 1_000_000_000;

/** `never` are the folders where agents work, the projects' own among them. */
export function worktrees(
  state: string,
  make = true,
  never: readonly string[] = [state],
  free = freeOn,
) {
  const root = join(state, "worktrees");
  const stopped = new AbortController();
  if (make) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    // What an earlier start was ended in the middle of. Nobody waits for that, so only what is there now.
    for (const [folder, name] of [
      [root, /^\.gone-[0-9a-f]{8}$/],
      [join(state, "git"), /^own-/],
    ] as const)
      for (const one of existsSync(folder) ? readdirSync(folder) : [])
        if (name.test(one)) void erase(join(folder, one), stopped.signal);
  }
  const git = gitWithout(stopped.signal, never);
  const commitOf = (folder: string, ref: string) => commitIn(git, folder, ref);
  /** Git may still be at work in it from an earlier start, or was ended before it was done. */
  const notHalf = (one: Listed | undefined, key: string) => {
    if (one?.half)
      throw new WorktreeError(
        `The worktree of ${key} is only half made. docs/runner.md says how to remove it.`,
      );
  };
  /** Where the project's own Git data is, on this computer. */
  const commonOf = async (folder: string) => {
    const ask = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
    const { ok, out } = await git(folder, ask);
    const at = out.trim();
    if (!ok || !isNear(at))
      throw new WorktreeError("Git can't say where the project's .git folder is.");
    return at;
  };
  /** The large files among these, each of which the project has. Otherwise the owner reads which it hasn't. */
  const largeOf = async (
    folder: string,
    names: string[],
    has: Files,
    branch: string,
  ): Promise<Large[]> => {
    const texts = await smallFiles(
      git,
      folder,
      names.flatMap((name) => has.get(name) ?? []),
    );
    const all: Large[] = [];
    for (const name of names) {
      const text = texts.get(has.get(name) ?? "");
      // The settings are compared with the commit in the worktree, and the owner reads which it is.
      if (text === null && !isSettings(name))
        throw new WorktreeError(
          `The pointer that Git LFS needs for ${plainly(name)} isn't in the project's .git folder as it was committed.`,
        );
      const to = readPointer(text ?? "");
      if (to === "odd")
        throw new WorktreeError(
          `The runner can't read what Git LFS keeps for ${plainly(name)}, because it's in an old or unusual form.`,
        );
      if (to) all.push({ name, ...to });
    }
    if (!all.length) return all;
    const common = await commonOf(folder);
    const [first, ...more] = all.filter((one) => !stored(common, one));
    if (first)
      throw new WorktreeError(
        `A large file isn't on this computer yet: ${plainly(first.name)}${more.length ? ` and ${more.length} more` : ""}. Run git lfs fetch origin ${branch} in the project's folder.`,
      );
    return all;
  };
  /** Many names can stand for one large file, so a small commit is enough to fill a disk. */
  const fits = async (key: string, large: Large[]) => {
    const need = large.reduce((sum, { size }) => sum + size, 0);
    if (!need) return;
    const has = await free(root);
    if (need + reserve <= has) return;
    const size = (bytes: number) =>
      bytes < 1e9 ? `${Math.ceil(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
    throw new WorktreeError(
      `The large files of ${key} need ${size(need)}, and the disk with the worktrees has ${size(has)} free. The runner leaves at least 1 GB, so make room there first.`,
    );
  };
  /** There until a worktree is whole. No agent was in there yet. */
  const marked = (path: string) => join(root, `.new-${basename(path)}`);
  const unmark = (path: string) => rmSync(marked(path), { force: true });
  /**
   * A note that the runner itself is taking a worktree away. Without it, one that isn't in its place was
   * moved by somebody or is on a disk that isn't there, and is still needed.
   */
  const going = (path: string) => join(root, `.going-${basename(path)}`);
  const stays = (path: string) => rmSync(going(path), { force: true });
  /** For a worktree that is gone. If it fails, the next one there begins with its marks anew anyway. */
  const forget = (path: string) => {
    try {
      if (!existsSync(path)) {
        unmark(path);
        stays(path);
      }
    } catch {}
    return true;
  };
  /** Has Git make a worktree without its files. */
  const add = async (folder: string, path: string, off: string[], words: string[]) => {
    try {
      stays(path);
      writeFileSync(marked(path), "", { mode: 0o600 });
    } catch {
      throw new WorktreeError(`The runner can't write in ${root}. See if the disk is full.`);
    }
    const { ok } = await git(folder, [...off, "worktree", "add", "--no-checkout", ...words]);
    if (!ok) forget(path);
    return ok;
  };
  /** Puts the large files into a worktree in which nobody has worked. */
  const withLarge = async (folder: string, key: string, path: string, large: Large[]) => {
    const part = `${marked(path)}.part`;
    try {
      const common = large.length ? await commonOf(folder) : "";
      await fill({ folder: path, common, part }, large, stopped.signal);
    } catch (error) {
      rmSync(part, { force: true, maxRetries: 3 });
      throw new WorktreeError(
        error instanceof LargeError
          ? `The large file ${plainly(error.message)} isn't what was committed, so nobody starts in the worktree of ${key}.`
          : `The runner can't copy the large files into the worktree of ${key}. See if the disk is full.`,
      );
    }
  };
  /**
   * Git noted the size of each pointer when it wrote it. With the large file in its place any other Git
   * would take that for a change and refuse to rebase or merge. Listed anew without a size, Git looks at
   * the file itself.
   */
  const listAnew = async (own: Own, key: string, path: string, large: Large[]) => {
    if (!large.length) return;
    const names = new Set(large.map(({ name }) => name));
    const { ok, out } = await own.git(path, ["ls-files", "-t", "--stage", "-z"]);
    // An S stands before what a sparse checkout leaves out, and that has no file.
    const lines = out
      .split("\0")
      .filter((line) => line.startsWith("H ") && names.has(line.slice(line.indexOf("\t") + 1)))
      .map((line) => `${line.slice(2)}\0`);
    const words = ["update-index", "-z", "--index-info"];
    if (!ok || !(await own.git(path, words, { input: lines.join("") })).ok)
      throw new WorktreeError(`Git can't make a worktree for ${key}.`);
  };
  /**
   * Without its filter Git takes a large file for changed, since the commit only has its pointer.
   * Whether that is all: each is the very file that its pointer names, and the project has it too. Gives
   * a way to see later on that they still are as they were, or nothing.
   */
  const onlyLarge = async (folder: string, path: string, at: string, lines: string[]) => {
    const names = lines.map((line) => line.slice(3));
    if (lines.some((line) => !line.startsWith(" M "))) return undefined;
    const has = await files(git, folder, at);
    const hashes = names.flatMap((name) => has.get(name) ?? []);
    if (hashes.length < names.length) return undefined;
    const texts = await smallFiles(git, folder, hashes);
    const common = await commonOf(folder);
    const looksOf = (files: string) =>
      names.map((name) => {
        const is = inside(files, name);
        return is?.isFile() ? `${is.size} ${is.mtimeMs} ${is.ctimeMs} ${is.ino}` : "";
      });
    const before = looksOf(path);
    for (const [i, name] of names.entries()) {
      const to = readPointer(texts.get(has.get(name) ?? "") ?? "");
      if (!before[i] || !to || to === "odd" || !stored(common, to)) return undefined;
      if (!before[i].startsWith(`${to.size} `)) return undefined;
      if ((await sha256(join(path, name), stopped.signal).catch(() => "")) !== to.oid)
        return undefined;
    }
    return (files: string) => looksOf(files).every((one, i) => one === before[i]);
  };
  /** The large files that a commit points to. */
  const largeIn = async (folder: string, commit: string, has: Files): Promise<Large[]> => {
    const { lfs } = await filtersFor(git, folder, commit, has);
    const hashes = lfs.flatMap((name) => has.get(name) ?? []);
    const texts = await smallFiles(git, folder, hashes);
    return lfs.flatMap((name) => {
      const to = readPointer(texts.get(has.get(name) ?? "") ?? "");
      return to && to !== "odd" ? { name, ...to } : [];
    });
  };
  /**
   * Whether the project still has each large file that is in there. A Git with its filter notes them as
   * they are, and then nobody finds a change, but the only one on this computer would go.
   */
  const hasLarge = async (folder: string, path: string, at: string) => {
    const [large, common] = [
      await largeIn(folder, at, await files(git, folder, at)),
      await commonOf(folder),
    ];
    return large.every((one) => inside(path, one.name)?.size !== one.size || stored(common, one));
  };
  type Began = { at: string; files: Files };
  const leftOut = (name: string, where: string, stays: boolean) =>
    new WorktreeError(
      `The sparse checkout ${where} leaves out ${plainly(name)}, which agents start with. Add its folder to it with git sparse-checkout add.`,
      stays,
    );
  /** Whether a commit alone has more settings than the runner compares. A large file counts as itself. */
  const tooMuch = async (folder: string, has: Files) => {
    const hashes = [...has].flatMap(([name, hash]) => (isSettings(name) ? hash : []));
    if (!hashes.length) return false;
    const ask = ["cat-file", "--batch-check=%(objectsize)"];
    const { ok, out } = await git(folder, ask, { input: `${hashes.join("\n")}\n` });
    if (!ok) throw new WorktreeError("Git can't say how large the files of the project are.");
    const texts = await smallFiles(git, folder, hashes);
    const large = hashes.map((hash) => {
      const to = readPointer(texts.get(hash) ?? "");
      return to && to !== "odd" ? to.size : 0;
    });
    const sizes = [...out.split("\n").map((size) => Number(size) || 0), ...large];
    return isTooMuch(
      has,
      sizes.reduce((sum, size) => sum + size, 0),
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
  const withSettings = async (own: Own, path: string, names: string[]) => {
    const ask = ["config", "--type=bool", "--get", "core.sparseCheckoutCone"];
    const cone = (await git(path, ask)).out.trim() === "true";
    const folders = [".claude", ".codex", ".agents", ".gemini"];
    // In cone mode it takes whole folders, and has all files at the top anyway. Else it takes
    // patterns, which count at any depth.
    const add = cone
      ? new Set([...folders, ...names.map(settingsFolder).filter((name) => name !== ".")])
      : [...folders.map((name) => `${name}/`), ".mcp.json"];
    const mode = ["-c", `core.sparseCheckoutCone=${cone}`];
    const words = [...mode, "sparse-checkout", "add", "--skip-checks", "--stdin"];
    const { ok } = await own.git(path, words, { input: `${[...add].join("\n")}\n` });
    if (ok) {
      const list = join(own.part, "info", "sparse-checkout");
      const text = readFileSync(own.file("info/sparse-checkout"));
      // As a new file, so that nothing is written through a link.
      rmSync(list, { force: true });
      writeFileSync(list, text, { flag: "wx" });
    }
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
    // What stands in .git/info/attributes has no say here, so it isn't in there at all.
    const from = { path: folder, at: were[0]?.at ?? "", attributes: false };
    const own = await ownGit(git, state, from);
    let failed = false;
    const noted = async (asked: Promise<Reply>) => {
      const reply = await asked;
      failed ||= !reply.ok;
      return reply;
    };
    const real = new Map<string, Promise<boolean>>();
    /** Git makes sure here that it has the right file under that hash, and doesn't when it writes it. */
    const isReal = (blob: string) => {
      const words = ["rev-parse", "--verify", "--quiet", `${blob}^{blob}`];
      const ok = real.get(blob) ?? noted(git(folder, words)).then((reply) => reply.ok);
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
      const words = [...by, "cat-file", "--filters", `--path=${name}`, blob];
      const { ok, out } = await noted(own.git(folder, words, { bytes: true }));
      return ok && Buffer.from(out, "latin1").equals(readFileSync(join(path, name)));
    };
    const others: string[] = [];
    const look = async (name: string) => {
      for (const one of were) if (await same(name, one)) return;
      others.push(name);
    };
    try {
      // Git is started for each file, so a few at a time.
      for (let i = 0; i < names.length; i += 8) await Promise.all(names.slice(i, i + 8).map(look));
    } finally {
      own.close();
    }
    return { others: others.sort(), failed };
  };
  /**
   * Refuses work that changed what an agent program reads as its settings, since the next agent would
   * start among them: in a commit, or in the worktree when there is one. What is on the main branch by
   * now is the owner's word too. One that is `fresh` has nothing yet that Git may ignore, such as
   * packages, and gets here what it still lacks.
   */
  const sameSettings = async (
    { folder, base }: ProjectSettings,
    key: string,
    commit: string,
    now: Files | string,
    fresh?: { own: Own; fill: () => Promise<void> },
  ) => {
    const main = await commitOf(folder, head(base));
    if (!main) throw new WorktreeError(`The project's folder has no branch ${base}.`);
    const { ok, out } = await git(folder, ["merge-base", commit, main]);
    const were: Began[] = [];
    for (const at of new Set([main, ok ? out.trim() : main]))
      were.push({ at, files: await files(git, folder, at) });
    const where = typeof now === "string" && !fresh ? `, in ${now}` : "";
    const refuse = (message: string, stays = true) => new WorktreeError(message, stays && !where);
    const ofMain = were[0]?.files ?? new Map();
    const refuseTooMuch = async () =>
      refuse(
        (await tooMuch(folder, ofMain))
          ? tooMuchOn(base)
          : `The settings that agents start with are ${most}, and the runner doesn't compare that many. Look at those of ${key}${where}.`,
      );
    const modules = new Set<string>();
    let submodules: string[] = [];
    let left: string[] = [];
    let blind = false;
    let there: Parameters<typeof changedSettings>[1];
    if (typeof now === "string") {
      if (!fresh && !(await leadsTo(git, folder, now)))
        throw new WorktreeError(
          `The worktree of ${key} doesn't lead to the project any more. Run git worktree repair in the project's folder.`,
        );
      // Each name comes after a letter, which is an S for what a sparse checkout leaves out. Of what Git
      // knows itself there are three words more in between, the first of which is the kind of file.
      const list = async () => {
        const words = [...longToo, "ls-files", "-t", "--stage", "-z", "--cached", "--others"];
        if (!fresh) words.push("--exclude-standard");
        const reply = await git(now, words, { warns: true });
        const { ok, out } = reply;
        if (!ok) throw new WorktreeError(`Git can't list the files in the worktree of ${key}.`);
        blind = isBlind(reply);
        return out.split("\0").flatMap((line) => {
          const own = !line.startsWith("?");
          const [, letter = "", kind = "", name = ""] =
            (own ? /^(.) (\d+) \w+ \d\t(.*)$/s : /^(\?) ()(.*)$/s).exec(line) ?? [];
          const link = (!own || kind === "120000") && leadsAway(now, name);
          return name ? { letter, name, link, module: kind === "160000" } : [];
        });
      };
      let all = await list();
      const theirs = (name: string) => were.some((one) => one.files.has(name));
      const out = all.filter(({ letter }) => letter === "S");
      left = out.map(({ name }) => name).filter((name) => isSettings(name) && theirs(name));
      if (fresh && out.length) await withSettings(fresh.own, now, left);
      await fresh?.fill();
      // Whole folders may have come with the settings, so the names are new.
      if (fresh && out.length) all = await list();
      // Git lists a submodule like a file, and it isn't one of the owner's files.
      for (const { letter, name } of all)
        if (letter !== "?" && isSettings(name) && !theirs(name)) modules.add(name);
      // Of another repository in there Git gives only the name, with a stroke behind it. A link to a
      // folder outside is no change if it's the owner's own.
      const others = all.flatMap(({ name, module, link }) =>
        (module || link || name.endsWith("/")) && !isSettings(name) ? name.replace(/\/$/, "") : [],
      );
      submodules = all.flatMap(({ name, module }) => (module ? name : []));
      there = { folder: now, listed: all.map(({ name }) => name), others };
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
            `The runner can't tell whether the work changed ${plainly(name)}${where}, because ${file} has a say in how Git writes files. Move what it says to .gitattributes on ${base}.`,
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
      if (error instanceof TooMuch && error.message)
        throw refuse(
          `The runner can't look through ${plainly(error.message)}${where}, because there is too much in it. It's another repository, and agents could start with settings from there. Move it out of the worktree of ${key}, or empty it.`,
        );
      if (error instanceof TooMuch) throw await refuseTooMuch();
      throw new WorktreeError(`The runner can't read the worktree of ${key}${where}.`);
    }
    const [first, ...more] = changed;
    /** What is there under that name. It may be a folder that nobody may look into. */
    const found = () => {
      try {
        return typeof now === "string" && first ? inside(now, first) : undefined;
      } catch {
        return null;
      }
    };
    // Before there is a folder, since it would only be made to be removed again.
    if (!first && typeof now !== "string" && (await tooMuch(folder, now)))
      throw await refuseTooMuch();
    if (first && left.includes(first) && typeof now === "string" && found() === undefined)
      throw leftOut(first, `in ${now}`, !where);
    if (first && modules.has(first))
      if (found()?.isDirectory())
        throw refuse(
          `The runner can't compare what is in ${plainly(first)}${where}, because that is a submodule. Empty the folder first.`,
        );
    const submodule = submodules.find((name) => first?.startsWith(`${name}/`));
    if (first && submodule !== undefined)
      throw refuse(
        `Somebody filled the submodule ${plainly(submodule)}${where}, and it has settings that agents start with: ${plainly(first)}. Empty that submodule first${plainly(submodule) === submodule ? `, with git submodule deinit ${submodule}` : ""}.`,
      );
    if (first)
      throw refuse(
        `The work${fresh ? ", or another program just now," : ""} changed settings that agents start with: ${plainly(first)}${more.length ? ` and ${more.length} more` : ""}. Look at them first. If you want the change, commit the same files on ${base}. If you don't, undo it on the branch ${branchOf(key)}${where}.`,
        sure,
      );
    if (blind)
      throw new WorktreeError(
        `Git can't look into everything in the worktree of ${key}, so agents could start with settings that the runner doesn't see. Run git status in ${now} to read what it says.`,
      );
  };
  /**
   * Makes a worktree whole in which nobody has worked: with the files of the commit, the settings that a
   * sparse checkout leaves out and the large files. Then it compares its settings, since a commit
   * doesn't say all of it: Windows can take a folder CLAUDE~1 for `.claude`. One that can't be used goes
   * again.
   */
  const fillIn = async (
    project: ProjectSettings,
    key: string,
    at: string,
    path: string,
    large: Large[],
  ) => {
    const { folder } = project;
    try {
      const own = await ownGit(git, state, { path, at });
      try {
        // It's how Git itself begins a worktree.
        const words = ["reset", "--hard", "--quiet", "--no-recurse-submodules"];
        if (!(await own.git(path, words)).ok)
          throw new WorktreeError(`Git can't make a worktree for ${key}.`);
        const fill = async () => {
          await withLarge(folder, key, path, large);
          await listAnew(own, key, path, large);
        };
        await sameSettings(project, key, at, path, { own, fill });
      } finally {
        own.close();
      }
      unmark(path);
    } catch (error) {
      await git(folder, ["worktree", "remove", "--force", "--", path], { whole: true });
      if (!(error instanceof WorktreeError)) throw error;
      const more = existsSync(path) ? ` The folder is still there: ${path}` : "";
      forget(path);
      const why = new WorktreeError(`${error.message}${more}`, error.stays);
      why.made = true;
      throw why;
    }
  };
  /** The same for one that is there already, because an earlier start was ended in the middle. */
  const goOn = async (project: ProjectSettings, key: string, at: string, path: string) => {
    const { folder } = project;
    const has = await files(git, folder, at);
    const { lfs } = await withoutFilters(git, folder, at, has);
    const large = await largeOf(folder, lfs, has, branchOf(key));
    await fits(key, large);
    await fillIn(project, key, at, path, large);
  };
  /**
   * Whether a submodule in there was filled. What is in it may be nowhere else, and Git doesn't show
   * that, because it would have to go by the settings in there.
   */
  const isFilled = async (own: Own, files: string) => {
    if (existsSync(join(own.part, "modules"))) return true;
    const { ok, out } = await own.git(files, ["ls-files", "--stage", "-z"]);
    const names = out.split("\0").filter((line) => line.startsWith("160000 "));
    return (
      !ok ||
      names.some((line) => {
        const name = line.slice(line.indexOf("\t") + 1);
        const is = inside(files, name);
        return is !== undefined && !(is?.isDirectory() && isEmpty(join(files, name)));
      })
    );
  };
  /** What isn't committed in a worktree, a line for each. Nothing when it has to stay. */
  const uncommitted = async (own: Own, files: string) => {
    // To look into a submodule Git would go by the settings in there.
    const how = ["--porcelain", "-z", "--untracked-files=all", "--ignore-submodules=dirty"];
    const reply = await own.git(files, [...longToo, "status", ...how], { warns: true });
    if (!reply.ok || isBlind(reply) || (await isFilled(own, files))) return undefined;
    return reply.out.split("\0").filter(Boolean);
  };
  /** Under another name, for a moment. Windows may refuse it while a virus scanner looks at a file. */
  const move = async (from: string, to: string) => {
    for (let tries = 0; ; tries++)
      try {
        await rename(from, to);
        return true;
      } catch {
        if (tries >= 5) return false;
        await new Promise((done) => setTimeout(done, 100));
      }
  };
  /**
   * Takes a worktree away that isn't needed. A program that an agent left there could still change
   * something, or put a link in the place of a folder that is just being deleted. So it gets a name first
   * that such a program doesn't know, and is looked at once more there. While a program is in there
   * Windows gives it no other name, and then it stays.
   */
  const takeAway = async (path: string, fine: (files: string) => Promise<boolean>) => {
    const id = randomBytes(4).toString("hex");
    const [aside, gone] = [join(root, `.${basename(path)}-${id}`), join(root, `.gone-${id}`)];
    if (!(await move(path, aside))) return undefined;
    const goes = async () => {
      if (!(await fine(aside))) return false;
      writeFileSync(going(path), "", { mode: 0o600 });
      return move(aside, gone);
    };
    if (await goes().catch(() => false)) return gone;
    // If this fails too, it's done the next time.
    if (await move(aside, path)) stays(path);
    return undefined;
  };
  /** Puts a worktree back that was being looked at when the runner was ended. */
  const putBack = (path: string, key: string) => {
    if (!existsSync(root)) return;
    const name = `.${basename(path)}-`;
    const aside = readdirSync(root).find(
      (one) => one.startsWith(name) && /^[0-9a-f]{8}$/.test(one.slice(name.length)),
    );
    if (aside && existsSync(path))
      throw new WorktreeError(
        `There are two folders for ${key}. Its worktree is ${join(root, aside)}, because the runner had just given it that name to look at it. Another program made ${path} meanwhile. See if you need anything from the second one and delete it. Then the runner puts the first one back.`,
      );
    if (aside) renameSync(join(root, aside), path);
    if (existsSync(path)) stays(path);
  };
  /**
   * Git forgets a worktree also when it couldn't delete all of it, such as while a program has something
   * in there open. What is left goes too, once each file in there is one of the commit's.
   */
  const takeRest = async ({ path, folder, base, at, key }: Made) => {
    if (dirname(path) !== root || lstatSync(path).isSymbolicLink()) return undefined;
    const commit =
      at ?? (await commitOf(folder, head(branchOf(key)))) ?? (await commitOf(folder, head(base)));
    if (!commit) return undefined;
    const has = await files(git, folder, commit);
    const common = await commonOf(folder);
    const large = async () =>
      (await largeIn(folder, commit, has)).filter((one) => stored(common, one));
    const fine = (files: string) => asCommitted(files, has, large, stopped.signal);
    return (await fine(path)) ? takeAway(path, fine) : undefined;
  };
  /** What can't be read or written for one item stops that item, and nothing else. */
  const only = async <T>(key: string, path: string, what: () => Promise<T>) => {
    try {
      return await what();
    } catch (error) {
      if (error instanceof WorktreeError) throw error;
      if (stopped.signal.aborted)
        throw new WorktreeError(`The runner stopped while it was at the worktree of ${key}.`);
      if (typeof (error as NodeJS.ErrnoException)?.code !== "string") throw error;
      throw new WorktreeError(`The runner can't read or write the worktree of ${key}, in ${path}.`);
    }
  };
  const workPath = (key: string) => join(root, key);
  const checkPath = (key: string, run: string) => join(root, `${key}-check-${run.slice(0, 8)}`);
  const makeWork = async (project: ProjectSettings, key: string, path: string) => {
    const { folder, base } = project;
    putBack(path, key);
    const branch = head(branchOf(key));
    const all = await listed(git, folder);
    const here = all.find((w) => same(w.path, path));
    // Also when its folder was deleted by hand, since Git goes by what it wrote down itself.
    notHalf(here, key);
    if (existsSync(path)) {
      if (here?.branch === branch) {
        const at = await commitOf(folder, branch);
        if (at && existsSync(marked(path))) await goOn(project, key, at, path);
        else await sameSettings(project, key, at ?? head(base), path);
        return;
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
    const { off, lfs } = await withoutFilters(git, folder, from, has);
    await sameSettings(project, key, from, has);
    const large = await largeOf(folder, lfs, has, there ? branchOf(key) : base);
    await fits(key, large);
    // With -f only when our own folder was deleted by hand and Git still knows it.
    const ok = await add(folder, path, off, [
      ...(here ? ["-f"] : []),
      ...(there ? ["--", path, branchOf(key)] : ["-b", branchOf(key), "--", path, from]),
    ]);
    if (!ok) throw new WorktreeError(`Git can't make a worktree for ${key}.`);
    await fillIn(project, key, from, path, large);
  };
  const makeCheck = async (
    project: ProjectSettings,
    key: string,
    path: string,
    making?: (at: string) => void,
  ) => {
    const { folder, base } = project;
    putBack(path, key);
    const all = await listed(git, folder);
    const here = all.find((w) => same(w.path, path));
    notHalf(here, key);
    if (existsSync(path)) {
      const at = here?.head && (await commitOf(folder, here.head));
      if (!at)
        throw new WorktreeError(`There's already a folder where the review of ${key} would go.`);
      if (existsSync(marked(path))) await goOn(project, key, at, path);
      else await sameSettings(project, key, at, path);
      return at;
    }
    const tip = await commitOf(folder, head(branchOf(key)));
    const at = tip ?? (await commitOf(folder, head(base)));
    if (!at) throw new WorktreeError(`The project's folder has no branch ${base}.`);
    const has = await files(git, folder, at);
    const { off, lfs } = await withoutFilters(git, folder, at, has);
    await sameSettings(project, key, at, has);
    const large = await largeOf(folder, lfs, has, tip ? branchOf(key) : base);
    await fits(key, large);
    making?.(at);
    if (!(await add(folder, path, off, ["--detach", "--", path, at])))
      throw new WorktreeError(`Git can't make a worktree to review ${key}.`);
    await fillIn(project, key, at, path, large);
    return at;
  };
  /** The commit of a worktree, if all it has is in the main branch, or nothing is new since a check began. */
  const mergedIn = async ({ folder, base, kind, at, key }: Made, commit: string) => {
    const now = await commitOf(folder, commit);
    if (!now || (kind === "check" && now !== at)) return undefined;
    if (kind === "check") return now;
    const tip = await commitOf(folder, head(branchOf(key)));
    for (const one of new Set([now, tip ?? now]))
      if (!(await git(folder, ["merge-base", "--is-ancestor", one, head(base)])).ok)
        return undefined;
    return now;
  };
  /**
   * Has Git forget a worktree that the runner was taking away when it was ended. Until then nobody can
   * delete its branch. Git would forget a submodule with it, and what is in one may be
   * nowhere else, so after somebody filled one Git goes by its own time. One that is locked it never
   * forgets for this.
   */
  const forgetIn = async (made: Made, here: Listed) => {
    if (!existsSync(going(made.path)) || !here.head || !(await mergedIn(made, here.head))) return;
    const parts = join(await commonOf(made.folder), "worktrees");
    if (readdirSync(parts).some((one) => existsSync(join(parts, one, "modules")))) return;
    await git(made.folder, ["worktree", "remove", "--force", "--", made.path], { whole: true });
  };
  const takeWorktree = async (made: Made, used: boolean) => {
    const { path, folder, key } = made;
    // All of them are out of reach, such as on a disk that isn't there right now.
    if (!existsSync(dirname(path))) return false;
    putBack(path, key);
    const known = async () => (await listed(git, folder)).find((w) => same(w.path, path));
    const here = await known();
    if (!existsSync(path)) {
      if (here) await forgetIn(made, here);
      return forget(path);
    }
    if (!here) {
      const rest = await takeRest(made);
      return !!rest && (await erase(rest, stopped.signal)) && forget(path);
    }
    // No longer what the runner made, or the owner keeps it, so it isn't the runner's to remove.
    if (used || here.locked || !here.head || !(await leadsTo(git, folder, path))) return false;
    if (existsSync(marked(path))) {
      // It isn't whole yet, so nobody has worked in there.
      await git(folder, ["worktree", "remove", "--force", "--", path], { whole: true });
      return !existsSync(path) && forget(path);
    }
    const now = await mergedIn(made, here.head);
    if (!now) return false;
    const own = await ownGit(git, state, { path, at: now });
    try {
      const lines = await uncommitted(own, path);
      const still = lines?.length ? await onlyLarge(folder, path, now, lines) : () => true;
      if (!lines || !still || !(await hasLarge(folder, path, now))) return false;
      const rest = await takeAway(path, async (files) => {
        const again = await uncommitted(own, files);
        if (again?.join("\0") !== lines.join("\0") || !(await still(files))) return false;
        // The owner may have locked it meanwhile.
        const now = await known();
        return !!now && !now.locked;
      });
      if (!rest) return false;
      // Its files are gone already, so Git only forgets it. If it can't now, it's asked once more later.
      const words = ["worktree", "remove", "--force", "--", path];
      const { ok } = await git(folder, words, { whole: true });
      // What can't be deleted now goes at the next start.
      return (await erase(rest, stopped.signal)) && ok && forget(path);
    } finally {
      own.close();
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
    workPath,
    checkPath,
    /**
     * What a refusal of an item hangs on: the commits of its branch and of the main branch, and what the
     * owner may have changed in the project's Git settings. A branch that isn't there yet starts at main.
     */
    async stand({ folder, base }: ProjectSettings, key: string) {
      // The settings' own file too, since they can have been others for a moment.
      const names = ["info/attributes", "info/sparse-checkout", "config", "config.worktree"];
      const places = names.flatMap((one) => ["--git-path", one]);
      const [branch, main, settings, own, theirs] = await Promise.all([
        commitOf(folder, head(branchOf(key))),
        commitOf(folder, head(base)),
        git(folder, ["config", "--list", "-z"]),
        git(folder, ["rev-parse", "--path-format=absolute", ...places]),
        git(folder, ["var", "GIT_ATTR_GLOBAL"]),
      ]);
      const files = `${own.out}\n${theirs.out}`.split(/\r?\n/).map(looks);
      return JSON.stringify([branch ?? main, main, settings.out, ...files]);
    },
    /** The worktree of an item's work, made when it is missing and used again when it is there. */
    async work(project: ProjectSettings, key: string) {
      const path = workPath(key);
      await only(key, path, () => makeWork(project, key, path));
      return path;
    },
    /**
     * A worktree to check an item's work in, on no branch, at the work or else at the main branch.
     * `making` hears the commit right before there is one, so that it can be noted down first.
     */
    async check(project: ProjectSettings, key: string, run: string, making?: (at: string) => void) {
      const path = checkPath(key, run);
      return { path, at: await only(key, path, () => makeCheck(project, key, path, making)) };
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
     * Removes a worktree the runner made when nothing in it can be lost: nothing uncommitted, no
     * submodule that was filled, and every commit in the main branch, or none since the check began. Its
     * branch stays. Gives false when it stays, and one that the owner locked always does. One that is
     * `used` goes only when it's no worktree any more.
     */
    remove: (made: Made, used = false): Promise<boolean> =>
      only(made.key, made.path, () => takeWorktree(made, used)),
    /** Removes a coordinator's folder, unless something was put in it. */
    async leave(run: string) {
      const path = join(state, "empty", run);
      try {
        if (!readdirSync(path).every((name) => name === ".git")) return;
      } catch {
        return;
      }
      // If it is in use, it stays. docs/runner.md says how to clean up.
      await erase(path);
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
        const { lfs } = await withoutFilters(git, folder, at, has);
        await largeOf(folder, lfs, has, base);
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
