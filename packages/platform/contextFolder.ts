import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rmdir, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

/**
 * Writes the context folder (ADR 0037). Each page goes to a temporary file
 * that is renamed into place. A manifest of what Hub wrote, by hash, decides
 * what Hub may replace or delete: a page someone edited, or a file Hub did not
 * write, is left alone and reported. Links are never followed.
 */
export type Manifest = Record<string, string>;
const pageLimit = 4 * 1024 * 1024;
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

const hash = (text: string | Buffer) => createHash("sha256").update(text).digest("hex");
const missing = (e: unknown) => (e as NodeJS.ErrnoException).code === "ENOENT";

/** The hash of a regular file, null when there is none, or "other" for anything else there. */
async function current(path: string): Promise<string | null | "other"> {
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(path);
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
  if (!info.isFile() || info.size > pageLimit) return "other";
  const file = await open(path, flags);
  try {
    return hash(await file.readFile());
  } finally {
    await file.close();
  }
}

/** Make each folder below `root` that `path` needs, refusing anything that is not a plain folder. */
async function folders(root: string, path: string) {
  let at = root;
  for (const part of relative(root, dirname(path)).split(sep).filter(Boolean)) {
    at = join(at, part);
    try {
      if (!(await lstat(at)).isDirectory()) throw Error("Not a folder");
    } catch (e) {
      if (!missing(e)) throw e;
      await mkdir(at);
    }
  }
}

async function writeAtomic(path: string, text: string) {
  const temp = join(dirname(path), `.${randomUUID()}.tmp`);
  const file = await open(temp, "wx", 0o644);
  try {
    await file.writeFile(text);
  } finally {
    await file.close();
  }
  await rename(temp, path);
}

/** Checks the folder Hub writes into: absolute, and a plain folder rather than a link. */
export async function prepareFolder(folder: string) {
  if (!isAbsolute(folder)) throw Error("Choose a full path");
  try {
    if (!(await lstat(folder)).isDirectory()) throw Error("Not a folder");
  } catch (e) {
    if (!missing(e)) throw e;
    await mkdir(folder, { recursive: true });
  }
  if (!(await lstat(folder)).isDirectory()) throw Error("Not a folder");
}

export async function writeContext(folder: string, pages: Map<string, string>, before: Manifest) {
  await prepareFolder(folder);
  const manifest: Manifest = {};
  const edited: string[] = [];
  for (const [rel, text] of pages) {
    const path = join(folder, ...rel.split("/"));
    const next = hash(text);
    let now: string | null | "other";
    try {
      await folders(folder, path);
      now = await current(path);
    } catch {
      edited.push(rel);
      continue;
    }
    if (now === null || now === before[rel]) {
      // Missing, or Hub's own and unchanged: write it if it differs.
      if (now !== next) await writeAtomic(path, text);
      manifest[rel] = next;
    } else if (now === next) {
      manifest[rel] = next;
    } else {
      // A file Hub did not write, or one edited since, is the owner's: left alone.
      edited.push(rel);
      const old = before[rel];
      if (old) manifest[rel] = old;
    }
  }
  // Pages no longer generated: delete Hub's own unchanged files, keep anything else.
  for (const [rel, old] of Object.entries(before)) {
    if (pages.has(rel)) continue;
    const path = join(folder, ...rel.split("/"));
    try {
      const now = await current(path);
      if (now === old) {
        await unlink(path);
        await prune(folder, dirname(path));
      } else if (now !== null) edited.push(rel);
    } catch {
      edited.push(rel);
    }
  }
  return { manifest, edited: edited.sort() };
}

/** Remove folders Hub's deletions left empty, up to the root. A folder holding anything stays. */
async function prune(root: string, dir: string) {
  for (let at = dir; at !== root && at.startsWith(root); at = dirname(at)) {
    try {
      if ((await readdir(at)).length) return;
      await rmdir(at);
    } catch {
      return;
    }
  }
}

/** A note an agent left in a handoffs folder (ADR 0037), read but not yet handled. */
export type NoteFile = { name: string; path: string; text: string; size: number; stamp: string };
export const noteLimit = 64 * 1024;
const notesPerFolder = 50;
/** Plain names only: no hidden files, separators, control or direction characters. */
const noteName = /^(?![.])[^/\\\p{Cc}\p{Cf}]{1,200}\.(?:md|markdown|txt)$/iu;

/**
 * The notes in one handoffs folder, oldest name first. Files that are too
 * large or not plain files are returned by name in `skipped`.
 */
export async function readNotes(dir: string): Promise<{ notes: NoteFile[]; skipped: string[] }> {
  const notes: NoteFile[] = [];
  const skipped: string[] = [];
  try {
    if (!(await lstat(dir)).isDirectory()) return { notes, skipped };
  } catch {
    return { notes, skipped };
  }
  const entries = (await readdir(dir, { withFileTypes: true }))
    .filter((e) => e.name !== "done")
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    if (notes.length + skipped.length >= notesPerFolder) break;
    if (!noteName.test(e.name)) {
      if (!e.name.startsWith(".")) skipped.push(e.name);
      continue;
    }
    const path = join(dir, e.name);
    try {
      const info = await lstat(path);
      if (!info.isFile() || info.size > noteLimit) {
        skipped.push(e.name);
        continue;
      }
      const file = await open(path, flags);
      try {
        const st = await file.stat();
        if (!st.isFile() || st.ino !== info.ino || st.size > noteLimit) {
          skipped.push(e.name);
          continue;
        }
        const text = (await file.readFile()).subarray(0, noteLimit).toString("utf8");
        notes.push({
          name: e.name,
          path,
          text,
          size: st.size,
          stamp: `${st.ino}:${st.size}:${st.mtimeMs}`,
        });
      } finally {
        await file.close();
      }
    } catch {
      skipped.push(e.name);
    }
  }
  return { notes, skipped };
}

/** The note's identity now, to check it is the one that was read. */
export async function noteStamp(path: string) {
  try {
    const info = await lstat(path);
    return info.isFile() ? `${info.ino}:${info.size}:${info.mtimeMs}` : null;
  } catch {
    return null;
  }
}

/** Move a note back to where it was, never over another file. False when something is there by now. */
export async function moveBack(from: string, to: string) {
  try {
    await lstat(to);
    return false;
  } catch (e) {
    if (!missing(e)) throw e;
  }
  await rename(from, to);
  return true;
}

/** Move a handled note into `done/` beside it, never over another file. Says where it is then. */
export async function moveToDone(path: string, suffix: string) {
  const dir = join(dirname(path), "done");
  try {
    if (!(await lstat(dir)).isDirectory()) throw Error("Not a folder");
  } catch (e) {
    if (!missing(e)) throw e;
    await mkdir(dir);
  }
  const name = path.slice(dirname(path).length + 1);
  let target = join(dir, name);
  try {
    await lstat(target);
    const dot = name.lastIndexOf(".");
    target = join(dir, `${name.slice(0, dot)}-${suffix}${name.slice(dot)}`);
    await lstat(target);
    throw Error("Exists");
  } catch (e) {
    if (!missing(e)) throw e;
  }
  await rename(path, target);
  return target;
}
