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
function directory(path: string) {
  if (path === ":memory:") throw Error("Covers require a profile");
  const dir = join(dirname(path), "artifacts");
  if (existsSync(dir) && !lstatSync(dir).isDirectory()) throw Error("Invalid artifact directory");
  return dir;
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
  const dir = directory(path);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, digest);
  if (existsSync(file)) {
    if (!readCover(path, digest)) throw Error("Damaged existing cover");
    return;
  }
  const temp = join(dirname(path), `.cover-${randomUUID()}`);
  try {
    writeFileSync(temp, bytes, { flag: "wx" });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}
