import { randomBytes } from "node:crypto";
import {
  type BigIntStats,
  closeSync,
  constants,
  type Dirent,
  fstatSync,
  lstatSync,
  openSync,
  realpathSync,
} from "node:fs";
import { readdir, rmdir, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

/**
 * Deletes a folder in which a program may still be at work (B219). Such a program can put a link in the
 * place of a folder at any moment, and to delete by a path alone would then empty what the link leads
 * to. So each folder is held first, and only what is in the held one is deleted, by its name in there. A
 * link goes itself, and nothing behind it.
 */
const windows = process.platform === "win32";
/** Two flags that Node has no name for: shared with nobody, and deleted as soon as it's closed. */
const [alone, passing] = [0x10000000, 0x40];

/** A folder that stays the one it is, `at` a path that leads to nothing else until it's let go. */
type Held = { fd: number; at: string; own?: string };
function hold(folder: string): Held {
  const { O_RDONLY, O_RDWR, O_CREAT, O_EXCL, O_DIRECTORY, O_NOFOLLOW } = constants;
  if (!windows) {
    // What is opened is the folder itself and never a link, and Linux has a path for whatever is open.
    const fd = openSync(folder, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    return { fd, at: `/proc/self/fd/${fd}` };
  }
  // With a file in it that nobody else can open, a folder can't get another name on Windows and can't
  // become a link. To be a program's working folder isn't enough for that once it's empty.
  const own = `.hub-${randomBytes(16).toString("hex")}`;
  const file = join(folder, own);
  const fd = openSync(file, O_RDWR | O_CREAT | O_EXCL | alone | passing, 0o600);
  try {
    const id = ({ dev, ino }: BigIntStats) => `${dev} ${ino}`;
    const is = id(fstatSync(fd, { bigint: true }));
    // The file may have been made behind a link. No single answer says both where it is and that it's
    // the same one, so both are asked for more than once.
    for (let n = 0; n < 3; n++)
      if (realpathSync.native(file) !== file || id(lstatSync(file, { bigint: true })) !== is)
        throw Error(`${folder} is somewhere else.`);
    return { fd, at: folder, own };
  } catch (error) {
    closeSync(fd);
    throw error;
  }
}
/** Windows may refuse something while a virus scanner looks at it. What is gone already is fine. */
async function gone(what: () => Promise<void>, signal?: AbortSignal) {
  for (let tries = 0; ; tries++)
    try {
      signal?.throwIfAborted();
      return await what();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      if (tries >= 5 || signal?.aborted) throw error;
      await new Promise((done) => setTimeout(done, 100));
    }
}
async function empty(folder: string, signal?: AbortSignal) {
  const { fd, at, own } = hold(folder);
  try {
    const all = (await readdir(at, { withFileTypes: true })).filter(({ name }) => name !== own);
    const files = all.filter((one) => !one.isDirectory());
    // Some links to a folder go only like a folder. That deletes nothing that has something in it.
    const away = (one: Dirent) =>
      gone(async () => {
        try {
          await unlink(join(at, one.name));
        } catch (error) {
          if (!one.isSymbolicLink()) throw error;
          await rmdir(join(at, one.name));
        }
      }, signal);
    for (let i = 0; i < files.length; i += 8) {
      // The folder isn't let go before each of them is done, also when one goes wrong.
      const done = await Promise.allSettled(files.slice(i, i + 8).map(away));
      for (const one of done) if (one.status === "rejected") throw one.reason;
    }
    for (const { name } of all.filter((one) => one.isDirectory()))
      await empty(join(at, name), signal);
  } finally {
    closeSync(fd);
  }
  await gone(() => rmdir(folder), signal);
}
/** Gives false as soon as something isn't as it should be, or when the runner stops. The rest stays. */
export async function erase(folder: string, signal?: AbortSignal): Promise<boolean> {
  try {
    await empty(join(realpathSync.native(dirname(folder)), basename(folder)), signal);
    return true;
  } catch {
    return false;
  }
}
