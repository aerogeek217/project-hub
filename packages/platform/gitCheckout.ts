import { createHash } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  opendirSync,
  openSync,
  readlinkSync,
  readSync,
} from "node:fs";
import { join } from "node:path";
import type { FilesState } from "../contracts/commits";
import { CantTell, Folder, type Settings } from "./gitFiles";
import { ignoredBy, ignoreLines, type Lines } from "./gitIgnore";
import { gitId } from "./gitObjects";

/**
 * Whether the files in a folder are as a commit has them (B164). Git's index says what it keeps and
 * how each file looked when Git last saw it, so a file that still looks that way isn't read again.
 * Hub walks what is in the folder and looks each name up. It never opens a path the index gives.
 */
const filesRead = 200_000;
const bytesRead = 512 * 1024 * 1024;
/** The largest list of names to ignore, and the like. */
const most = 1024 * 1024;
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
/** What systems leave in folders by themselves. Nobody means to put it in Git. */
const litter = /^(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i;

type Kept = {
  path: string;
  mode: number;
  oid: string;
  size: number;
  written: bigint;
  touched: bigint;
  /** Git was told not to look at it, or left it out of this folder. */
  aside: boolean;
};
type Index = {
  files: Map<string, Kept>;
  /** The files as one tree, to hold beside a commit's. */
  tree: string;
  /** Something in it is neither in a commit nor finished, such as a merge that stopped. */
  unsettled: boolean;
};

interface Tree extends Map<string, Tree | Kept> {}
function treeId(tree: Tree): string {
  const rows = Array.from(tree, ([name, value]) => {
    const folder = value instanceof Map;
    const mode = folder ? "40000" : value.mode.toString(8);
    return {
      key: Buffer.from(folder ? `${name}/` : name),
      bytes: Buffer.concat([
        Buffer.from(`${mode} ${name}\0`),
        Buffer.from(folder ? treeId(value) : value.oid, "hex"),
      ]),
    };
  });
  rows.sort((a, b) => a.key.compare(b.key));
  return gitId("tree", Buffer.concat(rows.map(({ bytes }) => bytes)));
}

const kinds = new Set([0o100644, 0o100755, 0o120000, 0o160000]);
/** What Git keeps, from its index: versions 2, 3 and 4. */
export function readIndex(data: Buffer, folder: Pick<Folder, "budget">): Index {
  const end = data.length - 20;
  const broken = () => new CantTell("broken");
  if (end < 12 || data.toString("latin1", 0, 4) !== "DIRC") throw broken();
  const version = data.readUInt32BE(4);
  if (version < 2 || version > 4) throw new CantTell("format");
  const sum = data.subarray(end);
  // Git may be set to leave the sum out, which is then all zeros.
  if (sum.some(Boolean) && !createHash("sha1").update(data.subarray(0, end)).digest().equals(sum))
    throw broken();
  const count = data.readUInt32BE(8);
  if (count > filesRead) throw new CantTell("big");
  const files = new Map<string, Kept>();
  const root: Tree = new Map();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let unsettled = false;
  let before: Buffer = Buffer.alloc(0);
  let pos = 12;
  for (let i = 0; i < count; i++) {
    folder.budget.check();
    const start = pos;
    if (start + 62 > end) throw broken();
    const bits = data.readUInt16BE(start + 60);
    const more = bits & 0x4000 ? data.readUInt16BE(start + 62) : 0;
    if (more && version < 3) throw broken();
    pos = start + (bits & 0x4000 ? 64 : 62);
    let cut = 0;
    if (version === 4) {
      let c = data[pos++] ?? 0;
      cut = c & 127;
      while (c & 128) {
        c = data[pos++] ?? 0;
        cut = (cut + 1) * 128 + (c & 127);
        if (cut > 1 << 20) throw broken();
      }
      if (cut > before.length) throw broken();
    }
    const stop = data.indexOf(0, pos);
    if (stop < 0 || stop >= end || stop - pos > 4096) throw broken();
    const said = data.subarray(pos, stop);
    const name =
      version === 4 ? Buffer.concat([before.subarray(0, before.length - cut), said]) : said;
    if (name.length > 4096) throw broken();
    before = name;
    pos = version === 4 ? stop + 1 : start + Math.ceil((stop + 1 - start) / 8) * 8;
    const mode = data.readUInt32BE(start + 24);
    if (!kinds.has(mode)) throw mode === 0o40000 ? new CantTell("format") : broken();
    let path: string;
    try {
      path = decoder.decode(name);
    } catch {
      // A name that isn't text can't be looked up on every system.
      throw new CantTell("format");
    }
    const parts = path.split("/");
    if (parts.length > 128 || parts.some((part) => !part || part === "." || part === ".."))
      throw broken();
    // The bits say that a merge left it open, that it was only announced, and that Git skips it.
    if (bits & 0x3000 || more & 0x2000) {
      unsettled = true;
      if (bits & 0x3000) continue;
    }
    const time = (at: number) =>
      BigInt(data.readUInt32BE(at)) * 1_000_000_000n + BigInt(data.readUInt32BE(at + 4));
    const kept: Kept = {
      path,
      mode,
      oid: data.toString("hex", start + 40, start + 60),
      size: data.readUInt32BE(start + 36),
      touched: time(start),
      written: time(start + 8),
      aside: !!(bits & 0x8000) || !!(more & 0x4000),
    };
    if (files.has(path)) throw broken();
    files.set(path, kept);
    let node = root;
    for (const part of parts.slice(0, -1)) {
      let next = node.get(part);
      if (next === undefined) {
        next = new Map();
        node.set(part, next);
      }
      if (!(next instanceof Map)) throw broken();
      node = next;
    }
    if (node.has(parts.at(-1) ?? "")) throw broken();
    node.set(parts.at(-1) ?? "", kept);
  }
  // What follows with a small letter changes what stands before it, such as an index in two files.
  while (pos + 8 <= end) {
    const first = data[pos] ?? 0;
    if (first < 65 || first > 90) throw new CantTell("format");
    pos += 8 + data.readUInt32BE(pos + 4);
  }
  if (pos !== end) throw broken();
  return { files, tree: treeId(root), unsettled };
}

type Look = {
  /** The folder with the files. */
  path: string;
  device: bigint;
  /** What Git keeps about this folder: the index, HEAD, and the folder all of them share. */
  own: Folder;
  shared: Folder;
  settings: Settings;
  /** The commit's files, as one tree. */
  tree: string;
};

/** What of a file's times Git and the system both keep. Some only keep seconds. */
const sameTime = (a: bigint, b: bigint) =>
  a % 1_000_000_000n && b % 1_000_000_000n ? a === b : a / 1_000_000_000n === b / 1_000_000_000n;

/** Whether the files in a folder are as a commit has them. It says why when Hub can't tell. */
export function filesOf({ path, device, own, shared, settings, tree }: Look): FilesState {
  const { budget } = own;
  const file = own.read("index", 96 * 1024 * 1024);
  if (!file) throw new CantTell("broken");
  const index = readIndex(file.data, own);
  const win = process.platform === "win32";
  const mac = process.platform === "darwin";
  const anyCase = settings.on("core.ignorecase", win || mac);
  const links = settings.on("core.symlinks", true);
  const modes = !win && settings.on("core.filemode", true);
  let endings = win || /^(?:true|input|yes|on|1)$/i.test(settings.get("core.autocrlf") ?? "");
  const fold = (name: string) => {
    const one = mac ? name.normalize("NFC") : name;
    return anyCase ? one.toLowerCase() : one;
  };
  const folds = anyCase || mac;
  const left = new Map(index.files);
  const folded = new Map(folds ? [...left.keys()].map((name) => [fold(name), name]) : []);
  /** Folders that hold something Git keeps. */
  const holds = new Set<string>();
  const inside = (name: string) => holds.has(folds ? fold(name) : name);
  for (const name of left.keys())
    for (let at = name.lastIndexOf("/"); at > 0; at = name.lastIndexOf("/", at - 1)) {
      const folder = folds ? fold(name.slice(0, at)) : name.slice(0, at);
      if (holds.has(folder)) break;
      holds.add(folder);
    }
  let changed = index.unsettled || index.tree !== tree;
  let fresh = false;
  /** Why some file can't be judged. It only matters when nothing else is known to have changed. */
  let unsure: CantTell | undefined;
  let entries = 0;
  let budgetBytes = bytesRead;
  /** Something before Git's own files changes how it reads them, such as a filter. */
  let filtered = false;

  const attributes = (data: Buffer | undefined) => {
    const text = data?.toString("latin1") ?? "";
    if (/filter|ident|working-tree-encoding/.test(text)) filtered = true;
    if (/\s(?:text(?:=auto)?|eol=(?:lf|crlf))(?:\s|$)/.test(text) && !/-text|binary/.test(text))
      endings = true;
  };
  attributes(shared.read("info/attributes", most)?.data);
  const top: Lines[] = [];
  const excluded = shared.read("info/exclude", most);
  if (excluded) top.push(ignoreLines(excluded.data, ""));

  const indexed = file.info.mtimeNs;
  /** One written at about the time of the index may have changed again without looking different. */
  const settled = (at: bigint) =>
    at + (at % 1_000_000_000n && indexed % 1_000_000_000n ? 50_000_000n : 2_000_000_000n) < indexed;
  function same(at: string, info: BigIntStats, kept: Kept) {
    if (kept.mode === 0o120000 && info.isSymbolicLink())
      return gitId("blob", readlinkSync(at, { encoding: "buffer" })) === kept.oid;
    if (!info.isFile() || (kept.mode === 0o120000 && links)) return false;
    if (modes && !!(info.mode & 0o100n) !== (kept.mode === 0o100755)) return false;
    const as =
      Number(info.size & 0xffffffffn) === kept.size &&
      sameTime(info.mtimeNs, kept.written) &&
      (win || sameTime(info.ctimeNs, kept.touched));
    if (as && settled(info.mtimeNs)) return true;
    const { raw, plain } = hashed(at, info);
    if (raw === kept.oid) return true;
    if (plain === kept.oid) {
      if (endings) return true;
      unsure ??= new CantTell("format");
      return true;
    }
    if (filtered && (as || Number(info.size) === kept.size)) {
      unsure ??= new CantTell("format");
      return true;
    }
    return false;
  }
  /** What a file's content would be called in Git, as it is and with the line ends Git keeps. */
  function hashed(at: string, info: BigIntStats) {
    const size = Number(info.size);
    if (size > budgetBytes) throw new CantTell("big");
    budgetBytes -= size;
    const fd = openSync(at, flags);
    try {
      const now = fstatSync(fd, { bigint: true });
      if (!now.isFile() || now.ino !== info.ino || now.dev !== info.dev || now.size !== info.size)
        throw new CantTell("moving");
      const raw = createHash("sha1").update(`blob ${size}\0`);
      const small = size <= 16 * 1024 * 1024;
      const parts: Buffer[] = [];
      let done = 0;
      while (done < size) {
        budget.look();
        const part = Buffer.alloc(Math.min(1024 * 1024, size - done));
        const read = readSync(fd, part, 0, part.length, done);
        if (!read) throw new CantTell("moving");
        done += read;
        raw.update(part.subarray(0, read));
        if (small) parts.push(part.subarray(0, read));
      }
      const all = Buffer.concat(parts);
      const ends = small && all.includes("\r\n");
      return {
        raw: raw.digest("hex"),
        plain: ends
          ? gitId("blob", Buffer.from(all.toString("latin1").replaceAll("\r\n", "\n"), "latin1"))
          : undefined,
      };
    } finally {
      closeSync(fd);
    }
  }
  const work = new Folder(path, device, budget);
  /** One of the files that say how Git treats others. Git passes over one that is a link as well. */
  const rules = (name: string) =>
    work.stat(name)?.isFile() ? work.read(name, most)?.data : undefined;

  try {
    walk();
  } catch (error) {
    // What is known already stays true, whatever stopped the rest.
    if (!changed && !fresh) throw error;
  }
  if (changed || fresh) return changed && fresh ? "both" : changed ? "changed" : "new";
  if (unsure) throw unsure;
  return "clean";

  function walk() {
    type Place = { path: string; name: string; lines: Lines[]; out: boolean };
    const queue: Place[] = [{ path, name: "", lines: top, out: false }];
    for (let place = queue.pop(); place; place = queue.pop()) {
      budget.look();
      const { name: under } = place;
      const names: { name: string; folder: boolean }[] = [];
      const dir = opendirSync(place.path, { bufferSize: 256 });
      try {
        for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
          budget.check();
          if (++entries > filesRead) throw new CantTell("big");
          names.push({ name: entry.name, folder: entry.isDirectory() });
        }
      } finally {
        dir.closeSync();
      }
      const has = (name: string) => names.some((one) => one.name === name);
      // A repository of its own, or a working folder of this one, keeps its own files.
      if (under && has(".git") && !inside(under.slice(0, -1))) continue;
      let { lines } = place;
      if (has(".gitattributes")) attributes(rules(`${under}.gitattributes`));
      const said = has(".gitignore") && !place.out ? rules(`${under}.gitignore`) : undefined;
      if (said) lines = [...lines, ignoreLines(said, under)];
      for (const { name, folder } of names) {
        if (name === ".git" || (folds && name.toLowerCase() === ".git")) continue;
        const at = join(place.path, name);
        const full = under + name;
        const known = left.has(full) ? full : folds ? folded.get(fold(full)) : undefined;
        const kept = known === undefined ? undefined : left.get(known);
        if (kept && known !== undefined) {
          left.delete(known);
          // Another repository inside this one. Hub doesn't look into it, so it can't tell.
          if (kept.mode === 0o160000 && folder) {
            if (work.stat(`${full}/.git`)) unsure ??= new CantTell("format");
            continue;
          }
          if (!folder) {
            if (kept.aside || changed) continue;
            budget.check();
            try {
              if (!same(at, lstatSync(at, { bigint: true }), kept)) changed = true;
            } catch (error) {
              if (!(error instanceof CantTell) || error.why !== "big") throw error;
              unsure ??= error;
            }
            continue;
          }
          // A folder took the place of a file, and what is in it may be new.
          if (!kept.aside) changed = true;
        }
        if (name.includes("\ufffd")) {
          unsure ??= new CantTell("format");
          continue;
        }
        const holding = folder && inside(full);
        // Nothing more to learn from what isn't in Git.
        if (!holding && (fresh || place.out)) continue;
        if (!folder && litter.test(name)) continue;
        const out = place.out || ignoredBy(lines, full, folder, anyCase, budget) === true;
        if (!folder) {
          if (!out) fresh = true;
          continue;
        }
        if (out && !holding) continue;
        const info = lstatSync(at, { bigint: true });
        if (!info.isDirectory()) throw new CantTell("moving");
        // Another drive is mounted there.
        if (info.dev !== device) {
          unsure ??= new CantTell("broken");
          continue;
        }
        queue.push({ path: at, name: `${full}/`, lines, out });
      }
      if (changed && fresh) return;
    }
    // What Git keeps and the folder doesn't have was deleted.
    if ([...left.values()].some(({ aside, mode }) => !aside && mode !== 0o160000)) changed = true;
  }
}
