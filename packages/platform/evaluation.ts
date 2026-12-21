import type { BigIntStats } from "node:fs";
import { lstat, realpath, rmdir, unlink } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import {
  type EvaluationLimits,
  evaluationLimits,
  type ImageProblem,
  type ImageType,
} from "../contracts/evaluation";
import {
  evaluationSweep,
  type HubFile,
  hubFolderRule,
  type ImageReference,
  imageHeader,
  imageNameRule,
  retentionOf,
} from "../core/evaluation";
import { overlaps } from "../core/paths";
import { fileKey, listing, plainFile, Refused, readStart, same } from "./docs";
import { validatePath } from "./locations";

/**
 * Reads evaluation images from `_hub` (ADR 0044, B61), with the docs reader's
 * link-refusing checks, and cleans `_hub` up. The reader creates, writes,
 * renames and deletes nothing; the cleanup only deletes, only inside `_hub`.
 * `_hub`, the project's folder and the file are checked with lstat;
 * links, special files, hard links and other devices are refused; the file
 * opens without following links and must be the plain file that was checked;
 * and both folders are checked again after the read. The type and size come
 * from the bytes. A result carries bytes, never a path.
 */
export type ImageRead =
  | {
      type: ImageType;
      width: number;
      height: number;
      size: number;
      modifiedAt: number;
      bytes: Uint8Array;
    }
  | { problem: ImageProblem };

/** Throws unless `root` is an absolute, plain path to a folder named `_hub`. Only Hub supplies it. */
export function checkHubRoot(root: string) {
  if (!isAbsolute(root) || basename(root) !== "_hub") throw Error("Not a _hub folder");
  validatePath(root, process.platform);
}

/**
 * One image from a project's folder in `_hub`, by the folder's name (`folderKey`)
 * and the file's name. A root or key Hub would never supply throws; a name
 * outside the rule is refused without touching the disk.
 */
export async function readEvaluationImage(
  root: string,
  key: string,
  name: string,
  options: { limits?: Partial<EvaluationLimits> } = {},
): Promise<ImageRead> {
  const limits = { ...evaluationLimits, ...options.limits };
  checkHubRoot(root);
  if (!hubFolderRule(key)) throw Error("Not a project folder in _hub");
  if (!imageNameRule(name, limits)) return { problem: "refused" };
  const folder = join(root, key);
  const path = join(folder, name);
  try {
    const top = await lstat(root, { bigint: true });
    if (top.isSymbolicLink() || !top.isDirectory()) return { problem: "refused" };
    const project = await lstat(folder, { bigint: true });
    if (project.isSymbolicLink() || !project.isDirectory() || project.dev !== top.dev)
      return { problem: "refused" };
    const chain = [fileKey(top), fileKey(project)];
    const info = await lstat(path, { bigint: true });
    plainFile(info, top.dev);
    const size = Number(info.size);
    if (size > limits.bytes) return { problem: "too-large" };
    const { data, stats } = await readStart(path, info, size + 1);
    if (data.length > limits.bytes) return { problem: "too-large" };
    // More than the checked size means the file grew while Hub read it, so it was not read whole.
    if (data.length > size) return { problem: "unreadable" };
    if (!(await same(root, [key], chain))) return { problem: "refused" };
    const header = imageHeader(data, limits);
    if ("problem" in header) return header;
    return {
      ...header,
      size: data.length,
      modifiedAt: Math.max(0, Math.round(Number(stats.mtimeMs))),
      bytes: new Uint8Array(data.buffer, data.byteOffset, data.length),
    };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (error instanceof Refused || code === "ELOOP") return { problem: "refused" };
    return { problem: code === "ENOENT" || code === "ENOTDIR" ? "gone" : "unreadable" };
  }
}

export type SweepLeft = {
  /** Inside `_hub`, `/`-separated, with control and direction characters made visible. */
  path: string;
  reason: "link" | "not-plain" | "name" | "other-device" | "changed";
};
export type SweepResult = {
  state: "swept" | "missing" | "refused" | "inside-project";
  /** Images deleted, as `KEY/name`. */
  removed: string[];
  /** Empty project folders removed. */
  folders: string[];
  /** What cleanup left alone and why, at most `left` of them. Hidden names are left quietly. */
  left: SweepLeft[];
  /** A listing reached its cap, so some entries were not looked at. */
  limited: boolean;
};

/** When a file last changed: its modification or status change, whichever is later. */
const changedAt = (info: BigIntStats) => Math.max(Number(info.mtimeMs), Number(info.ctimeMs));
const visible = (path: string) => path.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "\uFFFD");
const look = (path: string) => lstat(path, { bigint: true }).catch(() => undefined);
const absent = (error: unknown) => {
  const code = (error as NodeJS.ErrnoException)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
};

/**
 * Deletes evaluation images whose time is up (`evaluationSweep`), only inside
 * `_hub`, so S03 holds. It deletes plain, single-link files with an image name
 * directly inside a project's folder, and a project's folder once it has been
 * empty for `emptyFolderMs`. It never deletes `_hub`, a link or what it
 * points to, a hidden or oddly named entry, or anything below a project's
 * folder, and does nothing while `_hub` and a linked project folder (`avoid`)
 * lie inside one another. Each deletion checks both folders and the file
 * again just before it. Creates nothing, not even a missing `_hub`.
 */
export async function sweepEvaluationImages(
  root: string,
  options: {
    /** Images requests name; none until B60. */
    references?: readonly ImageReference[];
    /** Linked project folders, which `_hub` must not overlap. */
    avoid?: readonly string[];
    now?: () => number;
    limits?: Partial<EvaluationLimits>;
  } = {},
): Promise<SweepResult> {
  const limits = { ...evaluationLimits, ...options.limits };
  checkHubRoot(root);
  const now = (options.now ?? Date.now)();
  const rule = retentionOf(limits);
  const references = options.references ?? [];
  const result: SweepResult = {
    state: "swept",
    removed: [],
    folders: [],
    left: [],
    limited: false,
  };
  const leave = (path: string, reason: SweepLeft["reason"]) => {
    if (result.left.length < limits.left) result.left.push({ path: visible(path), reason });
  };
  let top: BigIntStats;
  try {
    top = await lstat(root, { bigint: true });
  } catch (error) {
    if (absent(error)) return { ...result, state: "missing" };
    throw error;
  }
  if (top.isSymbolicLink() || !top.isDirectory()) return { ...result, state: "refused" };
  const real = await realpath(root);
  const platform = process.platform;
  if (
    (options.avoid ?? []).some(
      (path) => overlaps(root, path, platform) || overlaps(real, path, platform),
    )
  )
    return { ...result, state: "inside-project" };

  const sweepFolder = async (folder: string) => {
    const dir = join(root, folder);
    const info = await look(dir);
    if (!info) return;
    if (info.isSymbolicLink()) return leave(folder, "link");
    if (!info.isDirectory()) return leave(folder, "not-plain");
    if (info.dev !== top.dev) return leave(folder, "other-device");
    const chain = [fileKey(top), fileKey(info)];
    const { entries, more } = await listing(dir, limits.entries);
    if (more) result.limited = true;
    const files: (HubFile & { info: BigIntStats })[] = [];
    for (const { name, kind } of entries) {
      const path = `${folder}/${name}`;
      if (name.startsWith(".")) continue;
      if (!imageNameRule(name, limits)) leave(path, "name");
      else if (kind === "link") leave(path, "link");
      else if (kind !== "file") leave(path, "not-plain");
      else {
        const file = await look(join(dir, name));
        if (!file) continue;
        if (file.isSymbolicLink()) leave(path, "link");
        else if (!file.isFile() || file.nlink !== 1n) leave(path, "not-plain");
        else if (file.dev !== top.dev) leave(path, "other-device");
        else files.push({ key: folder, name, changedAt: changedAt(file), info: file });
      }
    }
    let removed = 0;
    for (const file of evaluationSweep(files, references, now, rule).remove) {
      const path = join(dir, file.name);
      const again = await look(path);
      if (!again) continue;
      if (
        !(await same(root, [folder], chain)) ||
        again.isSymbolicLink() ||
        !again.isFile() ||
        again.nlink !== 1n ||
        fileKey(again) !== fileKey(file.info) ||
        changedAt(again) !== file.changedAt
      ) {
        leave(`${folder}/${file.name}`, "changed");
        continue;
      }
      try {
        await unlink(path);
      } catch {
        continue;
      }
      result.removed.push(`${folder}/${file.name}`);
      removed++;
    }
    // Empty now, or since the listing: removing files changes the folder, so it goes an hour later.
    if (more || entries.length !== removed) return;
    const again = await look(dir);
    if (!again || fileKey(again) !== chain[1] || now - changedAt(again) < limits.emptyFolderMs)
      return;
    if (!(await same(root, [folder], chain))) return;
    try {
      await rmdir(dir);
      result.folders.push(folder);
    } catch {
      // Not empty after all, or already gone: left for the next cleanup.
    }
  };

  const { entries, more } = await listing(root, limits.folders);
  result.limited = more;
  for (const { name, kind } of entries) {
    if (name.startsWith(".")) continue;
    if (!hubFolderRule(name)) leave(name, "name");
    else if (kind === "link") leave(name, "link");
    else if (kind !== "folder") leave(name, "not-plain");
    else
      try {
        await sweepFolder(name);
      } catch {
        // A folder that cannot be listed is left for the next cleanup.
      }
  }
  return result;
}
