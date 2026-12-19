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
