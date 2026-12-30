#!/usr/bin/env node
import { write } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { drive, type Outside } from "./drive";
import { findProgram } from "./find";
import { realHub } from "./hub";
import { programEnv } from "./keys";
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
import { turnPrefix } from "./programs";
import { readSettings, type Service, type Settings, SettingsError, workFolders } from "./settings";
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
  --until     Stop the next time the clock says this, such as 23:30, or at 2026-12-26 07:00.
  --no-limit  Go on until you stop it.
  --once      Look once, wait for the runs that started, and stop. It stops at its time too.
  --forget    Try again what was left alone after too many tries.
When its time is up, or with Ctrl-C, it stops the runs and releases their claims.
A second Ctrl-C ends the runs at once.
`;
/**
 * Prints one line after the other, beside everything else. A window that is held, with Ctrl-S or by
 * selecting text in it, would stop the whole runner with `process.stdout`, and its time would never
 * be up. What a closed window doesn't take is lost.
 */
let printed = Promise.resolve();
const print = (text: string) =>
  new Promise<void>((done) => {
    const rest = (bytes: Buffer) =>
      write(1, bytes, (error, count) => {
        // It takes nothing for now, such as a full pipe.
        if (error?.code === "EAGAIN") setTimeout(rest, 50, bytes);
        else if (error || count >= bytes.length) done();
        else rest(bytes.subarray(count));
      });
    rest(Buffer.from(text));
  });
const say = (line: string) => {
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  printed = printed.then(() => print(`${time}  ${line}\n`));
};
/** Until all of it is printed. A window that is held doesn't take it, so this ends after a second. */
const allPrinted = () =>
  Promise.race([printed, new Promise<void>((done) => setTimeout(done, 1000).unref())]);
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * What has to be right before anything starts, in the owner's words. A project that can't be used is
 * left out, and the others start. Without any there is nothing to do.
 */
async function usable(settings: Settings, trees: Pick<Worktrees, "wrong" | "withoutGit">) {
  for (const [name, { command }] of Object.entries(settings.services)) {
    const { why } = findProgram(command[0] ?? "", process.env, workFolders(settings));
    if (why)
      throw new SettingsError(
        `${why} Put the full path of its .exe in services.${name}.command, or node and the full path of the program's own script.`,
      );
  }
  const noGit = trees.withoutGit();
  if (noGit) throw new SettingsError(noGit);
  const wrong = new Map<Settings["projects"][number], string>();
  for (const project of settings.projects) {
    const why = await trees.wrong(project);
    if (why) wrong.set(project, why);
  }
  if (!wrong.size) return settings;
  const projects = settings.projects.filter((one) => !wrong.has(one));
  if (!projects.length) throw new SettingsError([...wrong.values()].join("\n"));
  for (const why of wrong.values())
    say(`Left out: ${why} Once that's right, start the runner again.`);
  return { ...settings, projects, leftOut: [...wrong.keys()] };
}
function introduce(settings: Settings) {
  const names = Object.keys(settings.services) as Service[];
  const { left, unneeded } = programEnv(process.env, settings.allowKeys);
  if (left.length)
    say(`Left out of what is started, so that no run is billed by use: ${left.join(", ")}.`);
  if (unneeded.length)
    say(`Left out of what is started, because no run needs them: ${unneeded.join(", ")}.`);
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
    if (error instanceof LimitError) throw error;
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
    const all = readSettings(resolve(given.settings));
    const trees = worktrees(all.state, false, workFolders(all));
    const settings = await usable(all, trees);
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

async function run(all: Settings, given: { once?: boolean; forget?: boolean }, end: number) {
  const trees = worktrees(all.state, true, workFolders(all));
  const settings = await usable(all, trees);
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
  const outside: Outside = {
    ...clock,
    onAsk(ask) {
      const windows = process.platform === "win32";
      // Ctrl-\ on macOS and Linux, and Ctrl-Break on Windows.
      const signals = ["SIGINT", "SIGTERM", "SIGHUP", windows ? "SIGBREAK" : "SIGQUIT"] as const;
      const hear = (name: NodeJS.Signals) => {
        // The window was closed. Windows then ends the runner itself after about 10 seconds.
        const closed = name === "SIGHUP";
        if (closed && windows) runner.hurry(3000);
        ask(closed);
      };
      // Ctrl-Z would halt the runner alone, and its agents would go on past the time.
      const goesOn = () => say("The runner can't be paused. To stop it, press Ctrl-C.");
      for (const name of signals) process.on(name, hear);
      if (!windows) process.on("SIGTSTP", goesOn);
      return () => {
        for (const name of signals) process.off(name, hear);
        process.off("SIGTSTP", goesOn);
      };
    },
    every(ms, look) {
      const timer = setInterval(look, ms);
      return () => clearInterval(timer);
    },
    leave: () => void allPrinted().then(() => process.exit(130)),
  };
  // When its time is up it has done what the owner asked, so that is no error, as with Ctrl-C.
  let code = 0;
  try {
    await drive(runner, outside, given);
  } catch (error) {
    await allPrinted();
    code = failed(error);
  }
  if (runner.trouble) code ||= 1;
  say("Stopped.");
  // A program that couldn't be ended would keep this one open, and with it the owner's terminal.
  if (runner.running) void allPrinted().then(() => process.exit(code));
  return code;
}

/** Tells the owner what went wrong. Gives the exit code for it. */
function failed(error: unknown): number {
  const plain =
    error instanceof SettingsError || error instanceof StateError || error instanceof LimitError;
  const text = error instanceof Error ? error.message : "unknown";
  process.stderr.write(plain ? `${text}\n` : `The runner stopped on an error: ${text}\n`);
  if (error instanceof LimitError) process.stderr.write(`\n${limitExamples}`);
  return plain ? 2 : 1;
}

// A closed window takes no more words, which is no reason to end without stopping the runs.
process.stderr.on("error", () => undefined);
main(process.argv.slice(2))
  .catch(failed)
  .then((code) => {
    process.exitCode = code;
  });
