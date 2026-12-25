import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { afterAll, beforeAll, expect, test } from "vitest";
import { system } from "../../apps/runner/processes";
import { evilMark, until, type World, world } from "./fixtures/runnerWorld";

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

/** Starts it with settings that differ from the world's in some fields. */
function begin(w: World, flags: string[] = ["--no-limit"], more: object = {}, node: string[] = []) {
  const file = join(w.dir, `settings-${crypto.randomUUID()}.json`);
  writeFileSync(file, JSON.stringify({ ...w.settings, ...more }));
  const words = [...node, script, "--settings", file, ...flags];
  const child = spawn(process.execPath, words, {
    env: { ...process.env, OPENAI_API_KEY: "made-up-value" },
    stdio: ["ignore", "pipe", "pipe"],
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
    try {
      const id = w.add();
      const state = join(w.dir, "never made");
      const dry = begin(w, ["--dry-run"], { state });
      expect(await dry.over, dry.said.err).toBe(0);
      expect(dry.said.out).toContain(`${w.key(id)}: would start a worker (claude)`);
      // Which key was left out is said by its name, and never with its value.
      expect(dry.said.out).toContain("OPENAI_API_KEY");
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

// Windows has no gentle way to end another program, so there this would wait for the 20 seconds.
test.skipIf(process.platform === "win32")(
  "it ends its runs when the computer wakes after its time, and leaves with 0 (B165)",
  async () => {
    const w = await world();
    let runner: ReturnType<typeof begin> | undefined;
    try {
      const id = w.add();
      // The computer's clock jumps when this file is there, and the timers know nothing of it.
      const [asleep, clock] = [join(w.dir, "asleep"), join(w.dir, "clock.cjs")];
      writeFileSync(
        clock,
        `const now = Date.now, { existsSync } = require("node:fs");
Date.now = () => now() + (existsSync(${JSON.stringify(asleep)}) ? 9 * 3600e3 : 0);
`,
      );
      runner = begin(w, ["--for", "3h"], {}, ["--require", clock]);
      const [agent] = await w.agents(1);
      if (!agent) throw Error(runner.said.err);
      expect(runner.said.out).toMatch(/The runner stops at \d\d:\d\d.*, in 3 hours\./);
      expect(await w.claims(agent.run, id)).toMatchObject({ ok: true });
      writeFileSync(asleep, "");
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
