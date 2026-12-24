import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import fsp from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { afterEach, expect, test, vi } from "vitest";
import { contextFolder } from "../apps/desktop/context";
import { evaluationRoot } from "../apps/desktop/evaluation";
import { profileTitle } from "../apps/desktop/profile";
import { type Project, project } from "../packages/contracts";
import { evaluationLimits, imageProblem, imageType } from "../packages/contracts/evaluation";
import {
  evaluationSweep,
  type HubFile,
  hubFolderRule,
  type ImageReference,
  imageHeader,
  imageNameRule,
  retentionOf,
} from "../packages/core/evaluation";
import { givenLimits } from "../packages/core/images";
import { folderKey } from "../packages/core/keys";
import { samePath } from "../packages/core/paths";
import {
  inPlace,
  type LinkedFolder,
  linkedFolders,
  openHubFolder,
  readEvaluationImage,
  removeInside,
  sweepEvaluationImages,
} from "../packages/platform/evaluation";
import { removesAt } from "./fixtures/sweep";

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
    unnamedDays: 30,
    emptyFolderMs: 7 * 24 * 60 * 60 * 1000,
    keepBytes: 4 * 1024 * 1024,
  });
  expect(retentionOf(evaluationLimits)).toEqual({
    keepMs: 7 * 24 * 60 * 60 * 1000,
    unnamedMs: 30 * 24 * 60 * 60 * 1000,
  });
  expect(imageType.options).toEqual(["png", "jpeg", "webp"]);
  expect(imageProblem.options).toEqual([
    "gone",
    "refused",
    "other-name",
    "not-image",
    "too-large",
    "unreadable",
  ]);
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

test("what follows a picture is let through only where that is asked for (B64)", () => {
  const more = Buffer.from("a film that came with it");
  const after = { ...evaluationLimits, after: true } as const;
  for (const [type, whole] of [
    ["png", png(3, 2)],
    ["jpeg", baseline],
    ["jpeg", progressive],
    ["webp", lossy],
    ["webp", extended],
  ] as const) {
    const longer = Buffer.concat([whole, more]);
    expect(imageHeader(longer), type).toEqual(notImage);
    expect(imageHeader(longer, after), type).toEqual({ type, width: 3, height: 2 });
    // One that isn't whole is still none, and what doesn't belong before the end is no better there.
    expect(imageHeader(whole.subarray(0, -2), after), type).toEqual(notImage);
  }
  const actl = chunk("acTL", Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]));
  const moves = Buffer.concat([png().subarray(0, 33), actl, png().subarray(33), more]);
  expect(imageHeader(moves, after)).toEqual(notImage);
  expect(imageHeader(Buffer.concat([riff(vp8x(3, 2, 0x02), vp8l(3, 2)), more]), after)).toEqual(
    notImage,
  );
  // The limits of the window that takes them hold for the picture, and for all of the file.
  expect(imageHeader(Buffer.concat([jpeg(5712, 4284), more]), givenLimits)).toMatchObject({
    width: 5712,
  });
  // What a phone calls 64 megapixels.
  expect(imageHeader(jpeg(9248, 6936), givenLimits)).toMatchObject({ width: 9248 });
  expect(imageHeader(jpeg(9300, 7300), givenLimits)).toEqual(tooLarge);
  expect(imageHeader(jpeg(40_000, 2), givenLimits)).toEqual(tooLarge);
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

test("retention: an image no request names goes 30 days after it last changed; a future or invalid time keeps it", () => {
  const old = file("old.png");
  const recent = file("recent.png", start + 2 * day);
  expect(removesAt(old, [], rule)).toBe(start + 30 * day);
  const sweep = evaluationSweep([old, recent], [], start + 31 * day, rule);
  expect(names(sweep.remove)).toEqual(["PS/old.png"]);
  expect(names(sweep.keep)).toEqual(["PS/recent.png"]);
  expect(evaluationSweep([old], [], start + 30 * day - 1, rule).remove).toEqual([]);

  const now = start + 30 * day;
  const future = file("future.png", now + 365 * day);
  expect(removesAt(future, [], rule)).toBe(now + 395 * day);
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
  // Letters with two lower-case forms, or two upper-case ones, fold alike.
  for (const [disk, asked] of [
    ["\u03c3.png", "\u03c2.png"],
    ["I.png", "\u0131.png"],
    ["s.png", "\u017f.png"],
    ["Stra\u00dfe.png", "STRA\u1e9eE.png"],
    ["Stra\u00dfe.png", "STRASSE.png"],
  ] as const)
    expect(removesAt(file(disk), [open("PS", asked)], rule), disk).toBeNull();
  const unkeyed = file("a.png", start, "project-ab12cd34");
  expect(removesAt(unkeyed, [open("PROJECT-AB12CD34", "a.png")], rule)).toBeNull();

  const shot = file("shot.png");
  expect(removesAt(shot, [open("OS", "shot.png")], rule)).toBe(start + 30 * day);
  expect(removesAt(shot, [open("PS", "shot2.png")], rule)).toBe(start + 30 * day);
  const other = { ...shot, key: "OS" };
  const sweep = evaluationSweep([shot, other], [open("OS", "shot.png")], start + 31 * day, rule);
  expect(names(sweep.remove)).toEqual(["PS/shot.png"]);
  expect(names(sweep.keep)).toEqual(["OS/shot.png"]);
  // The sweep returns the caller's own records, with whatever else they carry.
  const tracked = { ...shot, inode: 42n };
  expect(evaluationSweep([tracked], [], start + 31 * day, rule).remove[0]?.inode).toBe(42n);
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

/**
 * A catalog as cleanup is given it: a project for each key and one without a key, the images their
 * requests name, and folders linked to the first.
 */
function catalog(
  o: { keys?: string[]; references?: ImageReference[]; avoid?: LinkedFolder[] } = {},
): Project[] {
  const at = (ms: number) => new Date(ms).toISOString();
  return [...(o.keys ?? ["PS", "OS", "AB", "CD"]), undefined].map((key, i) => {
    const id = key ? crypto.randomUUID() : "AB12cd34-0000-4000-8000-000000000000";
    const fields = { title: `Project ${i}`, ...(key ? { key } : {}) };
    const item = {
      kind: "Issue" as const,
      title: "Garage",
      id: crypto.randomUUID(),
      revision: 1,
      lease: null,
    };
    const named = (o.references ?? []).filter((r) => r.key === folderKey({ id, key }));
    const works = named.flatMap((r) => {
      const request = crypto.randomUUID();
      const asked = {
        id: request,
        kind: "decide",
        for: null,
        grant: "g",
        decide: { question: "Which one?", fallback: "The first" },
        images: [{ folder: r.key, name: r.name, digest: "a".repeat(64) }],
      };
      return [
        { at: at(0), work: { type: "ask", item, raise: asked } },
        ...(r.resolvedAt === undefined
          ? []
          : [
              {
                at: at(r.resolvedAt),
                work: { type: "answer", item, resolve: [{ id: request, outcome: "dismissed" }] },
              },
            ]),
      ];
    });
    return project.parse({
      ...fields,
      id,
      revision: works.length + 1,
      locations:
        i === 0
          ? (o.avoid ?? []).map((folder) => ({
              ...folder,
              id: crypto.randomUUID(),
              kind: "folder",
              platform: process.platform,
              rootDevice: folder.device,
            }))
          : [],
      history: [{ at: at(0), work: undefined }, ...works].map(({ at, work }, n) => ({
        revision: n + 1,
        at,
        actor: "Owner",
        before: n ? fields : null,
        after: fields,
        ...(work ? { work } : {}),
      })),
    });
  });
}

/** A clock `days` ahead, to age files without touching their times. */
const later = (days: number) => () => Date.now() + days * day;
const untouched = { removed: [], folders: [], left: [], limited: false };
const lefts = (swept: { left: { path: string; reason: string }[] }) =>
  swept.left.map((l) => `${l.path} ${l.reason}`).sort();

test("with no requests, cleanup removes images unchanged for 30 days and keeps newer ones", async () => {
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
  expect(await sweepEvaluationImages(root, catalog(), { now: later(29) })).toEqual({
    state: "swept",
    ...untouched,
  });
  const swept = await sweepEvaluationImages(root, catalog(), { now: later(31) });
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
  expect(
    (await sweepEvaluationImages(root, catalog({ references }), { now: later(8) })).removed,
  ).toEqual([]);
  expect(
    (await sweepEvaluationImages(root, catalog({ references }), { now: later(10) })).removed,
  ).toEqual(["PS/answered.png"]);
  expect(
    (await sweepEvaluationImages(root, catalog({ references }), { now: later(365) })).removed,
  ).toEqual([]);
  expect(existsSync(join(root, "PS", "asked.png"))).toBe(true);
});

test("cleanup never deletes through a project folder that is a link", async () => {
  const outside = temp();
  const old = put(outside, "old.png", png());
  const root = join(temp(), "_hub");
  mkdirSync(root);
  symlinkSync(outside, join(root, "PS"), "dir");
  const swept = await sweepEvaluationImages(root, catalog(), { now: later(40) });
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
  expect(await sweepEvaluationImages(root, catalog(), { now: later(40) })).toEqual({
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
  const swept = await sweepEvaluationImages(root, catalog(), { now: later(40) });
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

/** A linked project folder as a location records it: the path it was linked by and the folder's identity. */
function linkedAs(path: string, folder = path): LinkedFolder {
  const info = statSync(folder, { bigint: true });
  return { path, device: String(info.dev), fileId: String(info.ino) };
}

/** A folder linked by a path alone, whose identity matches nothing here. */
const byPath = (path: string): LinkedFolder => ({ path, device: "0", fileId: "0" });

test("cleanup does nothing when _hub lies inside a linked project folder, or a linked project folder inside _hub", async () => {
  const home = temp();
  const root = join(home, "Project Hub", "_hub");
  const old = put(root, "PS/old.png", png());
  for (const path of [home, join(home, "Project Hub"), root, join(root, "PS")])
    expect(
      await sweepEvaluationImages(root, catalog({ avoid: [linkedAs(path)] }), { now: later(40) }),
    ).toEqual({
      state: "inside-project",
      ...untouched,
    });
  // By its real path too: the same _hub reached through a link above it.
  const alias = join(temp(), "alias");
  symlinkSync(home, alias, "dir");
  const through = join(alias, "Project Hub", "_hub");
  const above = join(home, "Project Hub");
  for (const linked of [linkedAs(above), byPath(above), byPath(join(root, "PS"))])
    expect(
      await sweepEvaluationImages(through, catalog({ avoid: [linked] }), { now: later(40) }),
    ).toMatchObject({ state: "inside-project" });
  expect(existsSync(old)).toBe(true);
  // A linked folder elsewhere does not stop it.
  expect(
    (await sweepEvaluationImages(root, catalog({ avoid: [linkedAs(temp())] }), { now: later(40) }))
      .removed,
  ).toEqual(["PS/old.png"]);
});

// A bind mount, a subst drive, a firmlink or a short name gives a folder a second path. A location
// linked by such a path matches nothing by text, so it is caught by its identity.
test("cleanup does nothing when a linked project folder is _hub, a folder above it or a project's folder, by another path", async () => {
  const home = temp();
  const root = join(home, "Project Hub", "_hub");
  const old = put(root, "PS/old.png", png());
  const other = put(root, "OS/old.png", png());
  const alias = join(temp(), "alias");
  symlinkSync(home, alias, "dir");
  for (const [path, folder] of [
    [alias, home],
    [join(alias, "Project Hub"), join(home, "Project Hub")],
    [join(alias, "Project Hub", "_hub"), root],
  ] as const)
    expect(
      await sweepEvaluationImages(root, catalog({ avoid: [linkedAs(path, folder)] }), {
        now: later(40),
      }),
      path,
    ).toEqual({ state: "inside-project", ...untouched });
  expect(existsSync(old)).toBe(true);
  const project = linkedAs(join(alias, "Project Hub", "_hub", "PS"), join(root, "PS"));
  const swept = await sweepEvaluationImages(root, catalog({ avoid: [project] }), {
    now: later(40),
  });
  expect(swept).toMatchObject({ state: "swept", removed: ["OS/old.png"] });
  expect(swept.left).toEqual([{ path: "PS", reason: "linked" }]);
  expect(existsSync(old)).toBe(true);
  expect(existsSync(other)).toBe(false);
});

// On Windows lstat follows a junction to a volume named by GUID, so only the real path shows it.
// A plain symlink stands in for it here, checked by the real-path test alone.
test("_hub and a project's folder must resolve where their names say", async () => {
  const outside = temp();
  mkdirSync(join(outside, "PS"));
  const root = hub();
  expect(await inPlace(root)).toBe(true);
  expect(await inPlace(root, "PS")).toBe(true);
  symlinkSync(outside, join(root, "OS"), "dir");
  expect(await inPlace(root, "OS")).toBe(false);
  const linked = join(temp(), "_hub");
  symlinkSync(outside, linked, "dir");
  expect(await inPlace(linked)).toBe(false);
  expect(await inPlace(linked, "PS")).toBe(false);
  // Compared without letter case where the platform ignores it, and macOS also ignores Unicode form.
  expect(samePath("C:\\Users\\Ann\\_hub", "c:\\users\\ann\\_HUB\\", "win32")).toBe(true);
  expect(samePath("/Users/Ann/Caf\u00e9/_hub", "/users/ann/Cafe\u0301/_hub", "darwin")).toBe(true);
  expect(samePath("/home/ann/_hub", "/home/Ann/_hub", "linux")).toBe(false);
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
    await expect(sweepEvaluationImages(bad, catalog(), { now: later(40) }), bad).rejects.toThrow();
  expect(existsSync(old)).toBe(true);
});

test("a missing _hub is reported and nothing is created", async () => {
  const base = temp();
  for (const root of [join(base, "_hub"), join(base, "Project Hub", "_hub")]) {
    expect(await sweepEvaluationImages(root, catalog(), { now: later(40) })).toEqual({
      state: "missing",
      ...untouched,
    });
    expect(existsSync(root)).toBe(false);
  }
  expect(existsSync(join(base, "Project Hub"))).toBe(false);
});

test("a project folder goes only after 7 days empty, and _hub itself never goes", async () => {
  const root = hub();
  put(root, "OS/.DS_Store", "");
  mkdirSync(join(root, "misc"));
  expect((await sweepEvaluationImages(root, catalog(), { now: later(6) })).folders).toEqual([]);
  expect(existsSync(join(root, "PS"))).toBe(true);
  expect((await sweepEvaluationImages(root, catalog(), { now: later(8) })).folders).toEqual(["PS"]);
  expect(existsSync(join(root, "PS"))).toBe(false);
  // A hidden file keeps its folder, and a folder not named for a project is never removed.
  expect(existsSync(join(root, "OS"))).toBe(true);
  expect(existsSync(join(root, "misc"))).toBe(true);
  rmSync(join(root, "OS"), { recursive: true });
  rmSync(join(root, "misc"), { recursive: true });
  expect(await sweepEvaluationImages(root, catalog(), { now: later(365) })).toEqual({
    state: "swept",
    ...untouched,
  });
  expect(existsSync(root)).toBe(true);
});

test("listings are capped and the result says so", async () => {
  const files = hub();
  for (let i = 0; i < 5; i++) put(files, `PS/old${i}.png`, png());
  const capped = await sweepEvaluationImages(files, catalog(), {
    now: later(31),
    limits: { entries: 3 },
  });
  expect(capped.limited).toBe(true);
  expect(capped.removed).toHaveLength(3);
  expect(capped.folders).toEqual([]);
  const folders = hub();
  for (const key of ["AB", "CD"]) mkdirSync(join(folders, key));
  const few = await sweepEvaluationImages(folders, catalog(), {
    now: later(31),
    limits: { folders: 2 },
  });
  expect(few.limited).toBe(true);
  expect(few.folders).toHaveLength(2);
  const odd = hub();
  for (let i = 0; i < 5; i++) put(odd, `PS/note${i}.txt`, "note");
  const left = await sweepEvaluationImages(odd, catalog(), { now: later(31), limits: { left: 2 } });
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
    { key: "project-ab12cd34", name: "shot.png" },
  ];
  const swept = await sweepEvaluationImages(root, catalog({ references }), { now: later(31) });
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
    const swept = await sweepEvaluationImages(root, catalog(), { now: later(40) });
    expect(swept.left).toEqual([{ path: "PS", reason: "link" }]);
    expect(swept.removed).toEqual([]);
    expect(existsSync(old)).toBe(true);
  },
);

/**
 * Swaps a folder with a link to another folder, over and over, through a spare name, until the
 * time is up. Fixed code; the paths arrive as arguments.
 */
const swapper = `
const fs=require("node:fs")
const [a,b,spare,ms]=process.argv.slice(1)
const end=Date.now()+Number(ms)
while(Date.now()<end){fs.renameSync(a,spare);fs.renameSync(b,a);fs.renameSync(a,b);fs.renameSync(spare,a)}
`;

// A process running as the owner can rename folders inside _hub while cleanup runs. Windows
// cannot rename a folder another process works in, so this runs elsewhere only.
test.runIf(process.platform !== "win32")(
  "a project folder swapped for a link during cleanup never redirects a deletion outside _hub",
  async () => {
    const base = temp();
    const root = join(base, "_hub");
    mkdirSync(join(root, "PS"), { recursive: true });
    writeFileSync(join(root, "PS", ".keep"), "");
    const outside = join(base, "Pictures");
    mkdirSync(outside);
    for (let i = 0; i < 300; i++)
      writeFileSync(join(outside, `photo${String(i).padStart(3, "0")}.png`), "an owner's photo");
    symlinkSync(outside, join(root, ".swap"), "dir");
    const args = [join(root, "PS"), join(root, ".swap"), join(root, ".spare"), "2000"];
    const swapping = spawn(process.execPath, ["-e", swapper, ...args], { stdio: "ignore" });
    const projects = catalog();
    try {
      const stop = Date.now() + 1500;
      while (Date.now() < stop)
        await sweepEvaluationImages(root, projects, { now: later(40) }).catch(() => undefined);
    } finally {
      await new Promise((done) =>
        swapping.exitCode !== null ? done(undefined) : swapping.once("exit", done),
      );
    }
    expect(readdirSync(outside)).toHaveLength(300);
  },
);

const identity = (path: string) => {
  const info = lstatSync(path, { bigint: true });
  return { id: `${info.dev}:${info.ino}`, stamp: `${info.mtimeNs}:${info.ctimeNs}` };
};
const removal = (path: string, name = path.split(/[\\/]/).pop() ?? "") => ({
  name,
  kind: "file" as const,
  ...identity(path),
});

test("the remover deletes only by name inside the folder it was given, after checking each name again", async () => {
  const outside = temp();
  const secret = put(outside, "old.png", png());
  const root = hub();
  const dir = join(root, "PS");
  const pinned = { path: dir, folder: identity(dir).id, parent: identity(root).id };
  const old = put(root, "PS/old.png", png());
  // Another folder's identity, or a path that leads elsewhere: nothing is deleted.
  for (const folder of [
    { ...pinned, folder: identity(outside).id },
    { ...pinned, parent: identity(outside).id },
  ])
    expect(await removeInside(folder, [removal(old)])).toEqual(["changed"]);
  symlinkSync(outside, join(root, "OS"), "dir");
  expect(await removeInside({ ...pinned, path: join(root, "OS") }, [removal(secret)])).toEqual([
    "changed",
  ]);
  expect(existsSync(secret) && existsSync(old)).toBe(true);
  // Replaced, changed, linked twice, or named with a separator: left as it is.
  const replaced = removal(put(root, "PS/replaced.png", png()));
  rmSync(join(dir, "replaced.png"));
  put(root, "PS/replaced.png", png());
  const changed = removal(put(root, "PS/changed.png", png()));
  // Windows stamps file times from a clock that ticks about every 15 ms, so a
  // rewrite at once can keep the same change time. Real changes come days later.
  await new Promise((resolve) => setTimeout(resolve, 50));
  writeFileSync(join(dir, "changed.png"), png(3, 2));
  const hard = put(root, "PS/hard.png", png());
  const twice = removal(hard);
  linkSync(hard, join(outside, "hard.png"));
  const outward = {
    ...removal(secret),
    name: `..${process.platform === "win32" ? "\\" : "/"}x.png`,
  };
  const another = { ...removal(old), id: identity(secret).id };
  expect(
    await removeInside(pinned, [
      replaced,
      changed,
      { ...twice, ...identity(hard) },
      outward,
      another,
    ]),
  ).toEqual(["changed", "changed", "changed", "changed", "changed"]);
  for (const name of ["replaced.png", "changed.png", "hard.png"])
    expect(existsSync(join(dir, name)), name).toBe(true);
  // The file it was given goes, and a name already gone says so.
  expect(await removeInside(pinned, [removal(old), removal(old)])).toEqual(["removed", "gone"]);
  expect(existsSync(old)).toBe(false);
  expect(existsSync(secret)).toBe(true);
});

const mode = (path: string) => statSync(path).mode & 0o777;

test("asking for a project's folder makes it once, for the owner only; asking again leaves what is there (B61)", async () => {
  const home = temp();
  const root = evaluationRoot(home, "Project Hub");
  const folder = join(root, "PS");
  expect(await openHubFolder(root, "PS", [])).toEqual({ path: folder });
  // Only the folder that holds _hub, _hub and the project's folder.
  expect(readdirSync(home)).toEqual(["Project Hub"]);
  expect(readdirSync(dirname(root))).toEqual(["_hub"]);
  expect(readdirSync(root)).toEqual(["PS"]);
  // Windows has no such modes.
  if (process.platform !== "win32")
    expect([dirname(root), root, folder].map(mode)).toEqual([0o700, 0o700, 0o700]);
  // A picture saved there is read back, and asking again leaves it and the folder there.
  const picture = put(root, "PS/after.png", png());
  const before = [folder, picture].map((path) => statSync(path, { bigint: true }));
  expect(await openHubFolder(root, "PS", [])).toEqual({ path: folder });
  const after = [folder, picture].map((path) => statSync(path, { bigint: true }));
  expect(after.map((info) => info.ino)).toEqual(before.map((info) => info.ino));
  expect(after[1]?.mtimeNs).toBe(before[1]?.mtimeNs);
  expect(readdirSync(folder)).toEqual(["after.png"]);
  expect(await readEvaluationImage(root, "PS", "after.png")).toMatchObject({ type: "png" });
  expect(await openHubFolder(root, "project-ab12cd34", [])).toEqual({
    path: join(root, "project-ab12cd34"),
  });
  // Folders the owner made keep their modes.
  if (process.platform !== "win32") {
    const own = join(temp(), "Project Hub", "_hub");
    mkdirSync(join(own, "PS"), { recursive: true });
    for (const path of [dirname(own), own, join(own, "PS")]) chmodSync(path, 0o755);
    expect(await openHubFolder(own, "PS", [])).toEqual({ path: join(own, "PS") });
    expect([dirname(own), own, join(own, "PS")].map(mode)).toEqual([0o755, 0o755, 0o755]);
  }
});

test.each([
  ["by name, as Windows does", 1],
  ["the other way round", -1],
])("names that aren't images don't use up the cleanup's limit, listed %s (B61)", async (_, way) => {
  const root = hub();
  // Harness traces, say, listed before or after the images.
  for (let i = 0; i < 40; i++) {
    put(root, `PS/${i}-trace.txt`, "");
    put(root, `PS/.${i}`, "");
    put(root, `${i} not a project/old.png`, png());
  }
  for (let i = 0; i < 3; i++) put(root, `PS/shot ${i}.png`, png());
  const limits = { entries: 3, folders: 1 };
  // Each disk lists a folder in an order of its own, so this one is given.
  const opendir = (async (path: string) => {
    const entries = readdirSync(path, { withFileTypes: true }).sort(
      (x, y) => way * (x.name < y.name ? -1 : 1),
    );
    return { read: async () => entries.shift() ?? null, close: async () => {} };
  }) as unknown as typeof fsp.opendir;
  const sweep = () =>
    during({ opendir }, () => sweepEvaluationImages(root, catalog(), { now: later(40), limits }));
  const swept = await sweep();
  expect(swept).toMatchObject({ limited: false, folders: [] });
  expect(swept.removed).toEqual(["PS/shot 0.png", "PS/shot 1.png", "PS/shot 2.png"]);
  // The first few of them are said to be left alone, hidden ones never, and none is deleted.
  expect(swept.left).toHaveLength(way > 0 ? 1 : 4);
  expect(swept.left.map((l) => l.reason)).not.toContain("failed");
  expect(readdirSync(join(root, "PS"))).toHaveLength(80);
  put(root, "OS/a.png", png());
  for (let i = 0; i < 4; i++) put(root, `PS/shot ${i}.png`, png());
  expect((await sweep()).limited).toBe(true);
});

test("a folder whose time can't be refreshed is still given out (B61)", async () => {
  const root = evaluationRoot(temp(), "Project Hub");
  const lutimes = (() =>
    Promise.reject(Object.assign(Error("EPERM"), { code: "EPERM" }))) as typeof fsp.lutimes;
  // As when another user made the folder and this one may only write in it.
  expect(await during({ lutimes }, () => openHubFolder(root, "PS", []))).toEqual({
    path: join(root, "PS"),
  });
});

test("an agent told an old empty folder has 7 days to use it (B61)", async () => {
  const root = evaluationRoot(temp(), "Project Hub");
  await openHubFolder(root, "PS", []);
  const folder = join(root, "PS");
  const changed = () => {
    const info = statSync(folder);
    return Math.max(info.mtimeMs, info.ctimeMs);
  };
  const made = changed();
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(await openHubFolder(root, "PS", [])).toEqual({ path: folder });
  const told = changed();
  expect(told - made).toBeGreaterThan(50);
  // Seven days after it was made, and not yet seven after the agent was told.
  const sweep = (at: number) => sweepEvaluationImages(root, catalog(), { now: () => at });
  expect((await sweep(made + 7 * day + 25)).folders).toEqual([]);
  expect(existsSync(folder)).toBe(true);
  expect((await sweep(told + 7 * day + 25)).folders).toEqual(["PS"]);
  // A folder Hub refuses to give out isn't touched, nor one a link leads to.
  const outside = temp();
  const linked = hub();
  symlinkSync(outside, join(linked, "OS"), "dir");
  const before = statSync(outside).mtimeMs;
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await openHubFolder(linked, "OS", [])).toEqual(refused);
  expect(statSync(outside).mtimeMs).toBe(before);
});

/** Runs with some of node:fs/promises replaced, to stand in for another program at the same moment. */
async function during<T>(replaced: Partial<typeof fsp>, run: () => Promise<T>) {
  const real = Object.fromEntries(Object.keys(replaced).map((k) => [k, Reflect.get(fsp, k)]));
  Object.assign(fsp, replaced);
  syncBuiltinESMExports();
  try {
    return await run();
  } finally {
    Object.assign(fsp, real);
    syncBuiltinESMExports();
  }
}

test("the folder that holds _hub swapped for a link into a linked project is noticed before the agent is told (B61)", async () => {
  const home = temp();
  const lamp = join(home, "work", "lamp");
  mkdirSync(lamp, { recursive: true });
  const parent = join(home, "Project Hub");
  mkdirSync(parent);
  const root = join(parent, "_hub");
  const { mkdir } = fsp;
  let swapped = false;
  const swap = (async (path: string, options: { mode: number }) => {
    if (!swapped && path === parent) {
      swapped = true;
      renameSync(parent, join(home, "old"));
      symlinkSync(lamp, parent, "dir");
    }
    return mkdir(path, options);
  }) as typeof mkdir;
  const inside = { problem: "inside-project" };
  for (const linked of [linkedAs(lamp), byPath(lamp)]) {
    swapped = false;
    expect(await during({ mkdir: swap }, () => openHubFolder(root, "PS", [linked]))).toEqual(
      inside,
    );
    expect(swapped).toBe(true);
    expect(await openHubFolder(root, "PS", [linked])).toEqual(inside);
    unlinkSync(parent);
    renameSync(join(home, "old"), parent);
  }
});

test("a folder on the way to _hub that can't be checked stops the cleanup (B61)", async () => {
  const home = temp();
  const root = join(home, "Project Hub", "_hub");
  const old = put(root, "PS/old.png", png());
  const { lstat } = fsp;
  const locked = (async (path: string, options: { bigint: true }) => {
    if (path === home) throw Object.assign(Error("EACCES"), { code: "EACCES" });
    return lstat(path, options);
  }) as unknown as typeof lstat;
  const sweep = () => sweepEvaluationImages(root, catalog(), { now: later(40) });
  expect(await during({ lstat: locked }, sweep)).toEqual({ state: "inside-project", ...untouched });
  expect(existsSync(old)).toBe(true);
  expect((await sweep()).removed).toEqual(["PS/old.png"]);
});

test("a deletion that fails is told, and the image waits for the next cleanup (B61)", async () => {
  const root = hub();
  const old = put(root, "PS/old.png", png());
  mkdirSync(join(root, "OS"));
  const sweep = () => sweepEvaluationImages(root, catalog(), { now: later(40) });
  const { execPath } = process;
  try {
    // The process that deletes can't start.
    process.execPath = join(root, "none", "node");
    const swept = await sweep();
    expect(swept).toMatchObject({ state: "swept", removed: [], folders: [] });
    expect(lefts(swept)).toEqual(["OS failed", "PS/old.png failed"]);
  } finally {
    process.execPath = execPath;
  }
  expect(existsSync(old)).toBe(true);
  expect(await sweep()).toMatchObject({ removed: ["PS/old.png"], folders: ["OS", "PS"], left: [] });
});

test("a large catalog's references are read once, not once for each folder (B61)", async () => {
  const root = join(temp(), "_hub");
  const keys = Array.from({ length: 20 }, (_, i) => `K${i}`);
  for (const key of keys) mkdirSync(join(root, key), { recursive: true });
  const references = keys.flatMap((key) =>
    Array.from({ length: 20 }, (_, i) => ({ key, name: `after ${i}.png` })),
  );
  const projects = catalog({ keys, references });
  // Folding a name to compare it is the work that grew: count that, not the time it takes.
  const folds = vi.spyOn(String.prototype, "normalize");
  try {
    expect((await sweepEvaluationImages(root, projects)).state).toBe("swept");
    expect(folds.mock.calls.length).toBeGreaterThan(0);
    expect(folds.mock.calls.length).toBeLessThan(references.length * 4);
  } finally {
    folds.mockRestore();
  }
});

test("a file opened by another name than its own is refused, so cleanup and Hub agree on it (B61)", async () => {
  const root = hub();
  const file = put(root, "PS/AFTER~1.PNG", png());
  const { realpath } = fsp;
  /** Windows gives a file's long name for its short one; here only the answer is made up. */
  const named = (own: string) =>
    during(
      {
        realpath: (async (path: string) =>
          path === file ? join(root, "PS", own) : realpath(path)) as typeof realpath,
      },
      () => readEvaluationImage(root, "PS", "AFTER~1.PNG"),
    );
  expect(await named("after the change.png")).toEqual({ problem: "other-name" });
  expect(await named("AFTER~1.PNG")).toMatchObject({ type: "png" });
  // Letter case is the same name where the platform says so.
  const other = await named("After~1.png");
  if (process.platform === "linux") expect(other).toEqual({ problem: "other-name" });
  else expect(other).toMatchObject({ type: "png" });
});

test.runIf(process.platform === "win32")(
  "a file named by its Windows short name is refused (Windows only)",
  async () => {
    const root = hub();
    put(root, "PS/after the change.png", png());
    // A volume can have short names turned off, and then nothing has this name.
    const short = "AFTERT~1.PNG";
    expect(await readEvaluationImage(root, "PS", short)).toEqual({
      problem: existsSync(join(root, "PS", short)) ? "other-name" : "gone",
    });
    expect(await readEvaluationImage(root, "PS", "After The Change.PNG")).toMatchObject({
      type: "png",
    });
  },
);

test("a link or a file as _hub or as the project's folder is refused, and nothing appears behind it (B61)", async () => {
  const outside = temp();
  // _hub is a link: the project's folder isn't made where it leads.
  const linked = join(temp(), "_hub");
  symlinkSync(outside, linked, "dir");
  expect(await openHubFolder(linked, "PS", [])).toEqual(refused);
  // The project's folder is a link, or a link to nothing.
  const root = hub();
  symlinkSync(outside, join(root, "OS"), "dir");
  expect(await openHubFolder(root, "OS", [])).toEqual(refused);
  const nowhere = join(outside, "nowhere");
  symlinkSync(nowhere, join(root, "AB"), "dir");
  expect(await openHubFolder(root, "AB", [])).toEqual(refused);
  // The folder that holds _hub is a link to nothing.
  const home = temp();
  symlinkSync(nowhere, join(home, "Project Hub"), "dir");
  expect(await openHubFolder(evaluationRoot(home, "Project Hub"), "PS", [])).toEqual(refused);
  expect(readdirSync(outside)).toEqual([]);
  for (const path of [linked, join(root, "OS"), join(root, "AB"), join(home, "Project Hub")])
    expect(lstatSync(path).isSymbolicLink(), path).toBe(true);
  // A plain file stands in the way.
  put(root, "CD", "a file where a project folder belongs");
  expect(await openHubFolder(root, "CD", [])).toEqual(refused);
  const file = join(temp(), "_hub");
  writeFileSync(file, "not a folder");
  expect(await openHubFolder(file, "PS", [])).toEqual(refused);
});

test("the folder that holds _hub may be the owner's own link, as for the reader (B61)", async () => {
  const elsewhere = temp();
  const home = temp();
  symlinkSync(elsewhere, join(home, "Project Hub"), "dir");
  const root = evaluationRoot(home, "Project Hub");
  // By its real path it would lie inside a linked project folder, or one inside it: nothing is made.
  for (const linked of [linkedAs(elsewhere), byPath(elsewhere), byPath(join(elsewhere, "_hub"))])
    expect(await openHubFolder(root, "PS", [linked]), linked.path).toEqual({
      problem: "inside-project",
    });
  expect(readdirSync(elsewhere)).toEqual([]);
  expect(await openHubFolder(root, "PS", [])).toEqual({ path: join(root, "PS") });
  expect(existsSync(join(elsewhere, "_hub", "PS"))).toBe(true);
});

test("with _hub inside a linked project folder, or one inside _hub, nothing is made (B61)", async () => {
  const home = temp();
  const root = evaluationRoot(home, "Project Hub");
  const inside = { problem: "inside-project" };
  const alias = join(temp(), "alias");
  symlinkSync(home, alias, "dir");
  // By path, also before the folders exist, and by identity alone.
  for (const linked of [
    byPath(home),
    byPath(join(home, "Project Hub")),
    byPath(root),
    byPath(join(root, "PS")),
    linkedAs(alias, home),
  ]) {
    expect(await openHubFolder(root, "PS", [linked]), linked.path).toEqual(inside);
    expect(readdirSync(home), linked.path).toEqual([]);
  }
  mkdirSync(join(home, "Project Hub"));
  const parent = linkedAs(join(alias, "Project Hub"), join(home, "Project Hub"));
  expect(await openHubFolder(root, "PS", [parent])).toEqual(inside);
  expect(readdirSync(join(home, "Project Hub"))).toEqual([]);
  // The project's own folder, linked by another path: an agent isn't told to write there.
  mkdirSync(join(root, "PS"), { recursive: true });
  const project = linkedAs(join(alias, "Project Hub", "_hub", "PS"), join(root, "PS"));
  expect(await openHubFolder(root, "PS", [project])).toEqual(inside);
  // A linked folder elsewhere doesn't stop it.
  expect(await openHubFolder(root, "PS", [linkedAs(temp())])).toEqual({ path: join(root, "PS") });
});

test("a folder that can't be made says so, and an invalid root or key throws (B61)", async () => {
  const home = temp();
  // The folder above is missing: Hub makes only the three it owns.
  const missing = evaluationRoot(join(home, "missing"), "Project Hub");
  expect(await openHubFolder(missing, "PS", [])).toEqual({ problem: "unwritable" });
  expect(readdirSync(home)).toEqual([]);
  // Modes mean nothing on Windows or to root.
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    chmodSync(home, 0o500);
    expect(await openHubFolder(evaluationRoot(home, "Project Hub"), "PS", [])).toEqual({
      problem: "unwritable",
    });
    chmodSync(home, 0o700);
  }
  const root = evaluationRoot(home, "Project Hub");
  for (const bad of ["_hub", "relative/_hub", home, join(root, "PS"), `${root}/`])
    await expect(openHubFolder(bad, "PS", []), bad).rejects.toThrow();
  for (const key of ["../PS", "PS/x", "ps", "", "..", "_hub"])
    await expect(openHubFolder(root, key, []), key).rejects.toThrow();
  expect(readdirSync(home)).toEqual([]);
});

// Junctions exist only on Windows. Elsewhere the link test above covers this.
test.runIf(process.platform === "win32")(
  "a junction as _hub or a project's folder is refused, and nothing is made behind it (Windows only)",
  async () => {
    const outside = temp();
    const linked = join(temp(), "_hub");
    symlinkSync(outside, linked, "junction");
    expect(await openHubFolder(linked, "PS", [])).toEqual(refused);
    const root = hub();
    symlinkSync(outside, join(root, "OS"), "junction");
    expect(await openHubFolder(root, "OS", [])).toEqual(refused);
    expect(readdirSync(outside)).toEqual([]);
  },
);

test("cleanup leaves a folder this catalog doesn't know, and cleans one under an earlier key (B61)", async () => {
  const root = hub();
  for (const key of ["PS", "OS", "ZZ", "project-ab12cd34", "project-ffffffff"])
    put(root, `${key}/old.png`, png());
  mkdirSync(join(root, "QQ"));
  // The Lamp project was OS before it was PS; the one without a key is known by its ID.
  const [lamp, , , , unkeyed] = catalog() as [Project, Project, Project, Project, Project];
  const fields = { title: lamp.title, key: "PS" };
  const renamed = project.parse({
    ...lamp,
    ...fields,
    revision: 2,
    history: [
      { ...lamp.history[0], after: { ...fields, key: "OS" } },
      {
        revision: 2,
        at: new Date(0).toISOString(),
        actor: "Owner",
        before: { ...fields, key: "OS" },
        after: fields,
      },
    ],
  });
  const swept = await sweepEvaluationImages(root, [renamed, unkeyed], { now: later(40) });
  expect(swept.removed).toEqual(["OS/old.png", "PS/old.png", "project-ab12cd34/old.png"]);
  // By this clock the ones just emptied changed 30 days ago, so they go too: QQ, as empty, stays.
  expect(swept.folders).toEqual(["OS", "PS", "project-ab12cd34"]);
  expect(lefts(swept)).toEqual(["QQ unknown", "ZZ unknown", "project-ffffffff unknown"]);
  for (const path of ["ZZ/old.png", "QQ", "project-ffffffff/old.png"])
    expect(existsSync(join(root, path)), path).toBe(true);
});

test("a catalog that gives no projects cleans nothing, and nobody can leave the catalog out (B61)", async () => {
  const root = hub();
  mkdirSync(join(root, "OS"));
  put(root, "PS/old.png", png());
  const swept = await sweepEvaluationImages(root, [], { now: later(365) });
  expect(swept).toEqual({
    state: "swept",
    ...untouched,
    left: [
      { path: "OS", reason: "unknown" },
      { path: "PS", reason: "unknown" },
    ],
  });
  // What a caller that lost its catalog could pass: refused, never taken for an empty one.
  for (const none of [undefined, null, {}])
    await expect(
      // @ts-expect-error the projects are required
      sweepEvaluationImages(root, none, { now: later(365) }),
    ).rejects.toThrow();
  expect(existsSync(join(root, "PS", "old.png"))).toBe(true);
  expect(existsSync(join(root, "OS"))).toBe(true);
});

test("only this platform's linked folders count, since another system's IDs could match by accident (B61)", () => {
  const [p] = catalog({ avoid: [{ path: "/home/ann/lamp", device: "1", fileId: "2" }] });
  const here = { path: "/home/ann/lamp", device: "1", fileId: "2" };
  const other = process.platform === "win32" ? "linux" : "win32";
  expect(linkedFolders([p as Project])).toMatchObject([here]);
  expect(linkedFolders([p as Project], other)).toEqual([]);
});

test("a folder linked to any project counts, not only the first one's (B61)", async () => {
  const home = temp();
  const root = join(home, "Project Hub", "_hub");
  const old = put(root, "PS/old.png", png());
  const elsewhere = byPath(join(home, "elsewhere"));
  const projects = [
    ...catalog({ avoid: [elsewhere] }),
    ...catalog({ keys: ["ZZ"], avoid: [linkedAs(join(home, "Project Hub"))] }),
  ];
  expect(linkedFolders(projects)).toMatchObject([elsewhere, linkedAs(join(home, "Project Hub"))]);
  expect(await sweepEvaluationImages(root, projects, { now: later(40) })).toEqual({
    state: "inside-project",
    ...untouched,
  });
  expect(existsSync(old)).toBe(true);
});
