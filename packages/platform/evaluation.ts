import { lstat } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import {
  type EvaluationLimits,
  evaluationLimits,
  type ImageProblem,
  type ImageType,
} from "../contracts/evaluation";
import { hubFolderRule, imageHeader, imageNameRule } from "../core/evaluation";
import { fileKey, plainFile, Refused, readStart, same } from "./docs";
import { validatePath } from "./locations";

/**
 * Reads evaluation images from `_hub` (ADR 0044, B61), with the docs reader's
 * link-refusing checks. Read-only: nothing here creates, writes, renames or
 * deletes. `_hub`, the project's folder and the file are checked with lstat;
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
