import { createHash } from "node:crypto";
import {
  createReadStream,
  type Dir,
  lstatSync,
  opendirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  type Stats,
  statSync,
} from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { isNear } from "./ownGit";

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

/**
 * The most that is looked at in a folder, which takes about a second. `names` are settings, and `all`
 * is whatever else is in another repository in there.
 */
const most = { names: 1000, deep: 20, bytes: 20_000_000, all: 50_000 };
/**
 * There is more than that, so the runner can't say that nothing changed. Its message is the name of
 * another repository in there, if that is what has too much in it.
 */
export class TooMuch extends Error {}
/** How much of that is left, and whether something couldn't be read. */
type Left = { names: number; bytes: number; all: number; unread?: boolean };
/** Whether a commit alone has more than that, counted as in a folder. `bytes` is the size of its settings. */
export function isTooMuch(files: Files, bytes: number) {
  const top = new Set<string>();
  let [names, deep] = [0, 0];
  for (const name of files.keys()) {
    if (isSettings(name)) names++;
    const parts = name.split("/");
    if (!isSettings(parts[0] ?? "")) continue;
    deep = Math.max(deep, parts.length - 1);
    for (let n = 2; n <= parts.length; n++) top.add(parts.slice(0, n).join("/"));
  }
  return Math.max(names, top.size) > most.names || deep > most.deep || bytes > most.bytes;
}

/** Goes by each byte, since that is quicker than making text of it. */
function withLf(data: Buffer) {
  const out = Buffer.allocUnsafe(data.length);
  let n = 0;
  for (let i = 0; i < data.length; i++)
    if (data[i] !== 13 || data[i + 1] !== 10) out[n++] = data[i] as number;
  return out.subarray(0, n);
}
/**
 * The hashes Git may have for a file: as it is, with the line ends it has in a commit, and as Git LFS
 * writes it there. A link has only the first, and what is no file has none.
 */
function hashes(path: string, is: Stats, long: boolean, left: Left): string[] {
  const link = is.isSymbolicLink();
  // Anything else than a file can't be what it was, and reading a pipe would never end.
  if (!link && !is.isFile()) return [];
  left.bytes -= is.size;
  if (left.bytes < 0) throw new TooMuch();
  if (link) return [linkHash(path, long)];
  const as = readFileSync(path);
  // The commit can have a pointer to a large file here. In a folder it's never the owner's setting.
  if (as.length < pointerBytes && readPointer(withLf(as).toString("latin1"))) return [];
  const oid = createHash("sha256").update(as).digest("hex");
  return [...fileHashes(as, long), pointerHash({ oid, size: as.length }, long)];
}
/** Windows writes a link with its own strokes, and Git doesn't. */
const linkHash = (path: string, long: boolean) =>
  hash(Buffer.from(readlinkSync(path).replaceAll(sep, "/")), long);
/** A large file by its SHA-256 and its size, as Git LFS keeps it. */
export type Kept = { oid: string; size: number };
/** What a commit has of it instead, letter by letter. Git LFS itself writes nothing else. */
export const pointerText = ({ oid, size }: Kept) =>
  `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${size}\n`;
const pointer =
  /^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([0-9a-f]{64})\nsize ([1-9]\d{0,14})\n$/;
/** Git LFS takes nothing for a pointer that is as long as this. */
export const pointerBytes = 1024;
/** What a file of a commit points to. `odd` is a pointer too, but of an old kind or with more in it. */
export function readPointer(text: string): Kept | "odd" | undefined {
  const [, oid, size] = pointer.exec(text) ?? [];
  if (oid) return { oid, size: Number(size) };
  const odd = text.length < pointerBytes && /^version .*(?:git-lfs|git-media|hawser)/.test(text);
  return odd ? "odd" : undefined;
}
/** The SHA-256 of a file, however large. */
export async function sha256(path: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  for await (const part of createReadStream(path, { signal })) hash.update(part);
  return hash.digest("hex");
}
const fileHashes = (as: Buffer, long: boolean) => [as, withLf(as)].map((data) => hash(data, long));
const pointerHash = (one: Kept, long: boolean) => hash(Buffer.from(pointerText(one)), long);
/** Whether a file's hash is this one. */
export const isBlob = (data: Buffer, name: string) => hash(data, name.length === 64) === name;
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
export function isEmpty(path: string) {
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
    left.unread = true;
    all.push(name);
  } finally {
    dir?.closeSync();
  }
  return all;
}
/**
 * Whether a link leads to something in the same folder, by its own words alone. A link in between could
 * make another place of a `..`, and `.git` isn't looked through, also not under its short name.
 */
function staysIn(folder: string, path: string) {
  const to = readlinkSync(path);
  const words = to.split(/[\\/]+/);
  const down = words.findIndex((word) => word !== ".." && word !== ".");
  if (down >= 0 && words.slice(down).includes("..")) return false;
  const at = relative(folder, resolve(dirname(path), to));
  return !isAbsolute(at) && !at.split(sep).some((part) => part === ".." || /^\.git$|~/i.test(part));
}
/**
 * Whether it is a link to a folder somewhere else that is another repository or has settings in it, or
 * to another computer, which isn't asked. Git lists such a link like a file. Only for a junction of
 * Windows it goes by what is behind it.
 */
export function leadsAway(folder: string, name: string) {
  const path = join(folder, name);
  try {
    if (!lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() || staysIn(folder, path))
      return false;
    // To look at another computer would hold up the whole runner.
    if (!isNear(resolve(dirname(path), readlinkSync(path)))) return true;
    if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) return false;
    return readdirSync(path).some((one) => one.toLowerCase() === ".git" || isSettings(one));
  } catch {
    // Nobody can say what is there, such as when it may not be opened.
    return true;
  }
}
/**
 * The settings anywhere in another repository in there. An agent finds those too once it works in it. Git
 * tells nothing of what is in it, and it could have been told to leave something out. A link counts as
 * one of them if it leads out of it, and so does a link in its place.
 */
function elsewhere(folder: string, name: string, left: Left): string[] {
  const root = join(folder, name);
  const all: string[] = [];
  const look = (at: string, deep: number) => {
    const dir = opendirSync(join(folder, at));
    try {
      for (let one = dir.readSync(); one; one = dir.readSync()) {
        const here = `${at}/${one.name}`;
        left.all--;
        if (left.all < 0 || deep > most.deep) throw new TooMuch(name);
        if (one.name.toLowerCase() === ".git") continue;
        if (isSettings(here))
          all.push(...(one.isDirectory() ? below(folder, here, left) : [here]).filter(isSettings));
        else if (one.isDirectory()) look(here, deep + 1);
        else if (one.isSymbolicLink() && !staysIn(root, join(folder, here))) all.push(here);
      }
    } finally {
      dir.closeSync();
    }
  };
  try {
    const is = inside(folder, name);
    if (is?.isDirectory()) look(name, 1);
    else if (is === null || is?.isSymbolicLink()) all.push(name);
  } catch (error) {
    if (error instanceof TooMuch) throw error;
    left.unread = true;
    all.push(name);
  }
  return all;
}
/** Git names files with SHA-1, unless a project was made with the longer kind. */
const isLong = (files: Files) => [...files.values()][0]?.length === 64;
/**
 * Whether everything in a folder is a file of this commit, whatever its name is there, so that nothing
 * is lost with it. A large project can have many files, and the runner goes on with the rest meanwhile.
 * `large` gives the large files that the commit only points to and that the project has. It's asked for
 * the first file that is none of the others.
 */
export async function asCommitted(
  folder: string,
  files: Files,
  large: () => Promise<readonly Kept[]>,
  signal: AbortSignal,
): Promise<boolean> {
  const known = new Set(files.values());
  let kept: readonly Kept[] | undefined;
  const long = isLong(files);
  const look = async (path: string, top: boolean): Promise<boolean> => {
    for (const { name } of await readdir(path, { withFileTypes: true })) {
      signal.throwIfAborted();
      const at = join(path, name);
      const is = await lstat(at);
      if (is.isDirectory()) {
        if (await look(at, false)) continue;
        return false;
      }
      if (is.isSymbolicLink()) {
        if (known.has(linkHash(at, long))) continue;
        return false;
      }
      if (!is.isFile()) return false;
      if (is.size <= most.bytes) {
        const data = await readFile(at, { signal });
        // It only says where the worktree belonged.
        if (top && name === ".git" && /^gitdir: .*\s*$/.test(data.toString("latin1"))) continue;
        if (fileHashes(data, long).some((one) => known.has(one))) continue;
      }
      kept ??= await large();
      // Only one of the right size is worth reading, since it can be any size.
      const like = kept.filter(({ size }) => size === is.size);
      if (!like.length) return false;
      const oid = await sha256(at, signal);
      if (!like.some((one) => one.oid === oid)) return false;
    }
    return true;
  };
  return look(folder, true);
}

/**
 * The settings of agents that are different from every one of `were`: in the files of a commit, or in
 * a folder. There Git isn't asked what changed, because it can be told to say nothing, and it leaves
 * out ignored files. `listed` are the names it knows, for the settings further down, and `others` those
 * of other repositories in there. `unsure` are files with other bytes than were committed, which Git can
 * have written like that. `unread` says that something couldn't be read, so that another try may come to
 * something else.
 */
export function changedSettings(
  were: readonly Files[],
  now: Files | { folder: string; listed: readonly string[]; others: readonly string[] },
): { changed: string[]; unsure: string[]; unread: boolean } {
  const left: Left = { ...most };
  const names = new Set(were.flatMap((files) => [...files.keys()]).filter(isSettings));
  /** The hashes of what is there, or nothing if it isn't. Only what was `known` is worth reading. */
  let is: (name: string, known: boolean) => readonly string[] | undefined;
  if ("folder" in now) {
    const { folder, listed, others } = now;
    const long = were.some(isLong);
    for (const name of readdirSync(folder).filter(isSettings)) {
      const is = lstatSync(join(folder, name));
      const all = is.isDirectory() ? below(folder, name, left) : [name];
      for (const file of all.filter(isSettings)) names.add(file);
    }
    for (const other of others) for (const name of elsewhere(folder, other, left)) names.add(name);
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
        left.unread = true;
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
    // Only a file in a folder has more than one.
    (found && found.length > 1 ? unsure : changed).push(name);
  }
  return { changed, unsure, unread: !!left.unread };
}
