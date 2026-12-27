import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  open,
  readdir,
  rename,
  rmdir,
  statfs,
  unlink,
  utimes,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { Location } from "../contracts/locations";
import type { MoveError } from "../contracts/moves";
import { sameDirectory } from "../core/locations";
import { checkLocation, inspectLocation, validatePath } from "./locations";

export class MoveFailure extends Error {
  constructor(public reason: MoveError) {
    super(reason);
  }
}
export async function availableSpace(root: Location) {
  if ((await checkLocation(root)) !== "available") throw new MoveFailure("unavailable");
  const info = await statfs(root.path, { bigint: true });
  return Number(info.bsize * info.bavail);
}
export async function unused(path: string) {
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  throw new MoveFailure("collision");
}
async function stamp(path: string, device: string) {
  const s = await lstat(path, { bigint: true });
  if (s.isSymbolicLink() || (!s.isDirectory() && !s.isFile()) || !s.ino || String(s.dev) !== device)
    throw new MoveFailure("unsafe");
  return {
    dir: s.isDirectory(),
    id: s.ino,
    size: s.size,
    modified: s.mtimeNs,
    ctime: s.ctimeNs,
    links: s.nlink,
    mtime: s.mtime,
    atime: s.atime,
  };
}
type Entry = Awaited<ReturnType<typeof stamp>> & { name: string };
async function inventory(root: Location, copy: boolean) {
  const list: Entry[] = [];
  let bytes = 0n;
  async function visit(name: string, depth: number) {
    if (depth > 256 || list.length >= 500000) throw new MoveFailure("unsafe");
    const path = join(root.path, name);
    validatePath(path, process.platform);
    const entry = await stamp(path, root.device);
    list.push({ ...entry, name });
    if (entry.dir) {
      for (const item of (await readdir(path)).sort()) await visit(join(name, item), depth + 1);
    } else {
      if (copy && entry.links !== 1n) throw new MoveFailure("unsafe");
      bytes += entry.size;
    }
  }
  await visit("", 0);
  if (String(list[0]?.id) !== root.fileId) throw new MoveFailure("changed");
  return { list, bytes };
}
function same(a: Entry, b: Awaited<ReturnType<typeof stamp>>) {
  return (
    a.id === b.id &&
    a.dir === b.dir &&
    a.size === b.size &&
    a.modified === b.modified &&
    a.ctime === b.ctime
  );
}
async function digest(path: string, entry: Entry, sync = false) {
  const file = await open(path, sync && process.platform === "win32" ? "r+" : "r");
  try {
    const s = await file.stat({ bigint: true });
    if (s.ino !== entry.id || !s.isFile()) throw new MoveFailure("changed");
    if (sync) await file.sync();
    const hash = createHash("sha256");
    for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
    return hash.digest("hex");
  } finally {
    await file.close();
  }
}
async function stillHere(root: Location) {
  if ((await checkLocation(root)) !== "available") throw new MoveFailure("changed");
}

type Hooks<T> = {
  begin(): void;
  /** It can wait for the server, where the project syncs (B106). */
  commit(location: Location): T | Promise<T>;
  finish(): void;
  /** Whether it can have been saved all the same, so that nothing may be put back. */
  unsure?(error: unknown): boolean;
};
export async function moveFolder<T>(source: Location, root: Location, hooks: Hooks<T>) {
  await stillHere(source);
  await stillHere(root);
  const destination = join(root.path, basename(source.path));
  validatePath(destination, process.platform);
  await unused(destination);
  if (source.device !== root.device) return copyAcross(source, root, hooks);
  // Inspect even for an atomic rename. Nested mounts and links need manual handling.
  const parent = await inspectLocation(dirname(source.path), "folder");
  await inventory(source, false);
  await stillHere(source);
  await stillHere(root);
  await unused(destination);
  hooks.begin();
  await unused(destination);
  await rename(source.path, destination);
  let result: T;
  try {
    const next = await inspectLocation(destination, source.kind);
    if (!sameDirectory(source, next)) throw new MoveFailure("changed");
    result = await hooks.commit(next);
  } catch (error) {
    if (hooks.unsure?.(error)) throw error;
    // Roll back only our original directory, and never replace a new source.
    const moved = await inspectLocation(destination, "folder");
    if (!sameDirectory(source, moved)) throw new MoveFailure("recovery");
    await stillHere(parent);
    await unused(source.path);
    await rename(destination, source.path);
    hooks.finish();
    throw error;
  }
  hooks.finish();
  return result;
}

// Destination files are created exclusively. Failure before commit always
// leaves the source authoritative. Never recursively remove an unknown tree.
export async function copyAcross<T>(source: Location, root: Location, hooks: Hooks<T>) {
  const destination = join(root.path, basename(source.path));
  await stillHere(source);
  const { list, bytes } = await inventory(source, true);
  if (Number(bytes) > (await availableSpace(root))) throw new MoveFailure("space");
  await unused(destination);
  hooks.begin();
  await mkdir(destination, { mode: 0o700 });
  const target = await inspectLocation(destination, "folder");
  for (const entry of list.slice(1)) {
    const from = join(source.path, entry.name),
      to = join(destination, entry.name);
    validatePath(to, process.platform);
    if (!same(entry, await stamp(from, source.device))) throw new MoveFailure("changed");
    if (entry.dir) await mkdir(to, { mode: 0o700 });
    else {
      await copyFile(from, to, constants.COPYFILE_EXCL);
      await utimes(to, entry.atime, entry.mtime);
    }
  }
  await stillHere(target);
  const copied = await inventory(target, true);
  if (copied.list.length !== list.length) throw new MoveFailure("changed");
  for (const [i, entry] of list.entries()) {
    const saved = copied.list[i];
    if (!saved || saved.name !== entry.name || saved.dir !== entry.dir)
      throw new MoveFailure("changed");
    if (entry.dir) continue;
    const from = join(source.path, entry.name),
      to = join(destination, entry.name);
    if (
      entry.size !== saved.size ||
      (await digest(from, entry)) !== (await digest(to, saved, true))
    )
      throw new MoveFailure("changed");
  }
  for (const [folder, expected] of [
    [source, list],
    [target, copied.list],
  ] as const) {
    await stillHere(folder);
    const actual = await inventory(folder, true);
    if (
      actual.list.length !== expected.length ||
      actual.list.some((e, i) => {
        const prior = expected[i];
        return !prior || prior.name !== e.name || !same(prior, e);
      })
    )
      throw new MoveFailure("changed");
  }
  await stillHere(source);
  await stillHere(root);
  const next = await inspectLocation(destination, source.kind, target);
  const result = await hooks.commit(next);
  // Remove only inventoried, unchanged entries, children first. New files
  // survive and stop cleanup. The persistent notice stays until success.
  for (let i = list.length - 1; i >= 0; i--) {
    const entry = list[i],
      saved = copied.list[i];
    if (!entry || !saved) throw new MoveFailure("changed");
    const from = join(source.path, entry.name),
      to = join(destination, entry.name);
    const a = await stamp(from, source.device),
      b = await stamp(to, target.device);
    if (entry.dir) {
      if (!a.dir || !b.dir || entry.id !== a.id || saved.id !== b.id)
        throw new MoveFailure("changed");
      await rmdir(from);
    } else {
      if (!same(entry, a) || !same(saved, b)) throw new MoveFailure("changed");
      await unlink(from);
    }
  }
  hooks.finish();
  return result;
}
