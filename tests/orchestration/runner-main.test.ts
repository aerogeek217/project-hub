import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { ofWindows } from "../../apps/runner/find";
import { programEnv } from "../../apps/runner/keys";
import { endCommand, system } from "../../apps/runner/processes";
import { emptyState, lockState, writeState } from "../../apps/runner/state";
import { evilMark, git, until, type World, world } from "./fixtures/runnerWorld";

/*
 * The runner as the owner starts it (B122): built into one file, as its own process, with made-up
 * agents and Hub's real rules over its real channel. Here it is really killed.
 */
const slow = 30_000;
const build = mkdtempSync(join(tmpdir(), "hub-runner-built-"));
const script = join(build, "runner.cjs");
beforeAll(() => {
  buildSync({
    entryPoints: ["apps/runner/main.ts"],
    ...{ bundle: true, platform: "node", target: "node24", format: "cjs", outfile: script },
  });
});
afterAll(() => rmSync(build, { recursive: true, force: true }));

/** Starts it with settings that differ from the world's in some fields, `under` another program. */
function begin(
  w: World,
  flags: string[] = ["--no-limit"],
  more: object = {},
  node: string[] = [],
  under: string[] = [],
) {
  const file = join(w.dir, `settings-${crypto.randomUUID()}.json`);
  writeFileSync(file, JSON.stringify({ ...w.settings, ...more }));
  const words = [...under, process.execPath, ...node, script, "--settings", file, ...flags];
  const child = spawn(words[0] ?? "", words.slice(1), {
    // Without this computer's own keys, since the runner names each one that it leaves out.
    env: {
      ...programEnv(process.env, false).env,
      ...{ OPENAI_API_KEY: "made-up-value", PROJECT_HUB_KEY: "made-up-value" },
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const said = { out: "", err: "" };
  child.stdout.on("data", (chunk) => {
    said.out += chunk;
  });
  child.stderr.on("data", (chunk) => {
    said.err += chunk;
  });
  const over = new Promise<number | null>((done) => child.once("close", done));
  return { child, said, over };
}

test(
  "a dry run says what it would do and leaves nothing, and bad settings start nothing (B122)",
  async () => {
    const w = await world();
    for (const name of ["GH_TOKEN", "GITHUB_TOKEN"]) vi.stubEnv(name, "made-up-value");
    try {
      const id = w.add();
      const state = join(w.dir, "never made");
      const dry = begin(w, ["--dry-run"], { state });
      expect(await dry.over, dry.said.err).toBe(0);
      expect(dry.said.out).toContain(`${w.key(id)}: would start a worker (claude)`);
      // Which key was left out is said by its name, and never with its value.
      expect(dry.said.out).toContain("OPENAI_API_KEY");
      expect(dry.said.out).toContain("because no run needs them: PROJECT_HUB_KEY");
      expect(dry.said.out + dry.said.err).not.toMatch(/made-up-value|ExperimentalWarning/);
      expect(dry.said.out).not.toMatch(evilMark);
      expect(existsSync(state)).toBe(false);
      const { claude } = w.settings.services;
      const services = { claude: { ...claude, args: ["--dangerously-skip-permissions"] } };
      const loose = begin(w, ["--no-limit"], { services });
      expect(await loose.over).toBe(2);
      expect(loose.said.err).toContain("switches permissions off");
      const projects = [{ id: w.id, folder: join(w.dir, "plans") }];
      const nowhere = begin(w, ["--no-limit"], { projects });
      expect(await nowhere.over).toBe(2);
      expect(nowhere.said.err).toContain("isn't a Git repository");
      expect(w.reports.runs()).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
      await w.close();
    }
  },
  slow,
);

test(
  "a project that can't be used is left out with a reason, and the others start (PH-176)",
  async () => {
    const w = await world();
    try {
      const id = w.add();
      const there = w.add({}, w.other);
      const folder = join(w.dir, "another");
      cpSync(w.repo, folder, { recursive: true });
      git(folder, "config", "includeIf.onbranch:x.path", "more");
      const projects = [
        { id: w.other, folder },
        { id: w.id, folder: w.repo },
      ];
      const left = `Left out: The runner can't work in project ${w.other}. The project's .git/config has an includeIf, and the runner can't see what that would start. Take it out of there first. Once that's right, start the runner again.`;
      const dry = begin(w, ["--dry-run"], { projects });
      expect(await dry.over, dry.said.err).toBe(0);
      expect(dry.said.out).toContain(left);
      expect(dry.said.out).toContain("1 project, at most");
      expect(dry.said.out).toContain(`${w.key(id)}: would start a worker (claude)`);
      expect(dry.said.out).toContain(
        `${w.key(there, w.other)}: would not start, because its project is left out for now.`,
      );
      w.everyone({ exit: 1 });
      const real = begin(w, ["--once", "--for", "1h"], { projects });
      expect(await real.over, real.said.err).toBe(0);
      expect(real.said.out).toContain(left);
      expect(w.reports.runs()).toMatchObject([{ item: id, state: "failed" }]);
      // Without any project there is nothing to do.
      const none = begin(w, ["--no-limit"], { projects: projects.slice(0, 1) });
      expect(await none.over).toBe(2);
      expect(none.said.err).toContain("has an includeIf");
    } finally {
      await w.close();
    }
  },
  slow,
);

test.skipIf(process.platform !== "win32")(
  "without its programs in PATH nothing starts, whatever is in the folder one is in (B212)",
  async () => {
    const w = await world();
    const before = process.cwd();
    const path = process.env.PATH;
    try {
      const id = w.add();
      for (const name of ["claude.exe", "git.exe"])
        copyFileSync(ofWindows("whoami.exe"), join(w.repo, name));
      // Windows leaves the folder out by itself with this one.
      vi.stubEnv("NoDefaultCurrentDirectoryInExePath", undefined);
      process.chdir(w.repo);
      const services = { claude: { command: ["claude"], grantFile: w.grants.Runner } };
      vi.stubEnv("PATH", `.;${w.repo};${path}`);
      const dry = begin(w, ["--dry-run"]);
      expect(await dry.over, dry.said.err).toBe(0);
      expect(dry.said.out).toContain(`${w.key(id)}: would start`);
      vi.stubEnv("PATH", ".");
      const noGit = begin(w);
      expect(await noGit.over).toBe(2);
      expect(noGit.said.err).toContain("git isn't in any folder on your PATH. Install Git");
      const none = begin(w, ["--no-limit"], { services });
      expect(await none.over).toBe(2);
      expect(none.said.err).toContain(
        "claude isn't in any folder on your PATH. Put the full path of its .exe in services.claude.command",
      );
      expect(w.reports.runs()).toEqual([]);
    } finally {
      process.chdir(before);
      vi.unstubAllEnvs();
      await w.close();
    }
  },
  slow,
);

test(
  "really killed after a claim, it goes on with the same run, and Ctrl-C lets go (B122)",
  async () => {
    const w = await world();
    const started: ReturnType<typeof begin>[] = [];
    const go = (flags?: string[]) => {
      const one = begin(w, flags);
      started.push(one);
      return one;
    };
    try {
      const id = w.add();
      const first = go();
      const [agent] = await w.agents(1);
      if (!agent) throw Error(first.said.err);
      expect(await w.claims(agent.run, id)).toMatchObject({ ok: true });
      // A second one for the same folder doesn't start.
      const second = go();
      expect(await second.over).toBe(3);
      expect(second.said.err).toContain("already uses this state folder");
      expect(await system.startedAt(agent.pid)).toBeDefined();
      first.child.kill("SIGKILL");
      await first.over;
      // Its agent goes on without it, except on Windows, which ends it together with the runner.
      const goesOn = (await system.startedAt(agent.pid)) !== undefined;
      expect(goesOn).toBe(process.platform !== "win32");
      const third = go();
      const again = await until(() => {
        const one = w.shown(agent.run);
        return one && one.pid !== agent.pid && one;
      }, "the run to start again");
      await w.agents(1);
      expect(await system.startedAt(agent.pid)).toBeUndefined();
      expect(third.said.out).toContain("was interrupted");
      expect(w.reports.runs()).toMatchObject([{ run: agent.run, state: "running" }]);
      expect(w.item(id).lease).not.toBeNull();
      // Windows has no signal that one program can send another to end in its own time. There the
      // owner's Ctrl-C does it, which a test can't press.
      if (process.platform === "win32") return;
      third.child.kill("SIGTERM");
      expect(await third.over, third.said.err).toBe(0);
      expect(await system.startedAt(again.pid)).toBeUndefined();
      expect(w.item(id).lease).toBeNull();
      expect(w.reports.runs()).toMatchObject([{ run: agent.run, state: "stopped" }]);
      // Once: it looks, waits for what it started, and ends.
      w.everyone({ exit: 1 });
      const once = go(["--once", "--for", "1h"]);
      expect(await once.over, once.said.err).toBe(0);
      expect(w.reports.runs().map((r) => r.state)).toEqual(["failed", "stopped"]);
      expect(once.said.out).toContain("ended with an error");
    } finally {
      for (const { child } of started) child.kill("SIGKILL");
      await w.close();
    }
  },
  slow,
);

test(
  "its last lines name what an agent left running, which goes on (PH-120)",
  async () => {
    const w = await world();
    let left: number[] = [];
    try {
      const id = w.add();
      w.everyone({ apart: true, exit: 0 });
      const { over, said } = begin(w, ["--once", "--for", "1h"]);
      const code = await over;
      const [run = ""] = w.reports.runs().map((r) => r.run);
      left = JSON.parse(readFileSync(join(w.plans, `${run}.apart`), "utf8")) as number[];
      const [own, lost] = left;
      const last = said.out.trim().split("\n");
      expect(last.pop()).toMatch(/ Stopped\.$/);
      // This computer may have others that nobody can tell from it.
      expect(last.pop()).toMatch(new RegExp(`can't tell whether an agent .*\\(${lost}\\)`));
      if (process.platform === "win32") {
        const its = `${w.key(id)}: node.exe (${own}), which its agent started, is still running.`;
        expect(last.pop()).toContain(`${its} To end it, type: taskkill /F /T /PID ${own}`);
        expect(code).toBe(1);
      }
      for (const pid of left) expect(await system.startedAt(pid)).toBeTypeOf("number");
    } finally {
      for (const pid of left) process.kill(pid, "SIGKILL");
      await w.close();
    }
  },
  slow,
);

test(
  "without one clear limit it is refused before anything is read or written (B165)",
  async () => {
    const w = await world();
    try {
      const id = w.add();
      const state = join(w.dir, "never made");
      const refused = async (flags: string[], more: object = { state }) => {
        const { over, said } = begin(w, flags, more);
        expect(await over).toBe(2);
        expect(said.out).toBe("");
        for (const example of ["--for 3h ", "--until 23:30 ", "--no-limit "])
          expect(said.err).toContain(`\n  ${example}`);
        expect(existsSync(state)).toBe(false);
        return said.err.split("\n")[0];
      };
      const needs = "The runner starts only when you say how long it may run.";
      expect(await refused([])).toBe(needs);
      expect(await refused(["--once"])).toBe(needs);
      expect(await refused(["--forget"])).toBe(needs);
      // Not even the settings are read: these switch permissions off, and nothing says so yet.
      const { claude } = w.settings.services;
      const args = ["--dangerously-skip-permissions"];
      expect(await refused([], { state, services: { claude: { ...claude, args } } })).toBe(needs);
      expect(await refused(["--for", "3h", "--no-limit"])).toContain("Give only one of");
      expect(await refused(["--for", "-3h"])).toContain("--for -3h isn't a length of time");
      expect(await refused(["--until", "2020-01-01 07:00"])).toContain("is over already");
      // A dry run needs none, takes one, and says when a real start would refuse it.
      expect(await refused(["--dry-run", "--for", "soon"])).toContain("--for soon isn't");
      const dry = begin(w, ["--dry-run", "--once", "--for", "3h"], { state });
      expect(await dry.over, dry.said.err).toBe(0);
      expect(dry.said.out).toMatch(/The runner would stop at \d\d:\d\d.*, in 3 hours\./);
      expect(dry.said.out).toContain(`${w.key(id)}: would start a worker (claude)`);
      expect(existsSync(state)).toBe(false);
      expect(w.asked.length + w.reports.runs().length).toBe(0);
    } finally {
      await w.close();
    }
  },
  slow,
);

/** A clock for a runner of its own that the test moves, and whose timers know nothing of that. */
function sleeper(w: World, more = "") {
  const [file, clock] = [join(w.dir, "hours"), join(w.dir, "clock.cjs")];
  writeFileSync(
    clock,
    `const now = Date.now.bind(Date), { readFileSync } = require("node:fs");
const hours = () => { try { return Number(readFileSync(${JSON.stringify(file)}, "utf8")); } catch { return 0; } };
Date.now = () => now() + hours() * 3600e3;
${more}`,
  );
  return {
    node: ["--require", clock],
    moves: (hours: number) => writeFileSync(file, String(hours)),
  };
}
// Windows has no gentle way to end another program, so there this would wait for the 20 seconds.
test.skipIf(process.platform === "win32")(
  "it ends its runs when the computer wakes after its time, and leaves with 0 (B165)",
  async () => {
    const w = await world();
    let runner: ReturnType<typeof begin> | undefined;
    try {
      const id = w.add();
      const { node, moves } = sleeper(w);
      runner = begin(w, ["--for", "3h"], {}, node);
      const [agent] = await w.agents(1);
      if (!agent) throw Error(runner.said.err);
      expect(runner.said.out).toMatch(/The runner stops at \d\d:\d\d.*, in 3 hours\./);
      expect(await w.claims(agent.run, id)).toMatchObject({ ok: true });
      moves(9);
      expect(await runner.over, runner.said.err).toBe(0);
      expect(runner.said.out).toContain("The time is up. Stopping the runs and releasing");
      expect(runner.said.out).toMatch(/Stopped\.\n$/);
      expect(await system.startedAt(agent.pid)).toBeUndefined();
      expect(w.item(id).lease).toBeNull();
      expect(w.reports.runs()).toMatchObject([{ run: agent.run, state: "stopped" }]);
    } finally {
      runner?.child.kill("SIGKILL");
      await w.close();
    }
  },
  slow,
);

test.skipIf(process.platform === "win32")(
  "an agent that can't be ended keeps neither the runner nor the terminal, and is named (B165)",
  async () => {
    const w = await world();
    let runner: ReturnType<typeof begin> | undefined;
    try {
      const id = w.add();
      // The system ends no program for this runner, and once its time is up a second lasts long.
      const { node, moves } = sleeper(
        w,
        `const kill = process.kill.bind(process);
process.kill = (pid, signal) => pid < 0 || kill(pid, signal);
const { setTimeout: later } = globalThis;
let gone = 0;
globalThis.setTimeout = (run, ms, ...more) => later(() => { if (hours() > 0) gone += 9 * ms; run(); }, ms, ...more);
const before = Date.now;
Date.now = () => before() + gone;`,
      );
      runner = begin(w, ["--for", "3h"], {}, node);
      const { said } = runner;
      const [agent] = await w.agents(1);
      if (!agent) throw Error(said.err);
      expect(await w.claims(agent.run, id)).toMatchObject({ ok: true });
      // First the clock is set back, which gives the runner no more time.
      moves(-24);
      await until(() => said.out.includes("This computer's clock was set back"), "the word of it");
      moves(9);
      expect(await runner.over, said.err).toBe(1);
      expect(said.out).toContain(
        `${w.key(id)}: its agent couldn't be ended and may still be working, so its claim stays. To end it yourself, type: ${endCommand(agent.pid)}\n`,
      );
      expect(said.out).toMatch(/Stopped\.\n$/);
      expect(await system.startedAt(agent.pid)).toBeDefined();
      expect(spawnSync("sh", ["-c", endCommand(agent.pid)]).status).toBe(0);
      // Neither does it say that all is well when it can't write its file.
      mkdirSync(join(w.state, "runner.json.tmp"));
      const full = begin(w, ["--once", "--for", "3h"]);
      expect(await full.over, full.said.err).toBe(1);
      expect(full.said.out).toContain("The runner can't write its file");
      expect(w.reports.runs()).toHaveLength(1);
    } finally {
      runner?.child.kill("SIGKILL");
      await w.close();
    }
  },
  slow,
);

test.skipIf(process.platform === "win32")(
  "closing its window ends the runs and releases their claims (B165)",
  async () => {
    const w = await world();
    const runner = begin(w);
    try {
      const id = w.add();
      const [agent] = await w.agents(1);
      if (!agent) throw Error(runner.said.err);
      expect(await w.claims(agent.run, id)).toMatchObject({ ok: true });
      // Nobody reads its words any more.
      runner.child.stdout.destroy();
      runner.child.stderr.destroy();
      runner.child.kill("SIGHUP");
      expect(await runner.over).toBe(0);
      expect(w.item(id).lease).toBeNull();
      expect(await system.startedAt(agent.pid)).toBeUndefined();
      expect(w.reports.runs()).toMatchObject([{ run: agent.run, state: "stopped" }]);
    } finally {
      runner.child.kill("SIGKILL");
      await w.close();
    }
  },
  slow,
);

test.skipIf(process.platform === "win32")(
  "a second Ctrl-C names an agent that nobody can say anything about before it leaves (B165)",
  async () => {
    const w = await world();
    const agent = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
    let runner: ReturnType<typeof begin> | undefined;
    try {
      const ids = [w.add(), w.add()];
      const { pid = 0 } = agent;
      // Of the second one not even a number was written down.
      const runs = ids.map((id, i) => ({
        ...{ run: crypto.randomUUID(), role: "worker" as const, service: "claude" as const },
        ...{ projectId: w.id, id, key: w.key(id), tries: 0, at: Date.now() },
        ...(i ? {} : { pid }),
      }));
      writeState(w.state, { ...emptyState(), runs });
      const [bin, asked] = [join(w.dir, "bin"), join(w.dir, "asked")];
      mkdirSync(bin);
      writeFileSync(join(bin, "ps"), `#!/bin/sh\n: > '${asked}'\nexec sleep 30\n`, { mode: 0o755 });
      runner = begin(w, ["--for", "1h"], {}, [], ["env", `PATH=${bin}:${process.env.PATH}`]);
      await until(() => existsSync(asked), "the look");
      runner.child.kill("SIGINT");
      await until(() => runner?.said.out.includes("Stopping."), "the word");
      runner.child.kill("SIGINT");
      expect(await runner.over).toBe(130);
      const [first = "", second = ""] = ids.map(
        (id) =>
          `${w.key(id)}: it isn't certain that its last agent has ended, so its claim stays. To make sure, restart the computer.`,
      );
      expect(runner.said.out).toContain(
        `${first} Or, if process ${pid} is still that agent, type: ${endCommand(pid)}\n`,
      );
      expect(runner.said.out).toContain(`${second}\n`);
      expect(await system.startedAt(pid)).toBeTypeOf("number");
    } finally {
      runner?.child.kill("SIGKILL");
      agent.kill("SIGKILL");
      await w.close();
    }
  },
  slow,
);

/**
 * Gives a program a terminal of its own, with what is typed there on the input. On a Mac a terminal
 * whose program has ended reads as empty, and an older Python goes on waiting for the input then.
 */
const terminal = [
  "python3",
  "-c",
  "import os, pty, sys\ndef read(fd):\n  data = os.read(fd, 1024)\n  if not data: raise OSError\n  return data\npty.spawn(sys.argv[1:], read)",
];
const hasTerminal =
  process.platform !== "win32" && spawnSync("python3", ["-c", "import pty"]).status === 0;
test.skipIf(!hasTerminal)(
  "a terminal that is held with Ctrl-S doesn't hold the time (B165)",
  async () => {
    const w = await world();
    const { node, moves } = sleeper(w);
    w.add();
    w.add();
    const services = { claude: { ...w.settings.services.claude, atOnce: 2 } };
    const runner = begin(w, ["--for", "3h"], { atOnce: 2, services }, node, terminal);
    try {
      const [agent, other] = await w.agents(2);
      if (!agent || !other) throw Error(runner.said.err);
      await until(() => runner.said.out.split("started a worker").length > 2, "its words");
      runner.child.stdin.write("\x13");
      // It has something to say while the terminal takes nothing, and only then its time is up.
      w.does(other.run, { exit: 1 });
      const ended = () => w.reports.runs().some(({ state }) => state === "failed");
      await until(ended, "the end of one");
      expect(runner.said.out).not.toContain("ended with an error");
      moves(9);
      await until(() => {
        const lock = lockState(w.state);
        lock?.free();
        return lock;
      }, "the end");
      expect(await system.startedAt(agent.pid)).toBeUndefined();
      expect(runner.said.out).not.toContain("The time is up");
      runner.child.stdin.write("\x11");
      await runner.over;
      expect(runner.said.out).toMatch(/ended with an error[\s\S]*The time is up[\s\S]*Stopped\./);
    } finally {
      runner.child.kill("SIGKILL");
      await w.close();
    }
  },
  slow,
);

test.skipIf(process.platform === "win32")(
  "after a crash nothing of the last agent goes on unseen beside the next one (B165)",
  async () => {
    const w = await world();
    const started: ReturnType<typeof begin>[] = [];
    const go = (flags?: string[]) => {
      const one = begin(w, flags);
      started.push(one);
      return one;
    };
    const runs = async (pid: number) => typeof (await system.startedAt(pid)) === "number";
    try {
      const id = w.add();
      const key = w.key(id);
      // Each agent starts a program that doesn't end when it is asked to.
      w.everyone({ child: true });
      const crash = async (runner: ReturnType<typeof begin>, before?: number) => {
        const agent = await until(() => {
          const one = w.reports.runs()[0] && w.shown(w.reports.runs()[0]?.run ?? "");
          return one && one.pid !== before && one;
        }, "an agent");
        await w.agents(1);
        const file = join(w.plans, `${agent.run}.child`);
        const child = await until(() => existsSync(file) && Number(readFileSync(file, "utf8")));
        // Its number is written down by now.
        const state = join(w.state, "runner.json");
        await until(() => JSON.parse(readFileSync(state, "utf8")).runs[0]?.began, "its start");
        runner.child.kill("SIGKILL");
        await runner.over;
        rmSync(file);
        return { agent, child };
      };
      const first = await crash(go());
      expect(await runs(first.child)).toBe(true);
      // The agent is still there, so what it started is known to be the runner's.
      const second = go();
      const last = await crash(second, first.agent.pid);
      expect(await runs(first.agent.pid)).toBe(false);
      expect(await runs(first.child)).toBe(false);
      expect(second.said.out).not.toContain("may still be running");
      // This time the agent has ended before the next start, and only a number is left to go by.
      process.kill(last.agent.pid, "SIGKILL");
      w.everyone({});
      const third = go(["--for", "1h"]);
      await until(() => third.said.out.includes("started a worker"), "the next agent");
      const end = endCommand(last.agent.pid);
      expect(third.said.out).toMatch(/something its last agent started[\s\S]*put back in line/);
      expect(third.said.out).toContain(
        `${key}: something its last agent started may still be running. To end it, type: ${end}\n`,
      );
      expect(await runs(last.child)).toBe(true);
      expect(spawnSync("sh", ["-c", end]).status).toBe(0);
      await until(async () => !(await runs(last.child)), "the end of it");
      third.child.kill("SIGTERM");
      expect(await third.over).toBe(0);
    } finally {
      for (const { child } of started) child.kill("SIGKILL");
      await w.close();
    }
  },
  slow,
);

test.skipIf(!hasTerminal)(
  "Ctrl-Z in a real terminal doesn't halt it, and Ctrl-\\ ends it like Ctrl-C (B165)",
  async () => {
    const w = await world();
    // Only a shell with jobs, as in a terminal window, halts a program at Ctrl-Z.
    const shell = [...terminal, "bash", "--norc", "-ic", '"$@"; echo "left with $?"', "bash"];
    const id = w.add();
    const runner = begin(w, ["--for", "3h"], {}, [], shell);
    const { said, child } = runner;
    try {
      const [agent] = await w.agents(1);
      if (!agent) throw Error(said.err);
      expect(await w.claims(agent.run, id)).toMatchObject({ ok: true });
      await until(() => said.out.includes("started a worker"), "its words");
      child.stdin.write("\x1a");
      await until(() => said.out.includes("The runner can't be paused. To stop it, press Ctrl-C."));
      expect(await system.startedAt(agent.pid)).toBeDefined();
      child.stdin.write("\x1c");
      await until(() => said.out.includes("left with"), "the end");
      expect(said.out).toMatch(/releasing their claims[\s\S]*Stopped\.[\s\S]*left with 0/);
      expect(await system.startedAt(agent.pid)).toBeUndefined();
      expect(w.item(id).lease).toBeNull();
    } finally {
      child.kill("SIGKILL");
      await w.close();
    }
  },
  slow,
);
