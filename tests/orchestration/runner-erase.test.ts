import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { erase } from "../../apps/runner/erase";

/** Lets a test change something right after a folder was listed, or right before something is deleted. */
const meanwhile = vi.hoisted(() => ({
  listed: (_path: string): void => {},
  deletes: (_path: string): void => {},
}));
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const readdir = async (path: string, o: { withFileTypes: true }) => {
    const all = await real.readdir(path, o);
    meanwhile.listed(path);
    return all;
  };
  const unlink: typeof real.unlink = (path) => {
    meanwhile.deletes(String(path));
    return real.unlink(path);
  };
  return { ...real, readdir, unlink };
});

/* Deleting a folder in which a program may still be at work (B219), with made-up files only. */
const windows = process.platform === "win32";
const signal = new AbortController().signal;
let [dir, gone, theirs] = ["", "", ""];
const write = (path: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, "made up\n");
};
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), "hub-erase-")));
  [gone, theirs] = [join(dir, ".gone-0a1b2c3d"), join(dir, "theirs")];
  for (const name of ["one", "two"]) {
    write(join(gone, "sub", name));
    write(join(theirs, name));
  }
});
afterEach(() => {
  meanwhile.listed = () => {};
  meanwhile.deletes = () => {};
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
/** Nothing of theirs may be missing, and nothing may be left there either. */
const untouched = () => expect(readdirSync(theirs).sort()).toEqual(["one", "two"]);

test("all of a folder goes, and of a link only the link", async () => {
  // Longer than Windows takes as a program's working folder.
  const long = join(gone, ..."abc".split("").map((one) => one.repeat(100)));
  write(join(long, "deep"));
  mkdirSync(join(gone, "empty"));
  write(join(gone, "x.asar"));
  write(join(gone, "read-only"));
  chmodSync(join(gone, "read-only"), 0o400);
  linkSync(join(theirs, "one"), join(gone, "same file"));
  symlinkSync(theirs, join(gone, "link"), "junction");
  symlinkSync(join(dir, "nothing"), join(gone, "to nothing"), "junction");
  if (windows) {
    // It names the disk and not its letter, and Node takes that one for a folder.
    const { root } = parse(theirs);
    const disk = execFileSync("mountvol", [root, "/L"], { encoding: "utf8" }).trim();
    symlinkSync(join(disk, theirs.slice(root.length)), join(gone, "by disk"), "junction");
    expect(readdirSync(join(gone, "by disk")).sort()).toEqual(["one", "two"]);
  }
  expect(await erase(gone, signal)).toBe(true);
  expect(readdirSync(dir)).toEqual(["theirs"]);
  untouched();
});

test("a link that comes in the place of a folder leads nowhere", async () => {
  const [sub, old] = [join(gone, "sub"), join(dir, "old")];
  // The runner has the names in there, and hasn't gone into the folder yet.
  meanwhile.listed = () => {
    meanwhile.listed = () => {};
    renameSync(sub, old);
    symlinkSync(theirs, sub, "junction");
  };
  expect(await erase(gone, signal)).toBe(false);
  untouched();
  expect(readdirSync(old).sort()).toEqual(["one", "two"]);
  // The next start takes the link away.
  expect(await erase(gone, signal)).toBe(true);
  untouched();
});

test("nor does one that comes while the folder is being emptied", async () => {
  const [sub, old] = [join(gone, "sub"), join(dir, "old")];
  const swapped: boolean[] = [];
  meanwhile.deletes = () => {
    if (swapped.length) return;
    try {
      renameSync(sub, old);
      symlinkSync(theirs, sub, "junction");
      swapped.push(true);
    } catch {
      swapped.push(false);
    }
  };
  // Windows allows no other name meanwhile. Linux does, and then the runner stops at the link.
  expect(await erase(gone, signal)).toBe(windows);
  expect(swapped).toEqual([!windows]);
  untouched();
  expect(existsSync(old) ? readdirSync(old) : []).toEqual([]);
});

test("on Windows a folder can't become a link itself, not even once it's empty", async ({
  skip,
}) => {
  if (!windows) skip();
  // For that Windows wants it empty, and the runner has a file in there that nobody can delete.
  const left = new Set<string>();
  meanwhile.deletes = (path) => {
    const folder = dirname(path);
    for (const name of readdirSync(folder))
      try {
        unlinkSync(join(folder, name));
      } catch {
        left.add(name);
      }
    expect(() => rmdirSync(folder)).toThrow();
  };
  expect(await erase(gone, signal)).toBe(true);
  expect([...left]).toEqual([expect.stringMatching(/^\.hub-[0-9a-f]{32}$/)]);
  untouched();
});

test("it says so when something stays, and when the runner stops", async () => {
  const stop = new AbortController();
  meanwhile.deletes = () => stop.abort();
  expect(await erase(gone, stop.signal)).toBe(false);
  expect(readdirSync(join(gone, "sub"))).toHaveLength(1);
  meanwhile.deletes = () => {};
  expect(await erase(join(dir, "nothing"), signal)).toBe(false);
  if (windows) {
    // A program works in there. It ends by itself if the test doesn't end it.
    const wait = "console.log('ready'); setTimeout(() => {}, 60000)";
    const child = spawn(process.execPath, ["-e", wait], { cwd: join(gone, "sub") });
    await once(child.stdout, "data");
    expect(await erase(gone, signal)).toBe(false);
    child.kill();
    await once(child, "exit");
  }
  // One that only watches holds nothing up.
  const watching = watch(gone, () => {}).on("error", () => {});
  expect(await erase(gone, signal)).toBe(true);
  watching.close();
  expect(existsSync(gone)).toBe(false);
});
