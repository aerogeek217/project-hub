#!/usr/bin/env node
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { constants } from "node:os";
import { basename } from "node:path";
import { isatty } from "node:tty";
import { parseArgs } from "node:util";
import { findProgram, pathOnly } from "../runner/find";
import {
  addHeld,
  defaultName,
  type Entry,
  heldEntry,
  heldTurns,
  inert,
  jobEnv,
  labelLimit,
  Turns,
  TurnsError,
  turnLabel,
  turnName,
  turnsFile,
  turnsFolder,
  waitForTurn,
} from "./turns";

/** hub-turn: runs a job when it is its turn (B120). See docs/turns.md. */

const usage = `Usage:
  hub-turn [--name <turn>] [--wait <minutes>] [--label <short text>] -- <command> [arguments]
  hub-turn --show [--name <turn>] [--json]

Waits for its turn, runs the command, and frees the turn when the command ends.
  --name    Which turn. Jobs with different names don't wait for each other. "${defaultName}" if left out.
  --wait    Give up after this many minutes. 0 means don't wait. No limit if left out.
  --label   What others see while this has the turn, at most ${labelLimit} characters.
  --show    Say who has each turn and who waits. With --json, as JSON.
`;
/** Numbers of our own, from the list that Unix programs share (sysexits.h), so a job's own rarely match. */
const exits = { usage: 2, file: 74, late: 75, start: 127 };

class UsageError extends Error {}
const say = (text: string) => process.stderr.write(`hub-turn: ${text}\n`);

type Request =
  | { do: "help" }
  | { do: "show"; name: string | undefined; json: boolean }
  | { do: "run"; name: string; label?: string; limit?: number; command: string; args: string[] };

function request(argv: string[]): Request {
  // Everything after the first -- belongs to the job, whatever it looks like.
  const end = argv.indexOf("--");
  const { values, positionals } = (() => {
    try {
      return parseArgs({
        args: end < 0 ? argv : argv.slice(0, end),
        options: {
          name: { type: "string" },
          wait: { type: "string" },
          label: { type: "string" },
          show: { type: "boolean" },
          json: { type: "boolean" },
          help: { type: "boolean", short: "h" },
        },
        allowPositionals: true,
      });
    } catch (error) {
      throw new UsageError((error as Error).message);
    }
  })();
  if (values.help) return { do: "help" };
  if (positionals.length) throw new UsageError("Put -- before the command.");
  const name = values.name === undefined ? undefined : turnName(values.name);
  if (values.name !== undefined && !name)
    throw new UsageError("--name takes up to 40 letters, digits, dots, dashes and underscores.");
  if (values.show) {
    if (end >= 0 || values.wait !== undefined || values.label !== undefined)
      throw new UsageError("--show runs nothing. It goes only with --name and --json.");
    return { do: "show", name, json: !!values.json };
  }
  if (values.json) throw new UsageError("--json goes with --show.");
  const [command, ...args] = end < 0 ? [] : argv.slice(end + 1);
  if (!command) throw new UsageError("Give the command to run after --.");
  const label = values.label === undefined ? undefined : turnLabel(values.label);
  if (values.label !== undefined && !label)
    throw new UsageError(`--label takes one line of plain text, up to ${labelLimit} characters.`);
  if (values.wait !== undefined && !/^\d+(\.\d+)?$/.test(values.wait))
    throw new UsageError("--wait takes a number of minutes.");
  const limit = values.wait === undefined ? undefined : Number(values.wait) * 60_000;
  return { do: "run", name: name ?? defaultName, label, limit, command, args };
}

/** What others may see of a job: its label, or only the program's name, since the rest can be private. */
const title = (e: Entry) => inert(e.label ?? e.program);
const processOf = (e: Entry) => e.job ?? e.pid;
function lasting(ms: number): string {
  const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  if (minutes < 120) return count(minutes, "minute");
  return count(Math.floor(minutes / 60), "hour");
}
const others = (n: number) => (n === 1 ? "1 other job is" : `${n} other jobs are`);

function show(name: string | undefined, json: boolean) {
  const folder = turnsFolder();
  const now = Date.now();
  let lines: ReturnType<Turns["lines"]> = [];
  // Looking makes no file.
  if (existsSync(turnsFile(folder))) {
    const turns = new Turns(folder);
    lines = turns.lines(name);
    turns.close();
  }
  if (json) {
    const view = (e: Entry) => ({
      job: title(e),
      since: new Date(e.since).toISOString(),
      pid: processOf(e),
    });
    const all = lines.map((line) => ({
      name: line.name,
      running: line.running && view(line.running),
      waiting: line.waiting.map(view),
    }));
    process.stdout.write(`${JSON.stringify({ turns: all }, null, 2)}\n`);
    return;
  }
  // Sweden writes a date as 2026-12-22 14:02, which sorts and reads the same everywhere.
  const clock = (at: number) => new Date(at).toLocaleString("sv-SE").slice(0, 16);
  const text = (e: Entry) =>
    `${title(e)}, since ${clock(e.since)} (${lasting(now - e.since)}), process ${processOf(e)}`;
  const out = lines.flatMap((line) => [
    `Turn "${line.name}"`,
    `  Has it: ${line.running ? text(line.running) : "nobody"}`,
    ...line.waiting.map((e, i) => `  Waiting ${i + 1}: ${text(e)}`),
  ]);
  if (!out.length)
    out.push(
      name ? `Nobody has or waits for the turn "${name}".` : "Nobody has or waits for a turn.",
    );
  process.stdout.write(`${out.join("\n")}\n`);
}

/** Set while a job runs. Before that a signal ends the wait. */
let child: ChildProcess | undefined;
const stop = new AbortController();
let stopped: NodeJS.Signals | undefined;
function onSignal(signal: NodeJS.Signals) {
  if (!child) {
    stopped = signal;
    stop.abort();
    return;
  }
  // The console has told the job already. Telling it again would end it at once on
  // Windows, and is a second Ctrl-C elsewhere, which many programs take as "now".
  if (process.platform === "win32" || (signal === "SIGINT" && isatty(0))) return;
  child.kill(signal);
}

/**
 * Runs the job without a shell and gives its exit code. A name alone is looked up in PATH, and never
 * in the folder this runs in, where Windows would look first (B212). With a slash in it, it's the
 * caller's own word for one file.
 */
function runJob(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  began: (pid: number) => void,
): Promise<number> {
  return new Promise((done) => {
    const refused = (why: string) => {
      const hint =
        process.platform === "win32"
          ? " For a command such as pnpm, write: hub-turn -- cmd /c pnpm"
          : "";
      say(`couldn't start ${inert(basename(command))}: ${inert(why)}${hint}`);
      done(exits.start);
    };
    const failed = (error: NodeJS.ErrnoException) =>
      refused(error.code === "ENOENT" ? "it wasn't found." : `${error.code ?? error.message}.`);
    const found = /[\\/]/.test(command) ? { path: command } : findProgram(command, env);
    if (found.path === undefined) return refused(found.why);
    try {
      const job = spawn(found.path, args, { stdio: "inherit", env: pathOnly(env) });
      // A signal that couldn't be sent comes here too. The job is still running then.
      job.on("error", (error) => job.pid === undefined && failed(error));
      job.on("exit", (code, signal) =>
        done(code ?? 128 + (signal ? constants.signals[signal] : 0)),
      );
      if (job.pid === undefined) return;
      child = job;
      began(job.pid);
    } catch (error) {
      failed(error as Error);
    }
  });
}

async function run(job: Extract<Request, { do: "run" }>): Promise<number> {
  const { name, command, args } = job;
  const turns = new Turns();
  const held = process.env[heldTurns];
  const mine = heldEntry(held, name);
  // Inside a job that has this turn, waiting for it would never end.
  if (mine && turns.holds(mine, name)) return runJob(command, args, jobEnv(process.env), () => {});

  const seq = turns.join({ name, label: job.label, program: basename(command) });
  const holder = (e: Entry | undefined) =>
    e?.running
      ? `"${title(e)}" has had it for ${lasting(Date.now() - e.since)} (process ${processOf(e)})`
      : "nobody has it yet";
  const { taken, ahead } = await waitForTurn(turns, seq, {
    limit: job.limit,
    signal: stop.signal,
    tell: (now, waited) => {
      const before = now.filter((e) => !e.running).length;
      say(
        `${waited < 60_000 ? "waiting" : `still waiting after ${lasting(waited)}`} for the turn "${name}": ${holder(now[0])}${before ? `, and ${others(before)} ahead of this one` : ""}.`,
      );
    },
  });
  if (stopped) return 128 + constants.signals[stopped];
  if (!taken) {
    say(`gave up on the turn "${name}" without starting the job: ${holder(ahead[0])}.`);
    return exits.late;
  }
  /** The job is running or has ended by now, so a failure here is told and doesn't change its result. */
  const note = (what: string, write: () => void) => {
    try {
      write();
    } catch (error) {
      say(`${what} ${(error as Error).message}`);
    }
  };
  const code = await runJob(
    command,
    args,
    { ...jobEnv(process.env), [heldTurns]: addHeld(held, seq, name) },
    (pid) =>
      note("the turn won't outlast this program if it is killed.", () => turns.began(seq, pid)),
  );
  note("the turn is freed when this program ends.", () => turns.leave(seq));
  return code;
}

async function main(): Promise<number> {
  const asked = request(process.argv.slice(2));
  if (asked.do === "help") {
    process.stdout.write(usage);
    return 0;
  }
  if (asked.do === "show") {
    show(asked.name, asked.json);
    return 0;
  }
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, onSignal);
  try {
    return await run(asked);
  } catch (error) {
    // Without the turn the job doesn't run, and never quietly.
    say("the job was not started.");
    throw error;
  }
}

// Whoever started this may have stopped reading. The job matters more than the messages.
process.stderr.on("error", () => {});
main()
  .catch((error: Error) => {
    if (error instanceof UsageError) {
      process.stderr.write(`hub-turn: ${error.message}\n\n${usage}`);
      return exits.usage;
    }
    say(error.message);
    return error instanceof TurnsError ? exits.file : 1;
  })
  .then((code) => {
    process.exitCode = code;
  });
