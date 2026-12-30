import { type ChildProcess, spawn } from "node:child_process";
import { findProgram, pathOnly } from "./find";

const windows = process.platform === "win32";
/** The most that is read of what it prints. */
const mostOut = 32 * 1024 * 1024;
/** How long it has to end after it was asked to. After that nobody waits for it. */
const lastWait = 2000;

/** `ok` when it ended by itself, without an error and within its time. `said` is what it warned of. */
export type Reply = { ok: boolean; out: string; said?: string };
/**
 * Asks a program of the system something for the runner itself, such as `ps` or `git`. No shell
 * reads a word of it. It gets a process group of its own, so that a Ctrl-C or Ctrl-Z in the terminal
 * reaches the runner alone, and never ends or halts an answer that the runner goes by. A name is
 * looked up in PATH alone, and one that isn't there starts nothing.
 */
export function command(
  name: string,
  args: string[],
  o: {
    env: NodeJS.ProcessEnv;
    timeout: number;
    /** Nobody waits any longer. */
    stop?: AbortSignal;
    /** Then it isn't ended but goes on alone, because half of what it does is worse than all. */
    whole?: boolean;
    /** What it reads. */
    input?: string;
    /** Then each letter of the answer is one byte, since it may be no text. */
    bytes?: boolean;
    /** Then its warnings come back too, or the first of them. */
    warns?: boolean;
    /** Folders where agents work, so no program is taken from there. */
    never?: readonly string[];
  },
): Promise<Reply> {
  const { env, timeout, stop, whole, input, bytes, warns, never } = o;
  return new Promise((done) => {
    let out = "";
    let said = "";
    const { path } = findProgram(name, env, never);
    if (stop?.aborted || !path) return done({ ok: false, out });
    let child: ChildProcess;
    try {
      child = spawn(path, args, {
        env: pathOnly(env),
        detached: !windows,
        windowsHide: true,
        stdio: [input === undefined ? "ignore" : "pipe", "pipe", warns ? "pipe" : "ignore"],
      });
    } catch {
      return done({ ok: false, out });
    }
    let ending = false;
    const timers: NodeJS.Timeout[] = [];
    const over = (ok: boolean) => {
      for (const timer of timers) clearTimeout(timer);
      stop?.removeEventListener("abort", left);
      child.stdout?.destroy();
      child.stderr?.destroy();
      // One that never ends must not keep the runner here.
      child.unref();
      done({ ok, out, ...(warns ? { said } : {}) });
    };
    const end = () => {
      if (ending) return;
      ending = true;
      timers.push(setTimeout(over, lastWait, false));
      try {
        if (windows) child.kill();
        else if (child.pid !== undefined) process.kill(-child.pid, "SIGTERM");
      } catch {
        // It has just ended.
      }
    };
    // Windows can only end it in the middle of what it does.
    const left = () => (whole || windows ? over(false) : end());
    stop?.addEventListener("abort", left);
    timers.push(setTimeout(end, timeout));
    child.once("error", () => over(false));
    child.once("close", (code) => over(code === 0));
    // It may end before it has read all of it, and says by its code whether that is an error.
    child.stdin?.on("error", () => {}).end(input);
    // There is none when the system has no more files to give, which shows as an error.
    child.stdout?.setEncoding(bytes ? "latin1" : "utf8").on("data", (chunk: string) => {
      out += chunk;
      if (out.length > mostOut) end();
    });
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
      if (said.length < 100_000) said += chunk;
    });
  });
}
