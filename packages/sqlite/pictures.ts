import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { coverKey } from "../contracts";
import { evaluationLimits } from "../contracts/evaluation";
import type { Kept } from "../contracts/requests";
import { imageHeader } from "../core/evaluation";
import { directory, publish, readCover } from "./covers";

/**
 * Images the owner kept (ADR 0044, B61), in the covers' `artifacts/<sha256>`
 * folder, so backups copy and check them alike. Unlike a cover they aren't saved
 * anew: they have the pixels of the original, without its hidden data where Hub
 * took that out (packages/platform/barePicture.ts), and one that an earlier Hub
 * kept is the original. Only `keep` in index.ts writes them, beside the entry.
 */

/** Files in `artifacts/` past which none is kept: a backup can list 10,000, and covers need room too. */
export const artifactLimit = 9_000;

/** Why storage kept nothing: other bytes than the entry names, over `keepBytes`, or `artifacts/` is full. */
export class NotKept extends Error {
  constructor(public reason: "changed" | "too-large" | "full") {
    super(reason);
  }
}

/** Checks bytes against the digest they are stored under, and reads their type and size. */
function check(bytes: Uint8Array, key: string) {
  if (bytes.length > evaluationLimits.keepBytes) throw new NotKept("too-large");
  if (createHash("sha256").update(bytes).digest("hex") !== key) throw new NotKept("changed");
  return imageHeader(bytes);
}

/** A kept image's bytes, in memory of their own, with its type and size, or null when its file is missing or damaged. */
export function readKept(path: string, key: string) {
  try {
    const file = join(directory(path), coverKey.parse(key));
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > evaluationLimits.keepBytes) return null;
    const bytes = new Uint8Array(readFileSync(file));
    const header = check(bytes, key);
    return "problem" in header ? null : { ...header, bytes };
  } catch {
    return null;
  }
}

/** The bytes of a cover or a kept image, or nothing where its file is missing or damaged. */
export function readPicture(path: string, key: string): Uint8Array | undefined {
  const cover = readCover(path, key);
  if (cover) return Buffer.from(cover, "base64");
  return readKept(path, key)?.bytes;
}
/**
 * Stores one of a project that syncs, which came from the server. It has to be the one that is named,
 * and a picture. Gives whether it's there now.
 */
export function takePicture(path: string, key: string, bytes: Uint8Array, limit = artifactLimit) {
  if (readPicture(path, key)) return true;
  const dir = directory(path);
  if (existsSync(dir) && readdirSync(dir).length >= limit) return false;
  try {
    if ("problem" in check(bytes, key)) return false;
  } catch {
    return false;
  }
  publish(path, key, bytes);
  return true;
}

/**
 * Stores a kept image's bytes, once however often it is kept, and mends its file
 * when that is missing or damaged. Throws, storing nothing, unless they are the
 * ones `kept` names.
 */
export function writeKept(path: string, kept: Kept, bytes: Uint8Array, limit = artifactLimit) {
  const header = check(bytes, kept.artifact);
  if ("problem" in header || header.type !== kept.type) throw Error("Not the image named");
  if (readKept(path, kept.artifact)) return;
  const dir = directory(path);
  const names = existsSync(dir) ? readdirSync(dir) : [];
  if (names.length >= limit && !names.includes(kept.artifact)) throw new NotKept("full");
  publish(path, kept.artifact, bytes);
}
