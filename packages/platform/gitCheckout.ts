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
import { type Budget, CantTell, Folder, type Settings } from "./gitFiles";
import {
  type Attributes,
  attributeLines,
  attributesOf,
  ignoredBy,
  ignoreLines,
  type Lines,
} from "./gitIgnore";
import { gitId } from "./gitObjects";

/**
 * Whether the files in a folder are as a commit has them (B164). Git's index says what it keeps and
 * how each file looked when Git last saw it, so a file that still looks that way isn't read again.
 * Hub walks what is in the folder and looks each name up. It never opens a path the index gives.
 */
const filesRead = 200_000;
const bytesRead = 512 * 1024 * 1024;
/**
 * What an index may hold once it is unpacked. Its last version writes down only the end of a name
 * that starts like the one before, so a small file can stand for very long lists.
 */
const indexLimits = { files: filesRead, folders: 100_000, names: 24 * 1024 * 1024 };
/** The largest list of names to ignore, and the like. */
const most = 1024 * 1024;
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
/** What systems leave in folders by themselves. Nobody means to put it in Git. */
const litter = /^(?:\.DS_Store|Thumbs\.db|desktop\.ini)$/i;

type Kept = {
  mode: number;
  oid: string;
  size: number;
  written: bigint;
  touched: bigint;
  /** Git was told not to look at it, or left it out of this folder. */
  aside: boolean;
  /** It is still in the folder. */
  seen: boolean;
};
type Index = {
  files: Kept[];
  root: Tree;
  /** The files as one tree, to hold beside a commit's. */
  tree: string;
  /** Something in it is neither in a commit nor finished, such as a merge that stopped. */
  unsettled: boolean;
};

interface Tree extends Map<string, Tree | Kept> {}
function treeId(tree: Tree, budget: Pick<Budget, "check">): string {
  const rows = Array.from(tree, ([name, value]) => {
    budget.check();
    const folder = value instanceof Map;
    const mode = folder ? "40000" : value.mode.toString(8);
    return {
      key: Buffer.from(folder ? `${name}/` : name),
      bytes: Buffer.concat([
        Buffer.from(`${mode} ${name}\0`),
        Buffer.from(folder ? treeId(value, budget) : value.oid, "hex"),
      ]),
    };
  });
  rows.sort((a, b) => a.key.compare(b.key));
  return gitId("tree", Buffer.concat(rows.map(({ bytes }) => bytes)));
}

const kinds = new Set([0o100644, 0o100755, 0o120000, 0o160000]);
/** What Git keeps, from its index: versions 2, 3 and 4. */
export function readIndex(
  data: Buffer,
  budget: Pick<Budget, "check">,
  limits = indexLimits,
): Index {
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
  if (count > limits.files) throw new CantTell("big");
  const files: Kept[] = [];
  let folders = 0;
  let names = 0;
  const root: Tree = new Map();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let unsettled = false;
  let before: Buffer = Buffer.alloc(0);
  let pos = 12;
  for (let i = 0; i < count; i++) {
    budget.check();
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
    names += name.length;
    if (names > limits.names) throw new CantTell("big");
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
      mode,
      oid: data.toString("hex", start + 40, start + 60),
      size: data.readUInt32BE(start + 36),
      touched: time(start),
      written: time(start + 8),
      aside: !!(bits & 0x8000) || !!(more & 0x4000),
      seen: false,
    };
    files.push(kept);
    let node = root;
    for (const part of parts.slice(0, -1)) {
      let next = node.get(part);
      if (next === undefined) {
        if (++folders > limits.folders) throw new CantTell("big");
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
  return { files, root, tree: treeId(root, budget), unsettled };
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

/** Whether Git takes a text for something else, when nobody told it which it is. */
function isBinary(data: Buffer) {
  let plain = 0;
  let other = 0;
  const { length } = data;
  for (let i = 0; i < length; i++) {
    const c = data[i] as number;
    if (c === 13) {
      if (data[i + 1] !== 10) return true;
      i++;
    } else if (c === 10) continue;
    else if (c === 0) return true;
    else if (c >= 32 ? c !== 127 : c === 8 || c === 9 || c === 12 || c === 27) plain++;
    // A file may end with the letter that once meant so.
    else if (c !== 26 || i < length - 1) other++;
  }
  return Math.floor(plain / 128) < other;
}
const withoutReturns = (data: Buffer) =>
  Buffer.from(data.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
/** Files up to this size are read whole, to try them with other line ends. */
const wholeBytes = 16 * 1024 * 1024;

/** What Git keeps about one folder on disk. With `folds` two names may stand for the same one. */
type Held = { file?: Kept; folders: Tree[] };
function heldIn(nodes: readonly Tree[], fold: ((name: string) => string) | undefined) {
  const exact = (name: string): Held => {
    const held: Held = { folders: [] };
    for (const node of nodes) {
      const one = node.get(name);
      if (one instanceof Map) held.folders.push(one);
      else if (one) held.file ??= one;
    }
    return held;
  };
  if (!fold) return exact;
  const all = new Map<string, Held>();
  for (const node of nodes)
    for (const [name, one] of node) {
      const key = fold(name);
      const held = all.get(key) ?? { folders: [] };
      if (one instanceof Map) held.folders.push(one);
      else held.file = one;
      all.set(key, held);
    }
  return (name: string): Held => {
    const held = all.get(fold(name)) ?? { folders: [] };
    const { file } = exact(name);
    return file ? { ...held, file } : held;
  };
}

/** Whether the files in a folder are as a commit has them. It says why when Hub can't tell. */
export function filesOf({ path, device, own, shared, settings, tree }: Look): FilesState {
  const { budget } = own;
  const file = own.read("index", 48 * 1024 * 1024);
  if (!file) throw new CantTell("broken");
  const index = readIndex(file.data, budget);
  const win = process.platform === "win32";
  const mac = process.platform === "darwin";
  const anyCase = settings.on("core.ignorecase", win || mac);
  const links = settings.on("core.symlinks", true);
  const modes = !win && settings.on("core.filemode", true);
  const returns = settings.get("core.autocrlf")?.toLowerCase();
  const folded = (name: string) => {
    const one = mac ? name.normalize("NFC") : name;
    return anyCase ? one.toLowerCase() : one;
  };
  const fold = anyCase || mac ? folded : undefined;
  let changed = index.unsettled || index.tree !== tree;
  let fresh = false;
  /** Why some file can't be judged. It only matters when nothing else is known to have changed. */
  let unsure: CantTell | undefined;
  let entries = 0;
  let budgetBytes = bytesRead;

  const top: Lines[] = [];
  const excluded = shared.read("info/exclude", most);
  if (excluded) top.push(ignoreLines(excluded.data, ""));
  const special = shared.read("info/attributes", most);
  /** It counts before all that the folder has. */
  const first = special ? [attributeLines(special.data, "", true)] : [];

  const indexed = file.info.mtimeNs;
  /** One written at about the time of the index may have changed again without looking different. */
  const settled = (at: bigint) =>
    at + (at % 1_000_000_000n && indexed % 1_000_000_000n ? 50_000_000n : 2_000_000_000n) < indexed;
  /** Whether a file is as Git keeps it. Nothing when only Git could tell. */
  function same(at: string, name: string, info: BigIntStats, kept: Kept, rules: Attributes[]) {
    if (kept.mode === 0o120000 && info.isSymbolicLink())
      return gitId("blob", readlinkSync(at, { encoding: "buffer" })) === kept.oid;
    if (!info.isFile() || (kept.mode === 0o120000 && links)) return false;
    if (modes && !!(info.mode & 0o100n) !== (kept.mode === 0o100755)) return false;
    const as =
      Number(info.size & 0xffffffffn) === kept.size &&
      sameTime(info.mtimeNs, kept.written) &&
      (win || sameTime(info.ctimeNs, kept.touched));
    if (as && settled(info.mtimeNs)) return true;
    const { raw, data } = hashed(at, info);
    if (raw === kept.oid) return true;
    // What stands in the folder can differ from what Git keeps without a change, by its settings.
    const said = attributesOf([...rules, ...first], name, anyCase, budget);
    if (["filter", "ident", "working-tree-encoding"].some((one) => said.get(one))) return undefined;
    const words = [true, false, "auto", "input"];
    // The second one is how it was called before.
    const text = ["text", "crlf"]
      .map((one) => said.get(one))
      .find((one) => words.includes(one ?? ""));
    const ends = said.get("eol");
    const told =
      text === false
        ? "no"
        : text === "auto"
          ? "guess"
          : text === true || text === "input" || ends === "lf" || ends === "crlf"
            ? "yes"
            : returns === "true" || returns === "input"
              ? "guess"
              : returns === "false"
                ? "no"
                : "open";
    if (told === "no") return false;
    if (!data) return undefined;
    if (!data.includes("\r\n") || gitId("blob", withoutReturns(data)) !== kept.oid) return false;
    if (told === "yes") return true;
    if (isBinary(data)) return false;
    // Nothing here says how Git is set up on this computer.
    return told === "guess" ? true : undefined;
  }
  /** What a file's content would be called in Git, and the content when it isn't too long. */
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
      const whole = size <= wholeBytes ? Buffer.alloc(size) : undefined;
      const part = whole ?? Buffer.alloc(1024 * 1024);
      for (let done = 0; done < size; ) {
        budget.look();
        const from = whole ? done : 0;
        const read = readSync(fd, part, from, Math.min(part.length - from, size - done), done);
        if (!read) throw new CantTell("moving");
        raw.update(part.subarray(from, from + read));
        done += read;
      }
      return { raw: raw.digest("hex"), data: whole };
    } finally {
      closeSync(fd);
    }
  }
  const work = new Folder(path, device, budget);
  /** One of the files that say how Git treats others. Git passes over one that is a link as well. */
  const rules = (name: string) =>
    work.stat(name)?.isFile() ? work.read(name, most)?.data : undefined;
  /** Whether a folder has a repository of its own, which Git doesn't look into. */
  const apart = (under: string) => {
    const info = work.stat(`${under}.git`);
    if (info?.isDirectory())
      return ["HEAD", "objects", "refs"].every((name) => work.stat(`${under}.git/${name}`));
    return (
      !!info?.isFile() && !!work.read(`${under}.git`, most)?.data.toString().startsWith("gitdir:")
    );
  };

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
    type Place = {
      path: string;
      name: string;
      /** What Git keeps of it. Without any, it holds nothing that is in Git. */
      nodes: Tree[];
      lines: Lines[];
      attributes: Attributes[];
      out: boolean;
    };
    const queue: Place[] = [
      { path, name: "", nodes: [index.root], lines: top, attributes: [], out: false },
    ];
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
      // Git shows it as new, whatever is in it.
      if (!place.nodes.length && has(".git") && apart(under)) {
        fresh = true;
        continue;
      }
      let { lines, attributes } = place;
      const about = has(".gitattributes") ? rules(`${under}.gitattributes`) : undefined;
      if (about) attributes = [...attributes, attributeLines(about, under, !under)];
      const said = has(".gitignore") && !place.out ? rules(`${under}.gitignore`) : undefined;
      if (said) lines = [...lines, ignoreLines(said, under)];
      const heldAt = heldIn(place.nodes, fold);
      for (const { name, folder } of names) {
        budget.check();
        if (name === ".git" || (fold && name.toLowerCase() === ".git")) continue;
        const at = join(place.path, name);
        const full = under + name;
        const { file: kept, folders } = heldAt(name);
        if (kept && !kept.seen) {
          kept.seen = true;
          // Another repository inside this one. Hub doesn't look into it, so it can't tell.
          if (kept.mode === 0o160000 && folder) {
            if (work.stat(`${full}/.git`)) unsure ??= new CantTell("format");
            continue;
          }
          if (!folder) {
            if (kept.aside || changed) continue;
            try {
              const is = same(at, full, lstatSync(at, { bigint: true }), kept, attributes);
              if (is === false) changed = true;
              if (is === undefined) unsure ??= new CantTell("format");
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
        const holding = folder && folders.length > 0;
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
        queue.push({ path: at, name: `${full}/`, nodes: folders, lines, attributes, out });
      }
      if (changed && fresh) return;
    }
    // What Git keeps and the folder doesn't have was deleted.
    if (index.files.some(({ seen, aside, mode }) => !seen && !aside && mode !== 0o160000))
      changed = true;
  }
}
