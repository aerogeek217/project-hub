import { createHash } from "node:crypto";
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
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, test, vi } from "vitest";
import { heardAbout, readCommits, address as remoteAddress } from "../packages/platform/commits";
import { gitStatus } from "../packages/platform/git";
import { readIndex } from "../packages/platform/gitCheckout";
import { Budget, Folder, Settings } from "../packages/platform/gitFiles";
import { History, whereabouts } from "../packages/platform/gitHistory";
import { gitId, Objects } from "../packages/platform/gitObjects";
import { inspectLocation } from "../packages/platform/locations";
import { clearRooms, type Git, gitIn, grow, type Made, reads, room } from "./fixtures/repo";

/* B164: what Hub reads of a linked Git folder, for the ways work goes into a main branch, and for folders made to mislead it. */

afterEach(clearRooms, 60_000);
const hour = 60 * 60 * 1000;
const slow = 60_000;
const windows = process.platform === "win32";
/** A link. Windows lets anyone make one to a folder, of its own kind, and few make one to a file. */
const link = (to: string, at: string) => symlinkSync(to, at, windows ? "junction" : undefined);

const address = "https://example.invalid/demo/sample.git";
/** Gives a remote an address on another computer, and has Git go to a folder here for it. */
function moveAway(git: Git, far: string, name = "origin", url = address) {
  git(`remote set-url ${name} ${url}`);
  git(`config url.${far}.insteadOf ${url}`);
}
/** A repository with one commit, and one it was cloned from. */
function pair() {
  const base = room();
  const far = join(base, "far");
  const path = join(base, "near");
  mkdirSync(far);
  gitIn(far)("init -q --bare -b main");
  gitIn(base)("clone -q far near");
  const git = gitIn(path);
  moveAway(git, far);
  git("checkout -q -B main");
  /** Lines that no other file has. */
  const lines = (name: string) => [1, 2, 3, 4].map((n) => `${name}, line ${n}\n`).join("");
  const commit = (name: string, text = lines(name), message = `Write ${name}`) => {
    mkdirSync(dirname(join(path, name)), { recursive: true });
    writeFileSync(join(path, name), text);
    git("add -A");
    git("commit -q -F -", message);
    return git("rev-parse HEAD");
  };
  const first = commit("first");
  git("push -q -u origin main");
  return { base, far, path, git, commit, lines, first };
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
  test("knows a squash by the files that the work changed, whatever else went in", async () => {
    const { path, git, commit } = pair();
    commit("shared");
    git("checkout -q -b work");
    commit("one");
    const at = commit("shared", "by the work");
    git("checkout -q main");
    commit("other");
    expect(await one(path, at)).toMatchObject({ here: "no", there: "no" });
    git("merge -q --squash work");
    git("commit -q -m Squashed");
    expect(await one(path, at)).toMatchObject({ here: "same", there: "no" });
    // Later work on the same files changes nothing about that.
    commit("shared", "later");
    expect(await one(path, at)).toMatchObject({ here: "same" });
    // Somebody else changed one of them before, so what went in isn't what was delivered.
    git("reset -q --hard HEAD~2");
    commit("shared", "by another");
    expect(await one(path, at)).toMatchObject({ here: "part" });
    commit("one", "one, and more");
    expect(await one(path, at)).toMatchObject({ here: "unseen" });
    git("checkout -q work one");
    git("commit -q -m One");
    expect(await one(path, at)).toMatchObject({ here: "changed" });
  });
  test("goes by every file that the work touched, also one that it put back", async () => {
    const { path, git, commit, lines } = pair();
    commit("two");
    git("checkout -q -b under");
    commit("first", "by the work under it\n");
    const under = commit("two", "by the work under it\n");
    git("checkout -q -b work");
    commit("two");
    const at = commit("third");
    git("checkout -q main");
    // What it stands on goes in, one file after the other. It passes by what this work left.
    commit("first", "by the work under it\n");
    commit("third", lines("third"));
    expect(await one(path, at)).toMatchObject({ here: "same" });
    // Once that file was anything else, nothing shows whether this work put it back.
    commit("two", "by the work under it\n");
    expect(await one(path, at)).toMatchObject({ here: "changed" });
    commit("two");
    expect(await one(path, at)).toMatchObject({ here: "changed" });
    git("reset -q --hard HEAD~2");
    commit("two", "under it, for a day\n");
    expect(await one(path, at)).toMatchObject({ here: "changed" });
    git("merge -q -m Merged work -X theirs");
    expect(await one(path, at)).toMatchObject({ here: "in" });
    git("reset -q --hard HEAD~1");
    commit("two");
    // Alone in the main branch, it isn't missing only because the work under it is.
    git("reset -q --hard HEAD~4");
    commit("third", lines("third"));
    const [low, high] = (await reads(path, [under, at])).commits;
    expect(low).toMatchObject({ here: "no" });
    expect(high).toMatchObject({ here: "changed" });
  });
  test("goes by the main branch's own line, not by what a merge left out", async () => {
    const { path, git, commit, lines } = pair();
    git("checkout -q -b work");
    const at = commit("first", "by the work\n");
    git("checkout -q -b side main");
    git("cherry-pick --allow-empty -x work");
    commit("other");
    git("checkout -q main");
    git("commit -q --allow-empty -m Else");
    // The branch beside it had the work, and the merge took nothing of it.
    git("merge -q -s ours -m Dropped side");
    expect(await one(path, at)).toMatchObject({ here: "no" });
    git("reset -q --hard HEAD~1");
    git("merge -q -m Merged side");
    expect(await one(path, at)).toMatchObject({ here: "same" });
    // It is in, and then a merge brings a file from before it.
    git("checkout -q -B side HEAD~1");
    commit("first", `${lines("first")}and later\n`);
    git("checkout -q main");
    git("merge -q -X theirs -m Later side");
    expect(await one(path, at)).toMatchObject({ here: "changed" });
  });
  test("can't tell after a merge that may be where the main branch went on to", async () => {
    const { path, git, commit, lines } = pair();
    git("checkout -q -b work");
    commit("first", `${lines("first")}by the work\n`);
    const at = commit("two", "by the work\n");
    // It is made again as one commit, so the one that was handed in isn't in the branch.
    git("reset -q --soft main");
    git("commit -q -m Again");
    git("checkout -q main");
    commit("first", `${lines("first")}by main\n`);
    // The branch takes the main one in and loses a file, and the main branch goes on to that.
    git("checkout -q work");
    git("merge -q -X theirs -m Taken main");
    git("checkout -q main");
    git("merge -q --ff-only work");
    expect(await one(path, at)).toMatchObject({ here: "changed" });
    // When all of it is there after the merge, it surely went in.
    commit("first", `${lines("first")}by the work\n`);
    expect(await one(path, at)).toMatchObject({ here: "same" });
    // A branch from before doesn't matter while its files are as the work left them.
    git("checkout -q -b side HEAD~2");
    commit("three");
    git("checkout -q main");
    git("merge -q -m Side side");
    commit("first", "later\n");
    expect(await one(path, at)).toMatchObject({ here: "same" });
  });
  test("says when nothing of it was ever there", async () => {
    const { path, git, commit } = pair();
    commit("changes", "none\n");
    for (const name of ["one", "two", "three"]) commit(name);
    const work = (name: string) => {
      git(`checkout -q -b work/${name} main`);
      commit("changes", `${name}\n`, "By the work");
      const at = commit(name, `by ${name}\n`, "By the work");
      git("checkout -q main");
      return at;
    };
    const all = ["one", "two", "three"].map(work);
    // The first one went in as it was, the second one with changes, and the third one not at all.
    commit("one", "by one\n");
    commit("changes", "one and more\n");
    commit("changes", "two\n");
    commit("changes", "two and more\n");
    commit("two", "by two, with changes\n");
    commit("three", "by somebody else\n");
    const { commits } = await reads(path, all);
    expect(commits.map(({ here }) => here)).toEqual(["changed", "changed", "unseen"]);
  });
  test("knows a rebase and a picked commit too", async () => {
    const { path, git, commit } = pair();
    git("checkout -q -b work");
    const at = commit("work");
    git("checkout -q main");
    commit("other");
    git("cherry-pick work");
    expect(await one(path, at)).toMatchObject({ here: "same", there: "no" });
    git("reset -q --hard HEAD~1");
    git("rebase -q main work");
    git("checkout -q main");
    git("merge -q --ff-only work");
    expect(await one(path, at)).toMatchObject({ here: "same" });
  });
  test("says when the work was taken out again, and not when that isn't clear", async () => {
    const { path, git, commit } = pair();
    git("checkout -q -b work");
    commit("one");
    const at = commit("first", "by the work");
    git("checkout -q main");
    commit("other");
    git("merge -q --squash work");
    git("commit -q -m Squashed");
    git("revert --no-edit HEAD");
    expect(await one(path, at)).toMatchObject({ here: "undone" });
    commit("more");
    expect(await one(path, at)).toMatchObject({ here: "undone" });
    // Only when each of them is as it was before.
    commit("one", "in another way");
    const back = await one(path, at);
    expect(back).toMatchObject({ here: "back" });
    expect(back.cameHere).toBeGreaterThan(0);
    commit("first", "in another way");
    expect(await one(path, at)).toMatchObject({ here: "same" });
    git("reset -q --hard HEAD~2");
    git("revert --no-edit HEAD~1");
    const again = await one(path, at);
    expect(again).toMatchObject({ here: "same" });
    expect(again.cameHere).toBe(Number(git("show -s --format=%ct")) * 1000);
    // A clock that was wrong gives no day.
    for (const wrong of ["2001-01-01T00:00:00Z", "2099-01-01T00:00:00Z"]) {
      git("commit -q --amend --no-edit", undefined, { GIT_COMMITTER_DATE: wrong });
      const later = await one(path, at);
      expect(later.here).toBe("same");
      expect(later).not.toHaveProperty("cameHere");
    }
    commit("one", "and more");
    expect(await one(path, at)).toMatchObject({ here: "same" });
    git("checkout -q HEAD~5 first");
    git("commit -q -m Back");
    expect(await one(path, at)).toMatchObject({ here: "back" });
    // A new file that is gone says nothing while the rest is there.
    git("reset -q --hard HEAD~2");
    git("rm -q one");
    git("commit -q -m Tidied");
    expect(await one(path, at)).toMatchObject({ here: "same" });
  });
  test("doesn't take notes that were gathered in one file for work that was taken out", async () => {
    const { path, git, commit, lines } = pair();
    commit("changes");
    git("checkout -q -b work");
    commit("notes/one", "Find things by name.\n");
    const at = commit("notes/two");
    git("checkout -q main");
    git("merge -q --squash work");
    git("commit -q -m Squashed");
    git("rm -q -r notes");
    writeFileSync(join(path, "changes"), `${lines("changes")}- 1a2b3c4: Find things by name.\n`);
    git("commit -q -a -m Release");
    expect(await one(path, at)).toMatchObject({ here: "back" });
    // Taken out alone, they are gone.
    git("reset -q --hard HEAD~1");
    git("revert --no-edit HEAD");
    expect(await one(path, at)).toMatchObject({ here: "undone" });
  });
  test("goes by the last place where the work took the main branch in", async () => {
    const { path, git, commit } = pair();
    git("checkout -q -b work");
    commit("one");
    git("checkout -q main");
    commit("first", "changed");
    git("merge -q --squash work");
    git("commit -q -m Squashed");
    git("checkout -q work");
    git("merge -q -m Merge main");
    const at = commit("two");
    git("checkout -q main");
    commit("other");
    expect(await one(path, at)).toMatchObject({ here: "no" });
    git("cherry-pick work");
    expect(await one(path, at)).toMatchObject({ here: "same" });
    // Two that went into each other leave no single place.
    git("checkout -q -b left main");
    commit("left");
    git("checkout -q -b right main");
    commit("right");
    git("branch old left");
    git("checkout -q left");
    git("merge -q -m One right");
    git("checkout -q right");
    git("merge -q -m Two old");
    const tangled = commit("last");
    git("checkout -q main");
    git("merge -q --ff-only left");
    commit("end");
    expect(await one(path, tangled)).toMatchObject({ here: "crossed" });
  });
  test("isn't fooled by a file or a folder that got another name", async () => {
    const { path, git, commit, lines } = pair();
    commit("docs/old");
    commit("docs/more");
    // Work that takes a file away, while the main branch only moves it.
    git("checkout -q -b tidy");
    git("rm -q docs/old");
    git("commit -q -m Tidy");
    const tidy = git("rev-parse HEAD");
    git("checkout -q main");
    git("mv docs/old kept");
    git("commit -q -m Move");
    expect(await one(path, tidy)).toMatchObject({ here: "changed" });
    // Also when it copies it first, with a change, and takes the old one away later.
    git("reset -q --hard HEAD~1");
    commit("kept", `${lines("docs/old")}and more\n`);
    commit("between");
    git("rm -q docs/old");
    git("commit -q -m Moved");
    expect(await one(path, tidy)).toMatchObject({ here: "changed" });
    git("reset -q --hard HEAD~3");
    commit("other");
    expect(await one(path, tidy)).toMatchObject({ here: "no" });
    git("rm -q docs/old");
    git("commit -q -m Remove");
    expect(await one(path, tidy)).toMatchObject({ here: "same" });
    // A new file in a folder that has another name by the time it goes in.
    git("checkout -q -b write");
    const write = commit("docs/new");
    git("checkout -q main");
    git("mv docs guide");
    git("commit -q -m Rename");
    expect(await one(path, write)).toMatchObject({ here: "no" });
    commit("guide/new", lines("docs/new"));
    expect(await one(path, write)).toMatchObject({ here: "unseen" });
    git("reset -q --hard HEAD~2");
    commit("elsewhere", `${lines("docs/new")}and more\n`);
    expect(await one(path, write)).toMatchObject({ here: "unseen" });
    // In any other new file there is nothing of it, unless it has too few lines to tell.
    git("reset -q --hard HEAD~1");
    commit("elsewhere");
    expect(await one(path, write)).toMatchObject({ here: "no" });
    git("checkout -q -B write HEAD~1");
    const short = commit("docs/new", "one line\n");
    git("checkout -q main");
    expect(await one(path, short)).toMatchObject({ here: "unseen" });
    // One that went in and then got another name isn't taken out again.
    git("reset -q --hard HEAD~1");
    git("checkout -q -B write");
    const late = commit("docs/late");
    git("checkout -q main");
    commit("between");
    git("cherry-pick write");
    expect(await one(path, late)).toMatchObject({ here: "same" });
    git("mv docs/late docs/later");
    commit("docs/later", `${lines("docs/late")}and more\n`);
    expect(await one(path, late)).toMatchObject({ here: "back" });
    git("rm -q docs/later");
    git("commit -q -m Gone");
    expect(await one(path, late)).toMatchObject({ here: "back" });
    git("reset -q --hard HEAD~2");
    git("rm -q docs/late");
    git("commit -q -m Gone");
    expect(await one(path, late)).toMatchObject({ here: "undone" });
  });
  test("counts a file that can be run now, and work that changes nothing", async () => {
    const { path, git, commit } = pair();
    git("checkout -q -b work");
    git("update-index --chmod=+x first");
    git("commit -q -m Run");
    const run = git("rev-parse HEAD");
    git("reset -q --hard main");
    git("commit -q --allow-empty -m Nothing");
    const nothing = git("rev-parse HEAD");
    git("checkout -q main");
    expect(await one(path, nothing)).toMatchObject({ here: "empty" });
    commit("other");
    expect(await one(path, run)).toMatchObject({ here: "no" });
    expect(await one(path, nothing)).toMatchObject({ here: "empty" });
    git(`cherry-pick ${run}`);
    expect(await one(path, run)).toMatchObject({ here: "same" });
  });
  test("can't tell where the lists of files weren't fetched", async () => {
    const { base, far, git, commit } = pair();
    git("checkout -q -b work");
    const at = commit("work");
    git("push -q origin work");
    git("checkout -q main");
    commit("other");
    git("push -q");
    gitIn(far)("config uploadpack.allowFilter true");
    gitIn(base)(`clone -q --no-checkout --filter=tree:0 ${pathToFileURL(far).href} part`);
    const part = gitIn(join(base, "part"));
    part(`remote set-url origin ${address}`);
    expect(await one(join(base, "part"), at)).toMatchObject({ there: "shallow", pushed: true });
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
    // The branch it names isn't here, and Hub takes no other one for it.
    git("update-ref -d refs/remotes/origin/trunk");
    expect(await one(path, at)).toMatchObject({ main: "trunk", here: "in", there: "none" });
    // Many were renamed from master to main, and then it is clear.
    git("symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/master");
    expect(await one(path, first)).toMatchObject({ main: "main", there: "in" });
    git("update-ref refs/remotes/origin/master main");
    expect(await one(path, first)).toMatchObject({ main: "master", there: "in" });
    git("symbolic-ref -d refs/remotes/origin/HEAD");
    git("branch -m main master");
    git("update-ref -d refs/remotes/origin/main");
    git("update-ref -d refs/remotes/origin/master");
    expect(await one(path, first)).toMatchObject({ main: "master", here: "in", there: "none" });
    git("branch -m master develop");
    expect(await one(path, first)).toMatchObject({ here: "nameless", there: "nameless" });
  });
  test("reads a branch whatever Git lets it be called", async () => {
    const { path, git, commit } = pair();
    // Windows takes no longer path than 260 letters, from the drive on.
    const long = process.platform === "win32" ? 80 : 210;
    for (const name of [`long/${"x".repeat(long)}`, "\u{1f469}\u200d\u{1f4bb}", "a\u00a0b"]) {
      git(`checkout -q -B ${name} main`);
      const at = commit(`file ${name.length}`);
      git(`push -q origin ${name}`);
      git(`symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/${name}`);
      expect(await one(path, at), name).toMatchObject({ main: name, there: "in", files: "clean" });
    }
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
    git("remote add backup ssh://example.invalid/backup");
    expect(await one(path, at)).toMatchObject({ remote: "several" });
  });
  test("knows the project's own main branch from the one it was copied from", async () => {
    const { base, path, git, commit } = pair();
    const at = commit("work");
    git("push -q");
    expect(await one(path, at)).toMatchObject({
      there: "in",
      address: "example.invalid/demo/sample",
      repo: "demo/sample",
    });
    // Never fetched, there is nothing to say of it.
    git("remote add upstream https://me:secret@GitHub.com/Them/Original.git");
    expect(await one(path, at)).not.toHaveProperty("source");
    gitIn(base)("init -q --bare -b trunk up");
    const url = "https://me:secret@GitHub.com/Them/Original.git";
    moveAway(git, join(base, "up"), "upstream", url);
    git("push -q upstream HEAD~1:refs/heads/trunk");
    git("symbolic-ref refs/remotes/upstream/HEAD refs/remotes/upstream/trunk");
    const both = await one(path, at);
    expect(both).toMatchObject({
      ...{ main: "main", there: "in", here: "in", pushed: true, inSource: "no" },
      source: { main: "trunk", address: "github.com/them/original", repo: "Them/Original" },
    });
    expect(both.source?.heard).toBeGreaterThan(0);
    expect(JSON.stringify(both)).not.toContain("secret");
    // The other way round: only the one it comes from has it.
    git("push -q upstream main:trunk");
    git("push -q -f origin HEAD~1:main");
    expect(await one(path, at)).toMatchObject({ there: "no", inSource: "in" });
    // Without a remote of its own, that one is the project's.
    git("remote remove origin");
    const only = await one(path, at);
    expect(only).toMatchObject({ main: "trunk", there: "in", repo: "Them/Original" });
    expect(only).not.toHaveProperty("source");
  });
  test.each([
    ["https://github.com/Demo/Sample.git", "github.com/demo/sample"],
    ["git@github.com:demo/sample", "github.com/demo/sample"],
    ["ssh://git@ssh.github.com:443/demo/sample.git/", "github.com/demo/sample"],
    ["https://me:secret@GitHub.com/demo/sample?token=secret", "github.com/demo/sample"],
    ["https://Example.com:8443/Demo/sample.git", "example.com:8443/Demo/sample"],
    ["ssh://git@example.com:22/~me/sample", "example.com/~me/sample"],
    ["me:secret@example.com:demo", "example.com/demo"],
    ["https://a@b:secret@example.com/demo", "example.com/demo"],
    ["ssh://git@[::1]:2222/demo", "[::1]:2222/demo"],
  ])("writes %s like any other address of the same place", (url, is) => {
    expect(remoteAddress(url)).toBe(is);
  });
  test("takes a remote that is a folder here for none", async () => {
    const { base, far, path, git, commit } = pair();
    const at = commit("work");
    git("push -q");
    expect(await one(path, at)).toMatchObject({ remote: "one", there: "in", pushed: true });
    git(`remote set-url origin ${far}`);
    const near = await one(path, at);
    expect(near).toMatchObject({ near: true, here: "in", there: "none", pushed: false });
    expect(near).not.toHaveProperty("remote");
    expect(near).not.toHaveProperty("heard");
    // Another one that is somewhere else counts, whatever it is called.
    gitIn(base)("init -q --bare other");
    git("remote add team/server x");
    moveAway(git, join(base, "other"), "team/server", "git@github.com:demo/sample.git");
    git("push -q team/server HEAD~1:refs/heads/main");
    expect(await one(path, at)).toMatchObject({ remote: "github", there: "no", pushed: false });
    git("push -q team/server main");
    expect(await one(path, at)).toMatchObject({ remote: "github", there: "in", pushed: true });
    // Without an address there is no telling where it is.
    git("config --unset remote.team/server.url");
    git("config --unset remote.origin.url");
    expect(await one(path, at)).toMatchObject({
      ...{ remote: "one", here: "in", there: "unplaced", pushed: "unplaced" },
    });
  });
  test.each<[string, ReturnType<typeof whereabouts>]>([
    ["https://github.com/demo/sample.git", "away"],
    ["ssh://git@example.invalid:2222/demo", "away"],
    ["git@github.com:demo/sample.git", "away"],
    ["example.invalid:demo", "away"],
    ["/srv/git/demo", "near"],
    ["../demo", "near"],
    ["demo", "near"],
    ["./a:b", "near"],
    ["C:\\code\\demo", "near"],
    ["c:/code/demo", "near"],
    ["\\\\wsl.localhost\\demo", "near"],
    ["file:///srv/git/demo", "near"],
    ["http://localhost:3000/demo.git", "near"],
    ["http://me:secret@127.0.0.1/demo", "near"],
    ["ssh://[::1]/demo", "near"],
    ["localhost:demo", "near"],
    ["", "unknown"],
    ["ext::sh -c demo", "unknown"],
  ])("knows where %s is", (url, is) => {
    expect(whereabouts(url)).toBe(is);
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
    moveAway(gitIn(cut), join(base, "far"));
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
    git("config core.repositoryformatversion 1");
    git("config extensions.refStorage reftable");
    expect(await reads(path, [first])).toMatchObject({ why: "format", commits: [] });
    const other = room();
    gitIn(other)("init -q --object-format=sha256 -b main");
    expect(await reads(other, [first])).toMatchObject({ why: "format" });
  });
  test("doesn't follow another folder's objects", async () => {
    const { base, path, git, commit } = pair();
    const at = commit("work");
    gitIn(base)("clone -q --shared near borrowed");
    expect(await one(join(base, "borrowed"), at)).toMatchObject({ why: "format" });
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
    const fetched = join(path, ".git/FETCH_HEAD");
    /** Fetches, with the address as Git would write it if it hadn't gone to a folder here. */
    const fetch = (from: string, url = address.slice(0, -4)) => {
      git(`fetch -q ${from}`);
      // From 2.48 on Git also writes down then which branch is the remote's main one.
      const head = join(path, ".git/logs/refs/remotes/origin/HEAD");
      if (existsSync(head)) back(head);
      writeFileSync(fetched, readFileSync(fetched, "utf8").replaceAll(far, url));
      set(fetched, now - 3 * hour);
    };
    fetch("");
    expect(
      Math.abs(now - 3 * hour - ((await one(path, "0123456", { now })).heard ?? 0)),
    ).toBeLessThan(5);
    // One that failed leaves an empty file, and one for another branch says nothing about this one.
    renameSync(far, `${far}-away`);
    expect(() => git("fetch -q")).toThrow();
    expect((await one(path, "0123456", { now })).heard).toBe(old * 1000);
    renameSync(`${far}-away`, far);
    git("push -q origin main:refs/heads/side");
    fetch("origin side");
    expect((await one(path, "0123456", { now })).heard).toBe(old * 1000);
    // The same branch from another address isn't the remote's.
    fetch(`${far} main`, "https://example.invalid/another/sample");
    expect((await one(path, "0123456", { now })).heard).toBe(old * 1000);
    // A time to come is a wrong clock.
    writeFileSync(log, readFileSync(log, "utf8").replaceAll(`> ${old} `, `> ${old + 90 * 3600} `));
    expect((await one(path, "0123456", { now })).heard).toBeUndefined();
    commit("x");
    gitIn(base)("clone -q far fresh");
    moveAway(gitIn(join(base, "fresh")), far);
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
  test("tells the main branch's own folder from one on another branch", async () => {
    const { path, git, commit } = pair();
    const at = commit("work");
    writeFileSync(join(path, "next"), "x");
    const main = await one(path, at);
    expect(main).toMatchObject({ here: "in", files: "new" });
    expect(main).not.toHaveProperty("aside");
    git("worktree add -q -b beside .work/beside");
    expect(await one(path, at)).toMatchObject({ files: "new", aside: "clean" });
    writeFileSync(join(path, ".work/beside/work"), "changed");
    expect(await one(path, at)).toMatchObject({ files: "both", aside: "changed" });
    // One that is on no branch may have been left anywhere.
    git("checkout -q --detach");
    expect(await one(path, at)).toMatchObject({ files: "both", aside: "both" });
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
  test("takes a folder with a repository of its own for new, as Git does", async () => {
    const { path, git, first } = pair();
    const files = async () => (await one(path, first)).files;
    const state = async () => (await gitStatus(await inspectLocation(path, "git"))).state;
    writeFileSync(join(path, ".DS_Store"), "x");
    expect(await files()).toBe("clean");
    mkdirSync(join(path, "nested/deep"), { recursive: true });
    gitIn(join(path, "nested"))("init -q");
    expect(git("status --porcelain -- nested")).toBe("?? nested/");
    expect([await files(), await state()]).toEqual(["new", "Changes"]);
    // Only something with that name hides nothing.
    for (const make of [(at: string) => writeFileSync(at, ""), (at: string) => mkdirSync(at)]) {
      rmSync(join(path, "nested/.git"), { recursive: true });
      make(join(path, "nested/.git"));
      expect([await files(), await state()]).toEqual(["clean", "Clean"]);
      writeFileSync(join(path, "nested/deep/file"), "x");
      expect(git("status --porcelain -- nested")).toBe("?? nested/");
      expect([await files(), await state()]).toEqual(["new", "Changes"]);
      rmSync(join(path, "nested/deep/file"));
    }
    writeFileSync(join(path, ".git/info/exclude"), "nested\n");
    expect(await files()).toBe("clean");
  });
  test("can't tell about files while one working folder can't be read", async () => {
    const { path, git, first } = pair();
    git("worktree add -q --detach .work/one");
    writeFileSync(join(path, ".git/info/exclude"), ".work\n");
    expect(await one(path, first)).toMatchObject({ files: "clean" });
    writeFileSync(join(path, ".git/worktrees/one/HEAD"), "garbage");
    expect(await one(path, first)).toMatchObject({ here: "in", files: "broken" });
    // What is known to be missing in another one stays known.
    writeFileSync(join(path, "extra"), "x");
    expect(await one(path, first)).toMatchObject({ files: "new" });
    rmSync(join(path, "extra"));
    // Without the folder there is nothing in it.
    rmSync(join(path, ".work"), { recursive: true });
    expect(await one(path, first)).toMatchObject({ files: "clean" });
  });
  test("reads files again only when they look different", async () => {
    const { path, commit } = pair();
    const at = commit("text", "one\ntwo\n");
    const file = join(path, "text");
    utimesSync(file, 1, 1);
    expect(await one(path, at)).toMatchObject({ files: "clean" });
    writeFileSync(file, "one\ntvo\n");
    expect(await one(path, at)).toMatchObject({ files: "changed" });
  });
  test("takes other line ends for a change unless Git would not", async () => {
    const { path, git, commit } = pair();
    const at = commit("docs/text.txt", "one\ntwo\n");
    const other = "one\r\ntwo\r\n";
    const attributes = (text: string, file = ".git/info/attributes") => {
      mkdirSync(dirname(join(path, file)), { recursive: true });
      writeFileSync(join(path, file), text);
    };
    const files = async (text = other) => {
      writeFileSync(join(path, "docs/text.txt"), text);
      return (await one(path, at)).files;
    };
    // Nothing in this folder says how Git is set up on this computer.
    expect(await files()).toBe("format");
    git("config core.autocrlf false");
    expect(await files()).toBe("changed");
    // A line about other files is about those alone.
    for (const [line, is] of [
      ["*.md text", "changed"],
      ["other/text.txt text", "changed"],
      ["text.txt/ text", "changed"],
      ["*.txt text", "clean"],
      ["/docs/*.txt eol=crlf", "clean"],
      ['"docs/te\\170t.txt" text=auto', "clean"],
      ["*.txt text\ndocs/* -text", "changed"],
      ["*.txt text\n*.txt !text", "changed"],
      ["*.txt binary", "changed"],
      ["[attr]mine text\n*.txt mine", "clean"],
      ["*.txt crlf", "clean"],
      ["*.txt ident", "format"],
    ] as const) {
      attributes(line);
      expect(await files(), line).toBe(is);
      if (is === "format") continue;
      const clean = git("diff --name-only") === "";
      expect(clean, line).toBe(is === "clean");
    }
    git("config core.autocrlf true");
    attributes("");
    expect(await files()).toBe("clean");
    expect(await files("one\r\ntvo\r\n")).toBe("changed");
    // Git leaves alone what looks like something else than a text.
    git("reset -q --hard");
    const odd = commit("odd", "one\0\ntwo\n");
    writeFileSync(join(path, "odd"), "one\0\r\ntwo\r\n");
    expect(await one(path, odd)).toMatchObject({ files: "changed" });
    // One in a folder counts before one further up.
    git("config core.autocrlf false");
    attributes("*.txt text\n", ".gitattributes");
    attributes("*.txt -text\n", "docs/.gitattributes");
    git("add -A");
    git("commit -q -m Rules");
    const rules = git("rev-parse HEAD");
    writeFileSync(join(path, "docs/text.txt"), other);
    expect(await one(path, rules)).toMatchObject({ files: "changed" });
    git("mv docs/.gitattributes docs/other");
    git("commit -q -m Without");
    expect(await one(path, git("rev-parse HEAD"))).toMatchObject({ files: "clean" });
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
    expect(await one(path, at)).toMatchObject({ files: "format" });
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
  test("unpacks no index that stands for far more than it holds", () => {
    // Its fourth version says only what is different from the name before.
    const index = (names: string[]) => {
      const head = Buffer.from("DIRC\0\0\0\x04\0\0\0\0");
      head.writeUInt32BE(names.length, 8);
      let before = "";
      const parts = names.map((name) => {
        let same = 0;
        while (same < before.length && before[same] === name[same]) same++;
        const entry = Buffer.alloc(62);
        entry.writeUInt32BE(0o100644, 24);
        const cut = Buffer.from([before.length - same]);
        before = name;
        return Buffer.concat([entry, cut, Buffer.from(`${name.slice(same)}\0`)]);
      });
      const body = Buffer.concat([head, ...parts]);
      return Buffer.concat([body, createHash("sha1").update(body).digest()]);
    };
    const budget = new Budget(60_000);
    const limits = { files: 1000, folders: 1000, names: 100_000 };
    const number = (i: number) => `${i}`.padStart(3, "0");
    const few = index(Array.from({ length: 200 }, (_, i) => `short/${number(i)}`));
    expect(readIndex(few, budget, limits).files).toHaveLength(200);
    const long = index(Array.from({ length: 200 }, (_, i) => `${"A".repeat(3000)}${number(i)}`));
    expect(long.length).toBeLessThan(20_000);
    expect(() => readIndex(long, budget, limits)).toThrow("big");
    const deep = index(Array.from({ length: 100 }, (_, i) => `${number(i)}${"/a".repeat(60)}`));
    expect(() => readIndex(deep, budget, limits)).toThrow("big");
    let looks = 0;
    readIndex(few, { check: () => looks++ }, limits);
    expect(looks).toBeGreaterThan(400);
  });
  test("keeps only what it needs of a commit, and counts the memory", async () => {
    const { path, git } = pair();
    const tree = git("rev-parse HEAD^{tree}");
    const who = "T <t@example.invalid> 1 +0000";
    const noise = "a".repeat(800_000);
    const ids = Array.from({ length: 60 }, (_, i) =>
      git(
        "hash-object -t commit -w --stdin",
        `tree ${tree}\nauthor ${who}\ncommitter ${who}\ngpgsig ${noise}\n\n${i}\n`,
      ),
    );
    const { dev } = statSync(join(path, ".git"), { bigint: true });
    const read = (budget: Budget) => {
      const objects = new Objects(new Folder(join(path, ".git"), dev, budget));
      return { objects, all: ids.map((id) => objects.commit(id)) };
    };
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    collect();
    const before = process.memoryUsage().heapUsed;
    const { objects, all } = read(new Budget(60_000));
    collect();
    // They are 48 MB together.
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(5_000_000);
    expect(all.every((commit) => commit?.tree === tree)).toBe(true);
    objects.close();
    expect(() => read(new Budget(60_000, undefined, 10_000))).toThrow("big");
  });
  test("counts at least the memory that it keeps, however many parents a commit names", async () => {
    const path = room();
    const git = gitIn(path);
    git("init -q -b main");
    const ids = grow(
      git,
      path,
      Array.from({ length: 4000 }, (_, i) => ({
        ...{ parents: i ? [i - 1] : [], time: 1_700_000_000 + i, files: { a: "a" } },
      })),
      { "refs/heads/main": 3999 },
    );
    const who = "T <t@example.invalid> 1 +0000";
    const parents = `parent ${ids[0]}\n`.repeat(15_000);
    const wide = `tree ${git("rev-parse main^{tree}")}\n${parents}author ${who}\ncommitter ${who}\n\nx\n`;
    ids.push(git("hash-object -t commit -w --literally --stdin", wide));
    const { device } = await inspectLocation(path, "git");
    const budget = new Budget(60_000);
    let counted = 0;
    budget.hold = (bytes) => {
      counted += bytes;
    };
    const objects = new Objects(new Folder(join(path, ".git"), BigInt(device), budget));
    objects.commit(ids[0] ?? "");
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    collect();
    const [before, start] = [process.memoryUsage().heapUsed, counted];
    for (const id of ids) objects.commit(id);
    collect();
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(counted - start);
    objects.close();
  });
  test("reads settings and what a fetch left behind without going back and forth", () => {
    const started = performance.now();
    for (const text of [
      `[remote "origin"]\n\turl = ${"a\\\n".repeat(300_000)}`,
      `[core]\n\tx = ${"\\\\".repeat(400_000)}`,
      `[remote "${"\\a".repeat(400_000)}`,
      `${"[a".repeat(400_000)}`,
      `${"a ".repeat(400_000)}= 1`,
    ])
      new Settings(text);
    for (const line of ["a", "' of ", "\t", "branch '"]) {
      const start = `${"1".repeat(40)}\t\tbranch '`;
      const text = `${start}${line.repeat(2_000_000 / line.length)}\n${start}main' of x\n`;
      expect(heardAbout(text, "main", remoteAddress("x"), new Budget(60_000))).toBe(true);
    }
    expect(performance.now() - started).toBeLessThan(1500);
    const said = new Settings(
      '[Remote "a\\"b"] URL = "x # y" ; z\n[remote.Old]\r\nurl=one\\\r\n two  \r\n[core]bare\n\tother = a "b  c" d # e\n[INCLUDE]\npath=x',
    );
    expect([...said.remotes]).toEqual([
      ['a"b', "x # y"],
      ["old", "one two"],
    ]);
    expect(said).toMatchObject({ included: true });
    expect([said.get("core.bare"), said.get("core.other")]).toEqual(["true", "a b  c d"]);
  });
  test("doesn't go through the history when there is no branch to compare with", async () => {
    const path = room();
    const git = gitIn(path);
    git("init -q -b main");
    const ids = grow(
      git,
      path,
      Array.from({ length: 30 }, (_, i) => ({
        ...{ parents: i ? [i - 1] : [], time: 1_700_000_000 + i, files: { a: `${i}` } },
      })),
      { "refs/heads/main": 29 },
    );
    const { device } = await inspectLocation(path, "git");
    const folder = new Folder(join(path, ".git"), BigInt(device), new Budget(Date.now() + 5000));
    const objects = new Objects(folder);
    try {
      const history = new History(folder, objects);
      expect(history.meet([ids[20] ?? ""], ids[29] ?? "")).toMatchObject({ inside: false });
      const { sides, left } = history.meet([], ids[29] ?? "");
      expect([[...sides.keys()], left]).toEqual([[ids[29]], [ids[29]]]);
    } finally {
      objects.close();
    }
  });
  test("a folder that takes long leaves the others their share", async () => {
    const { path, first } = pair();
    const [one] = [await inspectLocation(path, "git")];
    const all = await readCommits({
      ...{ folders: [one, one, one], linked: [one], names: [first], milliseconds: 60_000 },
    });
    expect(all.map(({ commits }) => commits[0]?.here)).toEqual(["in", "in", "in"]);
    let now = 0;
    const whole = new Budget(9000, () => now);
    const share = whole.part(1 / 3);
    now = 3001;
    expect(() => share.look()).toThrow("big");
    expect(() => whole.part(1 / 2).look()).not.toThrow();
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
