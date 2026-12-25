import { type ChildProcessByStdio, execFile, spawn } from "node:child_process";
import { closeSync, openSync, writeSync } from "node:fs";
import type { Readable } from "node:stream";

/**
 * Starting, finding and stopping the programs of runs (B122). No shell reads a word of it. Each
 * program gets a process group of its own where the system has those, so that stopping it also
 * stops what it started.
 */
const windows = process.platform === "win32";
/** The most a log holds, and the longest line that is looked at. */
export const logBytes = 20 * 1024 * 1024;
const lineLength = 1024 * 1024;

export type Started = {
  pid?: number;
  /** The program is over. `failed` when it could not be started at all. */
  over: Promise<{ code: number | null; failed?: true }>;
  /** Asks it and everything it started to stop, or with `force` ends them. */
  stop: (force: boolean) => void;
};
export type Start = (o: {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Where its output is kept. */
  log: string;
  onLine: (line: string) => void;
  /** Any output at all. */
  onLife: () => void;
}) => Started;

const quietly = (command: string, args: string[]) =>
  new Promise<string>((done) => {
    execFile(
      command,
      args,
      {
        env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
        maxBuffer: 32 * 1024 * 1024,
        timeout: 20_000,
        windowsHide: true,
      },
      (error, out) => done(error ? "" : out),
    );
  });

function stopTree(pid: number, force: boolean) {
  if (windows) {
    void quietly("taskkill", ["/PID", String(pid), "/T", ...(force ? ["/F"] : [])]);
    return;
  }
  try {
    process.kill(-pid, force ? "SIGKILL" : "SIGTERM");
  } catch {
    // It has ended, and everything it started.
  }
}

/** What the owner types to end a program and everything it started. */
export const endCommand = (pid: number) =>
  windows ? `taskkill /F /T /PID ${pid}` : `kill -9 -${pid}`;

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

export const start: Start = ({ command, args, cwd, env, log, onLine, onLife }) => {
  // Only the owner may read it: it holds whatever the agent printed.
  const file = openSync(log, "a", 0o600);
  let left = logBytes;
  let child: ChildProcessByStdio<null, Readable, Readable>;
  try {
    child = spawn(command, args, {
      cwd,
      env,
      detached: !windows,
      windowsHide: true,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    // Windows refuses some files here, such as a script that needs a shell.
    closeSync(file);
    return { over: Promise.resolve({ code: null, failed: true }), stop() {} };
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
  const over = new Promise<{ code: number | null; failed?: true }>((resolve) => {
    let done = false;
    const end = (result: { code: number | null; failed?: true }) => {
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
      // What it left running would go on in a folder that others use next.
      if (pid !== undefined && !windows) stopTree(pid, true);
      // Something it started may still hold its output open, so this doesn't wait for long.
      const timer = setTimeout(() => end({ code }), 1000);
      child.once("close", () => {
        clearTimeout(timer);
        end({ code });
      });
    });
  });
  return {
    pid,
    over,
    stop(force) {
      // Once it has ended, its number may be another program's.
      if (pid !== undefined && child.exitCode === null && child.signalCode === null)
        stopTree(pid, force);
    },
  };
};

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Two readings of one start can differ by a second, since the system rounds them. */
export const sameStart = (a: number, b: number) => Math.abs(a - b) <= 2000;

/**
 * When a running process was started, to tell it from a later one with the same number. One that
 * has ended is still listed until the system clears it away (state Z), and doesn't run any more.
 */
export async function startedAt(pid: number): Promise<number | undefined> {
  if (!Number.isSafeInteger(pid) || pid <= 1) return undefined;
  let out: string;
  if (windows)
    out = await quietly("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `(Get-Process -Id ${pid}).StartTime.ToUniversalTime().ToString('o')`,
    ]);
  else {
    const listed = await quietly("ps", ["-o", "stat=,lstart=", "-p", String(pid)]);
    const [state = "", ...began] = listed.trim().split(/\s+/);
    if (state.startsWith("Z")) return undefined;
    out = `${began.join(" ")} UTC`;
  }
  const at = Date.parse(out.trim());
  return Number.isNaN(at) ? undefined : at;
}

/**
 * The process that was started for a run, by the Hub session on its command line. For a runner
 * that was ended between starting a program and writing down its number. The run's ID alone isn't
 * enough: a program that shows the run's log has that in its command line too.
 */
export async function findRun(run: string): Promise<{ pid: number; started: number } | undefined> {
  if (!uuid.test(run)) return undefined;
  const session = `PROJECT_HUB_SESSION\\W{1,8}${run}`;
  if (windows) {
    const out = await quietly("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match '${session}' } | Sort-Object CreationDate | ForEach-Object { "$($_.ProcessId) $($_.CreationDate.ToUniversalTime().ToString('o'))" }`,
    ]);
    // The first of them started the others.
    const [pid, at] = out.trim().split(/\r?\n/)[0]?.split(" ") ?? [];
    const started = Date.parse(at ?? "");
    return pid && !Number.isNaN(started) ? { pid: Number(pid), started } : undefined;
  }
  const carries = new RegExp(session);
  const out = await quietly("ps", ["-axww", "-o", "pid=,pgid=,lstart=,command="]);
  for (const line of out.split("\n")) {
    if (!carries.test(line)) continue;
    const found = /^\s*(\d+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s/.exec(line);
    // The runner makes each program the head of its own group.
    if (!found || found[1] !== found[2]) continue;
    const started = Date.parse(`${found[3]} UTC`);
    if (!Number.isNaN(started)) return { pid: Number(found[1]), started };
  }
  return undefined;
}

/** What the loop needs of the system, so that tests can put something else in its place. */
export const system = { start, startedAt, findRun, stopTree };
export type System = typeof system;
