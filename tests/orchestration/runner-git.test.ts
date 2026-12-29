import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { changedSettings, isSettings } from "../../apps/runner/agentFiles";
import { gitEnv, gitWords, programsIn } from "../../apps/runner/git";
import { worktrees } from "../../apps/runner/worktrees";
import { git } from "./fixtures/runnerWorld";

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
      ...[".claude/CLAUDE.md/.claude/settings.json"],
    ])
      expect([name, isSettings(name)]).toEqual([name, true]);
    for (const name of [
      ...["CLAUDE.md", "AGENTS.md", ".claude/CLAUDE.md", ".claude/AGENTS.md", "docs/AGENTS.md"],
      ...["claude/settings.json", "my.claude/x", ".claudeignore", "mcp.json", "x.mcp.json"],
    ])
      expect([name, isSettings(name)]).toEqual([name, false]);
    const was = new Map([[".mcp.json", "1"]]);
    expect(changedSettings([was], new Map([[".mcp.json", "2"]]))).toEqual([".mcp.json"]);
    expect(changedSettings([was, new Map()], new Map())).toEqual([]);
  });
});
