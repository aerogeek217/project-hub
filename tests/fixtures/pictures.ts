import { crc32, deflateSync } from "node:zlib";

/** A PNG chunk with its CRC. */
export function chunk(type: string, data: Uint8Array = Buffer.alloc(0)) {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}
const start = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A grey page with a dark bar on top and rows, as large as asked. */
export function drawing(width: number, height: number, shade = 0xf4) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head[8] = 8;
  const lines = Array.from({ length: height }, (_, y) => {
    const row = y > 90 && y % 90 > 24;
    const line = Buffer.alloc(width + 1, y < 50 ? 0x40 : shade);
    if (row) line.fill(0xff, 40, width - 40);
    if (row && y % 90 > 48 && y % 90 < 62) line.fill(0x70, 70, width / 2);
    line[0] = 0;
    return line;
  });
  const data = chunk("IDAT", deflateSync(Buffer.concat(lines)));
  return Buffer.concat([Buffer.from(start), chunk("IHDR", head), data, chunk("IEND")]);
}
/** A real grey PNG. `shade` makes another picture, and `extra` pads it with a chunk decoders skip. */
export function png(shade = 0x80, extra = 0) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(2, 0);
  head.writeUInt32BE(1, 4);
  head[8] = 8;
  return Buffer.concat([
    Buffer.from(start),
    chunk("IHDR", head),
    ...(extra ? [chunk("puTs", Buffer.alloc(extra))] : []),
    chunk("IDAT", deflateSync(Buffer.from([0, shade, shade]))),
    chunk("IEND"),
  ]);
}

/** What a phone, a camera or a program writes into a picture beside what shows. */
export const secrets = ["52.5200 N", "PocketCam 9", "Made by Pat", "Pat's screen", "tiny picture"];
const [place = "", camera = "", note = "", screen = "", tiny = ""] = secrets;
/** Exif with the camera, the way up, the place and a small picture, in either order of bytes. */
export function exif(way: number, isLittle = true) {
  const texts = Buffer.from(`${camera}\0${place}\0${tiny}\0`);
  const out = Buffer.alloc(38);
  const u16 = (value: number, at: number) =>
    isLittle ? out.writeUInt16LE(value, at) : out.writeUInt16BE(value, at);
  const u32 = (value: number, at: number) =>
    isLittle ? out.writeUInt32LE(value, at) : out.writeUInt32BE(value, at);
  out.write(isLittle ? "II" : "MM");
  for (const [value, at] of [
    [42, 2],
    [2, 8],
    [0x010f, 10],
    [2, 12],
    [0x0112, 22],
    [3, 24],
  ] as const)
    u16(value, at);
  for (const [value, at] of [
    [8, 4],
    [camera.length + 1, 14],
    [38, 18],
    [1, 26],
  ] as const)
    u32(value, at);
  u16(way, 30);
  return Buffer.concat([out, texts]);
}
/** A colour profile with its colours, the name of a screen and a text. */
function profile() {
  const tag = (type: string, size: number) => {
    const data = Buffer.alloc(size, 7);
    data.write(`${type}\0\0\0\0`, 0, "latin1");
    return data;
  };
  const curve = tag("curv", 16);
  const texts = Buffer.concat([tag("text", 8), Buffer.from(`${screen}, ${note}`)]);
  const tags = [
    ...[
      ["desc", texts],
      ["rXYZ", tag("XYZ ", 20)],
      ["gXYZ", tag("XYZ ", 20)],
    ],
    ...[
      ["bXYZ", tag("XYZ ", 20)],
      ["wtpt", tag("XYZ ", 20)],
      ["rTRC", curve],
      ["vcgt", texts],
    ],
  ] as [string, Buffer][];
  const table = Buffer.alloc(4 + 12 * tags.length);
  table.writeUInt32BE(tags.length);
  let at = 128 + table.length;
  for (const [i, [name, data]] of tags.entries()) {
    table.write(name, 4 + 12 * i);
    table.writeUInt32BE(at, 8 + 12 * i);
    table.writeUInt32BE(data.length, 12 + 12 * i);
    at += data.length;
  }
  const head = Buffer.alloc(128);
  head.writeUInt32BE(at);
  head.write("mntrRGB XYZ ", 12);
  head.write("acsp", 36);
  head.write("PatC", 48);
  return Buffer.concat([head, table, ...tags.map(([, data]) => data)]);
}
const xmp = Buffer.from(`http://ns.adobe.com/xap/1.0/\0<creator>${note}</creator>`);
export const segment = (marker: number, data: Uint8Array) => {
  const head = Buffer.from([0xff, marker, 0, 0]);
  head.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([head, data]);
};
export const riffPart = (type: string, data: Uint8Array) => {
  const head = Buffer.alloc(8);
  head.write(type, 0, "latin1");
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]);
};
export const riff = (...parts: Uint8Array[]) => {
  const body = Buffer.concat([Buffer.from("WEBP"), ...parts]);
  return Buffer.concat([riffPart("RIFF", body).subarray(0, 8), body]);
};
/** The parts of a small picture of each kind that show, and the same with everything hidden in it. */
export function photo(way = 6) {
  const drawn = png(0x55);
  const [head, pixels] = [drawn.subarray(0, 33), drawn.subarray(33)];
  const icc = profile();
  const packed = Buffer.concat([Buffer.from(`${screen}\0\0`), deflateSync(icc)]);
  // Two scans, with a stuffed byte and a restart in the first one.
  const scans = [
    segment(0xdb, Buffer.alloc(65, 1)),
    segment(0xc0, Buffer.from([8, 0, 2, 0, 3, 1, 1, 0x11, 0])),
    segment(0xc4, Buffer.alloc(20, 2)),
    segment(0xdd, Buffer.from([0, 4])),
    Buffer.concat([
      segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
      Buffer.from("5aff00a5ffd077", "hex"),
    ]),
    Buffer.concat([segment(0xda, Buffer.from([1, 1, 0, 1, 63, 0])), Buffer.from("1234", "hex")]),
  ];
  const canvas = Buffer.from([0x3c, 0, 0, 0, 2, 0, 0, 1, 0, 0]);
  const lossless = riffPart("VP8L", Buffer.from([0x2f, 2, 0x40, 0, 0, 9, 9]));
  const jfif = Buffer.concat([
    Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\x01\x01"),
    Buffer.from(tiny),
  ]);
  const files = {
    png: Buffer.concat([
      ...[head, chunk("iCCP", packed), chunk("eXIf", exif(way)), chunk("tIME", Buffer.alloc(7, 1))],
      ...[chunk("tEXt", Buffer.from(`Author\0${note}`)), chunk("iTXt", Buffer.from(`XML\0${xmp}`))],
      ...[chunk("zTXt", Buffer.concat([Buffer.from("A\0\0"), deflateSync(Buffer.from(note))]))],
      ...[chunk("prVw", Buffer.from(tiny)), chunk("gAMA", Buffer.from(note)), pixels],
    ]),
    jpeg: Buffer.concat([
      ...[
        Buffer.from([0xff, 0xd8]),
        segment(0xe0, jfif),
        segment(0xe0, Buffer.from(`JFXX\0${tiny}`)),
      ],
      segment(0xe1, Buffer.concat([Buffer.from("Exif\0\0"), exif(way, false)])),
      ...[segment(0xe1, xmp), segment(0xed, Buffer.from(`Photoshop 3.0\0${place}`))],
      segment(0xe2, Buffer.concat([Buffer.from("ICC_PROFILE\0\x01\x01"), icc])),
      segment(0xee, Buffer.from(`Adobe\0\x64\0\0\0\0\x01${note}`)),
      ...[segment(0xfe, Buffer.from(note)), segment(0xf5, Buffer.from(note)), ...scans.slice(0, 5)],
      ...[segment(0xfe, Buffer.from(camera)), ...scans.slice(5), Buffer.from([0xff, 0xd9])],
    ]),
    webp: riff(
      ...[
        riffPart("VP8X", canvas),
        riffPart("ICCP", icc),
        riffPart("ALPH", Buffer.from([0, 1, 2])),
      ],
      ...[lossless, riffPart("EXIF", exif(way)), riffPart("XMP ", xmp)],
      riffPart("junk", Buffer.from(note)),
    ),
  };
  return { files, pixels: { png: [pixels], jpeg: scans, webp: [lossless] } };
}
