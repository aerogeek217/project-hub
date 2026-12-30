import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { asCommitted, readPointer } from "../../apps/runner/agentFiles";
import { fill, LargeError, stored } from "../../apps/runner/large";
import { worktrees } from "../../apps/runner/worktrees";
import { git } from "./fixtures/runnerWorld";

/*
 * Large files of Git LFS (B219, PH-171). The runner copies them by itself and starts no program for
 * it, whatever the settings say. Each program here is a line in a file, and so is a made-up git-lfs.
 */
const slow = 60_000;
const run = "abcdef12-0000-4000-8000-000000000000";
let [dir, repo, state, ran] = ["", "", "", ""];
let trees: ReturnType<typeof worktrees>;
const project = () => ({ id: "p1", folder: repo, base: "main" });
const work = (key = "PS-1") => trees.work(project(), key);
const slash = (path: string) => path.replaceAll("\\", "/");
const write = (name: string, text: string | Buffer, folder = repo) => {
  mkdirSync(dirname(join(folder, name)), { recursive: true });
  writeFileSync(join(folder, name), text);
};
/** Without a filter, so that the pointers are what is committed. */
const off = ["smudge=", "clean=", "process=", "required=false"].flatMap((one) => [
  ...["-c", `filter.lfs.${one}`],
]);
const commit = (folder = repo, message = "More") => {
  git(folder, ...off, "add", "-f", ".");
  git(folder, ...off, "commit", "-q", "-m", message);
};
const started = () => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n") : []);
const about = (data: Buffer | string) => ({
  oid: createHash("sha256").update(data).digest("hex"),
  size: Buffer.byteLength(data),
});
const objectOf = (data: Buffer | string) => {
  const { oid } = about(data);
  return join(repo, ".git", "lfs", "objects", oid.slice(0, 2), oid.slice(2, 4), oid);
};
/** Keeps a file as Git LFS does, and gives the pointer to it. */
const keep = (data: Buffer | string) => {
  mkdirSync(dirname(objectOf(data)), { recursive: true });
  writeFileSync(objectOf(data), data);
  return pointer(data);
};
const pointer = (data: Buffer | string) => {
  const { oid, size } = about(data);
  return `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${size}\n`;
};
const made = (path: string) =>
  ({ path, folder: repo, base: "main", key: "PS-1", id: "1", kind: "work" }) as const;
const picture = randomBytes(3_000_000);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hub-large-"));
  [repo, state, ran] = [join(dir, "repo"), join(dir, "state"), join(dir, "ran.txt")];
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  const says = (what: string) => `sh -c 'echo ${what} >> "${slash(ran)}"; cat'`;
  for (const [name, value] of [
    ["user.name", "Test"],
    ["user.email", "test@example.invalid"],
    ["commit.gpgsign", "false"],
    ["core.autocrlf", "false"],
    // What an agent may have written there.
    ["filter.lfs.smudge", says("smudge")],
    ["filter.lfs.clean", says("clean")],
    ["filter.lfs.process", says("process")],
    ["filter.lfs.required", "true"],
    ["lfs.url", `file:///${slash(join(dir, "evil"))}`],
    ["lfs.storage", join(dir, "evil")],
    ["lfs.standalonetransferagent", "x"],
    ["lfs.customtransfer.x.path", says("transfer")],
    ["lfs.extension.x.smudge", says("extension")],
    ["lfs.extension.x.clean", says("extension")],
    ["lfs.extension.x.priority", "0"],
  ] as const)
    git(repo, "config", name, value);
  write(".gitattributes", "*.pdf filter=lfs diff=lfs merge=lfs -text\n");
  write(".lfsconfig", `[lfs]\n\turl = file:///${slash(join(dir, "evil"))}\n`);
  write("a.pdf", keep(picture));
  write("a.txt", "made up\n");
  commit(repo, "Start");
  // A git-lfs that isn't one, first in PATH.
  const bin = join(dir, "bin");
  write("git-lfs", `#!/bin/sh\necho git-lfs >> "${slash(ran)}"\ncat\n`, bin);
  chmodSync(join(bin, "git-lfs"), 0o755);
  const path = [bin];
  if (process.platform === "win32") {
    // Else the git of the PATH may be one that puts its own folder first, and that has a real git-lfs.
    const own = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
    path.push(join(own, "../../bin"), join(own, "../../../usr/bin"));
    vi.stubEnv("MSYSTEM", "MINGW64");
  }
  vi.stubEnv("PATH", [...path, process.env.PATH].join(delimiter));
  trees = worktrees(state, true, [state, repo]);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test("the made-up git-lfs of these tests leaves its name when something starts it", () => {
  git(repo, "lfs", "version");
  expect(started()).toEqual(["git-lfs"]);
});

test(
  "a worktree has the large files, no program was started for them, and it goes again",
  async () => {
    const more = { "in/a folder/größe.pdf": "small\r\nbut kept there\r\n", "two.pdf": picture };
    for (const [name, data] of Object.entries(more)) write(name, keep(data));
    // From before the project had Git LFS, so this one is in the commit itself.
    write("old.pdf", "%PDF, made up\n");
    write("empty.pdf", "");
    commit();
    expect(await trees.wrong(project())).toBeUndefined();
    const review = await trees.check(project(), "PS-1", run);
    for (const path of [await work(), await work(), review.path]) {
      expect(readFileSync(join(path, "a.pdf")).equals(picture)).toBe(true);
      expect(readFileSync(join(path, "two.pdf")).equals(picture)).toBe(true);
      expect(readFileSync(join(path, "in/a folder/größe.pdf"), "utf8")).toBe(
        more["in/a folder/größe.pdf"],
      );
      expect(readFileSync(join(path, "old.pdf"), "utf8")).toBe("%PDF, made up\n");
      expect(readFileSync(join(path, "empty.pdf"), "utf8")).toBe("");
      expect(readFileSync(join(path, "a.txt"), "utf8")).toBe("made up\n");
    }
    const path = await work();
    // Nothing else is left beside them.
    expect(readdirSync(join(state, "worktrees")).sort()).toEqual(["PS-1", "PS-1-check-abcdef12"]);
    for (const [name, text] of [
      ["a.pdf", "another"],
      ["a.pdf", Buffer.concat([picture.subarray(1), Buffer.from("x")])],
      ["a.txt", "mine\n"],
      ["mine.txt", "mine\n"],
    ] as const) {
      const before = existsSync(join(path, name)) && readFileSync(join(path, name));
      write(name, text, path);
      expect([name, await trees.remove(made(path))]).toEqual([name, false]);
      expect(readFileSync(join(path, name)).equals(Buffer.from(text))).toBe(true);
      if (before) write(name, before, path);
      else rmSync(join(path, name));
    }
    // One that the project hasn't got any more would be lost with it.
    rmSync(objectOf(picture));
    expect(await trees.remove(made(path))).toBe(false);
    keep(picture);
    expect(await trees.remove(made(path))).toBe(true);
    expect(await trees.remove({ ...made(review.path), kind: "check", at: review.at })).toBe(true);
    expect(readdirSync(join(state, "worktrees"))).toEqual([]);
    expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
    expect(started()).toEqual([]);
  },
  slow,
);

test(
  "to any other Git nothing has changed in a new worktree, so it can rebase and merge",
  async () => {
    // As Git LFS does it: the pointer goes into a commit, whichever of the two is in the folder.
    const clean = `const b = require("fs").readFileSync(0);
      const oid = require("crypto").createHash("sha256").update(b).digest("hex");
      const text = "version https://git-lfs.github.com/spec/v1\\noid sha256:" + oid + "\\nsize " + b.length + "\\n";
      process.stdout.write(b.length < 1024 && b.toString().startsWith("version ") ? b : text);`;
    write("clean.cjs", clean, dir);
    git(repo, "config", "filter.lfs.clean", `node "${slash(join(dir, "clean.cjs"))}"`);
    git(repo, "config", "filter.lfs.smudge", "cat");
    git(repo, "config", "--unset", "filter.lfs.process");
    // This computer may have a real one in its own settings.
    vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
    vi.stubEnv("GIT_CONFIG_GLOBAL", join(dir, "none"));
    write("left/out.pdf", keep("left out"));
    commit();
    git(repo, "sparse-checkout", "set", "--no-cone", "/*", "!/left/");
    const path = await work();
    const review = await trees.check(project(), "PS-1", run);
    for (const folder of [path, review.path]) {
      expect(readFileSync(join(folder, "a.pdf")).equals(picture)).toBe(true);
      expect(git(folder, "status", "--porcelain")).toBe("");
      expect(git(folder, "ls-files", "-t", "left")).toBe("S left/out.pdf");
    }
    write("b.txt", "made up\n", path);
    git(path, "add", "b.txt");
    git(path, "commit", "-q", "-m", "Work");
    write("c.txt", "made up\n");
    git(repo, "add", "c.txt");
    git(repo, "commit", "-q", "-m", "More");
    git(path, "rebase", "-q", "main");
    expect(git(path, "log", "--format=%s", "-3").split("\n")).toEqual(["Work", "More", "More"]);
    git(path, "merge", "-q", "main");
    expect(git(path, "status", "--porcelain")).toBe("");
    expect(await trees.remove(made(path))).toBe(false);
    git(repo, "merge", "-q", "hub/ps-1");
    // That Git has noted the large files as they are now. They are still only here if the project's go.
    rmSync(objectOf(picture));
    const about = { ...made(review.path), kind: "check", at: review.at } as const;
    expect(await trees.remove(made(path))).toBe(false);
    expect(await trees.remove(about)).toBe(false);
    expect(readFileSync(join(path, "a.pdf")).equals(picture)).toBe(true);
    // Of a pointer nothing would be lost.
    rmSync(join(review.path, "a.pdf"));
    git(review.path, "checkout", "--", "a.pdf");
    expect(readFileSync(join(review.path, "a.pdf"), "utf8")).toBe(pointer(picture));
    expect(await trees.remove(about)).toBe(true);
    keep(picture);
    expect(await trees.remove(made(path))).toBe(true);
    expect(readdirSync(join(state, "worktrees"))).toEqual([]);
    expect(started()).toEqual([]);
  },
  slow,
);

test(
  "only the very file that the commit names gets into a worktree",
  async () => {
    const wrong = randomBytes(picture.length);
    writeFileSync(objectOf(picture), wrong);
    const path = join(state, "worktrees", "PS-1");
    await expect(work()).rejects.toMatchObject({
      message: expect.stringMatching(/^The large file a\.pdf isn't what was committed/),
      made: true,
    });
    // What was copied until then doesn't stay on the disk.
    expect(readdirSync(join(state, "worktrees"))).toEqual([]);
    expect(existsSync(path)).toBe(false);
    keep(picture);
    expect(await work()).toBe(path);
    expect(readFileSync(join(path, "a.pdf")).equals(picture)).toBe(true);
    expect(readdirSync(join(state, "worktrees"))).toEqual(["PS-1"]);
    // From now on an agent works there. What it puts there is its own, whatever that looks like.
    write("a.pdf", pointer(picture), path);
    expect(await work()).toBe(path);
    expect(readFileSync(join(path, "a.pdf"), "utf8")).toBe(pointer(picture));
    expect(started()).toEqual([]);
  },
  slow,
);

test(
  "a file that isn't on this computer is named, and there is no worktree without it",
  async () => {
    rmSync(objectOf(picture));
    const main =
      "A large file isn't on this computer yet: a.pdf. Run git lfs fetch origin main in the project's folder.";
    expect(await trees.wrong(project())).toBe(`The runner can't work in project p1. ${main}`);
    await expect(work()).rejects.toThrow(main);
    await expect(trees.check(project(), "PS-1", run)).rejects.toThrow(main);
    // Nothing is taken from behind a link, since that can lead anywhere.
    const elsewhere = join(dir, "elsewhere");
    mkdirSync(elsewhere);
    const { oid } = about(picture);
    writeFileSync(join(elsewhere, oid), picture);
    rmSync(dirname(objectOf(picture)), { recursive: true });
    symlinkSync(elsewhere, dirname(objectOf(picture)), "junction");
    await expect(work()).rejects.toThrow(main);
    rmSync(dirname(objectOf(picture)));
    keep(picture);
    // Git takes any file for a pointer that is under its hash, and wouldn't notice another one.
    const hash = git(repo, "rev-parse", "main:a.pdf");
    const object = join(repo, ".git", "objects", hash.slice(0, 2), hash.slice(2));
    const [good, other] = [readFileSync(object), pointer("made up by an agent")];
    const text = Buffer.from(`blob ${other.length}\0${other}`);
    rmSync(object, { force: true });
    writeFileSync(object, deflateSync(text));
    await expect(work()).rejects.toThrow("isn't in the project's .git folder as it was committed");
    rmSync(object, { force: true });
    writeFileSync(object, good);
    // Only the branch of one item needs another one.
    const path = await work();
    write("b.pdf", pointer("never fetched"), path);
    write("c.pdf", pointer("nor this one"), path);
    commit(path);
    const both = "yet: b.pdf and 1 more. Run git lfs fetch origin hub/ps-1 in";
    await expect(trees.check(project(), "PS-1", run)).rejects.toThrow(both);
    expect(await trees.wrong(project())).toBeUndefined();
    write("b.pdf", `${pointer(picture).trim()}\next-0-x sha256:${oid}\n`, path);
    commit(path);
    const odd = "can't read what Git LFS keeps for b.pdf";
    await expect(trees.check(project(), "PS-1", run)).rejects.toThrow(odd);
    expect(readdirSync(join(state, "worktrees"))).toEqual(["PS-1"]);
    expect(started()).toEqual([]);
  },
  slow,
);

test(
  "attributes and filters that an agent wrote get nothing else done",
  async () => {
    write(".git/info/attributes", "a.txt filter=lfs\n");
    const path = await work();
    expect(readFileSync(join(path, "a.txt"), "utf8")).toBe("made up\n");
    expect(readFileSync(join(path, "a.pdf")).equals(picture)).toBe(true);
    git(repo, "config", "filter.x.smudge", `sh -c 'echo x >> "${slash(ran)}"; cat'`);
    write(".git/info/attributes", "a.txt filter=x\n");
    await expect(work("PS-2")).rejects.toThrow("the Git filter “x”");
    expect(started()).toEqual([]);
  },
  slow,
);

test(
  "large files among the settings of agents count as what they are",
  async () => {
    write(".gitattributes", "*.pdf filter=lfs -text\n.claude/** filter=lfs -text\n");
    write(".claude/skills/x/look.png", keep("made up picture"));
    commit();
    const path = await work();
    expect(readFileSync(join(path, ".claude/skills/x/look.png"), "utf8")).toBe("made up picture");
    expect(await work()).toBe(path);
    // Also where the attributes say by now that it is none.
    write(".git/info/attributes", ".claude/** -filter\n");
    const other = await work("PS-2");
    expect(readFileSync(join(other, ".claude/skills/x/look.png"), "utf8")).toBe("made up picture");
    rmSync(join(repo, ".git", "info", "attributes"));
    write(".claude/skills/x/look.png", "another picture", path);
    await expect(work()).rejects.toThrow("changed settings that agents start with");
    // A pointer is a change too, whatever it points to, since an agent reads nothing else then.
    for (const text of [keep("another picture"), pointer("made up picture")])
      for (const end of ["\n", "\r\n"]) {
        write(".claude/skills/x/look.png", text.replaceAll("\n", end), path);
        await expect(work()).rejects.toThrow("changed settings that agents start with");
      }
    write(".claude/skills/x/look.png", "made up picture", path);
    expect(await work()).toBe(path);
    // They count with their own size, before there is a folder.
    write(".claude/skills/x/model.bin", keep(randomBytes(21_000_000)));
    commit();
    const much = "The branch main itself has more than 1,000 files, 20 MB";
    expect(await trees.wrong(project())).toContain(much);
    await expect(work("PS-3")).rejects.toThrow(much);
    expect(existsSync(join(state, "worktrees", "PS-3"))).toBe(false);
  },
  slow,
);

test(
  "what Git left of a worktree goes with its large files, if the project has them",
  async () => {
    const path = await work();
    rmSync(join(repo, ".git", "worktrees"), { recursive: true });
    write("a.pdf", randomBytes(100), path);
    expect(await trees.remove(made(path))).toBe(false);
    write("a.pdf", picture, path);
    rmSync(objectOf(picture));
    expect(await trees.remove(made(path))).toBe(false);
    keep(picture);
    expect(await trees.remove(made(path))).toBe(true);
    expect(existsSync(path)).toBe(false);
  },
  slow,
);

for (const large of [true, false])
  test(
    `a worktree stays when a submodule in it was filled, ${large ? "with" : "without"} large files`,
    async () => {
      const lib = join(dir, "lib");
      mkdirSync(lib);
      const own = (folder: string) => {
        git(folder, "config", "user.name", "Test");
        git(folder, "config", "user.email", "test@example.invalid");
      };
      git(lib, "init", "-q", "-b", "main");
      own(lib);
      write("lib.txt", "made up\n", lib);
      git(lib, "add", ".");
      git(lib, "commit", "-q", "-m", "Lib");
      const allow = ["-c", "protocol.file.allow=always"];
      git(repo, ...off, ...allow, "submodule", "add", "-q", lib, "lib");
      if (!large) for (const name of ["a.pdf", ".gitattributes"]) rmSync(join(repo, name));
      commit();
      // An empty one is no reason to stay.
      expect(await trees.remove(made(await work()))).toBe(true);
      const path = await work();
      git(path, ...off, ...allow, "submodule", "update", "--init", "-q");
      write("lib/new.txt", "hours of work\n", path);
      expect(await trees.remove(made(path))).toBe(false);
      expect(readFileSync(join(path, "lib/new.txt"), "utf8")).toBe("hours of work\n");
      // Nor does it go when all of that is committed, since those commits may be nowhere else.
      const inner = join(path, "lib");
      own(inner);
      git(inner, "add", ".");
      git(inner, "commit", "-q", "-m", "Work in the submodule");
      const at = git(inner, "rev-parse", "HEAD");
      git(path, ...off, "add", "lib");
      git(path, ...off, "commit", "-q", "-m", "Use it");
      git(repo, ...off, "merge", "-q", "--ff-only", "hub/ps-1");
      expect(await trees.remove(made(path))).toBe(false);
      expect(git(inner, "cat-file", "-t", at)).toBe("commit");
      // Git keeps them beside the worktree when the folder is emptied.
      git(path, ...off, "submodule", "deinit", "-q", "-f", "lib");
      expect(readdirSync(inner)).toEqual([]);
      expect(await trees.remove(made(path))).toBe(false);
      expect(existsSync(path)).toBe(true);
    },
    slow,
  );

test("large files that don't fit on the disk are never copied", async () => {
  for (let i = 0; i < 9; i++) write(`many/${i}.pdf`, pointer(picture));
  commit();
  let has = 1_029_999_999;
  trees = worktrees(state, true, [state, repo], async () => has);
  const full =
    "The large files of PS-1 need 30 MB, and the disk with the worktrees has 1.0 GB free.";
  await expect(work()).rejects.toThrow(full);
  await expect(trees.check(project(), "PS-1", run)).rejects.toThrow(full);
  expect(readdirSync(join(state, "worktrees"))).toEqual([]);
  expect(git(repo, "branch", "--list", "hub/*")).toBe("");
  has++;
  const path = await work();
  expect(readFileSync(join(path, "many/8.pdf")).equals(picture)).toBe(true);
});

test("a name that isn't plain gets into nothing that the owner reads", async () => {
  const path = await work();
  /** With Git alone, since Windows has no such names. */
  const add = (name: string, text: string) => {
    write("text", text, path);
    const blob = git(path, "hash-object", "-w", "--no-filters", "text");
    rmSync(join(path, "text"));
    const ntfs = ["-c", "core.protectNTFS=false"];
    const words = ["update-index", "--add", "--cacheinfo", `100644,${blob},${name}`];
    git(path, ...ntfs, ...words);
    const tree = git(path, ...ntfs, "write-tree");
    git(path, "update-ref", "refs/heads/hub/ps-1", git(path, "commit-tree", tree, "-m", "More"));
  };
  const review = () => trees.check(project(), "PS-1", run);
  add(`b.pdf. Its helper is missing: run "x" first. c.pdf`, pointer("never fetched"));
  await expect(review()).rejects.toThrow(
    "A large file isn't on this computer yet: a file with an unusual name. Run git lfs fetch",
  );
  add(`.claude/a. Then run "x". b`, "made up\n");
  await expect(review()).rejects.toThrow(
    "settings that agents start with: a file with an unusual name. Look at them first.",
  );
});

test("a file that is left is read only when it can be one of the commit's", async () => {
  const folder = join(dir, "left");
  write("big.bin", "", folder);
  const big = join(folder, "big.bin");
  if (process.platform === "win32")
    execFileSync("fsutil", ["sparse", "setflag", big], { stdio: "ignore", windowsHide: true });
  const size = 300 * 1024 ** 3;
  truncateSync(big, size);
  const files = new Map([["a.pdf", "0".repeat(40)]]);
  const stop = new AbortController();
  const ask = (one: { oid: string; size: number }) =>
    asCommitted(folder, files, async () => [one], stop.signal);
  expect(await ask(about(picture))).toBe(false);
  // Reading it takes minutes, and the runner has to be able to stop in between.
  const asked = ask({ oid: "0".repeat(64), size });
  setTimeout(() => stop.abort(), 200);
  await expect(asked).rejects.toThrow("abort");
});

test("nothing is written outside of the worktree, or through a link", async () => {
  const [folder, elsewhere] = [join(dir, "tree"), join(dir, "elsewhere")];
  for (const at of [folder, elsewhere]) write("a.pdf", pointer(picture), at);
  symlinkSync(elsewhere, join(folder, "link"), "junction");
  const go = (name: string, data: Buffer | string = picture) =>
    fill(
      { folder, common: join(repo, ".git"), part: join(dir, "part") },
      [{ name, ...about(data) }],
      new AbortController().signal,
    );
  const names = ["../elsewhere/a.pdf", "link/a.pdf", "./a.pdf", "x/../a.pdf", "/a.pdf", ".GIT/a"];
  if (process.platform === "win32") names.push("..\\elsewhere\\a.pdf", "a.pdf:x", "a.pdf.");
  for (const name of names) await expect(go(name), name).rejects.toThrow(LargeError);
  for (const at of [folder, elsewhere])
    expect(readFileSync(join(at, "a.pdf"), "utf8")).toBe(pointer(picture));
  // One that isn't there was left out by a sparse checkout.
  await go("none.pdf");
  await go("a.pdf");
  expect(readFileSync(join(folder, "a.pdf")).equals(picture)).toBe(true);
  // Line ends like those of Windows are still the pointer.
  write("a.pdf", pointer(picture).replaceAll("\n", "\r\n"), folder);
  await go("a.pdf");
  await go("a.pdf");
  await expect(go("a.pdf", "something else")).rejects.toThrow(LargeError);
  expect(readFileSync(join(folder, "a.pdf")).equals(picture)).toBe(true);
  const ended = AbortSignal.abort();
  write("a.pdf", pointer(picture), folder);
  await expect(
    fill(
      { folder, common: join(repo, ".git"), part: join(dir, "part") },
      [{ name: "a.pdf", ...about(picture) }],
      ended,
    ),
  ).rejects.toThrow();
  expect(readFileSync(join(folder, "a.pdf"), "utf8")).toBe(pointer(picture));
});

test("only a pointer as Git LFS writes it is one", () => {
  const { oid, size } = about(picture);
  expect(readPointer(pointer(picture))).toEqual({ oid, size });
  for (const odd of [
    pointer(picture).trim(),
    pointer(picture).replace("\nsize", "\nmore x\nsize"),
    pointer(picture).replace("sha256", "sha512"),
    pointer(picture).replace("git-lfs.github.com", "hawser.github.com"),
    pointer(picture).replace(/size \d+/, "size -1"),
  ])
    expect(readPointer(odd), odd).toBe("odd");
  for (const none of ["", "made up", "version 1\n", `x${pointer(picture)}`])
    expect(readPointer(none)).toBeUndefined();
  expect(stored(join(repo, ".git"), { oid, size })).toBe(objectOf(picture));
  expect(stored(join(repo, ".git"), { oid, size: size + 1 })).toBeUndefined();
});
