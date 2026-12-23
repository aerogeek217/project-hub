import { prefixPattern } from "../contracts";
import { type EvaluationLimits, evaluationLimits, type ImageType } from "../contracts/evaluation";
import { plainName } from "./docs";

/**
 * Evaluation images in `_hub` (ADR 0044, B61): which names Hub reads, an
 * image's type and size from its header, and what cleanup removes. Pure: no
 * file system and no decoding. packages/platform does the reading and deleting.
 */

const imageExtension = /\.(?:png|jpe?g|webp)$/i;

/**
 * An image name Hub will read: a plain name (no control or direction
 * characters, separators, or Windows device or stream names), not hidden, at
 * most `nameLength` characters, ending .png, .jpg, .jpeg or .webp in any case.
 * The type still comes from the bytes.
 */
export function imageNameRule(
  name: string,
  limits: Pick<EvaluationLimits, "nameLength"> = evaluationLimits,
) {
  return (
    name.length <= limits.nameLength &&
    !name.startsWith(".") &&
    imageExtension.test(name) &&
    plainName(name)
  );
}

const projectFolder = /^project-[a-z0-9]{1,8}$/;

/**
 * A project's folder in `_hub`, named as the context folder names it
 * (`folderKey` in core/keys.ts): the project's key, which the catalog keeps
 * in capitals, or `project-` and up to 8 lower-case letters and digits from
 * its ID for a project without a key.
 */
export function hubFolderRule(name: string) {
  return prefixPattern.test(name) || projectFolder.test(name);
}

export type ImageHeader = { type: ImageType; width: number; height: number };
export type HeaderProblem = { problem: "not-image" | "too-large" };
type Size = Pick<EvaluationLimits, "bytes" | "side" | "pixels"> & {
  /** Lets a file go on after its picture ends. Only for a caller that keeps nothing but the picture (B64). */
  after?: true;
};

const notImage = (): HeaderProblem => ({ problem: "not-image" });
const tooLarge = (): HeaderProblem => ({ problem: "too-large" });
const over = (width: number, height: number, limits: Size) =>
  width > limits.side || height > limits.side || width * height > limits.pixels;
const fourcc = (view: DataView, at: number) =>
  String.fromCharCode(
    view.getUint8(at),
    view.getUint8(at + 1),
    view.getUint8(at + 2),
    view.getUint8(at + 3),
  );
const startsWith = (bytes: Uint8Array, start: readonly number[]) =>
  start.every((byte, i) => bytes[i] === byte);

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The bit depths each PNG colour type allows. */
const pngDepths: Record<number, readonly number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
};
const chunkName = /^[A-Za-z]{4}$/;

/**
 * IHDR first, then chunks whose lengths stay inside the file, at least one
 * IDAT, and IEND last with nothing after it. Any `acTL` makes it animated.
 * CRCs are left to the decoder.
 */
function png(view: DataView, limits: Size): ImageHeader | HeaderProblem {
  const end = view.byteLength;
  let width = 0;
  let height = 0;
  let data = false;
  for (let at = pngSignature.length; at < end; ) {
    if (end - at < 12) return notImage();
    const length = view.getUint32(at);
    const type = fourcc(view, at + 4);
    const next = at + 12 + length;
    if (length > 0x7fffffff || !chunkName.test(type) || next > end) return notImage();
    if (at === pngSignature.length) {
      if (type !== "IHDR" || length !== 13) return notImage();
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      const depth = view.getUint8(at + 16);
      const colour = view.getUint8(at + 17);
      if (
        !width ||
        !height ||
        width > 0x7fffffff ||
        height > 0x7fffffff ||
        !pngDepths[colour]?.includes(depth) ||
        view.getUint8(at + 18) !== 0 ||
        view.getUint8(at + 19) !== 0 ||
        view.getUint8(at + 20) > 1
      )
        return notImage();
      if (over(width, height, limits)) return tooLarge();
    } else if (type === "IHDR" || type === "acTL") return notImage();
    else if (type === "IDAT") data = true;
    else if (type === "IEND")
      return length === 0 && (next === end || limits.after) && data
        ? { type: "png", width, height }
        : notImage();
    at = next;
  }
  return notImage();
}

/** Start-of-frame markers that carry the image's size: SOF0–3, 5–7, 9–11 and 13–15. */
const frames = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);
const restart = (marker: number | undefined) =>
  marker !== undefined && marker >= 0xd0 && marker <= 0xd7;

/**
 * SOI, then segments whose lengths stay inside the file, one frame header
 * before any scan, at least one scan, and EOI as the last two bytes. After a
 * scan header the entropy-coded data runs to the next byte pair that is a
 * marker, not a stuffed `FF 00` or a restart; progressive files have several
 * scans. One forward pass that never moves back.
 */
function jpeg(bytes: Uint8Array, view: DataView, limits: Size): ImageHeader | HeaderProblem {
  const end = bytes.length;
  let width = 0;
  let height = 0;
  let scanned = false;
  let at = 2;
  while (at < end) {
    if (bytes[at] !== 0xff) return notImage();
    while (at < end && bytes[at] === 0xff) at++;
    if (at >= end) return notImage();
    const marker = bytes[at++] ?? 0;
    if (marker === 0xd9)
      return scanned && (at === end || limits.after) ? { type: "jpeg", width, height } : notImage();
    if (restart(marker) || marker === 0x01) continue;
    if (marker === 0x00 || marker === 0xd8 || end - at < 2) return notImage();
    const length = view.getUint16(at);
    const next = at + length;
    if (length < 2 || next > end) return notImage();
    if (frames.has(marker)) {
      const components = length >= 8 ? (bytes[at + 7] ?? 0) : 0;
      if (width || !components || length !== 8 + 3 * components) return notImage();
      height = view.getUint16(at + 3);
      width = view.getUint16(at + 5);
      if (!width || !height) return notImage();
      if (over(width, height, limits)) return tooLarge();
    } else if (marker === 0xda) {
      if (!width) return notImage();
      scanned = true;
      // Entropy-coded data: on to the next marker, past stuffed `FF 00` and restarts.
      for (at = next; at < end; at++) {
        if (bytes[at] !== 0xff) continue;
        const after = bytes[at + 1];
        if (after !== 0x00 && !restart(after)) break;
        at++;
      }
      continue;
    }
    at = next;
  }
  return notImage();
}

const u24 = (view: DataView, at: number) =>
  view.getUint8(at) | (view.getUint8(at + 1) << 8) | (view.getUint8(at + 2) << 16);

/** A lossy key frame: shown, profile 0–3, start code `9D 01 2A`, 14-bit sides. */
function lossy(view: DataView, at: number, size: number) {
  if (size < 10) return undefined;
  const tag = u24(view, at);
  if (tag & 1 || ((tag >> 1) & 7) > 3 || !((tag >> 4) & 1) || tag >> 5 >= size) return undefined;
  if (view.getUint8(at + 3) !== 0x9d || view.getUint8(at + 4) !== 0x01) return undefined;
  if (view.getUint8(at + 5) !== 0x2a) return undefined;
  const width = view.getUint16(at + 6, true) & 0x3fff;
  const height = view.getUint16(at + 8, true) & 0x3fff;
  return width && height ? { width, height } : undefined;
}

/** A lossless stream: signature `2F`, then 14-bit sides less one and version 0. */
function lossless(view: DataView, at: number, size: number) {
  if (size < 5 || view.getUint8(at) !== 0x2f) return undefined;
  const bits = view.getUint32(at + 1, true);
  if (bits >>> 29) return undefined;
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
}

/**
 * RIFF whose size is the file's, then chunks padded to even lengths. A simple
 * file is one `VP8 ` or `VP8L` chunk. An extended file starts with `VP8X`,
 * is not animated, and holds one bitstream the size of its canvas.
 */
function webp(view: DataView, limits: Size): ImageHeader | HeaderProblem {
  const end = view.getUint32(4, true) + 8;
  if (limits.after ? end > view.byteLength : end !== view.byteLength) return notImage();
  let canvas: { width: number; height: number } | undefined;
  let image: { width: number; height: number } | undefined;
  for (let at = 12; at < end; ) {
    if (end - at < 8) return notImage();
    const tag = fourcc(view, at);
    const size = view.getUint32(at + 4, true);
    const data = at + 8;
    const next = data + size + (size & 1);
    if (next > end) return notImage();
    if (at === 12) {
      if (tag === "VP8X") {
        if (size !== 10 || view.getUint8(data) & 0x02) return notImage();
        canvas = { width: u24(view, data + 4) + 1, height: u24(view, data + 7) + 1 };
        if (over(canvas.width, canvas.height, limits)) return tooLarge();
      } else if (tag !== "VP8 " && tag !== "VP8L") return notImage();
    } else if (!canvas || tag === "VP8X" || tag === "ANIM" || tag === "ANMF") return notImage();
    if (tag === "VP8 " || tag === "VP8L") {
      if (image) return notImage();
      image = tag === "VP8 " ? lossy(view, data, size) : lossless(view, data, size);
      if (!image) return notImage();
      if (over(image.width, image.height, limits)) return tooLarge();
    }
    at = next;
  }
  if (!image) return notImage();
  if (canvas && (canvas.width !== image.width || canvas.height !== image.height)) return notImage();
  return { type: "webp", ...image };
}

/**
 * An image's type and size from its structure, never its name and never its
 * pixels: PNG, JPEG or WebP, whole, not animated, ending where its format
 * says. Anything else, such as SVG, HTML, GIF or BMP, is not an image. A
 * side over `side` or more than `pixels` is too large, decided from the
 * header before any pixel is decoded, and so is a file over `bytes`. With
 * `after`, what follows the end is left unread. One bounded forward pass with
 * no recursion.
 */
export function imageHeader(
  bytes: Uint8Array,
  limits: Size = evaluationLimits,
): ImageHeader | HeaderProblem {
  if (bytes.length > limits.bytes) return tooLarge();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (startsWith(bytes, pngSignature)) return png(view, limits);
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return jpeg(bytes, view, limits);
  if (bytes.length >= 12 && fourcc(view, 0) === "RIFF" && fourcc(view, 8) === "WEBP")
    return webp(view, limits);
  return notImage();
}

/** A file in `_hub` as cleanup sees it: its project's folder, its name and when it last changed. */
export type HubFile = { key: string; name: string; changedAt: number };
/** An image a request names, by project folder and file name. It is still needed while `resolvedAt` is absent. */
export type ImageReference = { key: string; name: string; resolvedAt?: number };
/** How long images stay, in milliseconds: after the answer, and when no request names them. */
export type Retention = { keepMs: number; unnamedMs: number };

const day = 86_400_000;
export function retentionOf(
  limits: Pick<EvaluationLimits, "keepDays" | "unnamedDays"> = evaluationLimits,
): Retention {
  return { keepMs: limits.keepDays * day, unnamedMs: limits.unnamedDays * day };
}

type Named = { open: boolean; resolvedAt: number };
const keyOf = (key: string) => key.toUpperCase();
/** How names compare: through lower, upper and lower case, so σ and ς, I and ı, s and ſ, and ß and ẞ fold alike. */
export const nameOf = (name: string) =>
  name.normalize("NFC").toLowerCase().toUpperCase().toLowerCase().normalize("NFC");

/**
 * References by project and name, without letter case or Unicode form, so a
 * near match keeps the file. A request with no valid answer time counts as open.
 */
function named(references: readonly ImageReference[]) {
  const byKey = new Map<string, Map<string, Named>>();
  for (const reference of references) {
    const key = keyOf(reference.key);
    const names = byKey.get(key) ?? new Map<string, Named>();
    byKey.set(key, names);
    const name = nameOf(reference.name);
    const entry = names.get(name) ?? { open: false, resolvedAt: Number.NEGATIVE_INFINITY };
    names.set(name, entry);
    const at = reference.resolvedAt;
    if (at === undefined || !Number.isFinite(at)) entry.open = true;
    else entry.resolvedAt = Math.max(entry.resolvedAt, at);
  }
  return byKey;
}

function due(file: HubFile, index: Map<string, Map<string, Named>>, rule: Retention) {
  const entry = index.get(keyOf(file.key))?.get(nameOf(file.name));
  if (!Number.isFinite(file.changedAt) || entry?.open) return null;
  const at = entry
    ? Math.max(entry.resolvedAt, file.changedAt) + rule.keepMs
    : file.changedAt + rule.unnamedMs;
  return Number.isFinite(at) ? at : null;
}

/**
 * When cleanup may remove an image, or null to keep it. An open request
 * naming it keeps it. Once every request naming it is answered, it goes
 * `keepMs` after the later of the last answer and its last change; when no
 * request names it, `unnamedMs` after its last change. A time that is not a
 * finite number keeps it, and a future time keeps it until that time passes.
 */
export function removesAt(
  file: HubFile,
  references: readonly ImageReference[],
  rule: Retention = retentionOf(),
) {
  return due(file, named(references), rule);
}

/**
 * Which files cleanup removes at `now`, and which it keeps. Sees names and
 * times only, never a path; the caller checks each file again before deleting.
 */
export function evaluationSweep<F extends HubFile>(
  files: readonly F[],
  references: readonly ImageReference[],
  now: number,
  rule: Retention = retentionOf(),
) {
  const index = named(references);
  const remove: F[] = [];
  const keep: F[] = [];
  for (const file of files) {
    const at = Number.isFinite(now) ? due(file, index, rule) : null;
    (at !== null && at <= now ? remove : keep).push(file);
  }
  return { remove, keep };
}
