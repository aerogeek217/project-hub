import { programEnv } from "./keys";

/**
 * Git as the runner and the server's steps start it (B212). A repository's own settings can name
 * programs, and an agent can write in there. So Git starts none of them: no hook, no watcher, no
 * filter, no pager, and nothing that fetches or signs in. It gets no keys either.
 */
/** A path where nothing can ever be, since a program is no folder. */
export const nowhere = `${process.execPath}/none`;
/** Hooks are in a folder, or since Git 2.54 in the settings. */
export const gitWords = [
  ...["--no-pager", "-c", "core.fsmonitor=false", "-c", `core.hooksPath=${nowhere}`],
  // What a commit has comes from the commit itself, and not from the list Git keeps to be quicker.
  ...["-c", "core.commitGraph=false"],
  // No name that Windows or a Mac reads as another one, such as `.claude.` for `.claude`.
  ...["-c", "core.protectNTFS=true", "-c", "core.protectHFS=true"],
  ...["post-checkout", "post-index-change", "reference-transaction"].flatMap((event) => [
    ...["-c", `hook.${event}.enabled=false`],
  ]),
];
/** A run's environment without its keys, and without what points Git at another repository. */
export function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(programEnv(process.env, false).env))
    if (!/^GIT_/i.test(name)) env[name] = value;
  return {
    ...env,
    ...{ GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
    // A file that is missing here isn't fetched, and no address may be used if one were.
    ...{ GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" },
    // Nothing stands in for a commit or a file, and no commit gets other parents than its own.
    ...{ GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: nowhere },
  };
}

/**
 * Asks for the filters, and for the hooks that Git 2.54 can only switch off one by one. Their names
 * can be anything. The settings can also include a file on a condition, such as on one branch, and
 * then this doesn't show what counts elsewhere. With `attr.tree` Git goes by other .gitattributes than
 * those of the commit. The answer always has the folder of hooks from above, so an empty one is an error.
 */
export const askPrograms = [
  ...["config", "--show-scope", "--name-only", "-z", "--get-regexp"],
  "^(filter|hook|includeif)\\.|^core\\.hookspath$|^attr\\.tree$",
];
export type Programs = {
  /** The filters that change files. */
  filters: ReadonlySet<string>;
  /** What goes before a command, so that Git starts none of them. */
  off: string[];
  /** Why they can't be switched off, as a sentence for the owner. */
  why?: string;
};
export function programsIn(out: string): Programs {
  const all = out.split("\0");
  const filters = new Set<string>();
  const off: string[] = [];
  let why: string | undefined;
  for (let i = 0; i + 1 < all.length; i += 2) {
    const [scope = "", key = ""] = all.slice(i, i + 2);
    if (key.startsWith("includeif.") && /^(?:local|worktree)$/.test(scope))
      why ??=
        "The project's .git/config has an includeIf, and the runner can't see what that would start. Take it out of there first.";
    if (key === "attr.tree")
      why ??=
        "Git's settings have an attr.tree here, and the runner can't write files as Git does with that. Take it out of there first.";
    const [, kind, name, what] = /^(filter|hook)\.(.*)\.([^.]*)$/s.exec(key) ?? [];
    if (name === undefined) continue;
    // `-c` takes what comes after the first of these as the value.
    if (name.includes("="))
      why ??= `The runner can't switch off “${shown(name)}” in the project's .git/config, because it has a = in its name. Rename it there first.`;
    if (kind === "hook") off.push("-c", `hook.${name}.enabled=false`);
    else if (what === "required") off.push("-c", `filter.${name}.required=false`);
    else {
      filters.add(name);
      off.push("-c", `filter.${name}.${what}=`);
    }
  }
  return { filters, off, ...(why ? { why } : {}) };
}
/** A name that an agent may have made up, for a line in the owner's terminal. */
export const shown = (name: string, most = 100) =>
  name.replace(/[^\x20-\x7e]/g, "?").slice(0, most);
