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
function begin(w: World, flags: string[] = [], more: object = {}) {
  const file = join(w.dir, `settings-${crypto.randomUUID()}.json`);
  writeFileSync(file, JSON.stringify({ ...w.settings, ...more }));
  const child = spawn(process.execPath, [script, "--settings", file, ...flags], {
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
      const loose = begin(w, [], { services });
      expect(await loose.over).toBe(2);
      expect(loose.said.err).toContain("switches permissions off");
      const nowhere = begin(w, [], { projects: [{ id: w.id, folder: join(w.dir, "plans") }] });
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
      const once = go(["--once"]);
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
