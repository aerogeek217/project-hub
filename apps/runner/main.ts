#!/usr/bin/env node
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { realHub } from "./hub";
import { preview, Runner } from "./loop";
import { system } from "./processes";
import { programEnv, turnPrefix } from "./programs";
import { readSettings, type Service, type Settings, SettingsError } from "./settings";
import { emptyState, lockState, makeFolders, readState, StateError } from "./state";
import { type Worktrees, worktrees } from "./worktrees";

/**
 * hub-runner (B122, B123, ADR 0065): asks Hub what is next and starts one fresh agent session for
 * each item, in a worktree of its own. The owner starts it and stops it. See docs/runner.md.
 */
const usage = `Usage:
  hub-runner --settings <file> --dry-run
  hub-runner --settings <file> [--once] [--forget]

Asks Hub what is next, and starts a fresh agent session for each item. Hub has to be open.
  --settings  Your settings file. docs/runner.md has an example.
  --dry-run   Say what would start and why the rest would not. Changes nothing.
  --once      Look once, wait for the runs that started, and stop.
  --forget    Try again what was left alone after too many tries.
Stop it with Ctrl-C. That stops the runs and releases their claims. A second Ctrl-C ends them at once.
`;
const say = (line: string) => {
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  process.stdout.write(`${time}  ${line}\n`);
};
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** What has to be right before anything starts, in the owner's words. */
async function wrongWith(settings: Settings, trees: Pick<Worktrees, "wrong">) {
  for (const project of settings.projects) {
    const wrong = await trees.wrong(project);
    if (wrong) return wrong;
  }
  return undefined;
}
function introduce(settings: Settings) {
  const names = Object.keys(settings.services) as Service[];
  const { left } = programEnv(process.env, settings.allowKeys);
  if (left.length)
    say(`Left out of what is started, so that no run is billed by use: ${left.join(", ")}.`);
  if (settings.turn && !turnPrefix(settings.turn))
    say(
      "Heavy jobs of the agents don't take turns. On Windows that needs the runner to be started with Node 24.",
    );
  say(
    `${settings.projects.length === 1 ? "1 project" : `${settings.projects.length} projects`}, at most ${settings.atOnce} at once, with ${names.join(" and ")}.`,
  );
}

async function main(argv: string[]): Promise<number> {
  let given: ReturnType<typeof read>;
  try {
    given = read(argv);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n\n${usage}`);
    return 2;
  }
  if (given.help || !given.settings) {
    process.stdout.write(usage);
    return given.help ? 0 : 2;
  }
  const settings = readSettings(resolve(given.settings));
  if (given["dry-run"]) {
    const wrong = await wrongWith(settings, worktrees(settings.state, false));
    if (wrong) throw new SettingsError(wrong);
    introduce(settings);
    const state = given.forget ? emptyState() : readState(settings.state);
    for (const line of await preview({ settings, hub: realHub, now: Date.now }, state)) say(line);
    return 0;
  }
  makeFolders(settings.state);
  const lock = lockState(settings.state);
  if (!lock) {
    process.stderr.write("A runner already uses this state folder. Stop it first.\n");
    return 3;
  }
  try {
    return await run(settings, given);
  } finally {
    lock.free();
  }
}
const read = (args: string[]) =>
  parseArgs({
    args,
    options: {
      settings: { type: "string" },
      "dry-run": { type: "boolean" },
      once: { type: "boolean" },
      forget: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  }).values;

async function run(settings: Settings, given: { once?: boolean; forget?: boolean }) {
  const trees = worktrees(settings.state);
  const wrong = await wrongWith(settings, trees);
  if (wrong) throw new SettingsError(wrong);
  const runner = new Runner({
    settings,
    hub: realHub,
    system,
    trees,
    now: Date.now,
    env: process.env,
    say,
    wait,
  });
  let asked = 0;
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  const onSignal = () => {
    asked++;
    if (asked === 1) {
      say("Stopping. The runs are stopped and their claims released.");
      // At once, so that a pass that goes on starts nothing more. An error of it shows below.
      runner.stop().catch(() => undefined);
      return;
    }
    // Said twice: the next start takes up what this leaves.
    runner.kill();
    process.exit(130);
  };
  for (const name of signals) process.on(name, onSignal);
  introduce(settings);
  try {
    await runner.recover();
    if (given.forget) runner.forget();
    if (!asked) await runner.pass();
    if (given.once) runner.accepting = false;
    while (!asked && !(given.once && !runner.running)) {
      const before = Date.now();
      await wait(1000);
      // A computer that slept stopped the programs too.
      const slept = Date.now() - before - 1000;
      if (slept > 30_000) runner.slept(slept);
      runner.tick();
      if (Date.now() >= runner.due) await runner.pass();
    }
    if (given.once && !asked) await runner.pass();
  } finally {
    // Also after an error of its own, so that nothing is left running without a runner.
    await runner.stop();
    for (const name of signals) process.off(name, onSignal);
  }
  say("Stopped.");
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const plain = error instanceof SettingsError || error instanceof StateError;
    const text = error instanceof Error ? error.message : "unknown";
    process.stderr.write(plain ? `${text}\n` : `The runner stopped on an error: ${text}\n`);
    process.exitCode = plain ? 2 : 1;
  },
);
