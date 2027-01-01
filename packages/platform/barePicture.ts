import { createHash } from "node:crypto";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { imageHeader } from "../core/evaluation";

/*
 * A picture without what doesn't show in it (B212, S03): where and when a photo was taken, with which
 * camera, comments, names, and the small pictures that programs put beside the large one. Hub makes
 * it so when the owner keeps one, since kept ones go to the server and into backups. Nothing is
 * decoded or saved anew, so it looks the same to the last pixel.
 *
 * What stays is a list, and everything else goes: the pixels, the way up, and what says which colours
 * they are. One that has nothing else is the same file as before. Any other says in a comment of
 * Hub's from which file it was made. The history has that digest already, and Hub needs it to say
 * whether the picture was changed after an agent sent it.
 */

/** A part of a picture's file: a chunk, or a segment of a JPEG with the pixels that follow it. */
type Part = { type: string; whole: Buffer; data: Buffer };
type Kind = "png" | "jpeg" | "webp";

const made = /^Project Hub, from sha256:([0-9a-f]{64})$/;
const madeFrom = (digest: string) => Buffer.from(`Project Hub, from sha256:${digest}`, "latin1");
const digestOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

/**
 * Far more than programs write in a picture of 16 MB. A file made of tiny ones would take Hub's time
 * and memory, so it isn't taken apart.
 */
const mostParts = 10_000;
function adds(parts: Part[], part: Part) {
  if (parts.push(part) > mostParts) throw Error("Too many parts");
}

const pngStart = 8;
function pngParts(bytes: Buffer): Part[] {
  const parts: Part[] = [];
  for (let at = pngStart; at < bytes.length; ) {
    const end = at + 12 + bytes.readUInt32BE(at);
    const type = bytes.toString("latin1", at + 4, at + 8);
    adds(parts, { type, whole: bytes.subarray(at, end), data: bytes.subarray(at + 8, end - 4) });
    at = end;
  }
  return parts;
}
function pngPart(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(8);
  out.writeUInt32BE(data.length, 0);
  out.writeUInt32BE(crc32(body), 4);
  return Buffer.concat([out.subarray(0, 4), body, out.subarray(4)]);
}
/** The type of a segment is its marker in hex. */
function jpegParts(bytes: Buffer): Part[] {
  const parts: Part[] = [];
  for (let at = 2; at < bytes.length; ) {
    while (bytes[at] === 0xff) at++;
    const marker = bytes[at++] ?? 0;
    const type = marker.toString(16);
    if (marker === 0xd9) {
      adds(parts, { type, whole: Buffer.from([0xff, marker]), data: Buffer.alloc(0) });
      break;
    }
    // Markers without a length mean nothing between two segments.
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) continue;
    const from = at;
    const size = bytes.readUInt16BE(at);
    let end = at + size;
    if (size < 2 || end > bytes.length) throw Error("Not a whole picture");
    const data = bytes.subarray(at + 2, end);
    // After the head of a scan come its pixels, up to the next marker that isn't part of them.
    if (marker === 0xda)
      for (; end < bytes.length; end++) {
        if (bytes[end] !== 0xff) continue;
        const next = bytes[end + 1] ?? 0;
        if (next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
        end++;
      }
    const whole = Buffer.concat([Buffer.from([0xff, marker]), bytes.subarray(from, end)]);
    adds(parts, { type, whole, data });
    at = end;
  }
  return parts;
}
function jpegPart(marker: number, data: Buffer): Buffer {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
}
function webpParts(bytes: Buffer): Part[] {
  const parts: Part[] = [];
  for (let at = 12; at < bytes.length; ) {
    const size = bytes.readUInt32LE(at + 4);
    const end = at + 8 + size + (size & 1);
    const type = bytes.toString("latin1", at, at + 4);
    adds(parts, {
      type,
      whole: bytes.subarray(at, end),
      data: bytes.subarray(at + 8, at + 8 + size),
    });
    at = end;
  }
  return parts;
}
function webpPart(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(type, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]);
}

/** Which way up a photo is, from 2 to 8, as its Exif says. Nothing for one that is as it should be. */
function turned(exif: Buffer): number | undefined {
  try {
    const tiff = exif.toString("latin1", 0, 6) === "Exif\0\0" ? exif.subarray(6) : exif;
    const order = tiff.toString("latin1", 0, 2);
    if (order !== "II" && order !== "MM") return undefined;
    const isLittle = order === "II";
    const u16 = (at: number) => (isLittle ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
    const from = isLittle ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
    for (let i = 0; i < u16(from); i++) {
      const at = from + 2 + 12 * i;
      if (u16(at) !== 0x0112) continue;
      const way = u16(at + 8);
      return way >= 2 && way <= 8 ? way : undefined;
    }
  } catch {
    // It ends too early, so it says nothing.
  }
  return undefined;
}
/** Exif that says which way up it is and nothing else. */
const turnedBy = (way: number) =>
  Buffer.from([
    ...[0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1],
    ...[0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, way, 0, 0, 0, 0, 0, 0],
  ]);

/** What a colour profile needs to turn its numbers into colours. Its names and texts aren't among it. */
const colours = new Set(
  "rXYZ gXYZ bXYZ wtpt chad rTRC gTRC bTRC kTRC cicp A2B0 A2B1 A2B2".split(" "),
);
const colourTypes = new Set(["XYZ ", "curv", "para", "sf32", "cicp", "mft1", "mft2", "mAB "]);
/**
 * The same colours without who made the profile, when, for which screen or camera, and every text.
 * Nothing where it doesn't read as one: the picture then has the usual colours.
 */
function bareProfile(icc: Buffer): Buffer | undefined {
  try {
    if (icc.toString("latin1", 36, 40) !== "acsp") return undefined;
    const head = Buffer.alloc(128);
    // Its version, what it is for, both kinds of colour, the signature and the light it goes by.
    for (const [from, to] of [
      [8, 24],
      [36, 40],
      [64, 80],
    ] as const)
      icc.copy(head, from, from, to);
    const count = icc.readUInt32BE(128);
    if (count > 200) return undefined;
    const tags: { name: string; at: number; size: number }[] = [];
    const data: Buffer[] = [];
    const placed = new Map<string, number>();
    const chosen = Array.from({ length: count }, (_, i) => {
      const at = 132 + 12 * i;
      const name = icc.toString("latin1", at, at + 4);
      return { name, from: icc.readUInt32BE(at + 4), size: icc.readUInt32BE(at + 8) };
    }).filter(
      ({ name, from }) =>
        colours.has(name) && colourTypes.has(icc.toString("latin1", from, from + 4)),
    );
    let next = 132 + 12 * chosen.length;
    for (const { name, from, size } of chosen) {
      // Parts of it that lie over each other would make it larger than it was.
      if (size < 8 || from + size > icc.length || next > icc.length + 4 * count) return undefined;
      // Red, green and blue often have one curve between them.
      const which = `${from} ${size}`;
      const at = placed.get(which) ?? next;
      if (at === next) {
        placed.set(which, at);
        data.push(icc.subarray(from, from + size), Buffer.alloc(-size & 3));
        next += size + (-size & 3);
      }
      tags.push({ name, at, size });
    }
    if (!tags.length) return undefined;
    const table = Buffer.alloc(4 + 12 * tags.length);
    table.writeUInt32BE(tags.length, 0);
    for (const [i, { name, at, size }] of tags.entries()) {
      table.write(name, 4 + 12 * i, "latin1");
      table.writeUInt32BE(at, 8 + 12 * i);
      table.writeUInt32BE(size, 12 + 12 * i);
    }
    head.writeUInt32BE(next, 0);
    return Buffer.concat([head, table, ...data]);
  } catch {
    return undefined;
  }
}

/** The parts of a PNG that stay, with the most that each can have in it. */
const pngKept: Record<string, number> = {
  ...{ IHDR: 13, PLTE: 768, tRNS: 256, IDAT: Number.POSITIVE_INFINITY, IEND: 0 },
  ...{ gAMA: 4, cHRM: 32, sRGB: 1, sBIT: 4, cICP: 4, mDCV: 24, cLLI: 8, pHYs: 9, bKGD: 6 },
};
const mostColours = 4 * 1024 * 1024;
function barePng(bytes: Buffer, mark: Buffer): Buffer[] {
  const parts = pngParts(bytes);
  // Only the first profile counts, in the other kinds too.
  const profile = parts.find(({ type }) => type === "iCCP")?.data;
  const kept = parts.flatMap(({ type, whole, data }): Buffer[] => {
    if (type === "eXIf") {
      const way = turned(data);
      return way ? [pngPart(type, turnedBy(way))] : [];
    }
    if (type === "iCCP") {
      const icc = data === profile && pngProfile(data);
      return icc ? [pngPart(type, Buffer.concat([Buffer.from("ICC\0\0"), deflateSync(icc)]))] : [];
    }
    return Object.hasOwn(pngKept, type) && data.length <= (pngKept[type] ?? 0) ? [whole] : [];
  });
  const [head = Buffer.alloc(0), ...rest] = kept;
  return [bytes.subarray(0, pngStart), head, mark, ...rest];
}
function pngProfile(data: Buffer): Buffer | undefined {
  try {
    const name = data.indexOf(0);
    return bareProfile(inflateSync(data.subarray(name + 2), { maxOutputLength: mostColours }));
  } catch {
    return undefined;
  }
}

const profileName = Buffer.from("ICC_PROFILE\0", "latin1");
/** Besides `c0` to `cf`: tables, how often a scan restarts, the scans and the end. */
const jpegKept = new Set(["db", "dc", "dd", "de", "df", "da", "d9"]);
/** So much of a profile fits in one segment. */
const profilePart = 65_519;
function bareJpeg(bytes: Buffer, mark: Buffer): Buffer[] {
  const parts = jpegParts(bytes);
  const named = (type: string, name: string) =>
    parts.filter(
      (one) => one.type === type && one.data.toString("latin1", 0, name.length) === name,
    );
  const head = named("e0", "JFIF\0")
    .slice(0, 1)
    .flatMap(({ data }) => {
      // Without the small picture that it can have.
      const plain = Buffer.concat([data.subarray(0, 12), Buffer.alloc(2)]);
      return data.length >= 14 ? [jpegPart(0xe0, plain)] : [];
    });
  const way = named("e1", "Exif\0\0").flatMap(({ data }) => turned(data) ?? [])[0];
  const exif = way ? [jpegPart(0xe1, Buffer.concat([Buffer.from("Exif\0\0"), turnedBy(way)]))] : [];
  const profiles = named("e2", "ICC_PROFILE\0")
    .map(({ data }) => ({ at: data[12] ?? 0, data: data.subarray(14) }))
    .sort((a, b) => a.at - b.at);
  const icc = profiles.length && bareProfile(Buffer.concat(profiles.map(({ data }) => data)));
  const count = icc ? Math.ceil(icc.length / profilePart) : 0;
  const profile = Array.from({ length: count }, (_, i) => {
    const part = icc ? icc.subarray(i * profilePart, (i + 1) * profilePart) : Buffer.alloc(0);
    return jpegPart(0xe2, Buffer.concat([profileName, Buffer.from([i + 1, count]), part]));
  });
  // It says how the colours of the scans were turned, and without it some come out wrong.
  const adobe = named("ee", "Adobe")
    .slice(0, 1)
    .flatMap(({ data }) => (data.length >= 12 ? [jpegPart(0xee, data.subarray(0, 12))] : []));
  const rest = parts.filter(({ type }) => jpegKept.has(type) || /^c[0-9a-f]$/.test(type));
  return [
    ...[bytes.subarray(0, 2), ...head, ...exif, mark, ...profile, ...adobe],
    ...rest.map(({ whole }) => whole),
  ];
}

function bareWebp(bytes: Buffer, mark: Buffer): Buffer[] {
  const parts = webpParts(bytes);
  const profile = parts.find(({ type }) => type === "ICCP")?.data;
  const kept = parts.flatMap(({ type, whole, data }): { type: string; whole: Buffer }[] => {
    if (["VP8X", "VP8 ", "VP8L", "ALPH"].includes(type)) return [{ type, whole }];
    if (type === "ICCP") {
      const icc = data === profile && bareProfile(data);
      return icc ? [{ type, whole: webpPart(type, icc) }] : [];
    }
    const way = type === "EXIF" ? turned(data) : undefined;
    return way ? [{ type, whole: webpPart(type, turnedBy(way)) }] : [];
  });
  const has = (type: string) => kept.some((one) => one.type === type);
  const body = kept.map(({ type, whole }) => {
    if (type !== "VP8X") return whole;
    // What is in it: colours 20, transparency 10, Exif 08. The rest of the first four bytes is empty.
    const flags = (has("ICCP") ? 0x20 : 0) | ((whole[8] ?? 0) & 0x10) | (has("EXIF") ? 0x08 : 0);
    const sizes = whole.subarray(12, 18);
    return Buffer.concat([whole.subarray(0, 8), Buffer.from([flags, 0, 0, 0]), sizes]);
  });
  const all = Buffer.concat([...body, mark]);
  const head = Buffer.from(bytes.subarray(0, 12));
  head.writeUInt32LE(all.length + 4, 4);
  return [head, all];
}

/** Hub's comment, as each kind has them. A WebP has no comments, so there it's a part of its own. */
const marked: Record<Kind, (text: Buffer) => Buffer> = {
  png: (text) => pngPart("tEXt", Buffer.concat([Buffer.from("Comment\0"), text])),
  jpeg: (text) => jpegPart(0xfe, text),
  webp: (text) => webpPart("HUB ", text),
};
const bare: Record<Kind, (bytes: Buffer, mark: Buffer) => Buffer[]> = {
  png: barePng,
  jpeg: bareJpeg,
  webp: bareWebp,
};

/**
 * A picture as Hub keeps it, and its digest. Throws when it isn't one that Hub takes apart. One that
 * leaves Hub for other people says nothing of the file it was made from (`marks`).
 */
export function barePicture(
  given: Uint8Array,
  marks = true,
): { bytes: Uint8Array; digest: string } {
  const header = imageHeader(given);
  if ("problem" in header) throw Error("Not a picture");
  const bytes = Buffer.from(given.buffer, given.byteOffset, given.byteLength);
  const digest = digestOf(bytes);
  const { type } = header;
  const only = Buffer.concat(bare[type](bytes, Buffer.alloc(0)));
  if (only.equals(bytes)) return { bytes: given, digest };
  const plain = new Uint8Array(
    marks ? Buffer.concat(bare[type](bytes, marked[type](madeFrom(digest)))) : only,
  );
  return { bytes: plain, digest: digestOf(plain) };
}

/** The digest of the file that a kept picture was made from, or its own where nothing was taken out. */
export function madeOf(given: Uint8Array, type: Kind): string {
  const bytes = Buffer.from(given.buffer, given.byteOffset, given.byteLength);
  const own = digestOf(bytes);
  try {
    // One that Hub made has no other comment, so any other in it says nothing.
    const text = {
      png: () => pngParts(bytes)[1],
      jpeg: () => jpegParts(bytes).find(({ type }) => !["e0", "e1"].includes(type)),
      webp: () => webpParts(bytes).at(-1),
    }[type]();
    if (!text || !["tEXt", "fe", "HUB "].includes(text.type)) return own;
    return made.exec(text.data.toString("latin1").replace("Comment\0", ""))?.[1] ?? own;
  } catch {
    return own;
  }
}
