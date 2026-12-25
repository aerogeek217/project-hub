import { createHash } from "node:crypto";
import { closeSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { Blocks, CantTell, type Folder, fill, Lately } from "./gitFiles";

/**
 * The commits of a repository, read from its loose objects and its packs without Git (B164). An ID
 * is the SHA-1 of what it names, and Hub works that out for every commit it uses, so a broken or
 * made-up pack can't pass off one commit for another. Nothing here goes round in circles: a chain
 * of differences ends after a set number of steps.
 */
export type Commit = { tree: string; parents: string[]; at: number };

/** No commit or tag Hub needs is larger, unpacked, no list of a folder's files and no file it compares. */
const largest = {
  ...{ commit: 1024 * 1024, tag: 1024 * 1024 },
  ...{ tree: 4 * 1024 * 1024, blob: 1024 * 1024 },
};
/** As many steps as Git itself allows from one object to the whole one it comes from. */
const deepest = 4096;
const packsRead = 100;
const id = /^[a-f0-9]{40}$/;
const types = ["", "commit", "tree", "blob", "tag"] as const;
type Type = "commit" | "tree" | "blob" | "tag";

type Pack = {
  name: string;
  idx: number;
  count: number;
  fan: Buffer;
  /** Opened when something in it is asked for. */
  data?: { fd: number; size: number };
};
type Part = { type: number; size: number; at: number; base?: number; offset: number };

export function gitId(type: string, data: Buffer) {
  return createHash("sha1").update(`${type} ${data.length}\0`).update(data).digest("hex");
}
/** What stays of a commit is copied out of it, so the rest of it can go. */
function commitOf(data: Buffer): Commit {
  const end = data.indexOf("\n\n");
  const stop = end < 0 ? data.length : end;
  const name = (word: string, at: number) => {
    const said = data.toString("latin1", at + word.length, at + word.length + 40);
    const right = data.toString("latin1", at, at + word.length) === word && id.test(said);
    return right && data[at + word.length + 40] === 10 ? said : undefined;
  };
  const tree = name("tree ", 0);
  if (!tree) throw new CantTell("broken");
  const parents: string[] = [];
  let pos = 46;
  for (; pos < stop && data.toString("latin1", pos, pos + 7) === "parent "; pos += 48) {
    const parent = name("parent ", pos);
    if (!parent) throw new CantTell("broken");
    parents.push(parent);
  }
  const line = data.indexOf("\ncommitter ", pos - 1);
  let said = "";
  if (line >= 0 && line < stop) {
    const last = data.indexOf(10, line + 1);
    const over = last < 0 ? stop : Math.min(last, stop);
    said = data.toString("latin1", Math.max(line, over - 64), over);
  }
  // Whoever made it wrote this down, so it may be wrong.
  return { tree, parents, at: Number(/> (\d{1,12})(?: |$)/.exec(said)?.[1] ?? 0) };
}
/** What a difference makes of the object it starts from. */
function patched(base: Buffer, delta: Buffer, most: number) {
  let pos = 0;
  const byte = () => {
    const value = delta[pos++];
    if (value === undefined) throw new CantTell("broken");
    return value;
  };
  const size = () => {
    let value = 0;
    let shift = 1;
    for (let c = 128; c & 128; shift *= 128) {
      c = byte();
      value += (c & 127) * shift;
      if (value > most) throw new CantTell("big");
      if (shift > 2 ** 35) throw new CantTell("broken");
    }
    return value;
  };
  if (size() !== base.length) throw new CantTell("broken");
  const out = Buffer.alloc(size());
  let done = 0;
  while (pos < delta.length) {
    const op = byte();
    let from: Buffer;
    if (op & 128) {
      let at = 0;
      let length = 0;
      for (let i = 0; i < 4; i++) if (op & (1 << i)) at += byte() * 256 ** i;
      for (let i = 0; i < 3; i++) if (op & (16 << i)) length += byte() * 256 ** i;
      from = base.subarray(at, at + (length || 0x10000));
      if (from.length !== (length || 0x10000)) throw new CantTell("broken");
    } else {
      from = delta.subarray(pos, pos + op);
      if (!op || from.length !== op) throw new CantTell("broken");
      pos += op;
    }
    if (done + from.length > out.length) throw new CantTell("broken");
    done += from.copy(out, done);
  }
  if (done !== out.length) throw new CantTell("broken");
  return out;
}

export class Objects {
  private readonly blocks = new Blocks();
  private packs: Pack[] | undefined;
  /** Something of it couldn't be read, so what isn't found may still be there. */
  private damaged = false;
  private reread = false;
  private readonly commits = new Map<string, Commit | undefined>();
  /** The next difference often starts from the same object. */
  private readonly whole = new Lately<number>(16 * 1024 * 1024);
  private readonly trees = new Lately<string>(32 * 1024 * 1024);
  constructor(private readonly git: Folder) {}
  close() {
    this.blocks.close();
  }

  private load(): Pack[] {
    if (this.packs) return this.packs;
    const names = (this.git.list("objects/pack", packsRead * 20) ?? []).filter(
      ({ name, kind }) => kind === "file" && /^[\w.-]{1,200}\.idx$/.test(name),
    );
    if (names.length > packsRead) throw new CantTell("big");
    const packs: Pack[] = [];
    for (const { name } of names) {
      try {
        const file = this.git.open(`objects/pack/${name}`);
        if (!file) continue;
        const size = Number(file.info.size);
        this.blocks.add(file.fd, size);
        const head = this.blocks.exact(file.fd, 0, 1032);
        const fan = Buffer.from(head.subarray(8));
        const count = fan.readUInt32BE(1020);
        const rest = size - (1032 + count * 28 + 40);
        if (head.readUInt32BE(0) !== 0xff744f63 || head.readUInt32BE(4) !== 2)
          throw new CantTell("format");
        if (rest < 0 || rest % 8 || rest > count * 8) throw new CantTell("broken");
        for (let i = 1; i < 256; i++)
          if (fan.readUInt32BE(i * 4) < fan.readUInt32BE(i * 4 - 4)) throw new CantTell("broken");
        packs.push({ name: name.slice(0, -4), idx: file.fd, count, fan });
      } catch (error) {
        if (error instanceof CantTell && error.why === "big") throw error;
        this.damaged = true;
      }
    }
    this.packs = packs;
    return packs;
  }
  private nameAt(pack: Pack, n: number) {
    return this.blocks.exact(pack.idx, 1032 + n * 20, 20);
  }
  /** The first in a pack that doesn't come before these bytes. */
  private lowest(pack: Pack, wanted: Buffer) {
    const first = wanted[0] ?? 0;
    let low = first ? pack.fan.readUInt32BE(first * 4 - 4) : 0;
    let high = pack.fan.readUInt32BE(first * 4);
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.nameAt(pack, middle).compare(wanted) < 0) low = middle + 1;
      else high = middle;
    }
    return low;
  }
  private offsetIn(pack: Pack, wanted: Buffer) {
    const n = this.lowest(pack, wanted);
    if (n >= pack.count || !this.nameAt(pack, n).equals(wanted)) return undefined;
    const short = this.blocks.exact(pack.idx, 1032 + pack.count * 24 + n * 4, 4).readUInt32BE(0);
    if (short < 0x80000000) return short;
    const place = 1032 + pack.count * 28 + (short - 0x80000000) * 8;
    const long = this.blocks.exact(pack.idx, place, 8).readBigUInt64BE(0);
    if (long > BigInt(Number.MAX_SAFE_INTEGER)) throw new CantTell("broken");
    return Number(long);
  }
  private dataOf(pack: Pack) {
    if (pack.data) return pack.data;
    const file = this.git.open(`objects/pack/${pack.name}.pack`);
    if (!file) throw new CantTell("moving");
    const data = { fd: file.fd, size: Number(file.info.size) };
    this.blocks.add(data.fd, data.size);
    const head = this.blocks.exact(data.fd, 0, 12);
    if (head.toString("latin1", 0, 4) !== "PACK" || ![2, 3].includes(head.readUInt32BE(4)))
      throw new CantTell("broken");
    pack.data = data;
    return data;
  }
  private part(pack: Pack, offset: number): Part {
    const { fd, size: end } = this.dataOf(pack);
    if (offset < 12 || offset >= end - 20) throw new CantTell("broken");
    const data = this.blocks.at(fd, offset, 48);
    let i = 0;
    const byte = () => {
      const value = data[i++];
      if (value === undefined) throw new CantTell("broken");
      return value;
    };
    let c = byte();
    const type = (c >> 4) & 7;
    let size = c & 15;
    for (let shift = 16; c & 128; shift *= 128) {
      c = byte();
      size += (c & 127) * shift;
      if (size > Number.MAX_SAFE_INTEGER) throw new CantTell("broken");
    }
    let base: number | undefined;
    if (type === 6) {
      c = byte();
      let back = c & 127;
      while (c & 128) {
        c = byte();
        back = (back + 1) * 128 + (c & 127);
      }
      base = offset - back;
      if (!back || base < 12) throw new CantTell("broken");
    } else if (type === 7) {
      const name = Buffer.from(data.subarray(i, i + 20));
      if (name.length !== 20) throw new CantTell("broken");
      i += 20;
      base = this.offsetIn(pack, name);
      if (base === undefined) throw new CantTell("broken");
    } else if (!types[type]) throw new CantTell("broken");
    return { type, size, at: offset + i, base, offset };
  }
  /** The parts an object is made of, itself first and the whole one it comes from last. */
  private chain(pack: Pack, offset: number) {
    const parts = [this.part(pack, offset)];
    for (let last = parts[0]; last?.base !== undefined; last = parts.at(-1)) {
      if (parts.length > deepest) throw new CantTell("broken");
      this.git.budget.check();
      parts.push(this.part(pack, last.base));
    }
    return { parts, type: types[parts.at(-1)?.type ?? 0] as Type };
  }
  private inflated(pack: Pack, { at, size }: Part, most: number) {
    if (size > most) throw new CantTell("big");
    const { fd, size: end } = this.dataOf(pack);
    // What is packed can be a little longer than what it holds, when that can't be made smaller.
    const data = this.blocks.at(fd, at, Math.min(end - at, size + (size >> 8) + 256));
    return unzipped(data, size);
  }
  private packed(pack: Pack, offset: number, also?: Type): { type: Type; data?: Buffer } {
    const { parts, type } = this.chain(pack, offset);
    if (!needed(type, also)) return { type };
    const most = largest[type];
    const keyOf = (part: Part) => pack.idx * 2 ** 40 + part.offset;
    let from = 0;
    let data: Buffer | undefined;
    for (; ; from++) {
      const part = parts[from] as Part;
      data = this.whole.get(keyOf(part));
      if (data) break;
      if (from < parts.length - 1) continue;
      data = this.inflated(pack, part, most);
      this.whole.set(keyOf(part), data);
      break;
    }
    while (from > 0) {
      this.git.budget.check();
      const part = parts[--from] as Part;
      data = patched(data, this.inflated(pack, part, most), most);
      this.whole.set(keyOf(part), data);
    }
    return { type, data };
  }
  private loose(name: string, also?: Type): { type: Type; data?: Buffer } | undefined {
    const path = `objects/${name.slice(0, 2)}/${name.slice(2)}`;
    const file = this.git.open(path);
    if (!file) return undefined;
    try {
      const packed = Number(file.info.size);
      // Its start says what it is, so a large file that somebody committed isn't unpacked for that.
      const start = fill(file.fd, Buffer.alloc(Math.min(packed, 4096)), 0);
      const said = /^(commit|tree|blob|tag) (\d{1,15})\0/.exec(startOf(start));
      if (!said) throw new CantTell("broken");
      const type = said[1] as Type;
      if (!needed(type, also)) return { type };
      const size = Number(said[2]);
      if (Math.max(size, packed) > largest[type]) throw new CantTell("big");
      const all = packed > start.length ? fill(file.fd, Buffer.alloc(packed), 0) : start;
      const head = said[0].length;
      return { type, data: unzipped(all, head + size).subarray(head) };
    } finally {
      closeSync(file.fd);
    }
  }
  private find(name: string, also?: Type): { type: Type; data?: Buffer } | undefined {
    const wanted = Buffer.from(name, "hex");
    const packs = this.load();
    for (const pack of packs) {
      const offset = this.offsetIn(pack, wanted);
      if (offset === undefined) continue;
      if (packs[0] !== pack) {
        // Most are in the pack that the last one was in.
        packs.splice(packs.indexOf(pack), 1);
        packs.unshift(pack);
      }
      return this.packed(pack, offset, also);
    }
    return this.loose(name, also);
  }
  private object(name: string, also?: Type) {
    this.git.budget.check();
    let found = this.find(name, also);
    if (!found && !this.reread) {
      // Git may have packed it in the meantime.
      this.reread = true;
      this.packs = undefined;
      found = this.find(name, also);
    }
    if (!found && this.damaged) throw new CantTell("broken");
    if (found?.data && gitId(found.type, found.data) !== name) throw new CantTell("broken");
    return found;
  }

  /** A commit, or nothing when there is no such one here. */
  commit(name: string): Commit | undefined {
    const known = this.commits.get(name);
    if (known || this.commits.has(name)) return known;
    const found = this.object(name);
    if (found && (found.type !== "commit" || !found.data)) throw new CantTell("broken");
    const commit = found?.data && commitOf(found.data);
    this.git.budget.hold(700 + 80 * (commit?.parents.length ?? 0));
    this.commits.set(name, commit);
    return commit;
  }
  /** What is in a folder of a commit, as Git writes it down: a mode, a name and an ID after another. */
  tree(name: string): Buffer {
    const known = this.trees.get(name);
    if (known) return known;
    const found = this.object(name, "tree");
    // Git makes no folder without anything in it, but a commit without files has this one.
    const data = found || name !== nothing ? found?.data : Buffer.alloc(0);
    // Git can be told to fetch the files' lists only when it needs them.
    if (!data) throw new CantTell(found ? "broken" : "shallow");
    this.trees.set(name, data);
    return data;
  }
  /** What a file holds. "Big" is more than Hub compares, and without an answer it isn't here. */
  file(name: string): Buffer | "big" | undefined {
    try {
      return this.object(name, "blob")?.data;
    } catch (error) {
      if (error instanceof CantTell && error.why === "big") {
        // Not when the time is up.
        this.git.budget.look();
        return "big";
      }
      throw error;
    }
  }
  /** The commit a name stands for, also through a tag. Nothing when it is something else or isn't here. */
  meant(name: string): string | undefined {
    let at = name;
    for (let i = 0; i < 5; i++) {
      if (this.commits.get(at)) return at;
      const found = this.object(at);
      if (found?.type === "commit") return at;
      if (found?.type !== "tag" || !found.data) return undefined;
      const to = /^object ([a-f0-9]{40})\n/.exec(found.data.toString("latin1", 0, 48))?.[1];
      if (!to) throw new CantTell("broken");
      at = to;
    }
    return undefined;
  }
  /** The full ID of a commit. A short one counts only when no other commit starts with it. */
  resolve(name: string): string {
    if (name.length === 40) {
      const at = this.meant(name);
      if (!at) throw new CantTell("gone");
      return at;
    }
    const found = new Set<string>();
    const several = () => {
      if (found.size > 256) throw new CantTell("several");
    };
    const low = Buffer.from(name.padEnd(40, "0"), "hex");
    for (const pack of this.load())
      for (let n = this.lowest(pack, low); n < pack.count; n++) {
        const at = this.nameAt(pack, n).toString("hex");
        if (!at.startsWith(name)) break;
        found.add(at);
        several();
      }
    for (const entry of this.git.list(`objects/${name.slice(0, 2)}`, 20_000) ?? []) {
      const at = name.slice(0, 2) + entry.name;
      if (id.test(at) && at.startsWith(name)) found.add(at);
      several();
    }
    const commits = [...found].filter((at) => this.object(at)?.type === "commit");
    if (commits.length > 1) throw new CantTell("several");
    // One that couldn't be read may be a second.
    if (this.damaged) throw new CantTell("broken");
    if (!commits[0]) throw new CantTell("gone");
    return commits[0];
  }
}

const nothing = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const needed = (type: Type, also?: Type) => type === "commit" || type === "tag" || type === also;

/** The first letters of a loose object: what it is and how long. */
function startOf(data: Buffer) {
  try {
    // 2 is a flush: what there is so far, though the rest of it is missing.
    return inflateSync(data.subarray(0, 128), { finishFlush: 2, maxOutputLength: 1024 * 1024 })
      .subarray(0, 40)
      .toString("latin1");
  } catch {
    throw new CantTell("broken");
  }
}
/** Unpacks what has to come to exactly `size` bytes. */
function unzipped(data: Buffer, size: number) {
  let out: Buffer;
  try {
    out = inflateSync(data, { maxOutputLength: size + 1, chunkSize: Math.max(64, size + 1) });
  } catch {
    throw new CantTell("broken");
  }
  if (out.length !== size) throw new CantTell("broken");
  return out;
}
