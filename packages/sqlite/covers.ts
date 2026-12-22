import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { imageSize } from "image-size";
import { coverKey } from "../contracts";

const limit = 512 * 1024;
function validate(bytes: Buffer, key: string) {
  if (
    bytes.length > limit ||
    bytes[0] !== 255 ||
    bytes[1] !== 216 ||
    bytes.at(-2) !== 255 ||
    bytes.at(-1) !== 217 ||
    createHash("sha256").update(bytes).digest("hex") !== key
  )
    throw Error("Invalid cover");
  const { type, width, height } = imageSize(bytes);
  if (type !== "jpg" || width !== 960 || height !== 480) throw Error("Unexpected cover dimensions");
}
/** The profile's folder of managed images, covers and kept ones alike. */
export function directory(path: string) {
  if (path === ":memory:") throw Error("Managed images require a profile");
  const dir = join(dirname(path), "artifacts");
  if (existsSync(dir) && !lstatSync(dir).isDirectory()) throw Error("Invalid artifact directory");
  return dir;
}
/**
 * Puts checked bytes in `artifacts/` under their digest. They are written and
 * flushed first beside that folder, never in it: one stray or cut-off file in
 * there fails every backup.
 */
export function publish(path: string, key: string, bytes: Uint8Array) {
  const dir = directory(path);
  mkdirSync(dir, { recursive: true });
  const temp = join(dirname(path), `.artifact-${randomUUID()}`);
  try {
    writeFileSync(temp, bytes, { flag: "wx", flush: true });
    renameSync(temp, join(dir, key));
  } finally {
    rmSync(temp, { force: true });
  }
}
export function readCover(path: string, key: string) {
  try {
    const file = join(directory(path), coverKey.parse(key));
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > limit) return null;
    const bytes = readFileSync(file);
    validate(bytes, key);
    return bytes.toString("base64");
  } catch {
    return null;
  }
}
export function writeCover(path: string, key: unknown, jpeg: string) {
  const digest = coverKey.parse(key);
  if (typeof jpeg !== "string" || jpeg.length > Math.ceil(limit / 3) * 4)
    throw Error("Invalid cover data");
  const bytes = Buffer.from(jpeg, "base64");
  validate(bytes, digest);
  if (existsSync(join(directory(path), digest))) {
    if (!readCover(path, digest)) throw Error("Damaged existing cover");
    return;
  }
  publish(path, digest, bytes);
}
