import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

/**
 * What Claude Code, Codex and the like take from a project's folder as their settings (B212): hooks
 * and other programs to start, permissions, servers, and skills, which can bring hooks and permissions
 * too. Claude Code uses these without a question when nobody watches it. docs/runner.md has the
 * sources. CLAUDE.md and AGENTS.md are text for the agent, also the ones in `.claude`.
 */
const settings =
  /(?:^|\/)(?:\.(?:claude|codex|agents|gemini)(?!\/(?:claude|claude\.local|agents)\.md$)|\.mcp\.json)(?:\/|$)/i;
export const isSettings = (path: string) => settings.test(path);

/** The files of a commit, each with the hash of what is in it. */
export type Files = ReadonlyMap<string, string>;
/** Those of `git ls-tree -r -z`. */
export const filesIn = (out: string): Files =>
  new Map(
    out.split("\0").flatMap((line) => {
      const [, hash = "", name = ""] = /^\d+ blob (\w+)\t(.*)$/s.exec(line) ?? [];
      return name ? [[name, hash] as const] : [];
    }),
  );

/** The hashes Git may have for a file: as it is, and with the line ends it has in a commit. */
function hashes(path: string, long: boolean): string[] {
  try {
    const link = lstatSync(path).isSymbolicLink();
    const as = link ? Buffer.from(readlinkSync(path)) : readFileSync(path);
    const lines = Buffer.from(as.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
    return [as, lines].map((data) =>
      createHash(long ? "sha256" : "sha1")
        .update(`blob ${data.length}\0`)
        .update(data)
        .digest("hex"),
    );
  } catch {
    // What can't be read isn't what it was.
    return [];
  }
}
/** Each file below a name. A link is one itself, wherever it leads. */
function below(folder: string, name: string): string[] {
  if (!lstatSync(join(folder, name)).isDirectory()) return [name];
  return readdirSync(join(folder, name)).flatMap((one) => below(folder, `${name}/${one}`));
}

/**
 * The settings of agents that are different from every one of `were`: in the files of a commit, or in
 * a folder. There Git isn't asked what changed, because it can be told to say nothing, and it leaves
 * out ignored files. `listed` are the names it knows, for the settings further down.
 */
export function changedSettings(
  were: readonly Files[],
  now: Files | { folder: string; listed: readonly string[] },
): string[] {
  const names = new Set(were.flatMap((files) => [...files.keys()]).filter(isSettings));
  let has: (name: string) => string[] | undefined;
  if ("folder" in now) {
    const { folder, listed } = now;
    const long = were.some((files) => [...files.values()][0]?.length === 64);
    for (const name of readdirSync(folder).filter(isSettings))
      for (const one of below(folder, name).filter(isSettings)) names.add(one);
    for (const name of listed.filter(isSettings)) names.add(name);
    has = (name) =>
      lstatSync(join(folder, name), { throwIfNoEntry: false })
        ? hashes(join(folder, name), long)
        : undefined;
  } else {
    for (const name of now.keys()) if (isSettings(name)) names.add(name);
    has = (name) => {
      const hash = now.get(name);
      return hash ? [hash] : undefined;
    };
  }
  return [...names].sort().filter((name) => {
    const is = has(name);
    return !were.some((files) => {
      const was = files.get(name);
      return was ? is?.includes(was) : !is;
    });
  });
}
