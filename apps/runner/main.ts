#!/usr/bin/env node
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { drive } from "./drive";
import { realHub } from "./hub";
import {
  clockTime,
  joinLimits,
  LimitError,
  limitExamples,
  limitLine,
  readLimit,
  timeKeeper,
} from "./limit";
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
  hub-runner --settings <file> --for 3h [--once] [--forget]
  hub-runner --settings <file> --until 23:30 [--once] [--forget]
  hub-runner --settings <file> --no-limit [--once] [--forget]

Asks Hub what is next, and starts a fresh agent session for each item. Hub has to be open.
  --settings  Your settings file. docs/runner.md has an example.
  --dry-run   Say what would start and why the rest would not. Changes nothing.
  --for       Stop after this long, such as 3h, 45m or 1h30m.
  --until     Stop the next time the clock says this, such as 23:30, or at "2026-12-26 07:00".
  --no-limit  Go on until you stop it.
  --once      Look once, wait for the runs that started, and stop. It stops at its time too.
  --forget    Try again what was left alone after too many tries.
When its time is up, or with Ctrl-C, it stops the runs and releases their claims.
A second Ctrl-C ends the runs at once.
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
  // Before anything is read or opened. A dry run needs no limit, but one that is wrong is said there.
  const began = Date.now();
  const end = readLimit(given, began);
  if (given["dry-run"]) {
    const settings = readSettings(resolve(given.settings));
    const wrong = await wrongWith(settings, worktrees(settings.state, false));
    if (wrong) throw new SettingsError(wrong);
    introduce(settings);
    if (end !== undefined) say(limitLine(end, began, true));
    const state = given.forget ? emptyState() : readState(settings.state);
    for (const line of await preview({ settings, hub: realHub, now: Date.now }, state)) say(line);
    return 0;
  }
  if (end === undefined)
    throw new LimitError("The runner starts only when you say how long it may run.");
  const settings = readSettings(resolve(given.settings));
  makeFolders(settings.state);
  const lock = lockState(settings.state);
  if (!lock) {
    process.stderr.write("A runner already uses this state folder. Stop it first.\n");
    return 3;
  }
  try {
    return await run(settings, given, end);
  } finally {
    lock.free();
  }
}
const read = (args: string[]) =>
  parseArgs({
    args: joinLimits(args),
    options: {
      settings: { type: "string" },
      "dry-run": { type: "boolean" },
      for: { type: "string", multiple: true },
      until: { type: "string", multiple: true },
      "no-limit": { type: "boolean" },
      once: { type: "boolean" },
      forget: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  }).values;

async function run(settings: Settings, given: { once?: boolean; forget?: boolean }, end: number) {
  const trees = worktrees(settings.state);
  const wrong = await wrongWith(settings, trees);
  if (wrong) throw new SettingsError(wrong);
  const clock = { now: Date.now, wait, say };
  const runner = new Runner({
    settings,
    hub: realHub,
    system,
    trees,
    env: process.env,
    ...clock,
    timeUp: timeKeeper(
      end,
      Date.now,
      () => performance.now(),
      (ends) =>
        say(
          `This computer's clock was set back. The runner gets no more time from that, and stops at ${clockTime(ends, Date.now())}.`,
        ),
    ),
  });
  introduce(settings);
  say(limitLine(end, Date.now()));
  await drive(
    runner,
    {
      ...clock,
      onAsk(ask) {
        const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
        for (const name of signals) process.on(name, ask);
        return () => {
          for (const name of signals) process.off(name, ask);
        };
      },
      every(ms, look) {
        const timer = setInterval(look, ms);
        return () => clearInterval(timer);
      },
      leave: () => process.exit(130),
    },
    given,
  );
  say("Stopped.");
  // A program that couldn't be ended would keep this one open, and with it the owner's terminal.
  if (runner.running) process.stdout.write("", () => process.exit(0));
  // When its time is up it has done what the owner asked, so that is no error, as with Ctrl-C.
  return 0;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    const plain =
      error instanceof SettingsError || error instanceof StateError || error instanceof LimitError;
    const text = error instanceof Error ? error.message : "unknown";
    process.stderr.write(plain ? `${text}\n` : `The runner stopped on an error: ${text}\n`);
    if (error instanceof LimitError) process.stderr.write(`\n${limitExamples}`);
    process.exitCode = plain ? 2 : 1;
  },
);
