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
