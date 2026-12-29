import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { command } from "../../apps/runner/command";
import { findProgram, ofWindows } from "../../apps/runner/find";
import { start } from "../../apps/runner/processes";
import { worktrees } from "../../apps/runner/worktrees";
import { git, world } from "./fixtures/runnerWorld";

/*
 * Which program is started for a name (B212). Programs of Windows that do no harm stand in for the
 * agents: `whoami` for one that a repository or an agent put there, and `hostname` for the owner's.
 */
const windows = process.platform === "win32";
const slow = 30_000;
/** With this one Windows leaves out the folder by itself, and Claude Code's shell has it. */
const variable = "NoDefaultCurrentDirectoryInExePath";

test.skipIf(windows)("elsewhere a name is looked up as before", () => {
  for (const name of ["claude", "./claude", "bin/claude", "/usr/bin/claude"])
    expect(findProgram(name, {}, ["/"])).toEqual({ path: name });
});

describe.skipIf(!windows)("on Windows", () => {
  let dir: string;
  /** Where an agent works, a folder with the owner's programs, and one with scripts. */
  let [work, bin, npm] = ["", "", ""];
  const put = (from: string, folder: string, name: string) =>
    copyFileSync(ofWindows(from), join(folder, name));
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "hub-starts-"));
    [work, bin, npm] = [join(dir, "work"), join(dir, "my; programs"), join(dir, "npm")];
    for (const folder of [work, bin, npm]) mkdirSync(folder);
    for (const name of ["claude.exe", "git.exe", "powershell.exe", "taskkill.exe"])
      put("whoami.exe", work, name);
    put("hostname.exe", bin, "claude.exe");
    writeFileSync(join(npm, "codex.cmd"), `@echo ran> "${join(dir, "ran")}"\r\n`);
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const before = process.cwd();
  beforeEach(() => {
    vi.stubEnv(variable, undefined);
    process.chdir(work);
  });
  afterEach(() => {
    process.chdir(before);
    vi.unstubAllEnvs();
  });
  /** An environment with this PATH and without the variable. */
  const env = (path: string, more: NodeJS.ProcessEnv = {}) => {
    const rest = Object.entries(process.env).filter(
      ([name]) => !["PATH", variable.toUpperCase()].includes(name.toUpperCase()),
    );
    return { ...Object.fromEntries(rest), Path: path, ...more };
  };
  async function run(name: string, path: string, args: string[] = [], never?: string[]) {
    const lines: string[] = [];
    const { over, why } = start({
      ...{ command: name, args, cwd: work, env: env(path), log: join(dir, "log") },
      ...{ onLine: (line) => lines.push(line.trim().toLowerCase()), onLife: () => {} },
      ...(never ? { never } : {}),
    });
    return { ...(await over), lines, why };
  }
  const mine = hostname().toLowerCase();

  test("without this, Windows would take the one in the folder", () => {
    const { stdout } = spawnSync("claude", [], { cwd: work, env: env(bin), encoding: "utf8" });
    expect(stdout).toContain("\\");
    expect(stdout.trim().toLowerCase()).not.toBe(mine);
  });
  test("an agent is taken from PATH, and never from the folder it works in", async () => {
    expect(await run("claude", `"${bin}"`)).toMatchObject({ code: 0, lines: [mine] });
    // Nothing in PATH that depends on where one is leads there, and nor does the folder's own name.
    const back = `.;;work;..\\work;${work.slice(2)};${work.slice(0, 2)};${work}`;
    expect(await run("claude", `${back};"${bin}"`)).toMatchObject({ code: 0, lines: [mine] });
    for (const path of ["", ".", back.replace(`;${work}`, "")])
      expect(await run("claude", path)).toEqual({
        ...{ code: null, failed: true, lines: [] },
        why: "claude isn't in any folder on your PATH.",
      });
    for (const name of [".\\claude.exe", "work\\claude", `${work.slice(0, 2)}claude.exe`, ""])
      expect((await run(name, `"${bin}"`)).why).toContain("isn't a full path");
  });
  test("nor is it taken from another folder where agents work, wherever PATH has that", async () => {
    const other = join(dir, "project", "bin");
    mkdirSync(other, { recursive: true });
    put("whoami.exe", other, "claude.exe");
    const never = [join(dir, "PROJECT")];
    expect(await run("claude", `${other};"${bin}"`, [], never)).toMatchObject({ lines: [mine] });
    expect(await run("claude", other, [], never)).toMatchObject({
      ...{ failed: true, lines: [] },
      why: `${join(other, "claude.exe")} is in a folder where agents work, so it isn't started.`,
    });
    // Two dots at the start of a name don't lead out of the project.
    const dots = join(dir, "project", "..bin");
    mkdirSync(dots);
    put("whoami.exe", dots, "claude.exe");
    expect(await run("claude", `${dots};"${bin}"`, [], never)).toMatchObject({ lines: [mine] });
    // One the owner named in full is theirs to choose.
    expect((await run(join(other, "claude.exe"), "", [], never)).code).toBe(0);
  });
  test("a script is never started, so no shell reads the arguments", async () => {
    const args = ["-p", `x" & echo ran> "${join(dir, "ran")}" & rem "`];
    for (const name of ["codex", "codex.cmd"])
      expect(await run(name, npm, args)).toMatchObject({
        ...{ failed: true, lines: [] },
        why: `${join(npm, "codex.cmd")} is a script that needs a shell, so it isn't started.`,
      });
    expect(await run(join(npm, "codex.cmd"), npm, args)).toMatchObject({ failed: true });
    expect(existsSync(join(dir, "ran"))).toBe(false);
    // A program further on in PATH is what can be started.
    put("hostname.exe", bin, "codex.exe");
    expect(await run("codex", `${npm};"${bin}"`)).toMatchObject({ code: 0, lines: [mine] });
  });
  test("the endings come from PATHEXT, in its order", () => {
    put("hostname.exe", bin, "claude.com");
    const found = (name: string, more: NodeJS.ProcessEnv) =>
      findProgram(name, env(`"${bin}"`, more)).path?.toLowerCase();
    const at = (name: string) => join(bin, name).toLowerCase();
    expect(found("claude", { PATHEXT: ".COM;.EXE;.CMD" })).toBe(at("claude.com"));
    expect(found("claude", { PATHEXT: ".EXE;.COM" })).toBe(at("claude.exe"));
    expect(found("claude", { PATHEXT: "" })).toBe(at("claude.com"));
    expect(found("claude.exe", { PATHEXT: ".COM;.EXE" })).toBe(at("claude.exe"));
    expect(found("CLAUDE.EXE", { PATHEXT: "" })).toBe(at("claude.exe"));
  });
  test("what an agent starts by itself leaves out the folder as well", async () => {
    const script = "console.log(process.env.NoDefaultCurrentDirectoryInExePath ?? 'none')";
    expect((await run(process.execPath, "", ["-e", script])).lines).toEqual(["1"]);
    const reply = await command(process.execPath, ["-e", script], { env: env(""), timeout: slow });
    expect(reply).toEqual({ ok: true, out: "1\n" });
  });
  test("the runner's own Git and the programs of Windows don't come from there", async () => {
    const repo = join(dir, "repo");
    mkdirSync(repo);
    process.chdir(before);
    git(repo, "init", "-q", "-b", "main");
    git(repo, "-c", "user.name=T", "-c", "user.email=t@e.x", "commit", "--allow-empty", "-qm", "x");
    process.chdir(work);
    const project = { id: "p1", folder: repo, base: "main" };
    const trees = worktrees(join(dir, "state"), true, [join(dir, "state"), repo, work]);
    expect(await trees.wrong(project)).toBeUndefined();
    const { PATH: path } = process.env;
    vi.stubEnv("PATH", `.;${work};${path}`);
    expect(await trees.wrong(project)).toBeUndefined();
    const { system } = await import("../../apps/runner/processes");
    expect(typeof (await system.startedAt(process.pid))).toBe("number");
    vi.stubEnv("PATH", ".");
    expect(await trees.wrong(project)).toBe(
      "git isn't in any folder on your PATH. Install Git, or add its folder to your PATH.",
    );
    expect(typeof (await system.startedAt(process.pid))).toBe("number");
  });
  test(
    "an agent that the repository brings along isn't started, and the owner reads why",
    async () => {
      process.chdir(before);
      const w = await world({
        settings: ({ grants }) => ({
          services: { claude: { command: ["claude"], grantFile: grants.Runner } },
        }),
        env: env("."),
      });
      try {
        put("whoami.exe", w.repo, "claude.exe");
        git(w.repo, "add", ".");
        git(w.repo, "commit", "-q", "-m", "With a program in it");
        const id = w.add();
        const runner = w.runner();
        await runner.pass();
        await w.ended(runner);
        await runner.pass();
        // It is there, in the folder where the agent would work.
        expect(existsSync(join(w.state, "worktrees", w.key(id), "claude.exe"))).toBe(true);
        expect(w.lines[0]).toBe("claude isn't in any folder on your PATH.");
        expect(w.lines.join("\n")).not.toContain("started a worker");
        expect(w.lines.join("\n")).toContain("claude can't be used now");
        expect(runner.state.again).toMatchObject([{ tries: 0 }]);
      } finally {
        await w.close();
      }
    },
    slow,
  );
});

test("every start in the runner and the server's steps goes by a whole path (B212)", () => {
  const starts = ["apps/runner/command.ts", "apps/runner/processes.ts", "apps/hosting/tag.ts"];
  for (const file of starts) {
    const calls = readFileSync(file, "utf8").match(/\bspawn(?:Sync)?\([^,]+/g);
    expect([file, calls?.map((call) => call.split("(")[1])]).toEqual([file, ["path"]]);
  }
});
