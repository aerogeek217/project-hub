import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { command, type Reply } from "./command";
import { askPrograms, gitEnv, gitWords, type Programs, programsIn } from "./git";

/**
 * Git said no, or a folder is not what it should be. Its message is for the owner. One that `stays` is
 * most likely the same at the next try, until one of the things in `stand` is another.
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

export type Git = (
  folder: string,
  args: string[],
  o?: {
    whole?: boolean;
    input?: string;
    bytes?: boolean;
    warns?: boolean;
    env?: NodeJS.ProcessEnv;
  },
) => Promise<Reply>;
/** Git itself is never taken from a folder in `never`. */
export const gitWithout =
  (stop: AbortSignal, never: readonly string[]): Git =>
  (folder, args, o) =>
    command("git", ["-C", folder, ...gitWords, ...args], {
      // A first checkout of a large repository takes a while.
      ...{ timeout: 600_000, stop, never, ...o },
      env: { ...gitEnv(), ...o?.env },
    });
/** What Git's settings start in a folder. */
export async function programs(git: Git, folder: string): Promise<Programs> {
  const { ok, out } = await git(folder, askPrograms);
  if (!ok) throw new WorktreeError("Git can't read the project's Git settings.");
  const all = programsIn(out);
  if (all.why) throw new WorktreeError(all.why);
  return all;
}

export const windows = process.platform === "win32";
/** Whether a path has a drive of this computer. Nothing goes on until another one has answered. */
export const isNear = (path: string) => !windows || /^[a-z]:[\\/]/i.test(path);
/**
 * Whether it's a small file on a disk of this computer. An agent can name any path in a setting, and to
 * read a pipe or from another computer would hold up the whole runner.
 */
export function isSmall(file: string, most: number) {
  if (!isNear(file)) return false;
  try {
    const is = lstatSync(file);
    // Node calls a pipe of Windows a file too, but only a disk has a number.
    return is.isFile() && !(windows && !is.dev) && is.size <= most;
  } catch {
    return false;
  }
}

/** The settings that say how Git writes and compares files. None of them names a program. */
const harmless =
  "autocrlf eol symlinks filemode longpaths ignorecase precomposeunicode trustctime checkstat bigfilethreshold sparsecheckout sparsecheckoutcone";
const askHarmless = [
  // One of these is always there, so an empty answer is an error.
  ...["config", "-z", "--get-regexp"],
  `^core\\.(${harmless.replaceAll(" ", "|")}|attributesfile|excludesfile|hookspath)$`,
];
/** The files beside an index that say more about a project's files. */
const beside = ["attributes", "exclude", "sparse-checkout"] as const;

/** Git with a folder of the runner's own. */
export type Own = {
  /** Runs it on the files in this folder. */
  git: (files: string, args: string[], o?: Parameters<Git>[2]) => Promise<Reply>;
  /** The worktree's own part of the project's `.git`. */
  part: string;
  /** A file of the runner's own Git folder. */
  file: (name: string) => string;
  close: () => void;
};
/**
 * To write or compare files Git goes by the settings in the project, and those can name programs. So the
 * runner gives it a Git folder of its own for that instead (B219). That one borrows the project's files
 * and the worktree's list of them. Of the settings it takes only those above, each as a word of the
 * command, and it starts nothing.
 *
 * `path` is a worktree, or the project's folder, and `at` the commit that is checked out there. Without
 * `attributes` what stands in `.git/info/attributes` doesn't count.
 */
export async function ownGit(
  git: Git,
  state: string,
  { path, at, attributes = true }: { path: string; at: string; attributes?: boolean },
): Promise<Own> {
  const no = () => new WorktreeError("Git can't read the project's Git settings.");
  const names = ["index", "objects", ...beside.map((name) => `info/${name}`)];
  const [places, found] = [
    await git(path, [
      ...["rev-parse", "--path-format=absolute", "--git-dir"],
      ...names.flatMap((name) => ["--git-path", name]),
    ]),
    await git(path, askHarmless),
  ];
  const [part = "", index = "", objects = "", ...info] = places.out.split(/\r?\n/);
  if (!places.ok || !found.ok || ![part, index, objects].every((one) => one && isNear(one)))
    throw no();
  // A list of files can also remember which new ones there were, and whoever works there can write that.
  const words = ["-c", "core.splitIndex=false", "-c", "index.sparse=false"];
  words.push("-c", "core.untrackedCache=false");
  for (const one of found.out.split("\0")) {
    const [key = "", value] = one.split(/\n(.*)/s);
    const name = key.slice("core.".length);
    if (harmless.split(" ").includes(name)) {
      if (value === undefined) words.push("-c", key);
      else if (/^\w{0,20}$/.test(value)) words.push("-c", `${key}=${value}`);
    } else if (name === "excludesfile" || (name === "attributesfile" && attributes)) {
      // Asked once more, since Git knows what a ~ in there stands for.
      const { out } = await git(path, ["config", "--type=path", "--get", key]);
      const file = out.replace(/\n$/, "");
      if (isSmall(file, 1_000_000)) words.push("-c", `${key}=${file}`);
    }
  }
  const all = join(state, "git");
  mkdirSync(all, { recursive: true, mode: 0o700 });
  const own = mkdtempSync(join(all, "own-"));
  const close = () => {
    try {
      rmSync(own, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // The next start of the runner removes it.
    }
  };
  try {
    for (const name of ["refs", "info"]) mkdirSync(join(own, name));
    writeFileSync(join(own, "HEAD"), `${at}\n`);
    const long = at.length === 64;
    writeFileSync(
      join(own, "config"),
      `[core]\n\trepositoryformatversion = ${long ? 1 : 0}\n\tbare = false\n${long ? "[extensions]\n\tobjectformat = sha256\n" : ""}`,
    );
    for (const [i, name] of beside.entries()) {
      const from = info[i] ?? "";
      if (name === "attributes" && !attributes) continue;
      if (isSmall(from, 10_000_000)) copyFileSync(from, join(own, "info", name));
      // Without it Git would take all files for wanted.
      else if (name === "sparse-checkout" && existsSync(from)) throw no();
    }
    const env = { GIT_OBJECT_DIRECTORY: objects, GIT_INDEX_FILE: index };
    const run: Own["git"] = (files, args, o) =>
      git(files, [`--git-dir=${own}`, `--work-tree=${files}`, ...words, ...args], { ...o, env });
    // Those of the owner's own settings, which count here too.
    const { ok, out } = await run(path, askPrograms);
    const { off, why } = programsIn(out);
    if (!ok || why) throw why ? new WorktreeError(why) : no();
    words.push(...off);
    return { git: run, part, file: (name) => join(own, name), close };
  } catch (error) {
    close();
    throw error;
  }
}
