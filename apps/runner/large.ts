import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readFileSync } from "node:fs";
import { chmod, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { inside, type Kept, pointerText, sha256 } from "./agentFiles";

/**
 * Large files that Git LFS keeps beside a commit (B219, PH-171). The commit only has a pointer: a few
 * lines with the SHA-256 and the size of the file. The file itself is in `.git/lfs/objects` of the
 * project, under that SHA-256, once Git LFS has fetched it or an agent has committed it here.
 *
 * So the runner needs no program for it. It copies the file from there and takes nothing but the very
 * bytes that the commit names. git-lfs would go by the project's settings and its `.lfsconfig`, which
 * can name programs and addresses, and an agent can write in both. The runner reads neither.
 */
export type Large = Kept & { name: string };

const pointer =
  /^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([0-9a-f]{64})\nsize ([1-9]\d{0,14})\n$/;
/** Git LFS takes nothing for a pointer that is as long as this. */
export const pointerBytes = 1024;
/** What a file of a commit points to. `odd` is a pointer too, but of an old kind or with more in it. */
export function readPointer(text: string): Kept | "odd" | undefined {
  const [, oid, size] = pointer.exec(text) ?? [];
  if (oid) return { oid, size: Number(size) };
  const odd = text.length < pointerBytes && /^version .*(?:git-lfs|git-media|hawser)/.test(text);
  return odd ? "odd" : undefined;
}

/**
 * Where the project has the file, or nothing. No link is followed on the way, since one can lead to
 * another computer.
 */
export function stored(common: string, { oid, size }: Kept): string | undefined {
  const name = `lfs/objects/${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}`;
  try {
    const is = inside(common, name);
    return is?.isFile() && is.size === size ? join(common, name) : undefined;
  } catch {
    return undefined;
  }
}
/** A name that leads nowhere but into the folder. A commit can have any, and Git itself refuses these. */
const plain = (name: string) =>
  name
    .split("/")
    .every(
      (part) =>
        !/^(?:\.{0,2}|\.git)$/i.test(part) &&
        (process.platform !== "win32" || !/[\\:]|[. ]$/.test(part)),
    );

/** Not what was committed, or not to be read. Its message is a file's name. */
export class LargeError extends Error {}
/**
 * Puts the large files where a new worktree has their pointers. Only the runner has been in there
 * until now. `part` is a file of the runner's own on the same disk. What is there already stays, so
 * this can go on where it was ended.
 */
export async function fill(
  { folder, common, part }: { folder: string; common: string; part: string },
  all: readonly Large[],
  signal: AbortSignal,
) {
  for (const one of all) {
    const { name, oid, size } = one;
    const refuse = () => new LargeError(name);
    if (!plain(name)) throw refuse();
    const to = join(folder, name);
    /** Whether the pointer is there. Its line ends can be those of Windows. */
    const waits = () => {
      const is = inside(folder, name);
      if (is === undefined) return undefined;
      if (!is?.isFile()) throw refuse();
      if (is.size > pointerBytes) return false;
      return readFileSync(to, "latin1").replaceAll("\r\n", "\n") === pointerText(one);
    };
    const there = waits();
    // A sparse checkout leaves it out.
    if (there === undefined) continue;
    if (!there) {
      if (lstatSync(to).size === size && (await sha256(to, signal)) === oid) continue;
      throw refuse();
    }
    const from = stored(common, one);
    if (!from) throw refuse();
    await rm(part, { force: true });
    const hash = createHash("sha256");
    // Only the owner may read it until it is in its place. It must not be there yet.
    const out = await open(part, "wx", 0o600);
    try {
      let bytes = 0;
      for await (const data of createReadStream(from, { signal, highWaterMark: 1024 * 1024 })) {
        bytes += (data as Buffer).length;
        if (bytes > size) throw refuse();
        hash.update(data as Buffer);
        await out.writeFile(data as Buffer);
      }
    } finally {
      await out.close();
    }
    if (hash.digest("hex") !== oid) throw refuse();
    if (process.platform !== "win32") await chmod(part, lstatSync(to).mode & 0o777);
    for (let tries = 0; ; tries++) {
      // Looked at once more, since the copy took a while.
      if (!waits()) throw refuse();
      try {
        await rename(part, to);
        break;
      } catch (error) {
        // Windows may refuse it for a moment, while a virus scanner looks at the new file.
        if (tries >= 10) throw error;
        await new Promise((done) => setTimeout(done, 100));
      }
    }
  }
}
