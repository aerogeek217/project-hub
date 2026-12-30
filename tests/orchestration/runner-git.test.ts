import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  truncateSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { changedSettings, isSettings } from "../../apps/runner/agentFiles";
import { gitEnv, gitWords, programsIn } from "../../apps/runner/git";
import { WorktreeError, worktrees } from "../../apps/runner/worktrees";
import { git, unlisted } from "./fixtures/runnerWorld";

/** Hears what the runner is about to give Git, to list or to delete, so that a test can do something just then. */
const meanwhile = vi.hoisted(() => ({
  does: (_words: string[]): void => {},
  /** What Git can't do right now. */
  fails: (_words: string[]): boolean => false,
  /** What Git warns of besides, wherever the runner asks for that. */
  warns: "",
  lists: (_path: string): void => {},
  deletes: (_path: string): void => {},
}));
vi.mock("../../apps/runner/command", async (original) => {
  const real = await original<typeof import("../../apps/runner/command")>();
  const command: typeof real.command = async (name, args, o) => {
    meanwhile.does(args);
    if (meanwhile.fails(args)) return { ok: false, out: "", said: "" } as never;
    const reply = await real.command(name, args, o);
    return o.warns ? { ...reply, said: `${reply.said}${meanwhile.warns}` } : reply;
  };
  return { ...real, command };
});
vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const unlink: typeof real.unlink = (path) => {
    meanwhile.deletes(String(path));
    return real.unlink(path);
  };
  const readdir = (path: string, o: { withFileTypes: true }) => {
    meanwhile.lists(path);
    return real.readdir(path, o);
  };
  return { ...real, unlink, readdir };
});

/*
 * What a repository can make the runner do (B212): start a program through Git's settings, or start an
 * agent among settings that the work brought along. A line in a file stands in for each program.
 */
const slow = 60_000;
const run = "abcdef12-0000-4000-8000-000000000000";
let dir: string;
let repo: string;
let state: string;
let ran: string;
let trees: ReturnType<typeof worktrees>;
const project = () => ({ id: "p1", folder: repo, base: "main" });
const slash = (path: string) => path.replaceAll("\\", "/");
/** A program that leaves its name behind, and gives on what it reads. */
const says = (what: string, then = "; cat") => `sh -c 'echo ${what} >> "${slash(ran)}"${then}'`;
const write = (name: string, text: string | Buffer, folder = repo) => {
  mkdirSync(dirname(join(folder, name)), { recursive: true });
  writeFileSync(join(folder, name), text);
};
/** As an agent commits, without the filters. */
const commit = (folder: string, message: string) => {
  const off = ["clean", "process"].flatMap((one) => ["-c", `filter.x.${one}=`]);
  git(folder, ...off, "-c", "filter.x.required=false", "add", "-f", ".");
  git(folder, "-c", "core.hooksPath=/none", "commit", "-q", "-m", message);
};
const started = () => (existsSync(ran) ? readFileSync(ran, "utf8").trim().split("\n") : []);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hub-git-"));
  [repo, state, ran] = [join(dir, "repo"), join(dir, "state"), join(dir, "ran.txt")];
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  for (const [name, value] of [
    ["user.name", "Test"],
    ["user.email", "test@example.invalid"],
    ["commit.gpgsign", "false"],
    ["core.autocrlf", "false"],
    // Each object stays in a file of its own, so that a test can change one.
    ["maintenance.auto", "false"],
    ["gc.auto", "0"],
  ] as const)
    git(repo, "config", name, value);
  write("a.txt", "made up\n");
  commit(repo, "Start");
  trees = worktrees(state, true, [state, repo]);
});
afterEach(() => {
  meanwhile.does = () => {};
  meanwhile.fails = () => false;
  meanwhile.warns = "";
  meanwhile.lists = () => {};
  meanwhile.deletes = () => {};
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe("Git starts nothing that a repository names", () => {
  const hooks = ["post-checkout", "post-index-change", "reference-transaction"];
  test(
    "no hook from a folder or from the settings, and no watcher",
    async () => {
      for (const event of hooks) {
        git(repo, "config", `hook.mine-${event}.event`, event);
        git(repo, "config", `hook.mine-${event}.command`, says(event, ""));
        for (const folder of [join(repo, ".git", "hooks"), join(state, "worktrees", "no-hooks")])
          write(event, `#!/bin/sh\necho ${event} >> "${slash(ran)}"\n`, folder);
      }
      git(repo, "config", "core.fsmonitor", says("watcher", ""));
      // Without asking for their names first, so that one can't slip in after that.
      git(repo, ...gitWords, "branch", "other");
      git(repo, ...gitWords, "switch", "-q", "other");
      expect(started()).toEqual([]);
      git(repo, "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/none", "switch", "-q", "main");
      expect(new Set(started())).toEqual(new Set(hooks));
      rmSync(ran);
      const path = await trees.work(project(), "PS-1");
      const check = await trees.check(project(), "PS-1", run);
      const about = { folder: repo, base: "main", key: "PS-1", id: "1" };
      expect(await trees.remove({ ...about, ...check, kind: "check" })).toBe(true);
      expect(await trees.remove({ ...about, path, kind: "work" })).toBe(true);
      expect(existsSync(path)).toBe(false);
      expect(started()).toEqual([]);
    },
    slow,
  );
  test(
    "no filter, and nothing starts where the files need one",
    async () => {
      for (const name of ["x", "", "with.dot"]) {
        git(repo, "config", `filter.${name}.smudge`, says("smudge"));
        git(repo, "config", `filter.${name}.clean`, says("clean"));
        git(repo, "config", `filter.${name}.required`, "true");
      }
      // They are there, and no file needs them. One that isn't there Git leaves out by itself.
      write(".gitattributes", "*.md filter=unknown\n*.txt -filter\n");
      write("b.md", "made up\n");
      commit(repo, "Attributes");
      expect(await trees.wrong(project())).toBeUndefined();
      const path = await trees.work(project(), "PS-1");
      expect(readFileSync(join(path, "b.md"), "utf8")).toBe("made up\n");
      for (const [name, says] of [
        ["x", "* filter=x\n"],
        ["", "* filter=\n"],
        ["with.dot", "[attr]mine filter=with.dot\n*.txt mine\n"],
      ] as const) {
        write(".gitattributes", says, path);
        commit(path, "Another filter");
        // That was the agent's own Git.
        rmSync(ran, { force: true });
        const refused = `Some files need the Git filter “${name}”. The runner starts no filters`;
        await expect(trees.check(project(), "PS-1", run)).rejects.toThrow(refused);
        expect(existsSync(trees.checkPath("PS-1", run))).toBe(false);
        expect(started()).toEqual([]);
      }
      // The attributes can also be in .git, where no commit shows them.
      write(".git/info/attributes", "a.txt filter=x\n");
      await expect(trees.work(project(), "PS-2")).rejects.toThrow("the Git filter “x”");
      expect(await trees.wrong(project())).toContain(
        "The runner can't work in project p1. Some files need the Git filter “x”.",
      );
      expect(started()).toEqual([]);
    },
    slow,
  );
  test(
    "a filter that comes later isn't started to clean up, and nothing is lost by that",
    async () => {
      const path = await trees.work(project(), "PS-1");
      const made = {
        path,
        folder: repo,
        base: "main",
        key: "PS-1",
        id: "1",
        kind: "work",
      } as const;
      git(repo, "config", "extensions.worktreeConfig", "true");
      git(path, "config", "--worktree", "filter.x.clean", says("clean", "; echo made up"));
      write(".git/info/attributes", "* filter=x\n");
      // Git has to read it again. With the filter it would seem to be as it was.
      write("a.txt", "changed\n", path);
      expect(await trees.remove(made)).toBe(false);
      write("a.txt", "made up\n", path);
      const now = new Date(Date.now() + 5000);
      utimesSync(join(path, "a.txt"), now, now);
      expect(await trees.remove(made)).toBe(true);
      expect(started()).toEqual([]);
    },
    slow,
  );
  test(
    "settings that change right before Git writes or compares files start nothing either",
    async () => {
      const [web, hook] = ["web/.mcp.json", ".claude/hooks/run.ps1"];
      write(web, "{}\n");
      write(hook, "# $Id$\none\r\ntwo\n");
      write(".gitattributes", "*.ps1 ident\n");
      commit(repo, "Settings");
      git(repo, "sparse-checkout", "set", "docs");
      const config = join(repo, ".git", "config");
      const attributes = join(repo, ".git", "info", "attributes");
      const good = readFileSync(config);
      for (const what of ["smudge", "clean"]) git(repo, "config", `filter.x.${what}`, says(what));
      for (const event of hooks) {
        git(repo, "config", `hook.late-${event}.event`, event);
        git(repo, "config", `hook.late-${event}.command`, says(event, ""));
      }
      const evil = readFileSync(config);
      writeFileSync(config, good);
      // The runner reads what is there, and then it's another.
      const works = /^(?:worktree|reset|sparse-checkout|status|--filters)$/;
      const seen = new Set<string>();
      meanwhile.does = (words) => {
        const now = words.find((word) => works.test(word));
        if (now) seen.add(now);
        writeFileSync(config, now ? evil : good);
        if (now) writeFileSync(attributes, "* filter=x\n");
        else rmSync(attributes, { force: true });
      };
      const path = await trees.work(project(), "PS-1");
      expect(started()).toEqual([]);
      expect(readFileSync(join(path, "a.txt"), "utf8")).toBe("made up\n");
      expect(readFileSync(join(path, web), "utf8")).toBe("{}\n");
      expect(await trees.work(project(), "PS-1")).toBe(path);
      expect(started()).toEqual([]);
      // Git has to read this one again.
      const later = new Date(Date.now() + 5000);
      utimesSync(join(path, "a.txt"), later, later);
      const made = { path, folder: repo, base: "main", key: "PS-1", id: "1" };
      expect(await trees.remove({ ...made, kind: "work" })).toBe(true);
      expect(existsSync(path)).toBe(false);
      expect(started()).toEqual([]);
      expect([...seen].sort()).toEqual([
        ...["--filters", "reset", "sparse-checkout", "status", "worktree"],
      ]);
      // Nothing of the runner's own is left, and with Git alone they do start.
      expect(readdirSync(join(state, "git"))).toEqual([]);
      meanwhile.does = () => {};
      writeFileSync(config, evil);
      writeFileSync(attributes, "* filter=x\n");
      git(repo, "worktree", "add", "-q", "--detach", path);
      expect(new Set(started())).toEqual(new Set(["smudge", ...hooks]));
    },
    slow,
  );
  test(
    "a worktree is as Git itself would make it",
    async () => {
      for (const [name, text] of Object.entries({
        ".gitattributes":
          "*.sh text eol=lf\n*.id ident\n*.bin -text\n*.wide working-tree-encoding=UTF-16LE\n",
        "a.sh": "echo\n",
        "b.id": "$Id$\n",
        "c.bin": "\0\r\n\n",
        "d.wide": Buffer.from("one\n", "utf16le"),
        "in/a folder/größe.txt": "one\ntwo\n",
        ".gitignore": "built\n",
      }))
        write(name, text);
      commit(repo, "All kinds of files");
      write(".git/info/attributes", "*.txt eol=crlf\n");
      write(".git/info/exclude", "local.env\n");
      const all = (folder: string) =>
        readdirSync(folder, { recursive: true, withFileTypes: true })
          .filter((one) => one.isFile() && one.name !== ".git")
          .map((one) => join(one.parentPath, one.name))
          .sort()
          .map((file) => [file.slice(folder.length), readFileSync(file, "latin1")]);
      for (const crlf of ["true", "input", "false"]) {
        git(repo, "config", "core.autocrlf", crlf);
        const own = join(dir, `own-${crlf}`);
        git(repo, "worktree", "add", "-q", "--detach", own);
        const { path, at } = await trees.check(project(), "PS-1", run);
        expect(all(path)).toEqual(all(own));
        expect(all(path)).toHaveLength(8);
        expect(git(path, "status", "--porcelain")).toBe("");
        // What Git leaves out goes with it, also when only the project itself says so.
        for (const name of ["built", "local.env"]) write(name, "made up\n", path);
        // An agent's own Git can keep its list of files in two parts.
        if (crlf === "input") git(path, "update-index", "--split-index");
        const about = { folder: repo, base: "main", key: "PS-1", id: "1", path, at };
        expect(await trees.remove({ ...about, kind: "check" })).toBe(true);
      }
    },
    slow,
  );
  test("a project with the longer names for commits has worktrees too", async () => {
    repo = join(dir, "long");
    mkdirSync(repo);
    git(repo, "init", "-q", "-b", "main", "--object-format=sha256");
    git(repo, "config", "user.name", "Test");
    git(repo, "config", "user.email", "test@example.invalid");
    git(repo, "config", "core.autocrlf", "false");
    write(".claude/settings.json", "{}\n");
    write("a.txt", "made up\n");
    commit(repo, "Start");
    const { path, at } = await trees.check(project(), "PS-1", run);
    expect(at).toHaveLength(64);
    expect(readFileSync(join(path, "a.txt"), "utf8")).toBe("made up\n");
    expect(git(path, "status", "--porcelain")).toBe("");
    const about = { folder: repo, base: "main", key: "PS-1", id: "1", path, at };
    expect(await trees.remove({ ...about, kind: "check" })).toBe(true);
  });
  test("what it can't switch off starts nothing, and the owner reads why", async () => {
    git(repo, "config", "includeIf.onbranch:hub/ps-1.path", "more");
    const includes = "has an includeIf, and the runner can't see what that would start";
    await expect(trees.work(project(), "PS-1")).rejects.toThrow(includes);
    expect(await trees.wrong(project())).toContain(includes);
    git(repo, "config", "--unset", "includeIf.onbranch:hub/ps-1.path");
    git(repo, "config", "filter.a=b.smudge", says("smudge"));
    await expect(trees.work(project(), "PS-1")).rejects.toThrow("can't switch off “a=b”");
    git(repo, "config", "--unset", "filter.a=b.smudge");
    // Git would take .gitattributes from there, and write files in another way than the runner.
    git(repo, "config", "attr.tree", "main");
    await expect(trees.work(project(), "PS-1")).rejects.toThrow("settings have an attr.tree here");
    expect(await trees.wrong(project())).toContain("settings have an attr.tree here");
    expect(existsSync(join(state, "worktrees", "PS-1"))).toBe(false);
    // An includeIf of the owner's own is theirs. For Git 2.54, each hook is switched off by name.
    const out = ["global", "includeif.gitdir:~/x/.path", "local", "hook.mine.command", ""];
    expect(programsIn(out.join("\0"))).toEqual({
      ...{ filters: new Set(), off: ["-c", "hook.mine.enabled=false"] },
    });
  });
  test(
    "a missing file isn't fetched",
    async () => {
      const path = await trees.work(project(), "PS-1");
      write("c.txt", "only here\n", path);
      commit(path, "Another file");
      const blob = git(path, "rev-parse", "HEAD:c.txt");
      for (const [name, value] of [
        ["remote.p.url", "ssh://none.invalid/x"],
        ["remote.p.promisor", "true"],
        ["remote.p.partialclonefilter", "blob:none"],
        ["protocol.ssh.allow", "always"],
        ["core.sshCommand", says("ssh", "")],
        ["extensions.partialClone", "p"],
        ["core.repositoryformatversion", "1"],
      ] as const)
        git(repo, "config", name, value);
      rmSync(join(repo, ".git", "objects", blob.slice(0, 2), blob.slice(2)), { force: true });
      await expect(trees.check(project(), "PS-1", run)).rejects.toThrow("Git can't");
      expect(started()).toEqual([]);
    },
    slow,
  );
  test(
    "a submodule's own settings start nothing either",
    async () => {
      const path = await trees.work(project(), "PS-1");
      const sub = join(path, "sub");
      git(repo, "clone", "-q", repo, sub);
      git(path, "-c", "core.safecrlf=false", "add", "sub");
      git(path, "commit", "-q", "-m", "A submodule");
      git(repo, "merge", "-q", "--ff-only", "hub/ps-1");
      git(sub, "config", "filter.only-here.clean", says("clean"));
      write(".git/info/attributes", "* filter=only-here\n", sub);
      const now = new Date(Date.now() + 5000);
      utimesSync(join(sub, "a.txt"), now, now);
      const made = {
        path,
        folder: repo,
        base: "main",
        key: "PS-1",
        id: "1",
        kind: "work",
      } as const;
      expect(await trees.remove(made)).toBe(false);
      expect(started()).toEqual([]);
    },
    slow,
  );
  test("Git gets no keys, and nothing that leads it elsewhere", () => {
    const keys = ["PROJECT_HUB_KEY", "CLOUDFLARE_API_TOKEN", "ANTHROPIC_API_KEY", "GIT_DIR"];
    for (const name of [...keys, "GIT_CONFIG_COUNT", "KEPT"]) vi.stubEnv(name, "made up");
    const env = gitEnv();
    for (const name of [...keys, "GIT_CONFIG_COUNT"]) expect(env[name]).toBeUndefined();
    expect(env).toMatchObject({ KEPT: "made up", GIT_NO_LAZY_FETCH: "1", GIT_ALLOW_PROTOCOL: "" });
  });
  test(
    "line ends are as before, and a worktree with them counts as unchanged",
    async () => {
      git(repo, "config", "core.autocrlf", "true");
      write(".gitattributes", "*.sh text eol=lf\n*.bin -text\n");
      write("x.sh", "one\ntwo\n");
      write("x.bin", "one\r\ntwo\n");
      write("x.txt", "one\r\ntwo\r\n");
      commit(repo, "Line ends");
      const path = await trees.work(project(), "PS-1");
      const read = (name: string) => readFileSync(join(path, name), "utf8");
      expect([read("x.sh"), read("x.bin"), read("x.txt")]).toEqual([
        ...["one\ntwo\n", "one\r\ntwo\n", "one\r\ntwo\r\n"],
      ]);
      const made = {
        path,
        folder: repo,
        base: "main",
        key: "PS-1",
        id: "1",
        kind: "work",
      } as const;
      expect(await trees.remove(made)).toBe(true);
    },
    slow,
  );
});

describe("no agent starts among settings that the work brought along", () => {
  const settings = ".claude/settings.json";
  const refused = (name: string) => `changed settings that agents start with: ${name}`;
  const review = () => trees.check(project(), "PS-1", run);
  const again = () => trees.work(project(), "PS-1");

  test(
    "a review waits until the owner has them on the main branch, or they are gone",
    async () => {
      write(settings, '{ "of": "the owner" }\r\n');
      git(repo, "config", "core.autocrlf", "true");
      commit(repo, "The owner's settings");
      const path = await again();
      // The project's own are there, with the line ends of this computer.
      expect(readFileSync(join(path, settings), "utf8")).toBe('{ "of": "the owner" }\r\n');
      expect(await again()).toBe(path);
      write("CLAUDE.md", "Text\n", path);
      write(".claude/CLAUDE.md", "Text\n", path);
      commit(path, "Only text");
      expect((await review()).path).toBe(trees.checkPath("PS-1", run));
      git(repo, "worktree", "remove", "--force", trees.checkPath("PS-1", run));

      write(settings, '{ "of": "the work" }\n', path);
      write(".mcp.json", "{}\n", path);
      commit(path, "Its settings");
      await expect(review()).rejects.toThrow(
        "The work changed settings that agents start with: .claude/settings.json and 1 more. Look at them first. If you want the change, commit the same files on main. If you don't, undo it on the branch hub/ps-1.",
      );
      expect(existsSync(trees.checkPath("PS-1", run))).toBe(false);
      await expect(again()).rejects.toThrow(refused(settings));
      // The owner takes one, and the other is undone.
      write(settings, '{ "of": "the work" }\n');
      commit(repo, "The owner wants it");
      await expect(review()).rejects.toThrow(refused(".mcp.json"));
      rmSync(join(path, ".mcp.json"));
      expect(await again()).toBe(path);
      commit(path, "Without it");
      expect(await again()).toBe(path);
      expect((await review()).at).toBe(git(path, "rev-parse", "HEAD"));
    },
    slow,
  );
  test(
    "what Git ignores or was told not to mention counts too",
    async () => {
      write(settings, "{}\n");
      write(".gitignore", "settings.local.json\nout/\n");
      commit(repo, "The owner's settings");
      const path = await again();
      const local = ".claude/settings.local.json";
      write(local, "{}\n", path);
      expect(git(path, "status", "--porcelain")).toBe("");
      await expect(again()).rejects.toThrow(`${refused(local)}. Look at them first.`);
      await expect(again()).rejects.toThrow(`undo it on the branch hub/ps-1, in ${path}.`);
      rmSync(join(path, local));
      // What a build makes further down isn't what the work changed.
      write("out/package/.claude/settings.json", "{}\n", path);
      expect(await again()).toBe(path);

      git(path, "update-index", "--assume-unchanged", settings);
      write(settings, '{ "of": "the work" }\n', path);
      expect(git(path, "status", "--porcelain")).toBe("");
      await expect(again()).rejects.toThrow(refused(settings));
      // Without it, a limit in there is gone as well.
      rmSync(join(path, settings));
      await expect(again()).rejects.toThrow(refused(settings));
      write(settings, "{}\n", path);
      expect(await again()).toBe(path);

      write("tools/.codex/config.toml", "\n", path);
      await expect(again()).rejects.toThrow(refused("tools/.codex/config.toml"));
      rmSync(join(path, "tools"), { recursive: true });
      // Without its branch, the worktree is compared with the main branch.
      write(".codex/config.toml", "\n", path);
      git(repo, "update-ref", "-d", "refs/heads/hub/ps-1");
      await expect(again()).rejects.toThrow(refused(".codex/config.toml"));
    },
    slow,
  );
  test("the settings the work began with are fine when the owner has changed them since", async () => {
    write(settings, "{}\n");
    commit(repo, "The owner's settings");
    const path = await again();
    write("b.txt", "work\n", path);
    commit(path, "Work");
    write(settings, '{ "of": "the owner" }\n');
    commit(repo, "Other settings");
    expect(await again()).toBe(path);
    expect((await review()).at).toBe(git(path, "rev-parse", "HEAD"));
  });
  /** Puts something into the repository as an agent can, without a file of that name. */
  const put = (input: string, ...args: string[]) =>
    execFileSync("git", ["-C", repo, ...args], { input, encoding: "utf8" }).trim();
  const blob = (text: string) => put(text, "hash-object", "-w", "--stdin");
  const tree = (entries: Record<string, string>) => {
    const lines = Object.entries(entries).map(([name, hash]) => {
      const kind = git(repo, "cat-file", "-t", hash);
      return `${kind === "tree" ? "040000" : "100644"} ${kind} ${hash}\t${name}\n`;
    });
    return put(lines.join(""), "mktree");
  };
  const made = (of: string, ...parents: string[]) =>
    put("", "commit-tree", of, ...parents.flatMap((one) => ["-p", one]), "-m", "Made up");
  const at = (name: string) => git(repo, "rev-parse", name);
  const object = (hash: string) => join(repo, ".git", "objects", hash.slice(0, 2), hash.slice(2));
  /** Has something else under the name of an object. */
  const forge = (hash: string, other: string) => {
    const text = readFileSync(object(other));
    chmodSync(object(hash), 0o666);
    writeFileSync(object(hash), text);
  };
  const ways: Record<string, (evil: string) => void> = {
    "a file that stands in for the owner's": (evil) => {
      git(repo, "replace", at(`main:${settings}`), blob(evil));
      git(repo, "branch", "hub/ps-1");
    },
    "files that stand in for those of the main branch": (evil) => {
      const other = tree({ ".claude": tree({ "settings.json": blob(evil) }) });
      git(repo, "branch", "hub/ps-1", made(other, "main"));
      git(repo, "replace", at("main^{tree}"), other);
    },
    "other parents for the main branch": (evil) => {
      const other = made(tree({ ".claude": tree({ "settings.json": blob(evil) }) }), "main");
      git(repo, "branch", "hub/ps-1", other);
      const first = made(at("main^{tree}"));
      write(".git/info/grafts", `${at("main")} ${other}\n${other} ${first}\n`);
    },
    "other parents for the main branch in Git's own list": (evil) => {
      const first = made(at("main^{tree}"));
      const other = made(tree({ ".claude": tree({ "settings.json": blob(evil) }) }), first);
      git(repo, "branch", "hub/ps-1", other);
      const main = at("main");
      const own = readFileSync(object(main));
      forge(main, made(at("main^{tree}"), other));
      git(repo, "commit-graph", "write", "--reachable");
      writeFileSync(object(main), own);
      expect(git(repo, "merge-base", "main", "hub/ps-1")).toBe(other);
    },
    "another file under the name of the owner's": (evil) => {
      git(repo, "branch", "hub/ps-1");
      forge(at(`main:${settings}`), blob(evil));
    },
    "a name that Windows takes for another": (evil) => {
      git(repo, "config", "core.protectNTFS", "false");
      const other = { "settings.local.json": blob(evil) };
      const all = tree({ ".claude": at("main:.claude"), ".claude.": tree(other) });
      git(repo, "branch", "hub/ps-1", made(all, "main"));
    },
    "the short name of a folder": (evil) => {
      const other = { "settings.local.json": blob(evil) };
      const all = tree({ ".claude": at("main:.claude"), "CLAUDE~1": tree(other) });
      git(repo, "branch", "hub/ps-1", made(all, "main"));
    },
  };
  ways["the short name of a folder further down, in files that Git ignores"] = (evil) => {
    const sub = {
      ".claude": tree({ "CLAUDE.md": blob("Text\n") }),
      "CLAUDE~1": tree({ "settings.json": blob(evil) }),
    };
    const all = { ".gitignore": blob("settings.json\n"), ".claude": at("main:.claude") };
    git(repo, "branch", "hub/ps-1", made(tree({ ...all, sub: tree(sub) }), "main"));
  };
  /** Drives can be set to have none. */
  const shortNames = () => {
    mkdirSync(join(dir, "a longer name"));
    return existsSync(join(dir, "ALONGE~1"));
  };
  test.for(Object.keys(ways))("what lands in the folder counts: %s", async (way, { skip }) => {
    write(settings, "{}\n");
    commit(repo, "The owner's settings");
    const windows = way.startsWith("a name that Windows") || way.startsWith("the short name");
    if (windows && !(process.platform === "win32" && shortNames())) skip();
    ways[way]?.('{ "of": "the work" }\n');
    if (way === "a file that stands in for the owner's") {
      // The owner's own one lands there.
      const { path } = await review();
      expect(readFileSync(join(path, settings), "utf8")).toBe("{}\n");
      expect(readFileSync(join(await again(), settings), "utf8")).toBe("{}\n");
      return;
    }
    const says = way.startsWith("a name that Windows") ? "Git can't" : "changed settings that";
    await expect(review()).rejects.toThrow(says);
    await expect(again()).rejects.toThrow(says);
    // What it only just made goes again, and Git knows nothing of it either.
    expect(readdirSync(join(state, "worktrees"))).toEqual([]);
    expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
  });
  test("a link of the owner's is no change", async ({ skip }) => {
    write("skills/x/SKILL.md", "Text\n");
    mkdirSync(join(repo, ".claude"));
    git(repo, "config", "core.symlinks", "true");
    try {
      symlinkSync(join("..", "skills"), join(repo, ".claude", "skills"), "dir");
    } catch {
      skip("Windows lets nobody make one without its developer mode");
    }
    commit(repo, "A link");
    expect(await again()).toBe(join(state, "worktrees", "PS-1"));
    expect(await again()).toBe(join(state, "worktrees", "PS-1"));
  });
  test("a folder that can't be listed counts as changed", async () => {
    const path = await again();
    const closed = join(path, ".claude", "x");
    mkdirSync(closed, { recursive: true });
    const open = unlisted(closed);
    try {
      await expect(again()).rejects.toThrow(WorktreeError);
      await expect(again()).rejects.toThrow(refused(".claude/x"));
    } finally {
      open();
    }
    expect(await again()).toBe(path);
  });
  test("what is too much to compare is refused, and not read", async () => {
    write(settings, "{}\n");
    commit(repo, "The owner's settings");
    const path = await again();
    const tooMuch = "more than 1,000 files, 20 MB or 20 folders in each other";
    const inside = join(path, ".claude", "x");
    mkdirSync(join(inside, ..."a".repeat(30)), { recursive: true });
    await expect(again()).rejects.toThrow(WorktreeError);
    await expect(again()).rejects.toThrow(tooMuch);
    rmSync(inside, { recursive: true });
    // Folders at the top, and files further down.
    for (let n = 0; n < 1000; n++) mkdirSync(join(inside, `${n}`), { recursive: true });
    await expect(again()).rejects.toThrow(`Look at those of PS-1, in ${path}.`);
    rmSync(inside, { recursive: true });
    const further = join(path, "sub", ".codex");
    mkdirSync(further, { recursive: true });
    for (let n = 0; n < 1000; n++) writeFileSync(join(further, `${n}`), "");
    await expect(again()).rejects.toThrow(tooMuch);
    rmSync(further, { recursive: true });
    // It is as large as it says, without anything in it.
    truncateSync(join(path, settings), 30_000_000);
    await expect(again()).rejects.toThrow(tooMuch);
    write(settings, "{}\n", path);
    expect(await again()).toBe(path);
  });
  test(
    "a main branch that has too much itself says so, before anything is made",
    async () => {
      for (let n = 0; n < 500; n++) write(`.claude/skills/${n}/SKILL.md`, `${n}\n`);
      commit(repo, "Many skills, each in a folder");
      const says =
        "The branch main itself has more than 1,000 files, 20 MB or 20 folders in each other in .claude and the other folders with settings that agents start with, and the runner doesn't compare that many. Move what isn't a setting out of there, such as large files.";
      expect(await trees.wrong(project())).toBe(`The runner can't work in project p1. ${says}`);
      const refusal = await again().catch((error: unknown) => error);
      expect(refusal).toMatchObject({ message: says, made: false, stays: true });
      expect(git(repo, "branch", "--list", "hub/*")).toBe("");
      // One folder less is few enough.
      rmSync(join(repo, ".claude", "skills", "499"), { recursive: true });
      commit(repo, "Fewer");
      expect(await trees.wrong(project())).toBeUndefined();
      const path = await again();
      expect(await again()).toBe(path);
      write(".claude/large.bin", Buffer.alloc(21_000_000));
      commit(repo, "A large one");
      expect(await trees.wrong(project())).toContain(says);
      // In a worktree from before it's said in the same way.
      const own = Buffer.alloc(21_000_000);
      write(".claude/large.bin", own, path);
      await expect(again()).rejects.toThrow(says);
    },
    slow,
  );
  test(
    "what Git left of a worktree goes, if every file is one of the commit's",
    async () => {
      write("sub/deep/b.txt", "one\ntwo\n");
      commit(repo, "More");
      const { path, at } = await review();
      const about = { folder: repo, base: "main", key: "PS-1", id: "1", path, at };
      const made = { ...about, kind: "check" } as const;
      // One that is still a worktree, and used, stays.
      expect(await trees.remove(made, true)).toBe(false);
      if (process.platform === "win32") {
        // As it happens: a program works in there. It ends by itself if the test doesn't end it.
        const wait = "console.log('ready'); setTimeout(() => {}, 60000)";
        const child = spawn(process.execPath, ["-e", wait], { cwd: join(path, "sub", "deep") });
        await once(child.stdout, "data");
        expect(() => git(repo, "worktree", "remove", "--force", path)).toThrow();
        expect(git(repo, "worktree", "list").split("\n")).toHaveLength(1);
        expect(await trees.remove(made, true)).toBe(false);
        expect(existsSync(path)).toBe(true);
        child.kill();
        await once(child, "exit");
      } else rmSync(join(repo, ".git", "worktrees"), { recursive: true });
      mkdirSync(join(path, "sub", "deep"), { recursive: true });
      write("sub/deep/b.txt", "one\r\ntwo\r\n", path);
      for (const [name, text] of [
        ["mine.txt", "mine\n"],
        ["a.txt", "changed\n"],
        ["sub/.git", "gitdir: x\n"],
      ] as const) {
        write(name, text, path);
        expect([name, await trees.remove(made, true)]).toEqual([name, false]);
        expect(readFileSync(join(path, name), "utf8")).toBe(text);
        rmSync(join(path, name));
      }
      // Nothing is looked for behind a link, and nothing there is deleted.
      const elsewhere = join(dir, "elsewhere");
      write("a.txt", "made up\n", elsewhere);
      symlinkSync(elsewhere, join(path, "link"), "junction");
      expect(await trees.remove(made, true)).toBe(false);
      rmSync(join(path, "link"));
      expect(await trees.remove({ ...made, path: elsewhere }, true)).toBe(false);
      expect(readdirSync(elsewhere)).toEqual(["a.txt"]);
      expect(await trees.remove(made, true)).toBe(true);
      expect(existsSync(path)).toBe(false);
      symlinkSync(elsewhere, path, "junction");
      expect(await trees.remove(made, true)).toBe(false);
      expect(readdirSync(elsewhere)).toEqual(["a.txt"]);
      rmSync(path);
    },
    slow,
  );
  const work = { folder: "", base: "main", key: "PS-1", id: "1", kind: "work" } as const;
  test("a worktree that a program is still in stays whole", async ({ skip }) => {
    if (process.platform !== "win32") skip();
    write("sub/b.txt", "made up\n");
    commit(repo, "More");
    const path = await again();
    const wait = "console.log('ready'); setTimeout(() => {}, 60000)";
    const child = spawn(process.execPath, ["-e", wait], { cwd: join(path, "sub") });
    await once(child.stdout, "data");
    expect(await trees.remove({ ...work, folder: repo, path })).toBe(false);
    expect(git(path, "status", "--porcelain")).toBe("");
    expect(readFileSync(join(path, "a.txt"), "utf8")).toBe("made up\n");
    child.kill();
    await once(child, "exit");
    expect(await trees.remove({ ...work, folder: repo, path })).toBe(true);
    expect(readdirSync(join(state, "worktrees"))).toEqual([]);
  });
  test(
    "what a program does in a worktree while it's removed is kept, and gets nothing else deleted",
    async () => {
      write("sub/b.txt", "made up\n");
      commit(repo, "More");
      const path = await again();
      const made = { ...work, folder: repo, path };
      // It writes something right after the runner has looked.
      let looks = 0;
      meanwhile.does = (words) => {
        if (words.includes("--stage") && !looks++) write("late.txt", "hours of work\n", path);
      };
      expect(await trees.remove(made)).toBe(false);
      expect(looks).toBe(2);
      expect(readFileSync(join(path, "late.txt"), "utf8")).toBe("hours of work\n");
      expect(await again()).toBe(path);
      expect(await trees.remove(made)).toBe(false);
      rmSync(join(path, "late.txt"));
      // It puts a link in the place of a folder right before that is deleted, by the name it knows.
      const elsewhere = join(dir, "elsewhere");
      write("b.txt", "mine\n", elsewhere);
      const tried: boolean[] = [];
      meanwhile.deletes = () => {
        try {
          renameSync(join(path, "sub"), join(path, "old"));
          symlinkSync(elsewhere, join(path, "sub"), "junction");
          tried.push(true);
        } catch {
          tried.push(false);
        }
      };
      expect(await trees.remove(made)).toBe(true);
      expect(new Set(tried.splice(0))).toEqual(new Set([false]));
      // The same with what Git has forgotten.
      expect(await again()).toBe(path);
      rmSync(join(repo, ".git", "worktrees"), { recursive: true });
      expect(await trees.remove(made)).toBe(true);
      expect(new Set(tried)).toEqual(new Set([false]));
      expect(readFileSync(join(elsewhere, "b.txt"), "utf8")).toBe("mine\n");
      expect(readdirSync(join(state, "worktrees"))).toEqual([]);
    },
    slow,
  );
  test("what the runner was ended in the middle of is put right", async () => {
    const path = await again();
    write("late.txt", "hours of work\n", path);
    const root = join(state, "worktrees");
    // While it looked at a worktree under another name.
    renameSync(path, join(root, ".PS-1-0a1b2c3d"));
    expect(await trees.remove({ ...work, folder: repo, path })).toBe(false);
    expect(readFileSync(join(path, "late.txt"), "utf8")).toBe("hours of work\n");
    renameSync(path, join(root, ".PS-1-0a1b2c3d"));
    expect(await again()).toBe(path);
    // While it deleted one.
    write("a.txt", "made up\n", join(root, ".gone-0a1b2c3d"));
    write("HEAD", "made up\n", join(state, "git", "own-x"));
    trees = worktrees(state, true, [state, repo]);
    await vi.waitFor(() => expect(readdirSync(root)).toEqual(["PS-1"]));
    await vi.waitFor(() => expect(readdirSync(join(state, "git"))).toEqual([]));
    // While Git made one, so its files aren't all there yet.
    write("b.txt", "made up\n");
    commit(repo, "More");
    const other = join(root, "PS-2");
    git(repo, "worktree", "add", "-q", "--no-checkout", "-b", "hub/ps-2", other);
    write(".new-PS-2", "", root);
    write("a.txt", "ma", other);
    expect(await trees.work(project(), "PS-2")).toBe(other);
    expect(readFileSync(join(other, "a.txt"), "utf8")).toBe("made up\n");
    expect(git(other, "status", "--porcelain")).toBe("");
    // One for a review that nobody goes on with isn't needed any more.
    const check = trees.checkPath("PS-1", run);
    git(repo, "worktree", "add", "-q", "--no-checkout", "--detach", check);
    write(".new-PS-1-check-abcdef12", "", root);
    const about = { ...work, folder: repo, path: check, at: git(repo, "rev-parse", "main") };
    expect(await trees.remove({ ...about, kind: "check" }, true)).toBe(false);
    expect(await trees.remove({ ...about, kind: "check" })).toBe(true);
    expect(readdirSync(root).sort()).toEqual(["PS-1", "PS-2"]);
  });
  test("a worktree that the owner locked stays until it's unlocked", async () => {
    write(".gitignore", "*.env\n");
    commit(repo, "More");
    const path = await again();
    write("mine.env", "only here\n", path);
    for (const reason of [[], ["--reason", "Mine"]]) {
      git(repo, "worktree", "lock", ...reason, path);
      expect(await trees.remove({ ...work, folder: repo, path })).toBe(false);
      expect(readFileSync(join(path, "mine.env"), "utf8")).toBe("only here\n");
      git(repo, "worktree", "unlock", path);
    }
    // Also when they lock it while the runner is looking at it.
    meanwhile.does = (words) => {
      if (!words.includes("status")) return;
      meanwhile.does = () => {};
      git(repo, "worktree", "lock", path);
    };
    expect(await trees.remove({ ...work, folder: repo, path })).toBe(false);
    expect(readFileSync(join(path, "mine.env"), "utf8")).toBe("only here\n");
    git(repo, "worktree", "unlock", path);
    expect(await trees.remove({ ...work, folder: repo, path })).toBe(true);
    expect(existsSync(path)).toBe(false);
  });
  test("a worktree that was moved, or is on a disk that isn't there, is still known to Git", async () => {
    const path = await again();
    write("a.txt", "staged\n", path);
    git(path, "add", "a.txt");
    write("a.txt", "later\n", path);
    const both = (at: string) => [
      git(at, "show", ":a.txt"),
      readFileSync(join(at, "a.txt"), "utf8"),
    ];
    // All of them are away for a moment, so the runner keeps it in mind.
    renameSync(state, `${state}-away`);
    expect(await trees.remove({ ...work, folder: repo, path })).toBe(false);
    renameSync(`${state}-away`, state);
    expect(both(path)).toEqual(["staged", "later\n"]);
    // The owner moved it, and tells Git where it is now.
    const moved = join(dir, "moved");
    renameSync(path, moved);
    expect(await trees.remove({ ...work, folder: repo, path })).toBe(true);
    git(repo, "worktree", "repair", moved);
    expect(both(moved)).toEqual(["staged", "later\n"]);
  });
  test("a folder that can't be listed may hold work or settings, so nothing goes and nobody starts", async () => {
    const path = await again();
    write("mine/work.txt", "hours of work\n", path);
    const made = { ...work, folder: repo, path };
    const open = unlisted(join(path, "mine"));
    try {
      expect(git(path, "status", "--porcelain")).toBe("");
      expect(await trees.remove(made)).toBe(false);
      await expect(again()).rejects.toThrow(
        `Git can't look into everything in the worktree of PS-1, so agents could start with settings that the runner doesn't see. Run git status in ${path} to read what it says.`,
      );
    } finally {
      open();
    }
    expect(await again()).toBe(path);
    expect(await trees.remove(made)).toBe(false);
    rmSync(join(path, "mine"), { recursive: true });
    expect(await trees.remove(made)).toBe(true);
  });
  test("what Git says about a line in a list of patterns or attributes is no reason to stop", async () => {
    write(".gitattributes", "*.txt text # a comment that is none\n!a.txt text\n[attr]mine text\n");
    write("sub/.gitattributes", "[attr]other text\n");
    commit(repo, "Attributes");
    const path = await again();
    // Changed and put back, so that Git reads the file and its attributes.
    write("a.txt", "changed\n", path);
    write("a.txt", "made up\n", path);
    const { stderr } = spawnSync("git", ["-C", path, "status"], { encoding: "utf8" });
    expect(stderr).toContain("is not a valid attribute name");
    expect(stderr).toContain("not allowed: sub/.gitattributes:1");
    expect(await again()).toBe(path);
    const made = { ...work, folder: repo, path };
    const [no, cone] = [": Permission denied", "warning: disabling cone pattern matching\n"];
    // A folder can have any name, and Git may warn of something that nobody here knows.
    for (const other of [
      `warning: could not open directory 'x/'${no}`,
      `warning: could not open directory 'x is not a valid attribute name: a:1'`,
      `warning: could not open directory 'x\n${cone}/'${no}`,
      "error: made up",
      "made up",
    ]) {
      meanwhile.warns = `${cone}${other}\n`;
      await expect(again(), other).rejects.toThrow("Git can't look into everything in");
      expect([other, await trees.remove(made)]).toEqual([other, false]);
    }
    meanwhile.warns = `warning: unrecognized pattern: 'x*y'\r\n${cone}warning: ignoring overly long attributes line 1\n`;
    expect(await again()).toBe(path);
    expect(await trees.remove(made)).toBe(true);
  });
  test("a short list of files, one with a memory and long names hold no worktree up", async () => {
    write("sub/a.txt", "made up\n");
    commit(repo, "A folder");
    const ways: Record<string, (path: string) => void> = {
      // Git gives advice about it.
      short: (path) => git(path, "sparse-checkout", "set", "--cone", "--sparse-index", "sub"),
      // Git finds that it remembers the files of a folder with another name.
      memory: (path) => {
        git(path, "update-index", "--force-untracked-cache");
        expect(git(path, "status", "--porcelain")).toBe("");
      },
      // It fits, but not while the runner has the folder under a longer name to look at it.
      long: (path) => {
        const long = 255 - path.length - 1;
        const file = `${"d".repeat(24)}/`
          .repeat(9)
          .slice(0, long - 20)
          .replace(/\/$/, "d");
        write(`${file}/`.padEnd(long, "f"), "made up\n", path);
        commit(path, "A long name");
        git(repo, "merge", "-q", "hub/ps-1");
      },
    };
    for (const [how, change] of Object.entries(ways)) {
      const path = await again();
      change(path);
      expect([how, await again().catch(String)]).toEqual([how, path]);
      expect([how, await trees.remove({ ...work, folder: repo, path })]).toEqual([how, true]);
    }
  });
  test("a folder that was made again beside the worktree is named, and nothing is lost", async () => {
    const path = await again();
    write("late.txt", "hours of work\n", path);
    const aside = join(state, "worktrees", ".PS-1-0a1b2c3d");
    renameSync(path, aside);
    write("other.txt", "made up\n", path);
    const both = `There are two folders for PS-1. Its worktree is ${aside},`;
    await expect(again()).rejects.toThrow(both);
    await expect(again()).rejects.toThrow(`Another program made ${path} meanwhile.`);
    await expect(trees.remove({ ...work, folder: repo, path })).rejects.toThrow(both);
    expect(readdirSync(path)).toEqual(["other.txt"]);
    // What the message says to do is enough.
    rmSync(path, { recursive: true });
    expect(await again()).toBe(path);
    expect(readFileSync(join(path, "late.txt"), "utf8")).toBe("hours of work\n");
  });
  test("when the runner stops while it looks at what is left, that is no fault of its own", async () => {
    const path = await again();
    rmSync(join(repo, ".git", "worktrees"), { recursive: true });
    meanwhile.lists = () => trees.stop();
    await expect(trees.remove({ ...work, folder: repo, path })).rejects.toThrow(WorktreeError);
    expect(readFileSync(join(path, "a.txt"), "utf8")).toBe("made up\n");
  });
  test("Git forgets a worktree too when the runner was ended before it said so", async () => {
    const root = join(state, "worktrees");
    const known = () => git(repo, "worktree", "list", "--porcelain").includes("/PS-1\n");
    /** As it is after a crash: the worktree is on its way out already, and Git doesn't know. */
    const note = () => write(".going-PS-1", "", root);
    const crash = async () => {
      const path = await again();
      note();
      renameSync(path, join(root, ".gone-0a1b2c3d"));
      trees = worktrees(state, true, [state, repo]);
      await vi.waitFor(() => expect(readdirSync(root)).toEqual([".going-PS-1"]));
      expect(known()).toBe(true);
      return { ...work, folder: repo, path };
    };
    const ended = (made: Parameters<typeof trees.remove>[0]) => {
      note();
      return trees.remove(made);
    };
    expect(await trees.remove(await crash())).toBe(true);
    expect(readdirSync(root)).toEqual([]);
    expect(known()).toBe(false);
    git(repo, "branch", "-d", "hub/ps-1");
    // When Git can't do it right now, the runner asks once more later.
    const path = await again();
    meanwhile.fails = (words) => words.includes("remove");
    expect(await trees.remove({ ...work, folder: repo, path })).toBe(false);
    expect([existsSync(path), known()]).toEqual([false, true]);
    meanwhile.fails = () => false;
    expect(await trees.remove({ ...work, folder: repo, path })).toBe(true);
    expect([readdirSync(root), known()]).toEqual([[], false]);
    // Not one that the owner locked, and not when a commit or a submodule may be nowhere else.
    const made = await crash();
    git(repo, "worktree", "lock", made.path);
    expect(await ended(made)).toBe(true);
    expect(known()).toBe(true);
    git(repo, "worktree", "unlock", made.path);
    const modules = join(repo, ".git", "worktrees", "PS-1", "modules");
    mkdirSync(modules);
    expect(await ended(made)).toBe(true);
    expect(known()).toBe(true);
    rmSync(modules, { recursive: true });
    const more = git(repo, "commit-tree", "-p", "main", "-m", "Only here", "main^{tree}");
    git(repo, "update-ref", "refs/heads/hub/ps-1", more);
    expect(await ended(made)).toBe(true);
    expect(known()).toBe(true);
    git(repo, "update-ref", "refs/heads/hub/ps-1", "main");
    expect(await ended(made)).toBe(true);
    expect(known()).toBe(false);
  });
  test("a coordinator's folder goes in the same way, unless something was put in it", async () => {
    const deleted: string[] = [];
    meanwhile.deletes = (path) => deleted.push(path);
    const path = await trees.empty(run, true);
    write("mine.txt", "mine\n", path);
    await trees.leave(run);
    expect(readdirSync(path).sort()).toEqual([".git", "mine.txt"]);
    rmSync(join(path, "mine.txt"));
    expect(deleted).toEqual([]);
    // Also while the runner stops, since nobody would do it later.
    trees.stop();
    await trees.leave(run);
    expect(existsSync(path)).toBe(false);
    expect(deleted.length).toBeGreaterThan(0);
  });
  test("settings in another repository inside the worktree count too", async () => {
    const path = await again();
    git(dir, "clone", "-q", repo, join(path, "lib"));
    write("lib/.claude/CLAUDE.md", "Text\n", path);
    expect(await again()).toBe(path);
    write("lib/.claude/settings.json", "{}\n", path);
    await expect(again()).rejects.toThrow(refused("lib/.claude/settings.json"));
    rmSync(join(path, "lib", ".claude"), { recursive: true });
    write("lib/.mcp.json", "{}\n", path);
    await expect(again()).rejects.toThrow(refused("lib/.mcp.json"));
    rmSync(join(path, "lib", ".mcp.json"));
    // Anywhere in there, also where that one leaves it out, and in a repository that is in it itself.
    write("lib/.gitignore", "web\ninner\n", path);
    git(path, "init", "-q", join(path, "lib", "inner"));
    for (const name of ["lib/web/.claude/settings.json", "lib/inner/deep/.mcp.json"]) {
      write(name, "{}\n", path);
      await expect(again()).rejects.toThrow(refused(name));
      rmSync(join(path, name));
    }
    expect(await again()).toBe(path);
    // A link in there is fine as long as it stays in there.
    const link = (to: string, name: string) => symlinkSync(to, join(path, name), "junction");
    link(join(path, "lib", "web"), "lib/inner/web");
    expect(await again()).toBe(path);
    write(settings, "{}\n", join(dir, "elsewhere"));
    link(join(dir, "elsewhere"), "lib/inner/out");
    await expect(again()).rejects.toThrow(refused("lib/inner/out"));
    rmSync(join(path, "lib", "inner", "out"));
    link(join(path, "lib", ".git"), "lib/inner/out");
    await expect(again()).rejects.toThrow(refused("lib/inner/out"));
    rmSync(join(path, "lib", "inner", "out"));
    // Nor may the whole of it be somewhere else.
    git(dir, "init", "-q", join(dir, "elsewhere"));
    link(join(dir, "elsewhere"), "other");
    await expect(again()).rejects.toThrow(refused("other"));
    rmSync(join(path, "other"));
    if (process.platform !== "win32") {
      // It counts for its settings too, without a repository. The owner's own link is fine, and so is one
      // to a file.
      rmSync(join(dir, "elsewhere", ".git"), { recursive: true });
      link(join(dir, "elsewhere"), "other");
      await expect(again()).rejects.toThrow(refused("other"));
      symlinkSync(join(dir, "elsewhere"), join(repo, "other"));
      commit(repo, "A link of the owner");
      expect(await again()).toBe(path);
      rmSync(join(path, "other"));
      link(join(dir, "elsewhere", settings), "other");
      expect(await again()).toBe(path);
      rmSync(join(path, "other"));
      // One that only the work has committed isn't the owner's.
      link(join(dir, "elsewhere"), "mine");
      git(path, "add", "mine");
      git(path, "commit", "-qm", "A link of the work", "--", "mine");
      await expect(again()).rejects.toThrow(refused("mine"));
      git(path, "rm", "-q", "mine");
      git(path, "commit", "-qm", "Without it", "--", "mine");
      expect(await again()).toBe(path);
    }
    const deep = `lib/${"x/".repeat(21)}`;
    mkdirSync(join(path, deep), { recursive: true });
    await expect(again()).rejects.toThrow("can't look through lib, in");
  });
  test("a submodule that was filled is looked through as well", async () => {
    const allow = ["-c", "protocol.file.allow=always"];
    for (const name of ["lib", "tools"]) {
      const shared = join(dir, name);
      git(repo, "clone", "-q", repo, shared);
      git(shared, "config", "user.name", "Test");
      git(shared, "config", "user.email", "test@example.invalid");
      write(name === "tools" ? settings : "shared.txt", "{}\n", shared);
      commit(shared, "Shared");
      git(repo, ...allow, "submodule", "add", "-q", shared, name);
    }
    commit(repo, "Two submodules");
    const path = await again();
    expect(await again()).toBe(path);
    git(path, ...allow, "submodule", "update", "--init", "-q", "lib");
    expect(await again()).toBe(path);
    write("lib/web/.claude/settings.json", "{}\n", path);
    await expect(again()).rejects.toThrow(
      `Somebody filled the submodule lib, in ${path}, and it has settings that agents start with: lib/web/.claude/settings.json. Empty that submodule first, with git submodule deinit lib.`,
    );
    // Git does that only with -f when something in there is nowhere else, and says so.
    expect(() => git(path, "submodule", "deinit", "lib")).toThrow("use '-f' to discard them");
    git(path, "submodule", "deinit", "-f", "lib");
    expect(await again()).toBe(path);
    // One that has settings of its own is refused as it is, and there the command is enough.
    git(path, ...allow, "submodule", "update", "--init", "-q", "tools");
    await expect(again()).rejects.toThrow("with git submodule deinit tools.");
    git(path, "submodule", "deinit", "tools");
    expect(await again()).toBe(path);
  });
  test("what the computer refuses ends work on that one item, and nothing else", async () => {
    const about = { ...work, folder: repo, path: await again() };
    const denied = Object.assign(Error("EPERM: not permitted"), { code: "EPERM" });
    const all = () => [again(), trees.check(project(), "PS-1", run), trees.remove(about)];
    meanwhile.does = () => {
      throw denied;
    };
    for (const one of await Promise.allSettled(all()))
      expect(one).toMatchObject({ reason: expect.any(WorktreeError) });
    // Anything else is a fault of the runner's own, and that isn't hidden.
    meanwhile.does = () => {
      throw TypeError("made up");
    };
    for (const one of await Promise.allSettled(all()))
      expect(one).toMatchObject({ reason: expect.any(TypeError) });
  });
  test("a refusal also ends when something was another for a moment only", async () => {
    const time = new Date(1_700_000_000_000);
    for (const [name, good, other] of [
      ["info/attributes", "# Mine\n", "* ident\n"],
      ["config", readFileSync(join(repo, ".git", "config"), "utf8"), "[x]\n"],
    ] as const) {
      const file = join(repo, ".git", name);
      const put = (text: string) => {
        writeFileSync(file, text);
        utimesSync(file, time, time);
      };
      mkdirSync(dirname(file), { recursive: true });
      put(good);
      const before = await trees.stand(project(), "PS-1");
      expect(await trees.stand(project(), "PS-1")).toBe(before);
      put(other);
      put(good);
      expect(await trees.stand(project(), "PS-1")).not.toBe(before);
    }
  });
  /** Commits a file just as it is said here, whatever Git would make of it. */
  const exactly = (name: string, text: string) =>
    git(repo, "update-index", "--add", "--cacheinfo", `100644,${blob(text)},${name}`);
  const starts = async () => {
    const path = await again();
    expect(await again()).toBe(path);
    const { path: reviewed } = await review();
    git(repo, "worktree", "remove", "--force", reviewed);
    return path;
  };
  test(
    "a submodule among the settings is no change, and what is put in there is one",
    async () => {
      write(settings, "{}\n");
      commit(repo, "The owner's settings");
      const shared = join(dir, "shared");
      git(repo, "clone", "-q", repo, shared);
      const [name, allow] = [".claude/skills/shared", "protocol.file.allow=always"];
      git(repo, "-c", allow, "submodule", "add", "-q", shared, name);
      git(repo, "commit", "-q", "-m", "Shared skills");
      const path = await starts();
      expect(readdirSync(join(path, name))).toEqual([]);
      write(`${name}/SKILL.md`, "Text\n", path);
      await expect(again()).rejects.toThrow(
        `The runner can't compare what is in ${name}, in ${path}, because that is a submodule. Empty the folder first.`,
      );
      rmSync(join(path, name, "SKILL.md"));
      // An empty folder in the place of the owner's own file is no submodule.
      rmSync(join(path, settings));
      mkdirSync(join(path, settings));
      await expect(again()).rejects.toThrow(refused(settings));
      rmSync(join(path, settings), { recursive: true });
      write(settings, "{}\n", path);
      expect(await again()).toBe(path);
    },
    slow,
  );
  const kinds = {
    "an ident": ["ident", "# $Id$\n", Buffer.from('# $Id: "of": "the work" $\n')],
    "an encoding": [
      "text working-tree-encoding=UTF-16LE-BOM eol=crlf",
      "one\ntwo\n",
      Buffer.from("\ufeffone\r\nthree\r\n", "utf16le"),
    ],
    "both line ends": ["text eol=crlf", "one\r\ntwo\n", Buffer.from("one\r\nthree\r\n")],
  } as const;
  test.for(Object.keys(kinds) as (keyof typeof kinds)[])(
    "a file that Git writes in another way is no change: %s",
    { timeout: slow },
    async (kind) => {
      const [attribute, text, changed] = kinds[kind];
      const name = ".claude/hooks/run.ps1";
      write(".gitattributes", `*.ps1 ${attribute}\n`);
      commit(repo, "Attributes");
      exactly(name, text);
      git(repo, "commit", "-q", "-m", "A hook");
      const path = await starts();
      const own = readFileSync(join(path, name));
      expect(own.equals(Buffer.from(text))).toBe(false);
      for (const other of [changed, Buffer.from(own.subarray(0, -1))]) {
        write(name, other, path);
        await expect(again()).rejects.toThrow(refused(name));
      }
      write(name, own, path);
      expect(await again()).toBe(path);
      // Nor does another file count under the hash of the owner's.
      git(repo, "worktree", "remove", "--force", path);
      forge(at(`main:${name}`), blob(text.replace("two", "six").replace("# ", "# six ")));
      await expect(again()).rejects.toThrow(refused(name));
      expect(readdirSync(join(state, "worktrees"))).toEqual([]);
    },
  );
  test("nor do other .gitattributes count under the hash of the owner's", async () => {
    write(settings, "{}\n");
    write(".gitattributes", "# Nothing yet\n");
    commit(repo, "The owner's settings");
    forge(at("main:.gitattributes"), blob("*.json working-tree-encoding=UTF-16LE-BOM\n"));
    await expect(again()).rejects.toThrow(refused(settings));
    await expect(review()).rejects.toThrow(refused(settings));
  });
  test(
    "only the owner's .gitattributes say how a file of theirs is written",
    async () => {
      write(settings, '{ "of": "the owner" }\n');
      commit(repo, "The owner's settings");
      const evil = ".claude/* working-tree-encoding=UTF-16LE-BOM\n";
      const path = await again();
      write(".gitattributes", evil, path);
      // Not with the settings, which Git would read in the new way and write down differently.
      git(path, "add", ".gitattributes");
      git(path, "commit", "-q", "-m", "Attributes");
      await expect(review()).rejects.toThrow(refused(settings));
      git(repo, "worktree", "remove", "--force", path);
      git(repo, "branch", "-D", "hub/ps-1");
      // Git's own settings can name another file for them.
      write("attributes", evil, dir);
      git(repo, "config", "core.attributesFile", slash(join(dir, "attributes")));
      await expect(again()).rejects.toThrow(/^The runner can't tell .*attributes has a say in/);
      git(repo, "config", "--unset", "core.attributesFile");
      write(".git/info/attributes", `# Mine\n${evil}`);
      await expect(review()).rejects.toThrow(
        `The runner can't tell whether the work changed ${settings}, because .git/info/attributes in the project has a say in how Git writes files. Move what it says to .gitattributes on main.`,
      );
      expect(readdirSync(join(state, "worktrees"))).toEqual([]);
      write(".git/info/attributes", "# Mine\n");
      await starts();
    },
    slow,
  );
  const sparse = {
    "by folders": ["--cone", "x"],
    "by patterns": ["--no-cone", "/x/"],
    "all but some": ["--no-cone", "/*", "!/.*", "!/z/"],
    // As it was done before Git had a command for it.
    "written by hand": [],
  } as const;
  test.for(Object.keys(sparse) as (keyof typeof sparse)[])(
    "settings are there too in a sparse checkout, and compared: %s",
    { timeout: slow },
    async (way) => {
      const deep = "z/a/.codex/config.toml";
      for (const name of [settings, ".mcp.json", "x/y.txt", "z/b/y.txt", deep]) write(name, "{}\n");
      commit(repo, "The owner's settings");
      if (sparse[way].length) git(repo, "sparse-checkout", "set", ...sparse[way]);
      else {
        write(".git/info/sparse-checkout", "/x/\n");
        git(repo, "config", "core.sparseCheckout", "true");
        git(repo, "read-tree", "-mu", "HEAD");
      }
      const own = () =>
        ["config", "config.worktree", "info/sparse-checkout"].map((name) => {
          const file = join(repo, ".git", name);
          return existsSync(file) && readFileSync(file, "utf8");
        });
      const before = own();
      expect(existsSync(join(repo, settings))).toBe(false);
      const path = await starts();
      const out = (...names: string[]) => names.filter((name) => !existsSync(join(path, name)));
      // The rest stays out, and nothing seems to be changed.
      const all = [settings, ".mcp.json", deep, "x/y.txt"];
      expect(out(...all, "z/b/y.txt")).toEqual(["z/b/y.txt"]);
      expect(git(path, "status", "--porcelain")).toBe("");
      // They stay when Git looks at it anew, as in a merge, also ones that come later.
      write(".codex/config.toml", "\n");
      git(repo, "add", "--sparse", ".codex");
      git(repo, "commit", "-q", "-m", "More settings");
      git(path, "merge", "-q", "main");
      git(path, "sparse-checkout", "reapply");
      expect(out(...all, ".codex/config.toml", "z/b/y.txt")).toEqual(["z/b/y.txt"]);
      expect(await again()).toBe(path);
      // The owner's own folder is as it was.
      expect(own()).toEqual(before);
      expect(existsSync(join(repo, settings))).toBe(false);

      write(settings, '{ "of": "the work" }\n', path);
      await expect(again()).rejects.toThrow(refused(settings));
      git(path, "commit", "-q", "-a", "-m", "Its settings");
      await expect(review()).rejects.toThrow(refused(settings));
      git(path, "reset", "-q", "--hard", "HEAD~");
      expect(await again()).toBe(path);
      // An agent can leave them out as well, and then the owner's limits are gone.
      git(path, "sparse-checkout", "set", "--no-cone", "/x/");
      await expect(again()).rejects.toThrow(
        `The sparse checkout in ${path} leaves out ${settings}, which agents start with.`,
      );
    },
  );
  test(
    "what comes with a folder of a sparse checkout counts, also by its short name",
    async ({ skip }) => {
      if (!(process.platform === "win32" && shortNames())) skip();
      for (const name of ["web/.claude/CLAUDE.md", "web/.mcp.json", "src/b.txt"])
        write(name, "{}\n");
      commit(repo, "The owner's settings");
      const evil = tree({ "settings.json": blob('{ "of": "the work" }\n') });
      const web = {
        ".claude": at("main:web/.claude"),
        ".mcp.json": at("main:web/.mcp.json"),
        "CLAUDE~1": evil,
      };
      const all = { src: at("main:src"), web: tree(web) };
      git(repo, "branch", "hub/ps-1", made(tree(all), "main"));
      // For web/.mcp.json, Git adds all of web.
      git(repo, "sparse-checkout", "set", "--cone", "src");
      await expect(review()).rejects.toThrow(refused("web/.claude/settings.json"));
      await expect(again()).rejects.toThrow(refused("web/.claude/settings.json"));
      expect(readdirSync(join(state, "worktrees"))).toEqual([]);
    },
    slow,
  );
  test(
    "the project says what its settings are, and not a repository that a worktree leads to",
    async () => {
      write(settings, '{ "of": "the owner" }\n');
      commit(repo, "The owner's settings");
      const path = await again();
      // It has the same commits, and other attributes under the name of a folder in there.
      const other = join(dir, "other");
      cpSync(join(repo, ".git"), other, { recursive: true });
      const there = (input: string, ...args: string[]) =>
        execFileSync("git", ["--git-dir", other, ...args], { input })
          .toString("utf8")
          .trim();
      const own = at("main:.claude");
      const evil = there("* working-tree-encoding=UTF-16LE-BOM\n", "hash-object", "-w", "--stdin");
      const lines = `100644 blob ${evil}\t.gitattributes\n${there("", "ls-tree", own)}\n`;
      const objects = [own, there(lines, "mktree")].map((hash) =>
        join(other, "objects", hash.slice(0, 2), hash.slice(2)),
      ) as [string, string];
      const text = readFileSync(objects[1]);
      chmodSync(objects[0], 0o666);
      writeFileSync(objects[0], text);
      write(settings, Buffer.from('\ufeff{ "of": "the owner" }\n', "utf16le"), path);
      await expect(again()).rejects.toThrow(refused(settings));
      const link = readFileSync(join(path, ".git"), "utf8");
      // Windows writes over no hidden file, so it has to go first.
      const lead = (text: string) => {
        rmSync(join(path, ".git"));
        write(".git", text, path);
      };
      lead(`gitdir: ${slash(other)}\n`);
      const elsewhere = "The worktree of PS-1 doesn't lead to the project any more.";
      await expect(again()).rejects.toThrow(elsewhere);
      // Only the part that all worktrees share is the project's, and the list of files is another's.
      const part = join(dir, "part");
      cpSync(join(repo, ".git", "worktrees", "PS-1"), part, { recursive: true });
      write("commondir", `${slash(join(repo, ".git"))}\n`, part);
      lead(`gitdir: ${slash(part)}\n`);
      await expect(again()).rejects.toThrow(elsewhere);
      const about = { path, folder: repo, base: "main", key: "PS-1", id: "1" };
      expect(await trees.remove({ ...about, kind: "work" })).toBe(false);
      expect(existsSync(path)).toBe(true);
      // The message says what helps.
      git(repo, "worktree", "repair");
      expect(readFileSync(join(path, ".git"), "utf8")).toBe(link);
      await expect(again()).rejects.toThrow(refused(settings));
      write(settings, '{ "of": "the owner" }\n', path);
      expect(await again()).toBe(path);
    },
    slow,
  );
  /** The longest time in which nothing else had a turn. */
  const longest = async (what: () => Promise<unknown>) => {
    let [last, most] = [performance.now(), 0];
    const turn = () => {
      const now = performance.now();
      [last, most] = [now, Math.max(most, now - last)];
    };
    const timer = setInterval(turn, 10);
    try {
      await what();
      turn();
    } finally {
      clearInterval(timer);
    }
    return most;
  };
  /** Nothing comes out of it for five seconds, and then it ends. */
  const pipe = async () => {
    const path =
      process.platform === "win32" ? `//./pipe/made-up-${randomUUID()}` : join(dir, "pipe");
    const server = `require("node:net").createServer((one) => {
      one.on("error", () => {});
      setTimeout(() => one.destroy(), 5000);
    }).listen(process.argv[1], () => console.log("ready"))`;
    if (process.platform !== "win32") execFileSync("mkfifo", [path]);
    const child =
      process.platform === "win32"
        ? spawn(process.execPath, ["-e", server, path])
        : spawn("sh", ["-c", 'echo ready; sleep 5; : > "$0"', path]);
    await once(child.stdout, "data");
    return { path, end: () => child.kill() };
  };
  test(
    "files of attributes hold up nothing, whatever an agent makes of them",
    async () => {
      write(settings, "{}\n");
      commit(repo, "The owner's settings");
      const path = await again();
      write(settings, "{ }\n", path);
      const own = ".git/info/attributes";
      const quick = async (why: string) =>
        expect(await longest(() => expect(again()).rejects.toThrow(why))).toBeLessThan(2000);
      for (const end of ["\n", "\r"]) {
        write(own, end.repeat(90_000));
        await quick(refused(settings));
      }
      const untold = `The runner can't tell whether the work changed ${settings}, in ${path}, because`;
      // One that is too long isn't read, and Git passes over a mark at the start.
      for (const text of ["#".repeat(100_001), "\ufeff.claude/* ident\n"]) {
        write(own, text);
        await quick(`${untold} .git/info/attributes in the project has a say`);
      }
      rmSync(join(repo, own));
      write("attributes", "\r".repeat(90_000), dir);
      git(repo, "config", "core.attributesFile", slash(join(dir, "attributes")));
      await quick(refused(settings));
      const { path: name, end } = await pipe();
      try {
        git(repo, "config", "core.attributesFile", slash(name));
        await quick(`${untold} ${slash(name)} has a say`);
      } finally {
        end();
      }
    },
    slow,
  );
  test("the runner doesn't look for a worktree on another computer", async ({ skip }) => {
    if (process.platform !== "win32") skip();
    const path = await again();
    git(repo, "worktree", "add", "-q", "--detach", join(dir, "far"));
    // A path like one on another computer that nobody has to wait for.
    const far = "//./made-up/PS-1";
    write(".git/worktrees/far/gitdir", `${far}/.git\n`);
    expect(git(repo, "worktree", "list", "--porcelain")).toContain(`worktree ${far}\n`);
    const looked = vi.spyOn(realpathSync, "native");
    try {
      expect(await again()).toBe(path);
      expect(looked.mock.calls.filter(([one]) => /^[\\/]{2}/.test(String(one)))).toEqual([]);
      expect(looked).toHaveBeenCalled();
    } finally {
      looked.mockRestore();
    }
  });
  test("nothing is written through a link in a worktree that is used again", async () => {
    write(settings, "{}\n");
    commit(repo, "The owner's settings");
    git(repo, "sparse-checkout", "set", "--no-cone", "/a.txt");
    const path = await again();
    rmSync(join(path, ".claude"), { recursive: true });
    const elsewhere = join(dir, "elsewhere");
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, join(path, ".claude"), "junction");
    git(path, "update-index", "--skip-worktree", settings);
    await expect(again()).rejects.toThrow(refused(".claude"));
    expect(readdirSync(elsewhere)).toEqual([]);
  });
  test("a folder that is only a link counts as one that was changed", async () => {
    write(settings, "{}\n");
    commit(repo, "The owner's settings");
    const path = await again();
    write("settings.json", "{}\n", join(dir, "elsewhere"));
    rmSync(join(path, ".claude"), { recursive: true });
    symlinkSync(join(dir, "elsewhere"), join(path, ".claude"), "junction");
    await expect(again()).rejects.toThrow(refused(".claude"));
  });
  test("what is behind a link isn't read", async () => {
    write(".claude/hooks/run.sh", "exit 0\n");
    commit(repo, "The owner's settings");
    const path = await again();
    const elsewhere = join(dir, "elsewhere");
    write("run.sh", "", elsewhere);
    // It would be too much to read.
    truncateSync(join(elsewhere, "run.sh"), 30_000_000);
    const hooks = join(path, ".claude", "hooks");
    rmSync(hooks, { recursive: true });
    symlinkSync(elsewhere, hooks, "junction");
    await expect(again()).rejects.toThrow(refused(".claude/hooks"));
  });
  test("settings further down behind a link count as changed as well", async () => {
    write(".claude/settings.json", "{}\n", join(dir, "elsewhere"));
    const path = await again();
    // A link without any settings behind it is none of the runner's business.
    mkdirSync(join(dir, "plain"));
    symlinkSync(join(dir, "plain"), join(path, "plain"), "junction");
    expect(await again()).toBe(path);
    for (const at of [["sub"], ["sub", "deep"], ["sub", ".claude"]]) {
      const link = join(path, ...at);
      mkdirSync(join(link, ".."), { recursive: true });
      const to = join(dir, "elsewhere", at.at(-1) === ".claude" ? ".claude" : "");
      symlinkSync(to, link, "junction");
      await expect(again(), at.join("/")).rejects.toThrow(
        "changed settings that agents start with: sub",
      );
      rmSync(join(path, "sub"), { recursive: true });
    }
    expect(await again()).toBe(path);
  });
  test("which files are settings", () => {
    for (const name of [
      ...[".claude/settings.json", ".Claude/skills/x/SKILL.md", ".claude", ".mcp.json"],
      ...[".codex/config.toml", ".codex/rules/x.rules", ".agents/skills/x/SKILL.md"],
      ...[".gemini/settings.json", "apps/web/.claude/skills/x/SKILL.md", ".MCP.json"],
      ...[".claude/commands/CLAUDE.md", ".claude/skills/AGENTS.md/SKILL.md"],
      ...[".claude/CLAUDE.md/.claude/settings.json", ".claude/worktrees/x/.claude/settings.json"],
      ...[".claude/agent-memory/x/.claude/settings.json", ".claude/agent-memory/x/run.js"],
      ...[".claude/worktrees/x/a.txt", ".claude/scheduled_tasks.json"],
    ])
      expect([name, isSettings(name)]).toEqual([name, true]);
    for (const name of [
      ...["CLAUDE.md", "AGENTS.md", ".claude/CLAUDE.md", ".claude/AGENTS.md", "docs/AGENTS.md"],
      ...[".claude/agent-memory/x/MEMORY.md", ".claude/agent-memory-local/x/MEMORY.md"],
      ...["claude/settings.json", "my.claude/x", ".claudeignore", "mcp.json", "x.mcp.json"],
    ])
      expect([name, isSettings(name)]).toEqual([name, false]);
    const was = new Map([[".mcp.json", "1"]]);
    const other = changedSettings([was], new Map([[".mcp.json", "2"]]));
    expect(other).toEqual({ changed: [".mcp.json"], unsure: [], unread: false });
    expect(changedSettings([was, new Map()], new Map()).changed).toEqual([]);
  });
});
