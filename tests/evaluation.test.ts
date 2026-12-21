import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { afterEach, expect, test } from "vitest";
import { contextFolder } from "../apps/desktop/context";
import { evaluationRoot } from "../apps/desktop/evaluation";
import { profileTitle } from "../apps/desktop/profile";
import { evaluationLimits, imageProblem, imageType } from "../packages/contracts/evaluation";
import { folderKey } from "../packages/core/context";
import {
  evaluationSweep,
  type HubFile,
  hubFolderRule,
  type ImageReference,
  imageHeader,
  imageNameRule,
  removesAt,
  retentionOf,
} from "../packages/core/evaluation";
import { readEvaluationImage, sweepEvaluationImages } from "../packages/platform/evaluation";

/* B61: images are built in memory or decoded from the small samples below. The reader's tests write
   them to synthetic folders under the system temp folder only. */

const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** A PNG chunk with a real CRC, which Hub leaves to the decoder. */
function chunk(type: string, data: Uint8Array = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
function ihdr(width: number, height: number, depth = 8, colour = 6) {
  const data = Buffer.alloc(13);
  data.writeUInt32BE(width, 0);
  data.writeUInt32BE(height, 4);
  data[8] = depth;
  data[9] = colour;
  return chunk("IHDR", data);
}
const iend = chunk("IEND");
/** A real RGBA PNG: each row a filter byte and grey pixels, deflated. */
function png(width = 1, height = 1) {
  const row = Buffer.alloc(1 + width * 4, 0x80);
  row[0] = 0;
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([signature, ihdr(width, height), chunk("IDAT", pixels), iend]);
}
/** A well-formed PNG whose header claims a size its few bytes of pixel data never hold. */
const claims = (width: number, height: number) =>
  Buffer.concat([
    signature,
    ihdr(width, height),
    chunk("IDAT", deflateSync(Buffer.alloc(1))),
    iend,
  ]);

const segment = (marker: number, body: number[] = []) =>
  Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255, ...body]);
const frame = (width: number, height: number, marker = 0xc0) =>
  segment(marker, [8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]);
const soi = Buffer.from([0xff, 0xd8]);
const eoi = Buffer.from([0xff, 0xd9]);
const app0 = segment(0xe0, [...Buffer.from("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const scan = segment(0xda, [1, 1, 0, 0, 63, 0]);
/** Entropy-coded bytes holding a stuffed `FF 00`, a restart marker and fill bytes, none of them a segment. */
const entropy = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd3, 0x56, 0xff, 0xff]);
/** A JPEG's structure, with scans of made-up entropy data. Hub reads structure, never pixels. */
const jpeg = (width = 3, height = 2) =>
  Buffer.concat([soi, app0, frame(width, height), scan, entropy, eoi]);

/** A RIFF chunk, padded to an even length. */
function riffChunk(tag: string, data: Uint8Array) {
  const head = Buffer.alloc(8);
  head.write(tag, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
}
function riff(...chunks: Buffer[]) {
  const body = Buffer.concat([Buffer.from("WEBP"), ...chunks]);
  const head = Buffer.alloc(8);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
function vp8x(width: number, height: number, flags = 0) {
  const data = Buffer.alloc(10);
  data[0] = flags;
  data.writeUIntLE(width - 1, 4, 3);
  data.writeUIntLE(height - 1, 7, 3);
  return riffChunk("VP8X", data);
}
/** A lossless bitstream header: signature, then width and height less one in 14 bits each. */
function vp8l(width: number, height: number) {
  const data = Buffer.alloc(5);
  data[0] = 0x2f;
  data.writeUInt32LE(((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14), 1);
  return riffChunk("VP8L", data);
}

/* 3 × 2 samples from a real encoder, so the parser is checked on real output too. */
const sample = (base64: string) => Buffer.from(base64, "base64");
const baseline = sample(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wAALCAACAAMBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABf/EABsQAAMAAgMAAAAAAAAAAAAAAAECAwQFADFR/9oACAEBAAA/ACN1auLt8qGNV4xShCTmxVVHgA65/9k=",
);
const progressive = sample(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wgALCAACAAMBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAABP/aAAgBAQAAAAEf/8QAFhABAQEAAAAAAAAAAAAAAAAAAQMC/9oACAEBAAEFArLmv//EABgQAQADAQAAAAAAAAAAAAAAAAEAAhEx/9oACAEBAAY/ArFXDeE//8QAFxABAAMAAAAAAAAAAAAAAAAAAQARIf/aAAgBAQABPyF3h4Sgn//aAAgBAQAAABD/AP/EABcQAQADAAAAAAAAAAAAAAAAAAEAMVH/2gAIAQEAAT8QSvIYBgFT/9k=",
);
const lossy = sample(
  "UklGRmQAAABXRUJQVlA4IFgAAADwAgCdASoDAAIAAUAmJagCdLoBQAKoAyQD9AAW7PazAADif/x223wt/87x3gqVDYDzZP/sxvj6yv4U3/5Nl/0xvj6yv4U3/loX3gaxymehwaRA5TOSQAAA",
);
const lossless = sample(
  "UklGRjQAAABXRUJQVlA4TCgAAAAvAkAAAC8gEEjaH3qN+RcQFPk/2vwHH0QCg0K2EeDQvQSncBH9j2MF",
);
/** VP8X with an alpha chunk of odd length, so its padding byte is walked too. */
const extended = sample(
  "UklGRoYAAABXRUJQVlA4WAoAAAAQAAAAAgAAAQAAQUxQSAcAAAAAgP//////AFZQOCBYAAAAMAMAnQEqAwACAAFAJiWoAnS6AUACqAP4BlAH6AAt2e1mAADif/x223wt/87x3gqVDYDzZP/sxvlA6Hmf/k2X/TG+UDoeZ/8my7Y8dvSX4o//Hb0l7KAAAA==",
);

const notImage = { problem: "not-image" };
const tooLarge = { problem: "too-large" };

test("the limits are the ones SECURITY quotes", () => {
  expect(evaluationLimits).toEqual({
    bytes: 16 * 1024 * 1024,
    side: 32_768,
    pixels: 24_000_000,
    nameLength: 120,
    folders: 500,
    entries: 2000,
    left: 50,
    keepDays: 7,
    unnamedDays: 7,
    emptyFolderMs: 60 * 60 * 1000,
  });
  expect(retentionOf(evaluationLimits)).toEqual({
    keepMs: 7 * 24 * 60 * 60 * 1000,
    unnamedMs: 7 * 24 * 60 * 60 * 1000,
  });
  expect(imageType.options).toEqual(["png", "jpeg", "webp"]);
  expect(imageProblem.options).toEqual(["gone", "refused", "not-image", "too-large", "unreadable"]);
});

test("image names: png, jpg, jpeg or webp in any case, plain, not hidden, at most 120 characters", () => {
  for (const name of [
    "shot.png",
    "Shot.PNG",
    "before.jpg",
    "after.JPEG",
    "board.webp",
    "Screen Shot 2026-12-21 at 10.00.00.png",
    "café-menu.Jpg",
    `${"a".repeat(116)}.png`,
  ])
    expect(imageNameRule(name), name).toBe(true);
  for (const name of [
    "logo.svg",
    "shot.gif",
    "shot.bmp",
    "shot.png.txt",
    "shot",
    "",
    ".png",
    ".hidden.png",
    "a/b.png",
    "a\\b.png",
    "../b.png",
    "CON.png",
    "lpt1.jpg",
    "a.png:zone",
    "shot.png.",
    "shot.png ",
    "shot\u0007.png",
    "shot\u202Egnp.png",
    "a\nb.png",
    `${"a".repeat(117)}.png`,
  ])
    expect(imageNameRule(name), JSON.stringify(name)).toBe(false);
});

test("project folders in _hub are named as the context folder names them", () => {
  const keyed = folderKey({ id: "f1", key: "PS" });
  const unkeyed = folderKey({ id: "AB12cd34-0000-4000-8000-000000000000" });
  const unnamed = folderKey({ id: "---" });
  expect([keyed, unkeyed, unnamed]).toEqual(["PS", "project-ab12cd34", "project-unnamed"]);
  for (const name of [keyed, unkeyed, unnamed, "A1", "ABC123", "project-7"])
    expect(hubFolderRule(name), name).toBe(true);
  // The catalog keeps keys in capitals and folderKey lower-cases IDs, so other cases are not its names.
  for (const name of [
    "P",
    "PSXXXXX",
    "1PS",
    "PS-1",
    "ps",
    "..",
    ".",
    "",
    ".PS",
    "project-",
    "project-ABCDEFGH",
    "PROJECT-AB12CD34",
    "project-abcdefghi",
    "project-ab_12",
    "projects",
  ])
    expect(hubFolderRule(name), JSON.stringify(name)).toBe(false);
});

test("PNG, JPEG and WebP headers give the type and size; no name is consulted", () => {
  expect(imageHeader(png())).toEqual({ type: "png", width: 1, height: 1 });
  expect(imageHeader(png(3, 2))).toEqual({ type: "png", width: 3, height: 2 });
  expect(imageHeader(baseline)).toEqual({ type: "jpeg", width: 3, height: 2 });
  expect(imageHeader(progressive)).toEqual({ type: "jpeg", width: 3, height: 2 });
  expect(imageHeader(jpeg(640, 480))).toEqual({ type: "jpeg", width: 640, height: 480 });
  expect(imageHeader(lossy)).toEqual({ type: "webp", width: 3, height: 2 });
  expect(imageHeader(lossless)).toEqual({ type: "webp", width: 3, height: 2 });
  expect(imageHeader(extended)).toEqual({ type: "webp", width: 3, height: 2 });
  // A synthetic progressive frame with two scans and a table between them.
  const twoScans = Buffer.concat([
    soi,
    frame(5, 4, 0xc2),
    scan,
    entropy,
    segment(0xc4, [0, ...Array(16).fill(0)]),
    scan,
    entropy,
    eoi,
  ]);
  expect(imageHeader(twoScans)).toEqual({ type: "jpeg", width: 5, height: 4 });
  // Fill bytes before a marker, and a comment segment.
  const filled = Buffer.concat([
    soi,
    Buffer.from([0xff, 0xff]),
    segment(0xfe, [65]),
    jpeg().subarray(2),
  ]);
  expect(imageHeader(filled)).toEqual({ type: "jpeg", width: 3, height: 2 });
  // Bytes that sit inside a larger buffer, as Node's pooled buffers do.
  const pooled = Buffer.concat([Buffer.from("padding"), png(3, 2)]).subarray(7);
  expect(imageHeader(pooled)).toEqual({ type: "png", width: 3, height: 2 });
});

test("SVG, HTML, GIF, BMP and a PNG signature on SVG text are not images", () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>';
  for (const bytes of [
    Buffer.from(svg),
    Buffer.from(`<?xml version="1.0"?>${svg}`),
    Buffer.from("<!doctype html><title>x</title>"),
    Buffer.from([...Buffer.from("GIF89a"), 1, 0, 1, 0, 0, 0, 0, 0x3b]),
    Buffer.concat([Buffer.from("BM"), Buffer.alloc(52)]),
    Buffer.concat([signature, Buffer.from(svg)]),
    Buffer.concat([signature, ihdr(1, 1), Buffer.from(svg)]),
    Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WAVEfmt ")]),
    Buffer.alloc(0),
    signature,
    soi,
    Buffer.from("plain text"),
  ])
    expect(imageHeader(bytes)).toEqual(notImage);
});

test("a 50,000 × 50,000 header is too large before any pixel is decoded", () => {
  const png50k = claims(50_000, 50_000);
  expect(png50k.length).toBeLessThan(100);
  expect(imageHeader(png50k)).toEqual(tooLarge);
  expect(imageHeader(jpeg(50_000, 50_000))).toEqual(tooLarge);
  expect(imageHeader(riff(vp8x(50_000, 50_000), vp8l(3, 2)))).toEqual(tooLarge);
  expect(imageHeader(riff(vp8l(16_384, 16_384)))).toEqual(tooLarge);
  // Tall full-page screenshots pass up to 32,768 pixels a side and 24 megapixels.
  for (const [width, height] of [
    [1_440, 16_666],
    [32_768, 1],
    [1, 32_768],
    [4_000, 6_000],
  ] as const) {
    expect(imageHeader(claims(width, height))).toEqual({ type: "png", width, height });
    expect(imageHeader(jpeg(width, height))).toEqual({ type: "jpeg", width, height });
  }
  for (const [width, height] of [
    [32_769, 1],
    [1, 32_769],
    [5_000, 5_000],
    [4_000, 6_001],
  ] as const) {
    expect(imageHeader(claims(width, height)), `${width} × ${height}`).toEqual(tooLarge);
    expect(imageHeader(jpeg(width, height)), `${width} × ${height}`).toEqual(tooLarge);
  }
  // Too many bytes is too large whatever the header says.
  expect(imageHeader(png(), { ...evaluationLimits, bytes: 32 })).toEqual(tooLarge);
});

test("a truncated or padded file is not an image", () => {
  const whole = png();
  const afterHeader = signature.length + 25;
  const pixels = chunk("IDAT", deflateSync(Buffer.alloc(5)));
  const longHeader = Buffer.from(ihdr(1, 1));
  longHeader.writeUInt32BE(14, 0);
  const pastEnd = Buffer.from(pixels);
  pastEnd.writeUInt32BE(1000, 0);
  for (const bytes of [
    whole.subarray(0, afterHeader),
    whole.subarray(0, -1),
    whole.subarray(0, -iend.length),
    Buffer.concat([whole, Buffer.from([0])]),
    Buffer.concat([whole, iend]),
    Buffer.concat([signature, longHeader, pixels, iend]),
    Buffer.concat([signature, ihdr(1, 1), pastEnd, iend]),
    Buffer.concat([signature, ihdr(1, 1), iend]),
    Buffer.concat([signature, pixels, ihdr(1, 1), iend]),
    Buffer.concat([signature, ihdr(1, 1), pixels, chunk("IEND", Buffer.from([0]))]),
    Buffer.concat([signature, ihdr(1, 1), pixels, ihdr(1, 1), iend]),
    Buffer.concat([signature, ihdr(1, 1), chunk("ID@T", Buffer.alloc(1)), pixels, iend]),
    Buffer.concat([signature, ihdr(0, 1), pixels, iend]),
    Buffer.concat([signature, ihdr(1, 1, 4, 2), pixels, iend]),
  ])
    expect(imageHeader(bytes)).toEqual(notImage);

  const good = jpeg();
  const sof = frame(3, 2);
  for (const bytes of [
    good.subarray(0, -2),
    good.subarray(0, -1),
    baseline.subarray(0, -2),
    progressive.subarray(0, progressive.length - 40),
    Buffer.concat([soi, app0.subarray(0, 6)]),
    Buffer.concat([soi, scan, entropy, sof, scan, entropy, eoi]),
    Buffer.concat([soi, sof, eoi]),
    Buffer.concat([soi, eoi]),
    Buffer.concat([soi, Buffer.from([0xff, 0xe0, 0, 0]), sof, scan, entropy, eoi]),
    Buffer.concat([soi, Buffer.from([0xff, 0xe0, 0, 1]), sof, scan, entropy, eoi]),
    Buffer.concat([soi, sof, frame(4, 4), scan, entropy, eoi]),
    Buffer.concat([soi, frame(0, 2), scan, entropy, eoi]),
    Buffer.concat([soi, sof, Buffer.from([0xff, 0xd8]), scan, entropy, eoi]),
    Buffer.concat([soi, Buffer.from([0x00]), sof, scan, entropy, eoi]),
    Buffer.concat([good, Buffer.from([0])]),
    Buffer.concat([good, eoi]),
  ])
    expect(imageHeader(bytes)).toEqual(notImage);

  const badSize = Buffer.from(lossless);
  badSize.writeUInt32LE(badSize.readUInt32LE(4) + 2, 4);
  const noStartCode = Buffer.from(lossy);
  noStartCode[20 + 3] = 0;
  const longChunkWebp = Buffer.from(lossless);
  longChunkWebp.writeUInt32LE(longChunkWebp.readUInt32LE(16) + 2, 16);
  for (const bytes of [
    badSize,
    Buffer.concat([lossy, Buffer.alloc(2)]),
    lossy.subarray(0, -2),
    noStartCode,
    longChunkWebp,
    riff(),
    riff(riffChunk("ALPH", Buffer.alloc(4))),
    riff(vp8l(3, 2), riffChunk("EXIF", Buffer.alloc(4))),
    riff(riffChunk("VP8L", Buffer.from([0x2f, 0, 0, 0, 0x20]))),
  ])
    expect(imageHeader(bytes)).toEqual(notImage);
});

test("animated PNG and WebP are refused", () => {
  const actl = chunk("acTL", Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]));
  const pixels = chunk("IDAT", deflateSync(Buffer.alloc(5)));
  expect(imageHeader(Buffer.concat([signature, ihdr(1, 1), actl, pixels, iend]))).toEqual(notImage);
  expect(imageHeader(Buffer.concat([signature, ihdr(1, 1), pixels, actl, iend]))).toEqual(notImage);
  const anim = riffChunk("ANIM", Buffer.alloc(6));
  const anmf = riffChunk("ANMF", Buffer.alloc(16));
  expect(imageHeader(riff(vp8x(3, 2), vp8l(3, 2)))).toEqual({ type: "webp", width: 3, height: 2 });
  expect(imageHeader(riff(vp8x(3, 2, 0x02), vp8l(3, 2)))).toEqual(notImage);
  expect(imageHeader(riff(vp8x(3, 2), anim, vp8l(3, 2)))).toEqual(notImage);
  expect(imageHeader(riff(vp8x(3, 2), vp8l(3, 2), anmf))).toEqual(notImage);
});

test("a VP8X canvas that differs from its bitstream is not an image", () => {
  expect(imageHeader(riff(vp8x(4, 2), vp8l(3, 2)))).toEqual(notImage);
  expect(imageHeader(riff(vp8x(3, 3), vp8l(3, 2)))).toEqual(notImage);
  const wider = Buffer.from(extended);
  wider.writeUIntLE(3, 20 + 4, 3);
  expect(imageHeader(wider)).toEqual(notImage);
  // No bitstream, or two of them, is not an image either.
  expect(imageHeader(riff(vp8x(3, 2)))).toEqual(notImage);
  expect(imageHeader(riff(vp8x(3, 2), vp8l(3, 2), vp8l(3, 2)))).toEqual(notImage);
  expect(imageHeader(riff(vp8x(3, 2), vp8x(3, 2), vp8l(3, 2)))).toEqual(notImage);
});

const day = 24 * 60 * 60 * 1000;
const rule = retentionOf(evaluationLimits);
const start = Date.UTC(2026, 11, 1);
const file = (name: string, changedAt = start, key = "PS"): HubFile => ({ key, name, changedAt });
const names = (files: readonly HubFile[]) => files.map((f) => `${f.key}/${f.name}`);

test("retention: an open request keeps an image; a resolved one lets it go 7 days after the later of the answer and the last change", () => {
  const shot = file("shot.png");
  const open: ImageReference[] = [{ key: "PS", name: "shot.png" }];
  expect(removesAt(shot, open, rule)).toBeNull();
  expect(evaluationSweep([shot], open, start + 365 * day, rule).remove).toEqual([]);

  const answered: ImageReference[] = [{ key: "PS", name: "shot.png", resolvedAt: start + 2 * day }];
  expect(removesAt(shot, answered, rule)).toBe(start + 9 * day);
  expect(evaluationSweep([shot], answered, start + 9 * day - 1, rule).remove).toEqual([]);
  expect(evaluationSweep([shot], answered, start + 9 * day, rule).remove).toEqual([shot]);
  // Changed after the answer: 7 days from the change.
  expect(removesAt(file("shot.png", start + 5 * day), answered, rule)).toBe(start + 12 * day);
  // Several requests: the last answer counts, and any open one keeps the image.
  const twice = [...answered, { key: "PS", name: "shot.png", resolvedAt: start + 4 * day }];
  expect(removesAt(shot, twice, rule)).toBe(start + 11 * day);
  expect(removesAt(shot, [...twice, ...open], rule)).toBeNull();
});

test("retention: an image no request names goes 7 days after it last changed; a future or invalid time keeps it", () => {
  const old = file("old.png");
  const recent = file("recent.png", start + 2 * day);
  expect(removesAt(old, [], rule)).toBe(start + 7 * day);
  const sweep = evaluationSweep([old, recent], [], start + 8 * day, rule);
  expect(names(sweep.remove)).toEqual(["PS/old.png"]);
  expect(names(sweep.keep)).toEqual(["PS/recent.png"]);
  expect(evaluationSweep([old], [], start + 7 * day - 1, rule).remove).toEqual([]);

  const now = start + 30 * day;
  const future = file("future.png", now + 365 * day);
  expect(removesAt(future, [], rule)).toBe(now + 372 * day);
  expect(evaluationSweep([future], [], now, rule).keep).toEqual([future]);
  const answeredLater = [{ key: "PS", name: "old.png", resolvedAt: now + day }];
  expect(evaluationSweep([old], answeredLater, now, rule).keep).toEqual([old]);

  for (const changedAt of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])
    expect(removesAt(file("odd.png", changedAt), [], rule)).toBeNull();
  for (const resolvedAt of [Number.NaN, Number.POSITIVE_INFINITY])
    expect(removesAt(old, [{ key: "PS", name: "old.png", resolvedAt }], rule)).toBeNull();
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY])
    expect(evaluationSweep([old], [], bad, rule).remove).toEqual([]);
  expect(removesAt(old, [], { keepMs: Number.NaN, unnamedMs: Number.NaN })).toBeNull();
});

test("retention matches names per project, without letter case or Unicode form; another project's request protects nothing", () => {
  const open = (key: string, name: string): ImageReference => ({ key, name });
  expect(removesAt(file("Shot.PNG"), [open("ps", "shot.png")], rule)).toBeNull();
  // macOS keeps names decomposed: é as e and a combining accent.
  expect(removesAt(file("Cafe\u0301.png"), [open("PS", "Caf\u00e9.png")], rule)).toBeNull();
  const unkeyed = file("a.png", start, "project-ab12cd34");
  expect(removesAt(unkeyed, [open("PROJECT-AB12CD34", "a.png")], rule)).toBeNull();

  const shot = file("shot.png");
  expect(removesAt(shot, [open("OS", "shot.png")], rule)).toBe(start + 7 * day);
  expect(removesAt(shot, [open("PS", "shot2.png")], rule)).toBe(start + 7 * day);
  const other = { ...shot, key: "OS" };
  const sweep = evaluationSweep([shot, other], [open("OS", "shot.png")], start + 8 * day, rule);
  expect(names(sweep.remove)).toEqual(["PS/shot.png"]);
  expect(names(sweep.keep)).toEqual(["OS/shot.png"]);
  // The sweep returns the caller's own records, with whatever else they carry.
  const tracked = { ...shot, inode: 42n };
  expect(evaluationSweep([tracked], [], start + 8 * day, rule).remove[0]?.inode).toBe(42n);
});

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});
/** A temporary folder by its real path, since macOS keeps temp under a link. */
function temp() {
  // The native call gives Windows' long names (C:\Users\runneradmin, not RUNNER~1),
  // as the sweep's own realpath does, so the overlap test compares like with like.
  const r = realpathSync.native(mkdtempSync(join(tmpdir(), "hub-evaluation-")));
  roots.push(r);
  return r;
}
function put(root: string, rel: string, bytes: Uint8Array | string) {
  const path = join(root, ...rel.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  return path;
}
/** A `_hub` with one project folder, PS, in a fresh temporary folder. */
function hub() {
  const root = join(temp(), "_hub");
  mkdirSync(join(root, "PS"), { recursive: true });
  return root;
}
const refused = { problem: "refused" };
const gone = { problem: "gone" };

test("a named profile has its own _hub, beside the context folder it suggests", () => {
  const home = temp();
  const folders = [undefined, "preview"].map((name, i) => {
    const context = contextFolder({
      profile: join(home, `profile-${i}`),
      home,
      ...(name ? { name: profileTitle(name) } : {}),
      readOnly: true,
      projects: () => [],
      fingerprint: () => "",
    });
    const folder = context.state().folder;
    context.stop();
    return { folder, root: evaluationRoot(home, profileTitle(name)) };
  });
  for (const { folder, root } of folders) expect(root).toBe(join(folder, "_hub"));
  expect(folders.map((f) => f.root)).toEqual([
    join(home, "Project Hub", "_hub"),
    join(home, "Project Hub (preview)", "_hub"),
  ]);
});

test("reads a PNG, JPEG and WebP by key and name, and returns bytes, type and size, never a path", async () => {
  const root = hub();
  const files = { "shot.png": png(3, 2), "photo.JPG": baseline, "board.webp": lossy };
  for (const [name, bytes] of Object.entries(files)) put(root, `PS/${name}`, bytes);
  put(root, "project-ab12cd34/a.png", png());
  for (const [name, bytes] of Object.entries(files)) {
    const read = await readEvaluationImage(root, "PS", name);
    if ("problem" in read) throw Error(`${name}: ${read.problem}`);
    expect(Object.keys(read).sort()).toEqual([
      "bytes",
      "height",
      "modifiedAt",
      "size",
      "type",
      "width",
    ]);
    expect(Buffer.from(read.bytes).equals(bytes)).toBe(true);
    expect([read.width, read.height, read.size]).toEqual([3, 2, bytes.length]);
    const mtime = statSync(join(root, "PS", name)).mtimeMs;
    expect(Math.abs(read.modifiedAt - mtime)).toBeLessThanOrEqual(1);
    const text = JSON.stringify({ ...read, bytes: undefined });
    expect(text).not.toContain(root);
    expect(text).not.toContain("_hub");
  }
  const types = await Promise.all(
    Object.keys(files).map(async (name) => {
      const read = await readEvaluationImage(root, "PS", name);
      return "type" in read ? read.type : read.problem;
    }),
  );
  expect(types).toEqual(["png", "jpeg", "webp"]);
  expect(await readEvaluationImage(root, "project-ab12cd34", "a.png")).toMatchObject({
    type: "png",
    width: 1,
  });
});

test("the type comes from the bytes: a JPEG named .png reads as JPEG; an SVG named .png is not an image", async () => {
  const root = hub();
  put(root, "PS/photo.png", baseline);
  put(root, "PS/logo.png", '<svg xmlns="http://www.w3.org/2000/svg"/>');
  put(root, "PS/page.webp", "<!doctype html><script>alert(1)</script>");
  expect(await readEvaluationImage(root, "PS", "photo.png")).toMatchObject({ type: "jpeg" });
  expect(await readEvaluationImage(root, "PS", "logo.png")).toEqual(notImage);
  expect(await readEvaluationImage(root, "PS", "page.webp")).toEqual(notImage);
});

test("a symlink in _hub is refused and its target is never read", async () => {
  const outside = temp();
  const secret = put(outside, "secret.png", png());
  const root = hub();
  symlinkSync(secret, join(root, "PS", "shot.png"), "file");
  symlinkSync(join(root, "PS", "missing.png"), join(root, "PS", "dangling.png"), "file");
  expect(await readEvaluationImage(root, "PS", "shot.png")).toEqual(refused);
  expect(await readEvaluationImage(root, "PS", "dangling.png")).toEqual(refused);
});

test("a project folder that is a link, or _hub itself as a link, is refused", async () => {
  const outside = temp();
  put(outside, "PS/shot.png", png());
  put(outside, "shot.png", png());
  const root = hub();
  symlinkSync(outside, join(root, "OS"), "dir");
  expect(await readEvaluationImage(root, "OS", "shot.png")).toEqual(refused);
  const linked = join(temp(), "_hub");
  symlinkSync(outside, linked, "dir");
  expect(await readEvaluationImage(linked, "PS", "shot.png")).toEqual(refused);
});

test("a hard link and, off Windows, a FIFO are refused without hanging", async () => {
  const outside = temp();
  const secret = put(outside, "secret.png", png());
  const root = hub();
  linkSync(secret, join(root, "PS", "hard.png"));
  expect(await readEvaluationImage(root, "PS", "hard.png")).toEqual(refused);
  if (process.platform !== "win32") {
    execFileSync("mkfifo", [join(root, "PS", "pipe.png")]);
    expect(await readEvaluationImage(root, "PS", "pipe.png")).toEqual(refused);
  }
});

// Junctions exist only on Windows. Elsewhere Node makes a plain symlink for
// "junction", which the test above already covers, so this runs on Windows only.
test.runIf(process.platform === "win32")(
  "a junction to a folder outside _hub is refused (Windows only)",
  async () => {
    const outside = temp();
    put(outside, "shot.png", png());
    const root = hub();
    symlinkSync(outside, join(root, "OS"), "junction");
    expect(await readEvaluationImage(root, "OS", "shot.png")).toEqual(refused);
    const linked = join(temp(), "_hub");
    mkdirSync(join(outside, "PS"));
    symlinkSync(outside, linked, "junction");
    expect(await readEvaluationImage(linked, "PS", "shot.png")).toEqual(refused);
  },
);

test("odd names are refused without reading, even when such a file exists", async () => {
  const root = hub();
  const odd = [".hidden.png", "shot\u202E.png", "x.svg"];
  // Windows cannot create these names, so they are made elsewhere only.
  if (process.platform !== "win32") odd.push("shot\u0007.png", "CON.png", "a:b.png");
  for (const name of odd) put(root, `PS/${name}`, png());
  put(root, "x.png", png());
  for (const name of [...odd, "../x.png", "..", "PS.png/x.png"])
    expect(await readEvaluationImage(root, "PS", name), JSON.stringify(name)).toEqual(refused);
  // Refused before the disk is touched: the same names under a _hub that does not exist.
  const missing = join(temp(), "missing", "_hub");
  for (const name of odd) expect(await readEvaluationImage(missing, "PS", name)).toEqual(refused);
  expect(await readEvaluationImage(missing, "PS", "shot.png")).toEqual(gone);
});

test("an invalid root or key throws", async () => {
  const root = hub();
  put(root, "PS/shot.png", png());
  const base = dirname(root);
  for (const bad of [
    "_hub",
    "relative/_hub",
    base,
    join(base, "hub"),
    join(root, "PS"),
    `${base}/x/../_hub`,
    `${root}/`,
  ])
    await expect(readEvaluationImage(bad, "PS", "shot.png"), bad).rejects.toThrow();
  for (const key of ["../PS", "PS/x", "ps", "", "..", "_hub"])
    await expect(readEvaluationImage(root, key, "shot.png"), key).rejects.toThrow();
  expect(await readEvaluationImage(root, "PS", "shot.png")).toMatchObject({ type: "png" });
});

test("too many bytes is refused from the size, before reading", async () => {
  const root = hub();
  const big = Buffer.concat([png(), Buffer.alloc(1024)]);
  const path = put(root, "PS/big.png", big);
  // Where permissions apply, the file cannot even be opened, so too-large can only come from its size.
  if (process.platform !== "win32") chmodSync(path, 0);
  expect(await readEvaluationImage(root, "PS", "big.png", { limits: { bytes: 1024 } })).toEqual(
    tooLarge,
  );
  put(root, "PS/small.png", png());
  expect(
    await readEvaluationImage(root, "PS", "small.png", { limits: { bytes: 1024 } }),
  ).toMatchObject({ type: "png" });
});

test("a 50,000 × 50,000 PNG on disk is too large; a truncated file is not an image", async () => {
  const root = hub();
  put(root, "PS/huge.png", claims(50_000, 50_000));
  put(root, "PS/cut.png", png(3, 2).subarray(0, -1));
  put(root, "PS/empty.png", "");
  expect(await readEvaluationImage(root, "PS", "huge.png")).toEqual(tooLarge);
  expect(await readEvaluationImage(root, "PS", "cut.png")).toEqual(notImage);
  expect(await readEvaluationImage(root, "PS", "empty.png")).toEqual(notImage);
});

test("a missing _hub, project folder or file is gone; a folder named like an image is refused", async () => {
  const root = hub();
  mkdirSync(join(root, "PS", "folder.png"));
  put(root, "OS", "a file where a project folder belongs");
  expect(await readEvaluationImage(join(temp(), "_hub"), "PS", "shot.png")).toEqual(gone);
  expect(await readEvaluationImage(root, "AB", "shot.png")).toEqual(gone);
  expect(await readEvaluationImage(root, "PS", "shot.png")).toEqual(gone);
  expect(await readEvaluationImage(root, "PS", "folder.png")).toEqual(refused);
  expect(await readEvaluationImage(root, "OS", "shot.png")).toEqual(refused);
  const file = join(temp(), "_hub");
  writeFileSync(file, "not a folder");
  expect(await readEvaluationImage(file, "PS", "shot.png")).toEqual(refused);
});

/** A clock `days` ahead, to age files without touching their times. */
const later = (days: number) => () => Date.now() + days * day;
const untouched = { removed: [], folders: [], left: [], limited: false };
const lefts = (swept: { left: { path: string; reason: string }[] }) =>
  swept.left.map((l) => `${l.path} ${l.reason}`).sort();

test("with no requests, cleanup removes images unchanged for 7 days and keeps newer ones", async () => {
  const root = hub();
  put(root, "PS/old.png", png());
  const newer = put(root, "PS/newer.png", png());
  const backdated = put(root, "PS/backdated.png", png());
  // A modification time in the future keeps an image; one in the past cannot hurry a file that
  // just arrived, since the time it changed status counts too.
  const future = new Date(Date.now() + 5 * day);
  utimesSync(newer, future, future);
  const past = new Date(Date.now() - 30 * day);
  utimesSync(backdated, past, past);
  expect(await sweepEvaluationImages(root, { now: later(6) })).toEqual({
    state: "swept",
    ...untouched,
  });
  const swept = await sweepEvaluationImages(root, { now: later(8) });
  expect(swept).toEqual({
    state: "swept",
    ...untouched,
    removed: ["PS/backdated.png", "PS/old.png"],
  });
  expect(existsSync(newer)).toBe(true);
  expect(existsSync(join(root, "PS", "old.png"))).toBe(false);
});

test("an open request keeps an image; a resolved one lets it go 7 days after the answer", async () => {
  const root = hub();
  put(root, "PS/asked.png", png());
  put(root, "PS/answered.png", png());
  const references = [
    { key: "PS", name: "asked.png" },
    { key: "PS", name: "answered.png", resolvedAt: Date.now() + 2 * day },
  ];
  expect((await sweepEvaluationImages(root, { references, now: later(8) })).removed).toEqual([]);
  expect((await sweepEvaluationImages(root, { references, now: later(10) })).removed).toEqual([
    "PS/answered.png",
  ]);
  expect((await sweepEvaluationImages(root, { references, now: later(365) })).removed).toEqual([]);
  expect(existsSync(join(root, "PS", "asked.png"))).toBe(true);
});

test("cleanup never deletes through a project folder that is a link", async () => {
  const outside = temp();
  const old = put(outside, "old.png", png());
  const root = join(temp(), "_hub");
  mkdirSync(root);
  symlinkSync(outside, join(root, "PS"), "dir");
  const swept = await sweepEvaluationImages(root, { now: later(30) });
  expect(swept).toEqual({ state: "swept", ...untouched, left: [{ path: "PS", reason: "link" }] });
  expect(existsSync(old)).toBe(true);
  expect(lstatSync(join(root, "PS")).isSymbolicLink()).toBe(true);
});

test("cleanup refuses a _hub that is a link and touches nothing", async () => {
  const outside = temp();
  const old = put(outside, "PS/old.png", png());
  mkdirSync(join(outside, "OS"));
  const root = join(temp(), "_hub");
  symlinkSync(outside, root, "dir");
  expect(await sweepEvaluationImages(root, { now: later(30) })).toEqual({
    state: "refused",
    ...untouched,
  });
  expect(existsSync(old)).toBe(true);
  expect(existsSync(join(outside, "OS"))).toBe(true);
  expect(lstatSync(root).isSymbolicLink()).toBe(true);
});

test("cleanup leaves links, hard links, FIFOs, subfolders, hidden files and odd names, and deletes only plain image files", async () => {
  const outside = temp();
  const secret = put(outside, "secret.png", png());
  const root = hub();
  put(root, "PS/old.png", png());
  symlinkSync(secret, join(root, "PS", "link.png"), "file");
  linkSync(secret, join(root, "PS", "hard.png"));
  mkdirSync(join(root, "PS", "folder.png"));
  const kept = [
    put(root, "PS/sub/old.png", png()),
    put(root, "PS/.hidden.png", png()),
    put(root, "PS/notes.txt", "notes"),
    put(root, "PS/evil\u202Egnp.png", png()),
    put(root, "stray.png", png()),
    put(root, "misc/old.png", png()),
    put(root, ".cache/old.png", png()),
  ];
  const expected = [
    "PS/evil\uFFFDgnp.png name",
    "PS/folder.png not-plain",
    "PS/hard.png not-plain",
    "PS/link.png link",
    "PS/notes.txt name",
    "PS/sub name",
    "misc name",
    "stray.png name",
  ];
  // Windows cannot create these names or FIFOs, so they are made elsewhere only.
  if (process.platform !== "win32") {
    execFileSync("mkfifo", [join(root, "PS", "pipe.png")]);
    kept.push(put(root, "PS/bell\u0007.png", png()), put(root, "PS/CON.png", png()));
    expected.push("PS/bell\uFFFD.png name", "PS/CON.png name", "PS/pipe.png not-plain");
  }
  const swept = await sweepEvaluationImages(root, { now: later(30) });
  expect(swept.removed).toEqual(["PS/old.png"]);
  expect(lefts(swept)).toEqual(expected.sort());
  expect(swept.left.filter((l) => /[\p{Cc}\p{Cf}]/u.test(l.path))).toEqual([]);
  for (const path of [
    ...kept,
    secret,
    join(root, "PS", "hard.png"),
    join(root, "PS", "folder.png"),
  ])
    expect(existsSync(path), path).toBe(true);
  expect(lstatSync(join(root, "PS", "link.png")).isSymbolicLink()).toBe(true);
});

test("cleanup does nothing when _hub lies inside a linked project folder, or a linked project folder inside _hub", async () => {
  const home = temp();
  const root = join(home, "Project Hub", "_hub");
  const old = put(root, "PS/old.png", png());
  for (const avoid of [[home], [join(home, "Project Hub")], [root], [join(root, "PS")]])
    expect(await sweepEvaluationImages(root, { avoid, now: later(30) })).toEqual({
      state: "inside-project",
      ...untouched,
    });
  // By its real path too: the same _hub reached through a link above it.
  const alias = join(temp(), "alias");
  symlinkSync(home, alias, "dir");
  const through = join(alias, "Project Hub", "_hub");
  expect(
    await sweepEvaluationImages(through, { avoid: [join(home, "Project Hub")], now: later(30) }),
  ).toMatchObject({ state: "inside-project" });
  expect(existsSync(old)).toBe(true);
  // A linked folder elsewhere does not stop it.
  expect((await sweepEvaluationImages(root, { avoid: [temp()], now: later(30) })).removed).toEqual([
    "PS/old.png",
  ]);
});

test("an invalid root throws: a folder not named _hub is never swept", async () => {
  const base = temp();
  const old = put(base, "hub/PS/old.png", png());
  mkdirSync(join(base, "_hub"));
  for (const bad of [
    "_hub",
    "relative/_hub",
    join(base, "hub"),
    join(base, "hub", "PS"),
    `${base}/x/../_hub`,
    `${join(base, "_hub")}/`,
  ])
    await expect(sweepEvaluationImages(bad, { now: later(30) }), bad).rejects.toThrow();
  expect(existsSync(old)).toBe(true);
});

test("a missing _hub is reported and nothing is created", async () => {
  const base = temp();
  for (const root of [join(base, "_hub"), join(base, "Project Hub", "_hub")]) {
    expect(await sweepEvaluationImages(root, { now: later(30) })).toEqual({
      state: "missing",
      ...untouched,
    });
    expect(existsSync(root)).toBe(false);
  }
  expect(existsSync(join(base, "Project Hub"))).toBe(false);
});

test("a project folder goes only after an hour empty, and _hub itself never goes", async () => {
  const root = hub();
  put(root, "OS/.DS_Store", "");
  mkdirSync(join(root, "misc"));
  const minutes = (n: number) => () => Date.now() + n * 60_000;
  expect((await sweepEvaluationImages(root, { now: minutes(30) })).folders).toEqual([]);
  expect(existsSync(join(root, "PS"))).toBe(true);
  expect((await sweepEvaluationImages(root, { now: minutes(120) })).folders).toEqual(["PS"]);
  expect(existsSync(join(root, "PS"))).toBe(false);
  // A hidden file keeps its folder, and a folder not named for a project is never removed.
  expect(existsSync(join(root, "OS"))).toBe(true);
  expect(existsSync(join(root, "misc"))).toBe(true);
  rmSync(join(root, "OS"), { recursive: true });
  rmSync(join(root, "misc"), { recursive: true });
  expect(await sweepEvaluationImages(root, { now: later(365) })).toEqual({
    state: "swept",
    ...untouched,
  });
  expect(existsSync(root)).toBe(true);
});

test("listings are capped and the result says so", async () => {
  const files = hub();
  for (let i = 0; i < 5; i++) put(files, `PS/old${i}.png`, png());
  const capped = await sweepEvaluationImages(files, { now: later(8), limits: { entries: 3 } });
  expect(capped.limited).toBe(true);
  expect(capped.removed).toHaveLength(3);
  expect(capped.folders).toEqual([]);
  const folders = hub();
  for (const key of ["AB", "CD"]) mkdirSync(join(folders, key));
  const few = await sweepEvaluationImages(folders, { now: later(8), limits: { folders: 2 } });
  expect(few.limited).toBe(true);
  expect(few.folders).toHaveLength(2);
  const odd = hub();
  for (let i = 0; i < 5; i++) put(odd, `PS/note${i}.txt`, "note");
  const left = await sweepEvaluationImages(odd, { now: later(8), limits: { left: 2 } });
  expect(left.left).toHaveLength(2);
  expect(left.limited).toBe(false);
});

test("one project's request does not protect another project's image", async () => {
  const root = hub();
  put(root, "PS/shot.png", png());
  put(root, "OS/shot.png", png());
  put(root, "project-ab12cd34/Shot.PNG", png());
  const references = [
    { key: "OS", name: "shot.png" },
    { key: "PROJECT-AB12CD34", name: "shot.png" },
  ];
  const swept = await sweepEvaluationImages(root, { references, now: later(8) });
  expect(swept.removed).toEqual(["PS/shot.png"]);
  expect(existsSync(join(root, "OS", "shot.png"))).toBe(true);
  expect(existsSync(join(root, "project-ab12cd34", "Shot.PNG"))).toBe(true);
});

// Junctions exist only on Windows. Elsewhere Node makes a plain symlink for
// "junction", which the link test above already covers, so this runs on Windows only.
test.runIf(process.platform === "win32")(
  "a junction as a project folder is left alone (Windows only)",
  async () => {
    const outside = temp();
    const old = put(outside, "old.png", png());
    const root = join(temp(), "_hub");
    mkdirSync(root);
    symlinkSync(outside, join(root, "PS"), "junction");
    const swept = await sweepEvaluationImages(root, { now: later(30) });
    expect(swept.left).toEqual([{ path: "PS", reason: "link" }]);
    expect(swept.removed).toEqual([]);
    expect(existsSync(old)).toBe(true);
  },
);
