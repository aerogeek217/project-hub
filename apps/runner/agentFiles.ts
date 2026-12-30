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
} from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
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
/** There is more than that, so the runner can't say that nothing changed. */
export class TooMuch extends Error {}
/** How much of that is left, and whether something couldn't be read. */
type Left = { names: number; bytes: number; unread?: boolean };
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
    left.unread = true;
    all.push(name);
  } finally {
    dir?.closeSync();
  }
  return all;
}
/** Git names files with SHA-1, unless a project was made with the longer kind. */
const isLong = (files: Files) => [...files.values()][0]?.length === 64;
/**
 * Whether everything in a folder is a file of this commit, whatever its name is there, so that nothing
 * is lost with it. A large project can have many files, and the runner goes on with the rest meanwhile.
 * `kept` says whether the project has a large file that the commit only points to.
 */
export async function asCommitted(
  folder: string,
  files: Files,
  kept: (one: Kept) => boolean,
): Promise<boolean> {
  const known = new Set(files.values());
  const long = isLong(files);
  const look = async (path: string, top: boolean): Promise<boolean> => {
    for (const { name } of await readdir(path, { withFileTypes: true })) {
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
        const data = await readFile(at);
        // It only says where the worktree belonged.
        if (top && name === ".git" && /^gitdir: .*\s*$/.test(data.toString("latin1"))) continue;
        if (fileHashes(data, long).some((one) => known.has(one))) continue;
      }
      const one = { oid: await sha256(at), size: is.size };
      if (!known.has(pointerHash(one, long)) || !kept(one)) return false;
    }
    return true;
  };
  return look(folder, true);
}

/**
 * The settings of agents that are different from every one of `were`: in the files of a commit, or in
 * a folder. There Git isn't asked what changed, because it can be told to say nothing, and it leaves
 * out ignored files. `listed` are the names it knows, for the settings further down. `unsure` are
 * files with other bytes than were committed, which Git can have written like that. `unread` says that
 * something couldn't be read, so that another try may come to something else.
 */
export function changedSettings(
  were: readonly Files[],
  now: Files | { folder: string; listed: readonly string[] },
): { changed: string[]; unsure: string[]; unread: boolean } {
  const left: Left = { ...most };
  const names = new Set(were.flatMap((files) => [...files.keys()]).filter(isSettings));
  /** The hashes of what is there, or nothing if it isn't. Only what was `known` is worth reading. */
  let is: (name: string, known: boolean) => readonly string[] | undefined;
  if ("folder" in now) {
    const { folder, listed } = now;
    const long = were.some(isLong);
    // Git gives only the name of another repository in there, with a stroke behind it.
    const others = listed.filter(
      (name) => name.endsWith("/") && inside(folder, name.slice(0, -1))?.isDirectory(),
    );
    for (const at of ["", ...others])
      for (const one of readdirSync(join(folder, at)).filter(isSettings)) {
        const name = `${at}${one}`;
        const is = lstatSync(join(folder, name));
        const all = is.isDirectory() ? below(folder, name, left) : [name];
        for (const file of all.filter(isSettings)) names.add(file);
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
