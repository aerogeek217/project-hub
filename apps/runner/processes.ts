import { type ChildProcessByStdio, spawn } from "node:child_process";
import { closeSync, openSync, writeSync } from "node:fs";
import { uptime } from "node:os";
import type { Readable } from "node:stream";
import { command } from "./command";
import { findProgram, ofWindows, pathOnly } from "./find";
import type { Listed } from "./rest";

/**
 * Starting, finding and stopping the programs of runs (B122). No shell reads a word of it. Each
 * program gets a process group of its own where the system has those, so that stopping it also
 * stops what it started.
 */
const windows = process.platform === "win32";
/** The most a log holds, and the longest line that is looked at. */
export const logBytes = 20 * 1024 * 1024;
const lineLength = 1024 * 1024;

/** `at` is when it ended, by the computer's clock. */
export type Over = { code: number | null; failed?: true; at?: number };
export type Started = {
  pid?: number;
  /** The program is over. `failed` when it could not be started at all. */
  over: Promise<Over>;
  /** Asks it and everything it started to stop, or with `force` ends them. */
  stop: (force: boolean) => Promise<void>;
  /** Why there was nothing to start, as a sentence for the owner. */
  why?: string;
};
export type Start = (o: {
  /** Its name or its whole path. A name is never looked up in `cwd` or in `never`. */
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Where its output is kept. */
  log: string;
  onLine: (line: string) => void;
  /** Any output at all. */
  onLife: () => void;
  /** Other folders where agents work. */
  never?: readonly string[];
}) => Started;

const ask = (name: string, args: string[]) =>
  command(name, args, {
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
    timeout: windows ? 20_000 : 5000,
  });
const powershell = (script: string) =>
  ask(ofWindows("WindowsPowerShell\\v1.0\\powershell.exe"), [
    ...["-NoProfile", "-NonInteractive", "-Command", script],
  ]);

async function stopTree(pid: number, force: boolean) {
  if (windows) {
    await ask(ofWindows("taskkill.exe"), ["/PID", String(pid), "/T", ...(force ? ["/F"] : [])]);
    return;
  }
  try {
    process.kill(-pid, force ? "SIGKILL" : "SIGTERM");
  } catch {
    // It has ended, and everything it started.
  }
}

/**
 * Ends what a program started and left running, right after the program itself was seen to end.
 * Windows keeps no such group, and may give the number to another program at once.
 */
function endRest(pid: number) {
  if (!windows) void stopTree(pid, true);
}
/**
 * Whether something may still run that a program started, when that program ended a while ago. It
 * can't be proven to be the runner's, since only the number of its group is left to go by.
 */
async function hasRest(pid: number, began: number): Promise<boolean> {
  // After a new start of the computer the number means something else.
  if (windows || restarted(began)) return false;
  // The system gives no number away that a group still has. So a program with it is another's.
  if ((await startedAt(pid)) !== undefined) return false;
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** What the owner types to end a program and everything it started, or in its group if it leads one. */
export const endCommand = (pid: number, leads = true) =>
  windows ? `taskkill /F /T /PID ${pid}` : `kill -9 ${leads ? "-" : ""}${pid}`;

/** Cuts output into lines. Of a line that is too long only the first part is kept. */
function lines(onLine: (line: string) => void) {
  let rest = "";
  let long = false;
  return (chunk: string) => {
    const parts = chunk.split("\n");
    const last = parts.pop() ?? "";
    for (const part of parts) {
      const line = long ? "" : rest + part;
      if (line && line.length <= lineLength) onLine(line);
      rest = "";
      long = false;
    }
    if (long) return;
    rest += last;
    if (rest.length > lineLength) {
      rest = "";
      long = true;
    }
  };
}

const none = { over: Promise.resolve({ code: null, failed: true as const }), async stop() {} };
export const start: Start = ({ command, args, cwd, env, log, onLine, onLife, never = [] }) => {
  const { path, why } = findProgram(command, env, [cwd, ...never]);
  if (!path) return { ...none, why };
  // Only the owner may read it: it holds whatever the agent printed.
  const file = openSync(log, "a", 0o600);
  let left = logBytes;
  let child: ChildProcessByStdio<null, Readable, Readable>;
  try {
    child = spawn(path, args, {
      cwd,
      env: pathOnly(env),
      detached: !windows,
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    // Windows refuses some files here, such as a script that needs a shell.
    closeSync(file);
    return none;
  }
  const { pid } = child;
  const read = lines(onLine);
  const keep = (chunk: string) => {
    onLife();
    if (left <= 0) return;
    const bytes = Buffer.from(chunk);
    try {
      writeSync(file, bytes.subarray(0, left));
    } catch {
      // A full disk must not end the run. What it prints is lost.
    }
    left -= bytes.length;
  };
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    keep(chunk);
    read(chunk);
  });
  child.stderr.setEncoding("utf8").on("data", keep);
  const over = new Promise<Over>((resolve) => {
    let done = false;
    const end = (result: Over) => {
      if (done) return;
      done = true;
      // The last line may have no end.
      read("\n");
      child.stdout.destroy();
      child.stderr.destroy();
      closeSync(file);
      resolve(result);
    };
    child.once("error", () => {
      if (pid === undefined) end({ code: null, failed: true });
    });
    child.once("exit", (code) => {
      const at = Date.now();
      // What it left running would go on in a folder that others use next.
      if (pid !== undefined) endRest(pid);
      // Something it started may still hold its output open, so this doesn't wait for long.
      const timer = setTimeout(() => end({ code, at }), 1000);
      child.once("close", () => {
        clearTimeout(timer);
        end({ code, at });
      });
    });
  });
  return {
    pid,
    over,
    async stop(force) {
      // Once it has ended, its number may be another program's.
      if (pid !== undefined && child.exitCode === null && child.signalCode === null)
        await stopTree(pid, force);
    },
  };
};

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Linux works out a start from the computer's clock, so it moves along when that is set. */
const moves = process.platform === "linux";
/**
 * Two readings of one start can differ by a second, since the system rounds them, and on Linux by
 * as much as its clock was set. A few seconds are safe there, because a number comes round only
 * after tens of thousands of other programs.
 */
export const sameStart = (a: number, b: number) => Math.abs(a - b) <= (moves ? 5000 : 2000);
/** Whether the computer was started since then, which has ended every program of before. */
const restarted = (at: number) => at < Date.now() - uptime() * 1000;

/**
 * The system didn't say, such as when `ps` failed or took too long. That is an answer of its own:
 * nobody may take it for "there is no such process".
 */
export type Unknown = "unknown";
const isThere = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
};
/**
 * When a running process was started, to tell it from a later one with the same number, or nothing
 * when it is sure that there is none. One that has ended is still listed until the system clears
 * it away (state Z), and doesn't run any more.
 */
export async function startedAt(pid: number): Promise<number | undefined | Unknown> {
  if (!Number.isSafeInteger(pid) || pid <= 1 || !isThere(pid)) return undefined;
  let text: string;
  if (windows)
    // Of a protected program only the second one says it.
    text = (
      await powershell(
        `$at = (Get-Process -Id ${pid}).StartTime; if (!$at) { $at = (Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CreationDate }; $at.ToUniversalTime().ToString('o')`,
      )
    ).out;
  else {
    const { ok, out } = await ask("ps", ["-o", "stat=,lstart=", "-p", String(pid)]);
    const [state = "", ...began] = ok ? out.trim().split(/\s+/) : [];
    if (state.startsWith("Z")) return undefined;
    text = `${began.join(" ")} UTC`;
  }
  const at = Date.parse(text.trim());
  if (!Number.isNaN(at)) return at;
  // It may have ended while the system was asked. Otherwise the system just didn't say.
  return isThere(pid) ? "unknown" : undefined;
}

/**
 * The process that was started for a run, by the Hub session on its command line. For a runner
 * that was ended between starting a program and writing down its number. The run's ID alone isn't
 * enough: a program that shows the run's log has that in its command line too.
 */
export async function findRun(
  run: string,
): Promise<{ pid: number; began: number } | undefined | Unknown> {
  if (!uuid.test(run)) return undefined;
  const session = `PROJECT_HUB_SESSION\\W{1,8}${run}`;
  if (windows) {
    // The last word shows that nothing before it failed.
    const { out } = await powershell(
      `$ErrorActionPreference = 'Stop'; Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match '${session}' } | Sort-Object CreationDate | ForEach-Object { "$($_.ProcessId) $($_.CreationDate.ToUniversalTime().ToString('o'))" }; 'all'`,
    );
    const listed = out.trim().split(/\r?\n/);
    if (listed.pop() !== "all") return "unknown";
    // The first of them started the others.
    const [pid, at] = listed[0]?.split(" ") ?? [];
    const began = Date.parse(at ?? "");
    if (!pid) return undefined;
    return Number.isNaN(began) ? "unknown" : { pid: Number(pid), began };
  }
  const carries = new RegExp(session);
  const { ok, out } = await ask("ps", ["-axww", "-o", "pid=,pgid=,lstart=,command="]);
  if (!ok) return "unknown";
  for (const line of out.split("\n")) {
    if (!carries.test(line)) continue;
    const found = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s/.exec(line);
    // The runner makes each program the head of its own group.
    if (!found || found[1] !== found[2]) continue;
    const began = Date.parse(`${found[3]} UTC`);
    if (!Number.isNaN(began)) return { pid: Number(found[1]), began };
  }
  return undefined;
}

/**
 * Whether a program may be an agent although nothing shows it, since a program can change its own
 * command line. An agent is this user's and leads a group. A start that doesn't fit rules it out,
 * except where that moves with the clock. Windows keeps the first command line, so there `findRun`
 * is enough.
 */
function mayBe(pid: number, began: number | undefined): boolean {
  if (windows || (began !== undefined && !moves)) return false;
  try {
    process.kill(pid, 0);
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Every program that runs now, but for the one that is asked here. It only looks. One whose start the
 * system keeps to itself is left out, which are only a few of its own.
 */
export async function list(): Promise<Listed[] | Unknown> {
  const found: Listed[] = [];
  if (windows) {
    // The last word shows that nothing before it failed.
    const { out } = await powershell(
      `$ErrorActionPreference = 'Stop'; $all = Get-CimInstance Win32_Process; $here = ($all | Where-Object { $_.ProcessId -eq $PID }).SessionId; $all | Where-Object { $_.ProcessId -ne $PID -and $_.ParentProcessId -ne $PID -and $_.CreationDate } | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $([int]($_.SessionId -ne $here)) $($_.CreationDate.ToUniversalTime().ToString('o')) $($_.Name)" }; 'all'`,
    );
    const listed = out.trim().split(/\r?\n/);
    if (listed.pop() !== "all") return "unknown";
    for (const line of listed) {
      const [, pid, parent, others, at = "", name = ""] =
        /^(\d+) (\d+) ([01]) (\S+) (.*)$/.exec(line) ?? [];
      const began = Date.parse(at);
      if (Number.isNaN(began)) return "unknown";
      found.push({
        ...{ pid: Number(pid), parent: Number(parent), began, name },
        ...(others === "1" ? { others: true } : {}),
      });
    }
    return found;
  }
  const { ok, out } = await ask("ps", [
    ...["-axww", "-o", "pid=,ppid=,pgid=,sess=,uid=,stat=,lstart=,comm="],
  ]);
  if (!ok) return "unknown";
  const me = process.getuid?.();
  for (const line of out.split("\n")) {
    const [, pid, parent, group, session, user, state = "", at = "", name = ""] =
      /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(\S+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s+(.*)$/.exec(
        line,
      ) ?? [];
    const began = Date.parse(`${at} UTC`);
    // One that has ended is listed until the system clears it away. `ps` itself is there too.
    if (!pid || Number.isNaN(began) || state.startsWith("Z")) continue;
    if (Number(parent) === process.pid && /(?:^|\/)ps$/.test(name)) continue;
    found.push({
      ...{ pid: Number(pid), parent: Number(parent), began, name: name.replace(/^.*\//, "") },
      ...(/^[1-9]\d*$/.test(session ?? "") ? { session: Number(session) } : {}),
      ...(group === pid ? { leads: true } : {}),
      ...(Number(user) !== me ? { others: true } : {}),
    });
  }
  return found.length ? found : "unknown";
}

/** What the loop needs of the system, so that tests can put something else in its place. */
export const system = {
  ...{ start, startedAt, findRun, mayBe, restarted, stopTree, endRest, hasRest, list },
};
export type System = typeof system;
