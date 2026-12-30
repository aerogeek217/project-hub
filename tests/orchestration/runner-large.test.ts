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
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fill, LargeError, readPointer, stored } from "../../apps/runner/large";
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
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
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
  "only the very file that the commit names gets into a worktree",
  async () => {
    const wrong = randomBytes(picture.length);
    writeFileSync(objectOf(picture), wrong);
    const path = join(state, "worktrees", "PS-1");
    await expect(work()).rejects.toMatchObject({
      message: expect.stringMatching(/^The large file a\.pdf isn't what was committed/),
      made: true,
    });
    expect(readFileSync(join(path, "a.pdf"), "utf8")).toBe(pointer(picture));
    // Nobody was in there, so it goes on with it as soon as the file is right.
    await expect(work()).rejects.toThrow("isn't what was committed");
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
    // A pointer to something else is a change too.
    write(".claude/skills/x/look.png", keep("another picture"), path);
    await expect(work()).rejects.toThrow("changed settings that agents start with");
    write(".claude/skills/x/look.png", "made up picture", path);
    expect(await work()).toBe(path);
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
