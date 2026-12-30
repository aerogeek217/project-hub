import { execFileSync } from "node:child_process";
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
  ] as const)
    git(repo, "config", name, value);
  write("a.txt", "made up\n");
  commit(repo, "Start");
  trees = worktrees(state, true, [state, repo]);
});
afterEach(() => {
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
  test("what it can't switch off starts nothing, and the owner reads why", async () => {
    git(repo, "config", "includeIf.onbranch:hub/ps-1.path", "more");
    const includes = "has an includeIf, and the runner can't see what that would start";
    await expect(trees.work(project(), "PS-1")).rejects.toThrow(includes);
    expect(await trees.wrong(project())).toContain(includes);
    git(repo, "config", "--unset", "includeIf.onbranch:hub/ps-1.path");
    git(repo, "config", "filter.a=b.smudge", says("smudge"));
    await expect(trees.work(project(), "PS-1")).rejects.toThrow("can't switch off “a=b”");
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
  test("a folder that is only a link counts as one that was changed", async () => {
    write(settings, "{}\n");
    commit(repo, "The owner's settings");
    const path = await again();
    write("settings.json", "{}\n", join(dir, "elsewhere"));
    rmSync(join(path, ".claude"), { recursive: true });
    symlinkSync(join(dir, "elsewhere"), join(path, ".claude"), "junction");
    await expect(again()).rejects.toThrow(refused(".claude"));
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
    expect(changedSettings([was], new Map([[".mcp.json", "2"]]))).toEqual([".mcp.json"]);
    expect(changedSettings([was, new Map()], new Map())).toEqual([]);
  });
});
