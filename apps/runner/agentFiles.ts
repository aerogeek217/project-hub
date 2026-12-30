import { createHash } from "node:crypto";
import {
  type Dir,
  lstatSync,
  opendirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  type Stats,
} from "node:fs";
import { join, posix, sep } from "node:path";

/**
 * What Claude Code, Codex and the like take from a project's folder as their settings (B212): hooks
 * and other programs to start, permissions, servers, and skills, which can bring hooks and permissions
 * too. Claude Code uses these without a question when nobody watches it. docs/runner.md has the
 * sources. CLAUDE.md and AGENTS.md are text for the agent, also the ones in `.claude`, and so are the
 * notes that a subagent of Claude Code keeps for itself. The folder where it makes worktrees counts,
 * since a session can go in there without a question and then uses the settings it finds.
 */
const settings =
  /(?:^|\/)(?:\.(?:claude|codex|agents|gemini)(?!\/(?:(?:claude|claude\.local|agents)|agent-memory(?:-local)?\/[^/]+\/[^/]+)\.md$)|\.mcp\.json)(?:\/|$)/i;
export const isSettings = (path: string) => settings.test(path);
/** The whole folder that a settings file belongs to, such as `a/.claude`, and `a` for `a/.mcp.json`. */
export const settingsFolder = (name: string) =>
  /^(?:.*?\/)?\.(?:claude|codex|agents|gemini)(?=\/)/is.exec(name)?.[0] ?? posix.dirname(name);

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

/** The most that is looked at in a folder, which takes about a second. */
const most = { names: 1000, deep: 20, bytes: 20_000_000 };
/** There is more than that, so the runner can't say that nothing changed. For the owner. */
export class TooMuch extends Error {
  override message =
    "The settings that agents start with are more than 1,000 files, 20 MB or 20 folders in each other, and the runner doesn't compare that many.";
}
type Left = { names: number; bytes: number };

/** Goes by each byte, since that is quicker than making text of it. */
function withLf(data: Buffer) {
  const out = Buffer.allocUnsafe(data.length);
  let n = 0;
  for (let i = 0; i < data.length; i++)
    if (data[i] !== 13 || data[i + 1] !== 10) out[n++] = data[i] as number;
  return out.subarray(0, n);
}
/**
 * The hashes Git may have for a file: as it is, and with the line ends it has in a commit. A link has
 * only the first, and what is no file has none.
 */
function hashes(path: string, is: Stats, long: boolean, left: Left): string[] {
  const link = is.isSymbolicLink();
  // Anything else than a file can't be what it was, and reading a pipe would never end.
  if (!link && !is.isFile()) return [];
  left.bytes -= is.size;
  if (left.bytes < 0) throw new TooMuch();
  // Windows writes a link with its own strokes, and Git doesn't.
  if (link) return [hash(Buffer.from(readlinkSync(path).replaceAll(sep, "/")), long)];
  const as = readFileSync(path);
  return [as, withLf(as)].map((data) => hash(data, long));
}
const hash = (data: Buffer, long: boolean) =>
  createHash(long ? "sha256" : "sha1")
    .update(`blob ${data.length}\0`)
    .update(data)
    .digest("hex");
/**
 * What is in a folder under a name, nothing if it isn't there, or `null` if the way there goes
 * through a link. A link can lead anywhere, and what is found there isn't the project's. An agent
 * would still find it.
 */
export function inside(folder: string, name: string): Stats | null | undefined {
  let path = folder;
  let is: Stats | undefined;
  for (const part of name.split("/")) {
    if (is?.isSymbolicLink()) return null;
    if (is && !is.isDirectory()) return undefined;
    path = join(path, part);
    is = lstatSync(path, { throwIfNoEntry: false });
    if (!is) return undefined;
  }
  return is;
}
/** Git leaves an empty folder for another repository that belongs to this one. */
function isEmpty(path: string) {
  const dir = opendirSync(path);
  try {
    return !dir.readSync();
  } finally {
    dir.closeSync();
  }
}
/**
 * Each file below a folder. A link is one itself, wherever it leads, and so is a folder that can't be
 * listed.
 */
function below(folder: string, name: string, left: Left, deep = 1): string[] {
  const all: string[] = [];
  let dir: Dir | undefined;
  try {
    dir = opendirSync(join(folder, name));
    for (let one = dir.readSync(); one; one = dir.readSync()) {
      left.names--;
      if (left.names < 0 || deep > most.deep) throw new TooMuch();
      const at = `${name}/${one.name}`;
      if (one.isDirectory()) all.push(...below(folder, at, left, deep + 1));
      else all.push(at);
    }
  } catch (error) {
    if (error instanceof TooMuch) throw error;
    all.push(name);
  } finally {
    dir?.closeSync();
  }
  return all;
}

/**
 * The settings of agents that are different from every one of `were`: in the files of a commit, or in
 * a folder. There Git isn't asked what changed, because it can be told to say nothing, and it leaves
 * out ignored files. `listed` are the names it knows, for the settings further down. `unsure` are
 * files with other bytes than were committed, which Git can have written like that.
 */
export function changedSettings(
  were: readonly Files[],
  now: Files | { folder: string; listed: readonly string[] },
): { changed: string[]; unsure: string[] } {
  const names = new Set(were.flatMap((files) => [...files.keys()]).filter(isSettings));
  /** The hashes of what is there, or nothing if it isn't. Only what was `known` is worth reading. */
  let is: (name: string, known: boolean) => readonly string[] | undefined;
  if ("folder" in now) {
    const { folder, listed } = now;
    const long = were.some((files) => [...files.values()][0]?.length === 64);
    const left = { ...most };
    for (const name of readdirSync(folder).filter(isSettings)) {
      const all = lstatSync(join(folder, name)).isDirectory() ? below(folder, name, left) : [name];
      for (const one of all.filter(isSettings)) names.add(one);
    }
    for (const name of listed.filter(isSettings)) names.add(name);
    if (names.size > most.names) throw new TooMuch();
    is = (name, known) => {
      const path = join(folder, name);
      try {
        const there = inside(folder, name);
        if (there === null) return [];
        // Nothing is in there to start with, so it's as if it weren't there. That can be a change too.
        if (!there || (there.isDirectory() && isEmpty(path))) return undefined;
        return known ? hashes(path, there, long, left) : [];
      } catch (error) {
        if (error instanceof TooMuch) throw error;
        // What can't be read isn't what it was.
        return [];
      }
    };
  } else {
    for (const name of now.keys()) if (isSettings(name)) names.add(name);
    is = (name) => {
      const hash = now.get(name);
      return hash ? [hash] : undefined;
    };
  }
  const changed: string[] = [];
  const unsure: string[] = [];
  for (const name of [...names].sort()) {
    const was = were.map((files) => files.get(name));
    const known = was.filter((hash) => hash !== undefined);
    const found = is(name, known.length > 0);
    if (found ? known.some((hash) => found.includes(hash)) : was.includes(undefined)) continue;
    // Two hashes are those of a file in a folder.
    (found?.length === 2 ? unsure : changed).push(name);
  }
  return { changed, unsure };
}
