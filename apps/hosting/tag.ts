import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { findProgram, pathOnly } from "../runner/find";
import { askPrograms, gitEnv, gitWords, programsIn } from "../runner/git";

/** Why something isn't done, in words for whoever asked for it. */
export class Refused extends Error {}

/** Without what a person set for themselves, which could hide a file from here. */
const plain = [...gitWords, "-c", "core.excludesFile="];
function git(root: string, args: string[], input?: string) {
  // This folder is what Git is to look at, so Git itself never comes from there.
  const { path, why } = findProgram("git", process.env, [root]);
  if (!path) throw new Refused(`${why} Install Git, or add its folder to your PATH.`);
  const run = spawnSync(path, [...plain, "-C", root, ...args], {
    env: pathOnly(gitEnv()),
    ...{ encoding: "utf8", maxBuffer: 100_000_000, windowsHide: true },
    ...(input === undefined ? {} : { input }),
  });
  if (run.error) throw new Refused("Git isn't there, or it doesn't start.");
  return { ok: run.status === 0, said: run.stdout };
}
const asked = (root: string, ...args: string[]) => {
  const { ok, said } = git(root, args);
  if (!ok) throw new Refused(`Git couldn't say: ${args.join(" ")}`);
  return said.trim();
};
/** What goes before a command that reads the files here, so that it starts none of the programs in Git's settings. */
function startsNothing(root: string) {
  const { off, why } = programsIn(asked(root, ...askPrograms));
  if (why) throw new Refused(why);
  return off;
}

export type Tagged = {
  tag: string;
  commit: string;
  /** When it was written, and its first line. */
  date: string;
  subject: string;
  /** Whether GitHub's main branch has it, as far as this computer knows. */
  inMain: boolean;
};
/**
 * A tag of the server, once the folder is a clean checkout of it. These tags are apart from those of
 * the app, since pushing one of those (`v1.2.3`) builds and publishes a release.
 */
export function tagged(root: string, tag: string): Tagged {
  if (!/^server-[1-9]\d{0,3}$/.test(tag))
    throw new Refused(`A tag of the server looks like server-1, and not like “${tag}”.`);
  const at = git(root, ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`]);
  if (!at.ok) throw new Refused(`There is no tag ${tag} here.`);
  const commit = at.said.trim();
  const head = asked(root, "rev-parse", "--verify", "HEAD^{commit}");
  if (head !== commit)
    throw new Refused(
      `This folder is at ${head.slice(0, 8)}, and ${tag} is ${commit.slice(0, 8)}. Check the tag out first: git switch --detach ${tag}`,
    );
  // To look into a submodule Git would go by the settings in there.
  const how = ["--porcelain", "--untracked-files=all", "--ignore-submodules=dirty"];
  const changed = asked(root, ...startsNothing(root), "status", ...how);
  if (changed)
    throw new Refused(`Something here isn't as it is in ${tag}:\n${changed.slice(0, 1000)}`);
  const [date = "", subject = ""] = asked(
    root,
    ...["log", "-1", "--no-show-signature", "--format=%cs%n%s", commit],
  ).split("\n");
  const main = ["merge-base", "--is-ancestor", commit, "refs/remotes/origin/main"];
  return { tag, commit, date, subject, inMain: git(root, main).ok };
}
/**
 * Git doesn't mention a changed file that it was told to leave out of its status, or one that it
 * ignores. So each file that went into the program is compared with the tag's by what is in it.
 */
export function sameAsTag(root: string, { tag, commit }: Tagged, files: readonly string[]) {
  const names = files.map((file) => relative(root, file).replaceAll("\\", "/"));
  const there = new Map(
    asked(root, "ls-tree", "-r", "-z", "--full-tree", commit)
      .split("\0")
      .flatMap((line) => {
        const [, hash = "", name = ""] = /^\d+ blob (\w+)\t(.*)$/s.exec(line) ?? [];
        return name ? [[name, hash] as const] : [];
      }),
  );
  const hash = [...startsNothing(root), "hash-object", "--stdin-paths"];
  const { ok, said } = git(root, hash, `${names.join("\n")}\n`);
  if (!ok) throw new Refused("Git couldn't read the files of the server.");
  const hashes = said.trim().split("\n");
  const other = names.filter((name, i) => there.get(name) !== hashes[i]?.trim());
  if (other.length) throw new Refused(`These files aren't the ones in ${tag}: ${other.join(", ")}`);
}
/** The packages are those of the tag, as far as pnpm's own record of what it installed says. */
export function samePackages(root: string) {
  const [wanted, has] = ["pnpm-lock.yaml", "node_modules/.pnpm/lock.yaml"].map((name) => {
    const path = join(root, name);
    return existsSync(path) ? readFileSync(path, "utf8").replaceAll("\r\n", "\n") : undefined;
  });
  if (!wanted || wanted !== has)
    throw new Refused(
      "The packages here aren't those of this tag. Run this first: pnpm install --frozen-lockfile",
    );
}
