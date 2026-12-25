import {
  type BigIntStats,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  opendirSync,
  openSync,
  readSync,
} from "node:fs";
import { join } from "node:path";
import type { Unsure } from "../contracts/commits";

/**
 * How Hub reads the files of a Git folder itself (B164, ADR 0081). It never runs Git: the settings,
 * filters and hooks of a repository can start programs. Nothing here writes. No link is followed,
 * every folder on the way has to be a real one on the same drive, and size, number and time all have
 * a limit. It runs in a worker, so it reads without waiting in between.
 */
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

/** Hub can't tell, and why. */
export class CantTell extends Error {
  constructor(public why: Unsure) {
    super(why);
  }
}
const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code ?? "";
const absent = (error: unknown) => ["ENOENT", "ENOTDIR"].includes(codeOf(error));
/** Why reading failed, for an error that may not be one of Hub's. */
export function whyOf(error: unknown): Unsure {
  if (error instanceof CantTell) return error.why;
  if (["EMFILE", "ENFILE", "ENOMEM"].includes(codeOf(error))) return "big";
  // What was there a moment ago is gone.
  return absent(error) ? "moving" : "broken";
}

/** Bytes of memory for what is kept while Hub reads: commits, branches and the like. */
const heldBytes = 256 * 1024 * 1024;
/** The time and the memory that are left for all of it. */
export class Budget {
  private asked = 0;
  private held = 0;
  private readonly end: number;
  constructor(
    milliseconds: number,
    private readonly now: () => number = () => performance.now(),
    private readonly most = heldBytes,
  ) {
    this.end = now() + milliseconds;
  }
  check() {
    if (++this.asked % 32 === 0) this.look();
  }
  look() {
    if (this.now() > this.end) throw new CantTell("big");
  }
  /** Something of about this size stays until the reading ends. */
  hold(bytes: number) {
    this.held += bytes;
    if (this.held > this.most) throw new CantTell("big");
  }
  /** For one part of the work, which may take this share of the time that is left. */
  part(share: number) {
    const left = Math.max(0, this.end - this.now());
    return new Budget(left * share, this.now, this.most);
  }
}

const same = (a: BigIntStats, b: BigIntStats) => a.dev === b.dev && a.ino === b.ino;
/** Whether a file was written while it was read. */
const steady = (a: BigIntStats, b: BigIntStats) =>
  a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;

/** Fills a buffer from a place in a file, as far as the file goes. */
export function fill(fd: number, data: Buffer, from: number) {
  let done = 0;
  while (done < data.length) {
    const read = readSync(fd, data, done, data.length - done, from + done);
    if (!read) break;
    done += read;
  }
  return done === data.length ? data : data.subarray(0, done);
}

export type Entry = { name: string; kind: "file" | "folder" | "link" | "other" };

/** One folder and what is in it. Paths inside it are written with a slash. */
export class Folder {
  private readonly real = new Set<string>();
  constructor(
    readonly path: string,
    readonly device: bigint,
    readonly budget: Budget,
  ) {}

  /** Whether the folder is there. Every one on the way to it has to be a plain one. */
  private enter(parts: readonly string[]) {
    let at = this.path;
    let key = "";
    for (const part of parts) {
      at = join(at, part);
      key += `/${part}`;
      if (this.real.has(key)) continue;
      const info = this.look(at);
      if (!info) return undefined;
      if (!info.isDirectory() || info.dev !== this.device) throw new CantTell("broken");
      this.real.add(key);
    }
    return at;
  }
  private look(path: string) {
    this.budget.check();
    try {
      return lstatSync(path, { bigint: true });
    } catch (error) {
      if (absent(error)) return undefined;
      throw error;
    }
  }
  private find(name: string) {
    const parts = name.split("/");
    const folder = this.enter(parts.slice(0, -1));
    if (folder === undefined) return undefined;
    const path = join(folder, parts.at(-1) ?? "");
    const info = this.look(path);
    return info && { path, info };
  }
  /** What a name in the folder is, or nothing when it isn't there. */
  stat(name: string) {
    return this.find(name)?.info;
  }

  /**
   * Opens a plain file, or gives nothing when it isn't there. Several names for one file are fine
   * here, since Git makes them itself when it clones on one computer.
   */
  open(name: string): { fd: number; info: BigIntStats } | undefined {
    const found = this.find(name);
    if (!found) return undefined;
    const { path, info } = found;
    if (!info.isFile() || info.dev !== this.device) throw new CantTell("broken");
    let fd: number;
    try {
      fd = openSync(path, flags);
    } catch (error) {
      if (absent(error)) throw new CantTell("moving");
      throw error;
    }
    try {
      const now = fstatSync(fd, { bigint: true });
      if (!now.isFile()) throw new CantTell("broken");
      if (!same(now, info)) throw new CantTell("moving");
      return { fd, info: now };
    } catch (error) {
      closeSync(fd);
      throw error;
    }
  }
  /** A whole file of at most `max` bytes. */
  read(name: string, max: number) {
    const file = this.open(name);
    if (!file) return undefined;
    try {
      if (file.info.size > max) throw new CantTell("big");
      const data = fill(file.fd, Buffer.alloc(Number(file.info.size)), 0);
      if (!steady(file.info, fstatSync(file.fd, { bigint: true }))) throw new CantTell("moving");
      return { data, info: file.info };
    } finally {
      closeSync(file.fd);
    }
  }
  /** The last `max` bytes of a file. */
  tail(name: string, max: number) {
    const file = this.open(name);
    if (!file) return undefined;
    try {
      const size = Number(file.info.size);
      return fill(file.fd, Buffer.alloc(Math.min(size, max)), Math.max(0, size - max));
    } finally {
      closeSync(file.fd);
    }
  }
  /** What is in one of its folders, or nothing when that isn't there. */
  list(name: string, max: number): Entry[] | undefined {
    const path = this.enter(name ? name.split("/") : []);
    if (path === undefined) return undefined;
    const entries: Entry[] = [];
    let dir: ReturnType<typeof opendirSync>;
    try {
      dir = opendirSync(path, { bufferSize: 256 });
    } catch (error) {
      if (absent(error)) throw new CantTell("moving");
      throw error;
    }
    try {
      for (let entry = dir.readSync(); entry; entry = dir.readSync()) {
        this.budget.check();
        if (entries.length >= max) throw new CantTell("big");
        entries.push({
          name: entry.name,
          kind: entry.isSymbolicLink()
            ? "link"
            : entry.isDirectory()
              ? "folder"
              : entry.isFile()
                ? "file"
                : "other",
        });
      }
    } finally {
      dir.closeSync();
    }
    return entries;
  }
}

/** Pieces that were used lately, up to about `most` bytes. */
export class Lately<Key> {
  private now = new Map<Key, Buffer>();
  private before = new Map<Key, Buffer>();
  private bytes = 0;
  constructor(private readonly most: number) {}
  get(key: Key) {
    const known = this.now.get(key);
    if (known) return known;
    const older = this.before.get(key);
    if (older) this.set(key, older);
    return older;
  }
  set(key: Key, data: Buffer) {
    if (this.bytes > this.most / 2) {
      // What wasn't asked for since the last time goes.
      this.before = this.now;
      this.now = new Map();
      this.bytes = 0;
    }
    this.now.set(key, data);
    this.bytes += data.length;
  }
}

const blockSize = 64 * 1024;
/** Parts of large files, such as packs, which are never read whole. */
export class Blocks {
  private readonly kept = new Lately<number>(48 * 1024 * 1024);
  private readonly open = new Map<number, number>();
  add(fd: number, size: number) {
    this.open.set(fd, size);
  }
  private block(fd: number, at: number) {
    // A file has fewer blocks than this, whatever its size, and a number goes that far.
    const key = fd * 2 ** 36 + at;
    const known = this.kept.get(key);
    if (known) return known;
    const size = this.open.get(fd) ?? 0;
    const from = at * blockSize;
    const data = fill(fd, Buffer.alloc(Math.max(0, Math.min(blockSize, size - from))), from);
    this.kept.set(key, data);
    return data;
  }
  /** At most `length` bytes from a place. Fewer only where the file ends. */
  at(fd: number, from: number, length: number) {
    const first = Math.floor(from / blockSize);
    const start = from - first * blockSize;
    const one = this.block(fd, first);
    if (start + length <= one.length) return one.subarray(start, start + length);
    const parts = [one.subarray(start)];
    let have = parts[0]?.length ?? 0;
    for (let next = first + 1; have < length; next++) {
      const more = this.block(fd, next).subarray(0, length - have);
      if (!more.length) break;
      parts.push(more);
      have += more.length;
    }
    return Buffer.concat(parts);
  }
  /** Exactly that many bytes. */
  exact(fd: number, from: number, length: number) {
    const data = this.at(fd, from, length);
    if (data.length !== length) throw new CantTell("broken");
    return data;
  }
  close() {
    for (const fd of this.open.keys()) closeSync(fd);
    this.open.clear();
  }
}

/** The lines of a text, one after the other, so a large one isn't cut up all at once. */
export function* linesOf(text: string) {
  for (let from = 0; from <= text.length; ) {
    const end = text.indexOf("\n", from);
    const stop = end < 0 ? text.length : end;
    yield text.slice(from, text[stop - 1] === "\r" ? Math.max(from, stop - 1) : stop);
    from = stop + 1;
  }
}

/** No name or value that Hub needs from the settings is longer. */
const settingLength = 64 * 1024;
const letters = /^[A-Za-z0-9.-]+$/;
/**
 * The simple part of a repository's settings. What it includes from elsewhere isn't read. It goes
 * over the text once, letter by letter, so none made to be slow can hold Hub up.
 */
export class Settings {
  private readonly values = new Map<string, string>();
  /** The addresses of its remotes, by name. */
  readonly remotes = new Map<string, string>();
  /** Something is included from another file, so what isn't found here may still be set. */
  included = false;
  constructor(text: string, budget?: Pick<Budget, "check">) {
    let section = "";
    let name = "";
    let i = 0;
    const blank = () => {
      while (i < text.length && " \t\r\n\f\v".includes(text[i] as string)) i++;
    };
    const rest = () => {
      const end = text.indexOf("\n", i);
      i = end < 0 ? text.length : end + 1;
    };
    for (blank(); i < text.length; blank()) {
      budget?.check();
      if (text[i] === "#" || text[i] === ";") {
        rest();
        continue;
      }
      if (text[i] === "[") {
        const head = headAt(text, i + 1);
        if (!head) {
          rest();
          continue;
        }
        ({ section, name } = head);
        i = head.end;
        if (section === "include" || section === "includeif") this.included = true;
        if (section === "remote" && name && !this.remotes.has(name)) this.remotes.set(name, "");
        continue;
      }
      const from = i;
      while (i < text.length && /[A-Za-z0-9-]/.test(text[i] as string)) i++;
      const key = text.slice(from, Math.min(i, from + 200)).toLowerCase();
      while (text[i] === " " || text[i] === "\t") i++;
      // A setting without a value is one that is on.
      let value = "true";
      if (text[i] === "=") ({ value, end: i } = valueAt(text, i + 1));
      else {
        const left = text.indexOf("\n", i);
        const more = text.slice(i, Math.min(left < 0 ? text.length : left, i + 2)).trim();
        rest();
        if (more && !/^[#;]/.test(more)) continue;
      }
      if (!key) continue;
      if (section === "remote" && name) {
        if (key === "url" && !this.remotes.get(name)) this.remotes.set(name, value);
      } else if (!name) this.values.set(`${section}.${key}`, value);
    }
  }
  /** Without a subsection, such as core.bare. */
  get(name: string) {
    return this.values.get(name);
  }
  on(name: string, without: boolean) {
    const value = this.get(name)?.toLowerCase();
    if (value === undefined) return without;
    if (/^(?:true|yes|on|[1-9]\d*)$/.test(value)) return true;
    return /^(?:false|no|off|0|)$/.test(value) ? false : without;
  }
  /** What the format of the folder needs a reader to know, by name. */
  extensions() {
    return [...this.values].flatMap(([key, value]) =>
      key.startsWith("extensions.") ? [[key.slice(11), value.toLowerCase()] as const] : [],
    );
  }
}
/** The name between two brackets, such as `core` or `remote "origin"`, and where it ends. */
function headAt(text: string, from: number) {
  const stop = Math.min(text.length, from + settingLength);
  let i = from;
  while (i < stop && !'] "\t\n'.includes(text[i] as string)) i++;
  const said = text.slice(from, i).toLowerCase();
  if (!letters.test(said)) return undefined;
  // An older way to write one with a name is [remote.origin].
  const dot = said.indexOf(".");
  const section = dot < 0 ? said : said.slice(0, dot);
  while (text[i] === " " || text[i] === "\t") i++;
  let name = dot < 0 ? "" : said.slice(dot + 1);
  if (text[i] === '"') {
    const parts: string[] = [];
    for (i++; i < stop && text[i] !== '"'; i++) {
      if (text[i] === "\n") return undefined;
      if (text[i] === "\\") i++;
      parts.push(text[i] ?? "");
    }
    name = parts.join("");
    i++;
  }
  return text[i] === "]" && i < stop ? { section, name, end: i + 1 } : undefined;
}
/** A value without its quotation marks and the remark behind it. A backslash goes on in the next line. */
function valueAt(text: string, from: number) {
  const out: string[] = [];
  let quoted = false;
  let remark = false;
  let kept = 0;
  let i = from;
  for (; i < text.length; i++) {
    const c = text[i] as string;
    if (c === "\n") break;
    if (c === "\r" && text[i + 1] === "\n") continue;
    if (remark || out.length >= settingLength) continue;
    if (c === "\\") {
      const next = text[++i];
      if (next === "\r" && text[i + 1] === "\n") i++;
      else if (next !== undefined && next !== "\n") {
        out.push({ n: "\n", t: "\t", b: "\b" }[next] ?? next);
        kept = out.length;
      }
    } else if (c === '"') {
      quoted = !quoted;
      kept = out.length;
    } else if (!quoted && (c === "#" || c === ";")) remark = true;
    else if (out.length || quoted || !/\s/.test(c)) {
      out.push(c);
      if (quoted || !/\s/.test(c)) kept = out.length;
    }
  }
  return { value: out.slice(0, kept).join(""), end: Math.min(i + 1, text.length) };
}
