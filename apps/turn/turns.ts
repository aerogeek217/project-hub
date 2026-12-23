import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * Turns for heavy jobs (B120, ADR 0065). The line is a small SQLite file of its
 * own, apart from the catalog, so it works with Hub closed. SQLite's write lock
 * belongs to the operating system, so it is gone when its holder is.
 */

/** The file can't be used, or can't be trusted. No job may start then. */
export class TurnsError extends Error {
  /** Somebody else is writing, so the same call can work a moment later. */
  readonly busy: boolean;
  constructor(message: string, busy = false) {
    super(message);
    this.busy = busy;
  }
}

/** What the line has to know about the computer. Tests give their own. */
export interface Machine {
  now(): number;
  /** Which start of the computer this is, or "" when it can't be told. */
  boot: string;
  alive(pid: number): boolean;
  /** When a process of our own started, to be kept beside its number. Null when it can't be told. */
  mark(pid: number): number | null;
  /** When each of these started, on the same clock as `mark`. One that can't be read is left out. */
  starts(pids: number[]): Map<number, number>;
}

/** One job in the line. It holds the program's name and never the rest of the command. */
export interface Entry {
  seq: number;
  name: string;
  boot: string;
  pid: number;
  started: number | null;
  job: number | null;
  jobStarted: number | null;
  program: string;
  label: string | null;
  since: number;
  running: 0 | 1;
}

export interface Line {
  name: string;
  running: Entry | null;
  waiting: Entry[];
}

export const defaultName = "heavy";
export const labelLimit = 60;
/** A number is not used again this soon, so a younger entry needs no closer look. */
const trusted = 10_000;
/** How long a process's start is remembered. Asking for it costs a second on Windows. */
const remembered = 30_000;
/** macOS gives a start in whole seconds. */
const slack = 1000;

const unseen = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
/** Text from the file, safe to print on one line. */
export const inert = (text: string) => [...text.replace(unseen, "?")].slice(0, labelLimit).join("");

/** The turn's name in lower case, so that Heavy and heavy are one turn. Undefined when it isn't a name. */
export function turnName(text: string): string | undefined {
  const name = text.toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{0,39}$/.test(name) ? name : undefined;
}

/** The label without outer spaces, or undefined when it is empty, too long or not plain text. */
export function turnLabel(text: string): string | undefined {
  const label = text.trim();
  return label && [...label].length <= labelLimit && label.search(unseen) < 0 ? label : undefined;
}

export function turnsFolder(env: NodeJS.ProcessEnv = process.env): string {
  const folder = env.PROJECT_HUB_TURNS || join(homedir(), ".project-hub");
  // A relative folder would be another line in every folder a job starts from.
  if (!isAbsolute(folder)) throw new TurnsError("PROJECT_HUB_TURNS has to be a full path.");
  return folder;
}
export const turnsFile = (folder: string) => join(folder, "turns.sqlite");

/** Fields 3 onward of Linux's record of a process, from its state on. The name before them can hold anything. */
function record(pid: number): string[] | undefined {
  try {
    const text = readFileSync(`/proc/${pid}/stat`, "utf8");
    return text.slice(text.lastIndexOf(")") + 2).split(" ");
  } catch {
    return undefined;
  }
}
function output(program: string, args: string[], env?: NodeJS.ProcessEnv): string {
  const run = spawnSync(program, args, {
    encoding: "utf8",
    env: { ...process.env, ...env },
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 15_000,
    windowsHide: true,
  });
  return run.stdout ?? "";
}
function readStarts(pids: number[]): Map<number, number> {
  const found = new Map<number, number>();
  if (process.platform === "linux") {
    for (const pid of pids) {
      // Hundredths of a second since the computer started. A changed clock doesn't move them.
      const ticks = Number(record(pid)?.[19]);
      if (ticks > 0) found.set(pid, ticks * 10);
    }
    return found;
  }
  if (process.platform === "win32") {
    const shell = join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    );
    const script = `Get-Process -Id ${pids.join(",")} -ErrorAction SilentlyContinue | ForEach-Object { if ($_.StartTime) { "$($_.Id) $($_.StartTime.ToFileTimeUtc())" } }`;
    for (const line of output(shell, ["-NoProfile", "-NonInteractive", "-Command", script]).split(
      "\n",
    )) {
      const [pid, time] = line.trim().split(" ").map(Number);
      // Windows counts tenths of a microsecond from the year 1601.
      if (pid && time) found.set(pid, time / 10_000 - 11_644_473_600_000);
    }
    return found;
  }
  const args = ["-o", "pid=,lstart=", "-p", pids.join(",")];
  for (const line of output("/bin/ps", args, { LC_ALL: "C", TZ: "UTC" }).split("\n")) {
    const [, pid, time] = /^\s*(\d+)\s+(.+?)\s*$/.exec(line) ?? [];
    const start = Date.parse(`${time} UTC`);
    if (pid && !Number.isNaN(start)) found.set(Number(pid), start);
  }
  return found;
}
/** Windows has no mark for this. There a start by the clock settles it, since every process is younger after a restart. */
function readBoot(): string {
  if (process.platform === "darwin")
    return output("/usr/sbin/sysctl", ["-n", "kern.bootsessionuuid"]).trim();
  if (process.platform !== "linux") return "";
  try {
    return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  } catch {
    return "";
  }
}

export function thisMachine(): Machine {
  const known = new Map<number, { start: number | undefined; at: number }>();
  return {
    now: Date.now,
    boot: readBoot(),
    alive(pid) {
      try {
        process.kill(pid, 0);
      } catch (error) {
        // Not allowed to signal it means that it is there.
        if ((error as NodeJS.ErrnoException).code !== "EPERM") return false;
      }
      // In a container an ended process can stay listed when nobody collects it.
      return process.platform !== "linux" || record(pid)?.[0] !== "Z";
    },
    mark(pid) {
      // Now is never before the start of a process that is already there, and it costs nothing.
      return process.platform === "linux" ? (readStarts([pid]).get(pid) ?? null) : Date.now();
    },
    starts(pids) {
      const now = Date.now();
      const ask = pids.filter((pid) => Math.abs(now - (known.get(pid)?.at ?? 0)) > remembered);
      if (ask.length) {
        const read = readStarts(ask);
        for (const pid of ask) known.set(pid, { start: read.get(pid), at: now });
      }
      const found = new Map<number, number>();
      for (const pid of pids) {
        const start = known.get(pid)?.start;
        if (start !== undefined) found.set(pid, start);
      }
      return found;
    },
  };
}

/**
 * The entries with neither their wrapper nor their job left. A process that
 * started after its number was written down is somebody else's. When in doubt an
 * entry stays, because two jobs at once is worse than a wait.
 */
export function ended(entries: Entry[], machine: Machine): Entry[] {
  const now = machine.now();
  const restarted = (e: Entry) => !!e.boot && !!machine.boot && e.boot !== machine.boot;
  const parts = (e: Entry) => [
    { pid: e.pid, at: e.started },
    ...(e.job === null ? [] : [{ pid: e.job, at: e.jobStarted }]),
  ];
  const doubtful = entries
    .filter((e) => !restarted(e) && Math.abs(now - e.since) > trusted)
    .flatMap(parts)
    .filter((p) => p.at !== null && machine.alive(p.pid))
    .map((p) => p.pid);
  const starts = doubtful.length
    ? machine.starts([...new Set(doubtful)])
    : new Map<number, number>();
  const there = (p: { pid: number; at: number | null }) =>
    machine.alive(p.pid) && (p.at === null || (starts.get(p.pid) ?? p.at) <= p.at + slack);
  return entries.filter((e) => restarted(e) || !parts(e).some(there));
}

const schema = `CREATE TABLE turn(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,boot TEXT NOT NULL,
 pid INTEGER NOT NULL,started INTEGER,job INTEGER,jobStarted INTEGER,
 program TEXT NOT NULL,label TEXT,since INTEGER NOT NULL,running INTEGER NOT NULL CHECK(running IN (0,1))
) STRICT;
CREATE UNIQUE INDEX turn_running ON turn(name) WHERE running=1;
PRAGMA user_version=1;`;
const inFront = "name=? AND seq<>? AND (running=1 OR seq<?)";

export class Turns {
  readonly machine: Machine;
  readonly file: string;
  private readonly db: DatabaseSync;

  constructor(folder = turnsFolder(), machine = thisMachine()) {
    this.machine = machine;
    this.file = turnsFile(folder);
    this.db = this.use(() => {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      // Made here first, so that only this user can read it, also in a folder that was there before.
      closeSync(openSync(this.file, "a", 0o600));
      return new DatabaseSync(this.file, { timeout: 10_000 });
    });
    try {
      if (this.version() === 0)
        this.write(() => {
          // Another job may have made it while this one waited for the lock.
          if (this.version() === 0) this.db.exec(schema);
        });
      if (this.version() !== 1)
        throw new TurnsError(`${this.file} was made by another version of hub-turn.`);
    } catch (error) {
      this.db.close();
      throw error;
    }
  }

  /** Joins the end of the line. */
  join(job: { name: string; program: string; label?: string }): number {
    const { boot } = this.machine;
    const started = this.machine.mark(process.pid);
    return this.write(() =>
      Number(
        this.db
          .prepare(
            "INSERT INTO turn(name,boot,pid,started,program,label,since,running) VALUES(?,?,?,?,?,?,?,0)",
          )
          .run(
            job.name,
            boot,
            process.pid,
            started,
            job.program,
            job.label ?? null,
            this.machine.now(),
          ).lastInsertRowid,
      ),
    );
  }

  /** Takes the turn if it is free and this entry is first. Gives who is ahead, so nobody means that it is taken. */
  take(seq: number): Entry[] {
    const me = this.entry(seq);
    if (me?.running) return [];
    if (!me) throw new TurnsError("This job's place in the line is gone.");
    const place = [me.name, seq, seq] as const;
    const read = () =>
      this.db
        .prepare(`SELECT * FROM turn WHERE ${inFront} ORDER BY running DESC,seq`)
        .all(...place) as unknown as Entry[];
    const ahead = this.use(read);
    // Looked at before the lock is taken, because it can be slow. What has changed since then stays.
    const gone = ended(ahead, this.machine);
    if (ahead.length && !gone.length) return ahead;
    return this.write(() => {
      for (const e of gone)
        this.db.prepare("DELETE FROM turn WHERE seq=? AND job IS ?").run(e.seq, e.job);
      const taken = this.db
        .prepare(
          `UPDATE turn SET running=1,since=? WHERE seq=? AND NOT EXISTS(SELECT 1 FROM turn WHERE ${inFront})`,
        )
        .run(this.machine.now(), seq, ...place);
      return Number(taken.changes) ? [] : read();
    });
  }

  /** Writes down the job's own process, which keeps the turn if the wrapper dies. */
  began(seq: number, pid: number): void {
    const started = this.machine.mark(pid);
    this.write(() =>
      this.db.prepare("UPDATE turn SET job=?,jobStarted=? WHERE seq=?").run(pid, started, seq),
    );
  }

  /** Frees the turn, or leaves the line. */
  leave(seq: number): void {
    this.write(() => this.db.prepare("DELETE FROM turn WHERE seq=?").run(seq));
  }

  /** Whether this entry has the turn of that name and is still there. */
  holds(seq: number, name: string): boolean {
    const e = this.entry(seq);
    return !!e?.running && e.name === name && !ended([e], this.machine).length;
  }

  /** Who has each turn and who waits, or only the turn of one name. Changes nothing. */
  lines(name?: string): Line[] {
    const all = this.use(
      () => this.db.prepare("SELECT * FROM turn ORDER BY name,running DESC,seq").all() as unknown,
    ) as Entry[];
    const asked = name === undefined ? all : all.filter((e) => e.name === name);
    const gone = new Set(ended(asked, this.machine));
    const lines = new Map<string, Line>();
    for (const e of asked) {
      if (gone.has(e)) continue;
      const line = lines.get(e.name) ?? { name: e.name, running: null, waiting: [] };
      if (e.running) line.running = e;
      else line.waiting.push(e);
      lines.set(e.name, line);
    }
    return [...lines.values()];
  }

  close(): void {
    this.db.close();
  }

  private entry(seq: number): Entry | undefined {
    return this.use(() => this.db.prepare("SELECT * FROM turn WHERE seq=?").get(seq) as unknown) as
      | Entry
      | undefined;
  }
  private version(): number {
    return this.use(() => Number(this.db.prepare("PRAGMA user_version").get()?.user_version));
  }
  private write<T>(run: () => T): T {
    return this.use(() => {
      this.db.exec("BEGIN IMMEDIATE");
      try {
        const result = run();
        this.db.exec("COMMIT");
        return result;
      } catch (error) {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
        throw error;
      }
    });
  }
  private use<T>(run: () => T): T {
    try {
      return run();
    } catch (error) {
      if (error instanceof TurnsError) throw error;
      const { message, errcode } = error as Error & { errcode?: number };
      // SQLite's own numbers: 11 and 26 for a file it can't read, 5 for a lock that somebody else holds.
      const advice =
        errcode === 11 || errcode === 26
          ? " It is damaged. When no job is running or waiting, delete it and try again."
          : "";
      throw new TurnsError(`${this.file} can't be used: ${message}.${advice}`, errcode === 5);
    }
  }
}

/**
 * Waits until the turn is taken. When the limit is over or the signal comes it
 * leaves the line instead, and gives who was still ahead.
 */
export async function waitForTurn(
  turns: Turns,
  seq: number,
  options: {
    /** In milliseconds. Without it there is no limit. */
    limit?: number;
    signal?: AbortSignal;
    /** Called once when it has to wait, and then every five minutes. */
    tell?: (ahead: Entry[], waited: number) => void;
  } = {},
): Promise<{ taken: boolean; ahead: Entry[] }> {
  const { limit = Number.POSITIVE_INFINITY, signal, tell } = options;
  const { now } = turns.machine;
  const from = now();
  let ahead: Entry[] = [];
  let next = 0;
  while (!signal?.aborted) {
    try {
      ahead = turns.take(seq);
      if (!ahead.length) return { taken: true, ahead };
    } catch (error) {
      // A slow disk or a computer that just woke up is no reason to lose a place.
      if (!(error instanceof TurnsError && error.busy)) throw error;
    }
    const waited = now() - from;
    if (waited >= limit) break;
    // Right after a turn is freed nobody has it, so the first word waits for a name to give.
    if (waited >= next && (ahead[0]?.running || waited > 2000)) {
      tell?.(ahead, waited);
      next = waited + 5 * 60_000;
    }
    // Not all at the same moment.
    const pause = Math.min(200 + Math.random() * 100, limit - waited);
    await sleep(pause, undefined, { signal }).catch(() => {});
  }
  turns.leave(seq);
  return { taken: false, ahead };
}

/** The turns a job already has, for the jobs that it starts itself. */
export const heldTurns = "PROJECT_HUB_TURN";
/**
 * What the job's environment is made from. Hub's own runtime runs this program as Node because of
 * one variable, and the job must not get that: an Electron app it starts would run as Node too.
 */
export function jobEnv(from: NodeJS.ProcessEnv, electron = !!process.versions.electron) {
  const { ELECTRON_RUN_AS_NODE: _ours, ...rest } = from;
  return electron ? rest : { ...from };
}

export const addHeld = (held: string | undefined, seq: number, name: string) =>
  [...(held ? [held] : []), `${seq}:${name}`].join(",");
/** The entry of this name that the job around this one has, if it says so. */
export function heldEntry(held: string | undefined, name: string): number | undefined {
  const mine = held
    ?.split(",")
    .filter((part) => part.slice(part.indexOf(":") + 1) === name)
    .pop();
  const seq = Number.parseInt(mine ?? "", 10);
  return seq > 0 ? seq : undefined;
}
