import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, test, vi } from "vitest";
import { gitStatus } from "../packages/platform/git";
import { gitId } from "../packages/platform/gitObjects";
import { inspectLocation } from "../packages/platform/locations";
import { clearRooms, gitIn, grow, type Made, reads, room } from "./fixtures/repo";

/* B164: what Hub reads of a linked Git folder, for the ways work goes into a main branch, and for folders made to mislead it. */

afterEach(clearRooms, 60_000);
const hour = 60 * 60 * 1000;
const slow = 60_000;
const windows = process.platform === "win32";
/** A link. Windows lets anyone make one to a folder, of its own kind, and few make one to a file. */
const link = (to: string, at: string) => symlinkSync(to, at, windows ? "junction" : undefined);

/** A repository with one commit, and one it was cloned from. */
function pair() {
  const base = room();
  const far = join(base, "far");
  const path = join(base, "near");
  mkdirSync(far);
  gitIn(far)("init -q --bare -b main");
  gitIn(base)("clone -q far near");
  const git = gitIn(path);
  git("checkout -q -B main");
  const commit = (name: string, text = name, message = `Write ${name}`) => {
    mkdirSync(dirname(join(path, name)), { recursive: true });
    writeFileSync(join(path, name), text);
    git("add -A");
    git("commit -q -F -", message);
    return git("rev-parse HEAD");
  };
  const first = commit("first");
  git("push -q -u origin main");
  return { base, far, path, git, commit, first };
}
/** The row for one commit. */
const one = async (path: string, name: string, o?: Parameters<typeof reads>[2]) => {
  const facts = await reads(path, [name], o);
  return { ...facts, ...facts.commits[0], commits: undefined };
};

vi.setConfig({ testTimeout: slow });

describe("how work goes into the main branch", () => {
  test("follows a commit from this computer to the remote", async () => {
    const { path, git, commit } = pair();
    git("checkout -q -b work");
    const at = commit("work");
    expect(await one(path, at)).toMatchObject({
      here: "no",
      there: "no",
      pushed: false,
      files: "clean",
    });
    git("push -q -u origin work");
    expect(await one(path, at)).toMatchObject({ here: "no", there: "no", pushed: true });
    git("checkout -q main");
    git("merge -q --no-ff -m Merge work");
    expect(await one(path, at)).toMatchObject({ here: "in", there: "no", pushed: true });
    expect((await one(path, at)).files).toBeUndefined();
    git("push -q");
    expect(await one(path, at)).toMatchObject({ here: "in", there: "in", pushed: true });
  });
  test("knows a squash by its files, and only while nothing else went in before it", async () => {
    const { path, git, commit } = pair();
    git("checkout -q -b work");
    commit("one");
    const at = commit("two");
    git("checkout -q main");
    git("merge -q --squash work");
    git("commit -q -m Squashed");
    expect(await one(path, at)).toMatchObject({ here: "same", there: "no" });
    // Later work in the branch changes nothing about that.
    commit("later");
    expect(await one(path, at)).toMatchObject({ here: "same" });
    git("reset -q --hard origin/main");
    commit("other");
    expect(await one(path, at)).toMatchObject({ here: "moved", there: "no" });
    git("merge -q --squash work");
    git("commit -q -m Squashed");
    expect(await one(path, at)).toMatchObject({ here: "moved" });
  });
  test("says that a rebase or a picked commit isn't the same one", async () => {
    const { path, git, commit } = pair();
    git("checkout -q -b work");
    const at = commit("work");
    git("checkout -q main");
    commit("other");
    git("cherry-pick work");
    expect(await one(path, at)).toMatchObject({ here: "moved", there: "no" });
    git("reset -q --hard HEAD~1");
    git("rebase -q main work");
    git("checkout -q main");
    git("merge -q --ff-only work");
    expect(await one(path, at)).toMatchObject({ here: "moved" });
  });
  test("takes a commit that only got new words for the same one", async () => {
    const { path, git, commit } = pair();
    git("checkout -q -b work");
    const at = commit("work");
    git("commit -q --amend -m Better");
    git("checkout -q main");
    git("merge -q --no-ff -m Merge work");
    expect(await one(path, at)).toMatchObject({ here: "same" });
  });
  test("isn't fooled by a branch that goes back to how it was", async () => {
    const { path, git, commit } = pair();
    commit("first", "changed");
    // This work puts the first text back, so its files are those of the first commit.
    git("checkout -q -b work");
    const at = commit("first", "first");
    git("checkout -q main");
    commit("other");
    expect(await one(path, at)).toMatchObject({ here: "moved" });
    // One that changes nothing is never found again by its files.
    git("checkout -q -b empty");
    git("commit -q --allow-empty -m Nothing");
    const nothing = git("rev-parse HEAD");
    git("checkout -q main");
    commit("more");
    git("rm -q more");
    git("commit -q -m Back");
    expect(await one(path, nothing)).toMatchObject({ here: "moved" });
  });
  test("doesn't take work for merged after the remote threw it away", async () => {
    const { base, far, path, git, commit, first } = pair();
    const at = commit("work");
    git("push -q");
    expect(await one(path, at)).toMatchObject({ here: "in", there: "in", pushed: true });
    gitIn(far)(`update-ref refs/heads/main ${first}`);
    git("fetch -q");
    expect(await one(path, at)).toMatchObject({ here: "in", there: "no", pushed: false });
    expect(base).toBeTruthy();
  });
  test("goes by the branch that the remote calls its main one", async () => {
    const { path, git, commit, first } = pair();
    git("checkout -q -b trunk");
    const at = commit("work");
    git("push -q -u origin trunk");
    expect(await one(path, at)).toMatchObject({ main: "main", there: "no" });
    git("symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/trunk");
    expect(await one(path, at)).toMatchObject({ main: "trunk", there: "in", here: "in" });
    // What it says is gone, so the usual names count again.
    git("update-ref -d refs/remotes/origin/trunk");
    expect(await one(path, at)).toMatchObject({ main: "main", there: "no" });
    git("branch -m main master");
    git("update-ref -d refs/remotes/origin/main");
    expect(await one(path, first)).toMatchObject({ main: "master", here: "in", there: "none" });
    git("branch -m master develop");
    expect(await one(path, first)).toMatchObject({ here: "nameless", there: "nameless" });
  });
  test("tells a folder without a remote from one that nothing was sent from", async () => {
    const path = room();
    const git = gitIn(path);
    git("init -q -b main");
    git("commit -q --allow-empty -m One");
    const at = git("rev-parse HEAD");
    const alone = await one(path, at);
    expect(alone).toMatchObject({ here: "in", there: "none", pushed: false });
    expect(alone).not.toHaveProperty("remote");
    git("remote add origin https://github.com/demo/sample.git");
    const asked = await one(path, at);
    expect(asked).toMatchObject({ remote: "github", there: "none", pushed: false });
    expect(asked).not.toHaveProperty("heard");
    git("remote add backup ../backup");
    expect(await one(path, at)).toMatchObject({ remote: "several" });
  });
});

describe("what a commit is called", () => {
  test("takes the start of an ID when one commit has it, and the commit behind a tag", async () => {
    const { path, git, first, commit } = pair();
    expect(await one(path, first.slice(0, 7))).toMatchObject({ id: first, here: "in" });
    git("tag -a -m Tag v1");
    expect(await one(path, git("rev-parse v1"))).toMatchObject({ id: first });
    git("gc -q");
    expect(await one(path, first.slice(0, 7))).toMatchObject({ id: first });
    expect(await one(path, "0123456")).toMatchObject({ why: "gone", here: "gone" });
    // Files and trees aren't commits.
    const blob = git("rev-parse HEAD:first");
    expect(await one(path, blob)).toMatchObject({ why: "gone" });
    expect(await one(path, blob.slice(0, 9))).toMatchObject({ why: "gone" });
    commit("more");
  });
  test("says when a short ID fits two commits", async () => {
    const path = room();
    const git = gitIn(path);
    git("init -q -b main");
    const tree = git("hash-object -t tree -w --stdin", "");
    const seen = new Map<string, string>();
    let twins: string[] = [];
    // Among some ten thousand commits two start with the same seven digits.
    for (let i = 0; !twins.length; i++) {
      const who = `T <t@example.invalid> ${i} +0000`;
      const text = `tree ${tree}\nauthor ${who}\ncommitter ${who}\n\nx\n`;
      const start = gitId("commit", Buffer.from(text)).slice(0, 7);
      const other = seen.get(start);
      if (other) twins = [other, text];
      seen.set(start, text);
    }
    const ids = twins.map((text) => git("hash-object -t commit -w --stdin", text));
    git(`update-ref refs/heads/main ${ids[0]}`);
    const short = ids[0]?.slice(0, 7) ?? "";
    expect(ids[1]?.startsWith(short)).toBe(true);
    expect(await one(path, short)).toMatchObject({ why: "several", here: "several" });
    git(`update-ref refs/heads/other ${ids[1]}`);
    git("repack -q -a -d");
    expect(await one(path, short)).toMatchObject({ why: "several" });
    expect(await one(path, ids[0] ?? "")).toMatchObject({ here: "in" });
  });
});

describe("where history is kept", () => {
  test("reads commits that are packed as differences from others", async () => {
    const { path, git, commit } = pair();
    const long = Array.from({ length: 60 }, (_, i) => `A line of many words, number ${i}.`).join(
      "\n",
    );
    const all: string[] = [];
    for (let i = 0; i < 40; i++) all.push(commit("file", `${i}`, `Say ${i}\n\n${long}`));
    git("branch other HEAD~20");
    git("repack -q -a -d -f --depth=50 --window=50");
    const chains = git(
      `verify-pack -v .git/objects/pack/${readdirSync(join(path, ".git/objects/pack")).find((name) => name.endsWith(".idx"))}`,
    );
    expect(
      chains.split("\n").filter((line) => / commit .* \d+ [a-f0-9]{40}$/.test(line)).length,
    ).toBeGreaterThan(20);
    const facts = await reads(path, all);
    expect(
      facts.commits.every(({ here, there, pushed }) => here === "in" && there === "no" && !pushed),
    ).toBe(true);
  });
  test("reads packs larger than one block, and several of them", async () => {
    const { path, git, commit } = pair();
    for (let i = 0; i < 3; i++) {
      writeFileSync(
        join(path, "noise"),
        Buffer.from(Array.from({ length: 90_000 }, (_, n) => (n * n * (i + 7) + (n >> 3)) & 255)),
      );
      commit(`file ${i}`);
      git("repack -q -d");
    }
    const all = git("rev-list HEAD").split("\n");
    expect((await reads(path, all)).commits.every(({ here }) => here === "in")).toBe(true);
  });
  test("can't tell about a commit that a shallow clone cut off", async () => {
    const { base, git, commit, first } = pair();
    git("checkout -q -b old");
    const old = commit("old");
    git("checkout -q main");
    git("merge -q --no-ff -m Merge old");
    commit("b");
    const last = commit("c");
    git("push -q");
    gitIn(base)(`clone -q --depth 1 ${pathToFileURL(join(base, "far")).href} cut`);
    const cut = join(base, "cut");
    expect(await one(cut, last)).toMatchObject({ here: "in", there: "in", pushed: true });
    expect(await one(cut, first)).toMatchObject({ why: "gone" });
    // A commit that is there while the way to it isn't.
    gitIn(cut)(`fetch -q --depth 1 origin ${old}`);
    expect(await one(cut, old)).toMatchObject({
      here: "shallow",
      there: "shallow",
      pushed: "shallow",
    });
  });
  test("leaves out kinds of repositories that it doesn't know", async () => {
    const { path, git, first } = pair();
    git("config extensions.refStorage reftable");
    git("config core.repositoryformatversion 1");
    expect(await reads(path, [first])).toMatchObject({ why: "format", commits: [] });
    const other = room();
    gitIn(other)("init -q --object-format=sha256 -b main");
    expect(await reads(other, [first])).toMatchObject({ why: "format" });
  });
  test("doesn't follow another folder's objects", async () => {
    const { base, path, git, commit } = pair();
    const at = commit("work");
    gitIn(base)("clone -q --shared near borrowed");
    expect(await one(join(base, "borrowed"), at)).toMatchObject({ why: "gone" });
    expect(git("rev-parse HEAD")).toBe(at);
    expect(path).toBeTruthy();
  });
});

describe("how old it is", () => {
  const set = (file: string, at: number) => utimesSync(file, at / 1000, at / 1000);
  test("goes by the last fetch that brought the main branch, or by when that last moved", async () => {
    const { path, git, commit, far, base } = pair();
    const now = Date.now();
    const log = join(path, ".git/logs/refs/remotes/origin/main");
    const last = (await one(path, "0123456", { now })).heard ?? 0;
    expect(now - last).toBeLessThan(hour);
    // Everything this computer knows from then on is two days old.
    const old = Math.floor(now / 1000) - 48 * 3600;
    const back = (file: string) =>
      writeFileSync(file, readFileSync(file, "utf8").replace(/> \d+ /g, `> ${old} `));
    back(log);
    expect((await one(path, "0123456", { now })).heard).toBe(old * 1000);
    git("fetch -q");
    const fetched = join(path, ".git/FETCH_HEAD");
    set(fetched, now - 3 * hour);
    expect(
      Math.abs(now - 3 * hour - ((await one(path, "0123456", { now })).heard ?? 0)),
    ).toBeLessThan(5);
    // One that failed leaves an empty file, and one for another branch says nothing about this one.
    renameSync(far, `${far}-away`);
    expect(() => git("fetch -q")).toThrow();
    expect((await one(path, "0123456", { now })).heard).toBe(old * 1000);
    renameSync(`${far}-away`, far);
    git("push -q origin main:refs/heads/side");
    git("fetch -q origin side");
    expect((await one(path, "0123456", { now })).heard).toBe(old * 1000);
    // A time to come is a wrong clock.
    writeFileSync(log, readFileSync(log, "utf8").replaceAll(`> ${old} `, `> ${old + 90 * 3600} `));
    expect((await one(path, "0123456", { now })).heard).toBeUndefined();
    commit("x");
    gitIn(base)("clone -q far fresh");
    expect((await one(join(base, "fresh"), "0123456")).heard).toBeGreaterThan(now - hour);
  });
});

describe("where a commit is checked out", () => {
  test("looks into working folders inside a linked one, and says so about others", async () => {
    const { base, path, git, commit } = pair();
    git("worktree add -q -b inside .work/inside");
    git("worktree add -q -b outside ../outside");
    writeFileSync(join(path, ".work/inside/work"), "work");
    const inside = gitIn(join(path, ".work/inside"));
    inside("add -A");
    inside("commit -q -m Work");
    const at = inside("rev-parse HEAD");
    expect(await one(path, at)).toMatchObject({ files: "clean", here: "no", pushed: false });
    writeFileSync(join(path, ".work/inside/extra"), "x");
    expect(await one(path, at)).toMatchObject({ files: "new" });
    // The folder around it isn't new because of it.
    const far = gitIn(join(base, "outside"));
    writeFileSync(join(base, "outside/other"), "x");
    far("add -A");
    far("commit -q -m Other");
    writeFileSync(join(base, "outside/other"), "y");
    const other = far("rev-parse HEAD");
    expect(await one(path, other)).toMatchObject({ files: "unlinked" });
    const linked = [
      await inspectLocation(path, "git"),
      await inspectLocation(join(base, "outside"), "folder"),
    ];
    expect(await one(path, other, { linked })).toMatchObject({ files: "changed" });
    // The folder was swapped for another since the owner linked it.
    renameSync(join(base, "outside"), join(base, "moved"));
    cpSync(join(base, "moved"), join(base, "outside"), { recursive: true });
    expect(await one(path, other, { linked })).toMatchObject({ files: "unlinked" });
    rmSync(join(path, ".work/inside"), { recursive: true });
    expect((await one(path, at)).files).toBeUndefined();
    commit("more");
  });
  test("doesn't go where a made-up working folder points", async () => {
    const { base, path, git, first } = pair();
    git("worktree add -q --detach .work/one");
    const secret = join(base, "secret");
    mkdirSync(secret);
    writeFileSync(join(secret, "file"), "private");
    const pointer = join(path, ".git/worktrees/one/gitdir");
    const files = async () => (await one(path, first, {})).files;
    git("checkout -q -b elsewhere");
    git("commit -q --allow-empty -m Elsewhere");
    expect(await files()).toBe("clean");
    for (const to of [
      join(secret, ".git"),
      "../../../../secret/.git",
      "/etc/.git",
      "\0",
      "x".repeat(40_000),
    ]) {
      writeFileSync(pointer, to);
      expect(await files(), to.slice(0, 40)).not.toMatch(/^(?:clean|new|changed|both)$/);
    }
    // A link in the linked folder doesn't lead out of it either.
    link(secret, join(path, "way-out"));
    writeFileSync(pointer, join(path, "way-out/.git"));
    expect(await files()).toBe("unlinked");
    // A folder that doesn't point back belongs to another repository.
    mkdirSync(join(path, "plain"));
    writeFileSync(pointer, join(path, "plain/.git"));
    expect(await files()).toBe("unlinked");
  });
  test("keeps out of a repository in a folder of its own, and passes over what systems leave behind", async () => {
    const { path, first } = pair();
    mkdirSync(join(path, "nested"));
    gitIn(join(path, "nested"))("init -q");
    writeFileSync(join(path, "nested/file"), "x");
    writeFileSync(join(path, ".DS_Store"), "x");
    expect(await one(path, first)).toMatchObject({ files: "clean" });
  });
  test("reads files again only when they look different, and knows other line ends", async () => {
    const { path, git, commit } = pair();
    const at = commit("text", "one\ntwo\n");
    const file = join(path, "text");
    utimesSync(file, 1, 1);
    expect(await one(path, at)).toMatchObject({ files: "clean" });
    writeFileSync(file, "one\r\ntwo\r\n");
    // Only a setting of Git's says whether these count, and it isn't in this folder.
    expect(await one(path, at)).toMatchObject({
      files: process.platform === "win32" ? "clean" : "format",
    });
    git("config core.autocrlf true");
    expect(await one(path, at)).toMatchObject({ files: "clean" });
    writeFileSync(file, "one\r\ntvo\r\n");
    expect(await one(path, at)).toMatchObject({ files: "changed" });
  });
  test("says Hub can't tell about files that a program changes on their way into Git", async () => {
    const { path, git, commit } = pair();
    writeFileSync(join(path, ".gitattributes"), "*.big filter=made-up\n");
    // The settings name programs. Hub must never start one, so each leaves a mark if it runs.
    const mark = join(path, "..", "ran").replaceAll("\\", "/");
    const settings = join(path, ".git/config");
    appendFileSync(settings, `[filter "made-up"]\n\tclean = touch ${mark} && tr a-z A-Z\n`);
    const at = commit("a.big", "abc");
    // Git last saw the file as it was long before, so nothing happened to it since.
    utimesSync(join(path, "a.big"), 1000, 1000);
    git("add a.big");
    expect(existsSync(mark)).toBe(true);
    rmSync(mark);
    appendFileSync(settings, `[core]\n\tfsmonitor = touch ${mark}\n\thooksPath = ${path}\n`);
    expect(await one(path, at)).toMatchObject({ files: "clean" });
    utimesSync(join(path, "a.big"), 1, 1);
    expect(await one(path, at)).toMatchObject({ files: "format" });
    writeFileSync(join(path, "a.big"), "abcd");
    expect(await one(path, at)).toMatchObject({ files: "changed" });
    expect(existsSync(mark)).toBe(false);
  });
});

describe("a folder made to mislead or stop Hub", () => {
  const loose = (path: string, id: string) =>
    join(path, ".git/objects", id.slice(0, 2), id.slice(2));
  const put = (file: string, data: string | Buffer) => {
    mkdirSync(dirname(file), { recursive: true });
    if (existsSync(file)) chmodSync(file, 0o644);
    writeFileSync(file, data);
  };
  test("checks every commit against its ID", async () => {
    const { path, git, commit, first } = pair();
    git("checkout -q -b work");
    const at = commit("work");
    git("checkout -q main");
    // The main branch's own commit is swapped for one that says the work came before it.
    const tree = git("rev-parse HEAD^{tree}");
    const text = `tree ${tree}\nparent ${at}\nauthor T <t@example.invalid> 1 +0000\ncommitter T <t@example.invalid> 1 +0000\n\nx\n`;
    put(loose(path, first), deflateSync(Buffer.from(`commit ${text.length}\0${text}`)));
    const said = await one(path, at);
    expect(said.here).toBe("broken");
    expect(said.pushed).toBe("broken");
  });
  test("ends on commits that go round, on huge ones and on broken ones", async () => {
    const { path, commit, git } = pair();
    git("checkout -q -b work");
    const at = commit("work");
    const other = "1".repeat(40);
    const file = (text: string | Buffer) => deflateSync(text);
    for (const data of [
      file(`commit 999\0tree ${other}\nparent ${other}\n`),
      file(
        Buffer.concat([
          Buffer.from(`commit ${64 * 1024 * 1024}\0`),
          Buffer.alloc(64 * 1024 * 1024),
        ]),
      ),
      file(Buffer.concat([Buffer.from("commit 20\0"), Buffer.alloc(8 * 1024 * 1024)])),
      file("nothing 3\0abc"),
      Buffer.from("not packed at all"),
      Buffer.alloc(0),
    ]) {
      put(loose(path, other), data);
      put(join(path, ".git/refs/heads/main"), `${other}\n`);
      const started = Date.now();
      expect((await one(path, at)).here).toMatch(/^(?:broken|big)$/);
      expect(Date.now() - started).toBeLessThan(2000);
    }
  });
  test("ends on branches that point at each other, and on names that lead out", async () => {
    const { path, first } = pair();
    const git = join(path, ".git");
    put(join(git, "refs/heads/main"), "ref: refs/heads/other\n");
    put(join(git, "refs/heads/other"), "ref: refs/heads/main\n");
    expect((await reads(path, [first])).why).toBe("broken");
    put(join(git, "refs/heads/main"), "ref: refs/../../secret\n");
    expect((await reads(path, [first])).why).toBe("broken");
    put(join(git, "refs/heads/main"), `${first}\n`);
    put(join(git, "refs/remotes/origin/HEAD"), "ref: refs/remotes/origin/../../../../secret\n");
    expect((await reads(path, [first])).why).toBe("broken");
  });
  test("follows no link in the Git folder", async () => {
    const { base, path, git, first, commit } = pair();
    git("checkout -q -b work");
    const at = commit("work");
    const other = join(base, "other");
    cpSync(join(path, ".git"), other, { recursive: true });
    for (const name of [
      "refs/heads",
      "refs/remotes",
      "objects/pack",
      `objects/${at.slice(0, 2)}`,
      "packed-refs",
      "index",
      "config",
      "shallow",
    ]) {
      const file = join(path, ".git", name);
      const had = existsSync(file);
      if (windows && !(had && statSync(file).isDirectory())) continue;
      if (had) renameSync(file, `${file}-was`);
      link(join(other, name), file);
      const facts = await reads(path, [at]);
      const [said] = facts.commits;
      if (name === "index") expect(said?.files).toBe("broken");
      else expect(facts.why ?? said?.why ?? said?.here, name).toBe("broken");
      rmSync(file);
      if (had) renameSync(`${file}-was`, file);
    }
    expect(await one(path, at)).toMatchObject({ here: "no", files: "clean" });
    expect(await one(path, first)).toMatchObject({ here: "in" });
  });
  test("doesn't claim that no remote has a commit while a branch can't be read", async () => {
    const { path, git, commit } = pair();
    git("checkout -q -b work");
    const at = commit("work");
    const branch = join(path, ".git/refs/remotes/origin/strange");
    for (const text of ["", "garbage", "2".repeat(40)]) {
      put(branch, text);
      expect(await one(path, at), text).toMatchObject({
        here: "no",
        there: "no",
        pushed: "broken",
      });
    }
    rmSync(branch);
    expect(await one(path, at)).toMatchObject({ pushed: false });
    appendFileSync(join(path, ".git/packed-refs"), "garbage\n");
    expect(await one(path, at)).toMatchObject({ pushed: "broken" });
  });
  test("ends on broken packs and indexes", async () => {
    const { path, git, commit, first } = pair();
    git("checkout -q -b work");
    const at = commit("work");
    git("gc -q");
    const folder = join(path, ".git/objects/pack");
    const names = readdirSync(folder);
    const pack = join(folder, names.find((name) => name.endsWith(".pack")) ?? "");
    const idx = join(folder, names.find((name) => name.endsWith(".idx")) ?? "");
    const whole = {
      pack: readFileSync(pack),
      idx: readFileSync(idx),
      index: readFileSync(join(path, ".git/index")),
    };
    const spoil = (data: Buffer, i: number) => {
      const copy = Buffer.from(data);
      copy[i % copy.length] = (copy[i % copy.length] ?? 0) ^ 0xff;
      return copy;
    };
    // Whatever byte is wrong, Hub says nothing that isn't so.
    for (let i = 0; i < whole.pack.length; i += 7) {
      put(pack, spoil(whole.pack, i));
      const [work, main] = (await reads(path, [at, first])).commits;
      expect(["no", "broken", "big", "gone"], `byte ${i}`).toContain(work?.here);
      expect(["in", "broken", "big", "gone"], `byte ${i}`).toContain(main?.here);
    }
    put(pack, whole.pack);
    for (let i = 0; i < whole.idx.length; i += 11) {
      put(idx, spoil(whole.idx, i));
      const [work, main] = (await reads(path, [at, first])).commits;
      expect(["no", "broken", "big", "gone"], `byte ${i}`).toContain(work?.here);
      expect(["in", "broken", "big", "gone"], `byte ${i}`).toContain(main?.here);
    }
    put(idx, whole.idx);
    truncateSync(pack, 40);
    expect((await one(path, at)).here).toBe("broken");
    put(pack, whole.pack);
    for (let i = 0; i < whole.index.length; i++) {
      put(join(path, ".git/index"), spoil(whole.index, i));
      expect((await one(path, at)).files, `byte ${i}`).toMatch(/^(?:broken|format)$/);
    }
  });
  test("stops when its time is up, and says so", async () => {
    const path = room();
    const git = gitIn(path);
    git("init -q -b main");
    const line = Array.from({ length: 5000 }, (_, i): Made => {
      return { parents: i ? [i - 1] : [], time: 1_700_000_000 + i, files: { a: "1" } };
    });
    const [first = ""] = grow(git, path, line, { "refs/heads/main": line.length - 1 });
    expect(await one(path, first)).toMatchObject({ here: "in" });
    const facts = await reads(path, [first], { milliseconds: 5 });
    expect(facts.why ?? facts.commits[0]?.here).toBe("big");
  });
  test("isn't held up by a pipe where a file belongs", async () => {
    if (process.platform === "win32") return;
    const { path, first } = pair();
    const { execFileSync } = await import("node:child_process");
    for (const name of [".git/packed-refs", ".gitignore", ".gitattributes"]) {
      const file = join(path, name);
      rmSync(file, { force: true });
      execFileSync("mkfifo", [file]);
      const facts = await reads(path, [first]);
      if (name === ".git/packed-refs") expect(facts.why).toBe("broken");
      else expect(facts.commits[0]?.files).toBe("new");
      rmSync(file);
    }
  });
});

test("writes nothing", async () => {
  const { path, git, commit } = pair();
  const at = commit("work");
  writeFileSync(join(path, "extra"), "x");
  git("worktree add -q --detach .work/one");
  const every = (folder: string): string[] =>
    readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
      const file = join(folder, entry.name);
      const { mtimeMs, size, ino } = statSync(file);
      return [`${file} ${mtimeMs} ${size} ${ino}`, ...(entry.isDirectory() ? every(file) : [])];
    });
  const before = every(path);
  await reads(path, [at, at.slice(0, 8), "0123456"]);
  await gitStatus(await inspectLocation(path, "git"));
  expect(every(path)).toEqual(before);
});
