import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir, userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildSync } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { ofWindows } from "../../apps/runner/find";
import {
  addHeld,
  type Entry,
  ended,
  heldEntry,
  jobEnv,
  type Machine,
  Turns,
  TurnsError,
  thisMachine,
  turnLabel,
  turnName,
  turnsFile,
  turnsFolder,
  waitForTurn,
} from "../../apps/turn/turns";

// Real processes on a busy computer. They poll four times a second, so nothing here is exact to the moment.
const slow = 30_000;
const windows = process.platform === "win32";
const root = mkdtempSync(join(tmpdir(), "hub-turn-"));
const program = join(root, "turn.cjs");
const children = new Set<ChildProcess>();
/** What the jobs of a test wait for. */
const awaited = new Set<string>();
let folder = "";

beforeAll(() => {
  buildSync({
    entryPoints: ["apps/turn/main.ts"],
    bundle: true,
    platform: "node",
    target: "node24",
    outfile: program,
  });
}, slow);
beforeEach(() => {
  folder = mkdtempSync(join(root, "case-"));
});
/** Only for a job that runs right now: the number of one that has ended may be another program's. */
const kill = (job: number) => {
  try {
    process.kill(job, "SIGKILL");
  } catch {
    // It has ended already.
  }
};
afterEach(() => {
  for (const child of children) child.kill("SIGKILL");
  // A job that is still there ends once it finds its file.
  for (const file of awaited) if (existsSync(dirname(file))) writeFileSync(file, "");
  children.clear();
  awaited.clear();
});
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

function hub(...args: string[]) {
  // These tests may run inside a turn themselves.
  const env = { ...process.env, PROJECT_HUB_TURNS: folder, PROJECT_HUB_TURN: "" };
  const child = spawn(process.execPath, [program, ...args], { env, stdio: "pipe" });
  children.add(child);
  let out = "";
  let err = "";
  child.stdout.on("data", (data) => {
    out += data;
  });
  child.stderr.on("data", (data) => {
    err += data;
  });
  const done = new Promise<{ code: number | null; out: string; err: string }>((finish) =>
    child.on("close", (code) => finish({ code, out, err })),
  );
  return { child, done, err: () => err };
}
const js = (code: string, ...args: string[]) => ["--", process.execPath, "-e", code, ...args];
const say = (file: string) => js("require('fs').writeFileSync(process.argv[1],'')", file);
/** A job that lasts until the file is there. It gives up by itself, so no test leaves it behind. */
const until = (file: string) => {
  awaited.add(file);
  return js(
    "setInterval(()=>require('fs').existsSync(process.argv[1])&&process.exit(0),25);setTimeout(()=>process.exit(9),25000)",
    file,
  );
};
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
async function see<T>(look: () => T | undefined | false | null): Promise<T> {
  for (const end = Date.now() + 20_000; Date.now() < end; await pause(40)) {
    const seen = look();
    if (seen) return seen;
  }
  throw new Error("It didn't happen in time.");
}
/** Reads the line as another program would. */
function line(name = "heavy") {
  if (!existsSync(turnsFile(folder))) return undefined;
  const turns = new Turns(folder);
  try {
    return turns.lines(name)[0];
  } finally {
    turns.close();
  }
}
const running = () => see(() => line()?.running?.job);
const waiting = (count: number) => see(() => line()?.waiting.length === count);

test(
  "ten jobs run one at a time, in the order they queued (B120)",
  async () => {
    const go = join(folder, "go");
    const log = join(folder, "log");
    const first = hub(...until(go));
    await running();
    const ten = Array.from({ length: 10 }, (_, i) =>
      hub(
        "--label",
        `job ${i}`,
        ...js(
          "const w=t=>require('fs').appendFileSync(process.argv[1],t+process.argv[2]+'\\n');w('start ');setTimeout(()=>w('end '),20)",
          log,
          `job ${i}`,
        ),
      ),
    );
    await waiting(10);
    const queued = line()?.waiting.map((e) => e.label) ?? [];
    expect(existsSync(log)).toBe(false);
    writeFileSync(go, "");
    for (const job of [first, ...ten]) expect((await job.done).code).toBe(0);
    expect(readFileSync(log, "utf8").trim().split("\n")).toEqual(
      queued.flatMap((label) => [`start ${label}`, `end ${label}`]),
    );
    expect(line()).toBeUndefined();
  },
  slow,
);

test(
  "the exit code is the job's own, or says what went wrong (B120)",
  async () => {
    const code = async (...args: string[]) => (await hub(...args).done).code;
    expect(await code(...js("process.exit(3)"))).toBe(3);
    const missing = await hub("--", join(folder, "no-such-program"), "secret-word").done;
    expect(missing.code).toBe(127);
    expect(missing.err).toContain("couldn't start no-such-program");
    expect(missing.err).not.toContain("secret-word");
    // The turn is free again after both.
    expect(line()).toBeUndefined();
    const wrong = [
      [],
      ["node"],
      ["--"],
      ["--wait", "soon", ...js("")],
      ["--label", "two\nlines", ...js("")],
      ["--name", "a b", ...js("")],
      ["--what", ...js("")],
      ["--show", ...js("")],
    ];
    const bad = await Promise.all(wrong.map((args) => hub(...args).done));
    for (const { code, err } of bad) {
      expect(code).toBe(2);
      expect(err).toContain("Usage:");
    }
  },
  slow,
);

test(
  "when the job is killed the next one starts (B120)",
  async () => {
    const first = hub(...until(join(folder, "never")));
    const pid = await running();
    const next = hub(...js(""));
    await waiting(1);
    kill(pid);
    // Windows has no signals. A program ended from outside gives 1 there.
    expect((await first.done).code).toBe(windows ? 1 : 137);
    expect((await next.done).code).toBe(0);
  },
  slow,
);

// Windows ends a program's children with it (Node puts them in one job object), so no job is left there.
test.skipIf(windows)(
  "when only hub-turn is killed the job keeps the turn until it ends (B120)",
  async () => {
    const go = join(folder, "go");
    const ran = join(folder, "ran");
    const first = hub(...until(go));
    const pid = await running();
    const next = hub(...say(ran));
    await waiting(1);
    first.child.kill("SIGKILL");
    await see(() => first.child.signalCode);
    await pause(900);
    expect(line()?.running?.job).toBe(pid);
    expect(existsSync(ran)).toBe(false);
    writeFileSync(go, "");
    expect((await next.done).code).toBe(0);
    expect(existsSync(ran)).toBe(true);
  },
  slow,
);

test(
  "when hub-turn and its job are both killed the turn is free (B120)",
  async () => {
    const first = hub(...until(join(folder, "never")));
    const pid = await running();
    const next = hub(...js(""));
    await waiting(1);
    first.child.kill("SIGKILL");
    // Windows ends the job with it, as above.
    if (!windows) kill(pid);
    expect((await next.done).code).toBe(0);
    expect(line()).toBeUndefined();
  },
  slow,
);

test(
  "a wait has a limit, and a killed job in the line is passed over (B120)",
  async () => {
    const go = join(folder, "go");
    const first = hub("--label", "a long one", ...until(go));
    await running();
    const ran = join(folder, "ran");
    const late = await hub("--wait", "0.01", ...say(ran)).done;
    expect(late.code).toBe(75);
    const told = late.err.trim().split("\n");
    expect(told).toHaveLength(2);
    expect(told[1]).toMatch(/gave up .* without starting the job: "a long one" has had it for/);
    expect((await hub("--wait", "0", ...say(ran)).done).code).toBe(75);
    expect(existsSync(ran)).toBe(false);
    expect(line()?.waiting).toEqual([]);

    const killed = hub(...say(ran));
    await waiting(1);
    const last = hub(...js(""));
    await waiting(2);
    killed.child.kill("SIGKILL");
    writeFileSync(go, "");
    expect((await last.done).code).toBe(0);
    expect((await first.done).code).toBe(0);
    expect(existsSync(ran)).toBe(false);
  },
  slow,
);

test(
  "a job inside a job with the same turn runs at once (B120)",
  async () => {
    const inner = [process.execPath, program, "--wait", "0", ...js("process.exit(5)")];
    const between = [process.execPath, program, "--name", "other", "--wait", "0", "--", ...inner];
    const done = await hub("--wait", "0", "--", ...between).done;
    expect(done).toMatchObject({ code: 5, err: "" });
  },
  slow,
);

test(
  "turns with different names run side by side (B120)",
  async () => {
    const go = join(folder, "go");
    // The first ends only when the second has run. Both make the file at the same moment.
    const one = hub("--name", "one", ...until(go));
    const two = hub("--name", "two", ...say(go));
    expect((await two.done).code).toBe(0);
    expect((await one.done).code).toBe(0);
  },
  slow,
);

test(
  "--show gives the label or the program's name, and never the command (B120)",
  async () => {
    const nothing = await hub("--show").done;
    expect(nothing).toMatchObject({ code: 0, out: "Nobody has or waits for a turn.\n" });
    // Looking made no file.
    expect(existsSync(turnsFile(folder))).toBe(false);

    const go = join(folder, "secret-word");
    const first = hub(...until(go));
    const pid = await running();
    const next = hub("--label", "the browser tests", ...until(go));
    await waiting(1);
    const text = await hub("--show").done;
    const json = await hub("--show", "--name", "heavy", "--json").done;
    expect(text.out).toContain(`Has it: ${basename(process.execPath)}, since `);
    expect(text.out).toContain(`process ${pid}\n`);
    expect(text.out).toContain("Waiting 1: the browser tests, since ");
    expect(JSON.parse(json.out)).toEqual({
      turns: [
        {
          name: "heavy",
          running: { job: basename(process.execPath), since: expect.any(String), pid },
          waiting: [{ job: "the browser tests", since: expect.any(String), pid: next.child.pid }],
        },
      ],
    });
    const kept = readFileSync(turnsFile(folder)).toString("latin1");
    for (const seen of [text.out, json.out, next.err(), kept])
      expect(seen).not.toContain("secret-word");
    writeFileSync(go, "");
    await Promise.all([first.done, next.done]);
  },
  slow,
);

// Windows has no such signals to send. A console tells every program in it by itself.
test.skipIf(windows)(
  "a signal goes to the job, and ends a wait (B120)",
  async () => {
    const got = join(folder, "got");
    const ready = join(folder, "ready");
    const first = hub(
      ...js(
        "const fs=require('fs');process.on('SIGTERM',()=>{fs.writeFileSync(process.argv[1],'');setTimeout(()=>process.exit(7),400)});setTimeout(()=>{},25000);fs.writeFileSync(process.argv[2],'')",
        got,
        ready,
      ),
    );
    await running();
    await see(() => existsSync(ready));
    const next = hub(...js(""));
    await waiting(1);
    next.child.kill("SIGINT");
    expect((await next.done).code).toBe(130);
    expect(line()?.waiting).toEqual([]);
    first.child.kill("SIGTERM");
    await see(() => existsSync(got));
    // It is still tidying up, so it still has the turn.
    expect(line()?.running).toBeTruthy();
    expect((await first.done).code).toBe(7);
    expect(line()).toBeUndefined();
  },
  slow,
);

test(
  "a file that can't be used stops the job from starting (B120)",
  async () => {
    const ran = join(folder, "ran");
    const file = turnsFile(folder);
    const refused = async (why: string) => {
      const done = await hub(...say(ran)).done;
      expect(done.code).toBe(74);
      expect(done.err).toContain("the job was not started");
      expect(done.err).toContain(why);
      expect(existsSync(ran)).toBe(false);
    };
    const text = "This is no database. ".repeat(400);
    writeFileSync(file, text);
    await refused("It is damaged.");
    expect((await hub("--show").done).code).toBe(74);
    expect(readFileSync(file, "utf8")).toBe(text);

    rmSync(file);
    const newer = new DatabaseSync(file);
    newer.exec("PRAGMA user_version=2");
    newer.close();
    await refused("another version");

    // The folder is a file, so nothing can be made in it.
    folder = file;
    await refused("can't be used");
    expect(() => turnsFolder({ PROJECT_HUB_TURNS: "here" })).toThrow(TurnsError);
  },
  slow,
);

test(
  "a number that now belongs to another process doesn't keep the turn (B120)",
  async () => {
    const real = thisMachine();
    const hour = { ...real, now: () => Date.now() - 3_600_000 };
    const holder = (machine: Machine) => {
      const turns = new Turns(folder, machine);
      const seq = turns.join({ name: "heavy", program: "old" });
      expect(turns.take(seq)).toEqual([]);
      turns.began(seq, process.pid);
      turns.close();
    };
    // Written down by this process an hour ago, as far as the file knows, and it is still here.
    holder(hour);
    expect((await hub("--wait", "0", ...js("")).done).code).toBe(75);
    rmSync(turnsFile(folder));
    // The same number, but from long before this process started.
    holder({ ...hour, mark: () => 1 });
    expect((await hub("--wait", "0", ...js("")).done).code).toBe(0);
  },
  slow,
);

/** A computer with these processes, each with its start. */
const machine = (processes: Record<number, number | null>, boot = "now"): Machine => ({
  now: () => 1_000_000,
  boot,
  alive: (pid) => pid in processes,
  mark: () => 500,
  starts: (pids) =>
    new Map(pids.flatMap((pid) => (processes[pid] == null ? [] : [[pid, processes[pid]]]))),
});
const entry = (change: Partial<Entry>): Entry => ({
  seq: 1,
  name: "heavy",
  boot: "now",
  pid: 10,
  started: 500,
  job: null,
  jobStarted: null,
  program: "x",
  label: null,
  since: 0,
  running: 1,
  ...change,
});

test("an entry has ended only when its wrapper and its job are both gone (B120)", () => {
  const gone = (e: Partial<Entry>, m: Machine) => ended([entry(e)], m).length === 1;
  const job = { job: 20, jobStarted: 600 };
  expect(gone({}, machine({}))).toBe(true);
  expect(gone({}, machine({ 10: 400 }))).toBe(false);
  expect(gone(job, machine({ 20: 600 }))).toBe(false);
  expect(gone(job, machine({ 10: 400 }))).toBe(false);
  expect(gone(job, machine({}))).toBe(true);
  // Both numbers are in use again, by processes that started later.
  expect(gone(job, machine({ 10: 9000, 20: 9000 }))).toBe(true);
  // A start that can't be read is no proof, on either side.
  expect(gone({}, machine({ 10: null }))).toBe(false);
  expect(gone({ started: null }, machine({ 10: 9000 }))).toBe(false);
  // The computer has started again since. Not known is no proof either.
  expect(gone(job, machine({ 10: 400, 20: 600 }, "later"))).toBe(true);
  expect(gone(job, machine({ 10: 400, 20: 600 }, ""))).toBe(false);
});

test("another program can take a turn by itself (B120)", async () => {
  const turns = new Turns(folder);
  const first = turns.join({ name: "heavy", program: "runner" });
  const second = turns.join({ name: "heavy", program: "runner" });
  expect(turns.take(second).map((e) => e.seq)).toEqual([first]);
  expect(await waitForTurn(turns, first)).toEqual({ taken: true, ahead: [] });
  expect([turns.holds(first, "heavy"), turns.holds(first, "other")]).toEqual([true, false]);
  expect(turns.holds(second, "heavy")).toBe(false);
  turns.leave(first);
  expect(turns.take(second)).toEqual([]);
  const stop = AbortSignal.abort();
  const third = turns.join({ name: "heavy", program: "runner" });
  expect((await waitForTurn(turns, third, { signal: stop })).taken).toBe(false);
  expect(turns.lines("heavy")[0]?.waiting).toEqual([]);
  turns.close();
});

test("names, labels and the turns a job has (B120)", () => {
  expect([turnName("Heavy"), turnName("a b"), turnName("-x"), turnName("x".repeat(41))]).toEqual([
    "heavy",
    undefined,
    undefined,
    undefined,
  ]);
  expect(turnLabel(" the tests ")).toBe("the tests");
  for (const bad of ["", " ", "a\tb", "a\u001b[31m", "a\u202eb", "a\u2028b", "x".repeat(61)])
    expect(turnLabel(bad)).toBeUndefined();
  const both = addHeld(addHeld(undefined, 3, "heavy"), 7, "gpu");
  expect(both).toBe("3:heavy,7:gpu");
  expect([heldEntry(both, "heavy"), heldEntry(both, "gpu"), heldEntry(both, "x")]).toEqual([
    3,
    7,
    undefined,
  ]);
  expect([heldEntry("nonsense", "heavy"), heldEntry("x:heavy", "heavy")]).toEqual([
    undefined,
    undefined,
  ]);
});

test("a job started with Hub's own runtime doesn't run its Electron apps as Node (B120)", () => {
  const env = { PATH: "/bin", ELECTRON_RUN_AS_NODE: "1" };
  expect(jobEnv(env, true)).toEqual({ PATH: "/bin" });
  // With a Node of its own the variable is someone else's, and stays.
  expect(jobEnv(env, false)).toEqual(env);
});

test.skipIf(!windows)(
  "on Windows a name is looked up in PATH, and never in the folder it runs in (B212)",
  () => {
    // Two programs of Windows that do no harm: `whoami` lies in the folder, `hostname` in PATH.
    const [work, bin] = [join(folder, "work"), join(folder, "bin")];
    for (const dir of [work, bin]) mkdirSync(dir);
    copyFileSync(ofWindows("whoami.exe"), join(work, "tool.exe"));
    copyFileSync(ofWindows("hostname.exe"), join(bin, "tool.exe"));
    const other = Object.entries(process.env).filter(
      // With the last one Windows leaves the folder out by itself, and Claude Code's shell has it.
      ([name]) => !/^(?:path|project_hub_turn|nodefaultcurrentdirectoryinexepath)$/i.test(name),
    );
    const run = (path: string, ...job: string[]) => {
      const env = { ...Object.fromEntries(other), PROJECT_HUB_TURNS: folder, Path: path };
      const at = { cwd: work, env, encoding: "utf8" } as const;
      const { status, stdout, stderr } = spawnSync(process.execPath, [program, "--", ...job], at);
      return { status, out: stdout.trim().toLowerCase(), err: stderr };
    };
    const [mine, theirs] = [hostname().toLowerCase(), userInfo().username.toLowerCase()];
    const system = ofWindows("");
    const none = run(system, "tool");
    expect(none).toMatchObject({ status: 127, out: "" });
    expect(none.err).toContain("tool isn't in any folder on your PATH.");
    expect(run(`.;${system};${bin}`, "tool")).toMatchObject({ status: 0, out: mine });
    // The same for what the job starts, here with the shell that scripts need.
    expect(run(system, "cmd", "/c", "tool")).toMatchObject({ status: 1, out: "" });
    // Its path says which one is meant.
    for (const path of [".\\tool.exe", "./tool.exe", join(work, "tool.exe")])
      expect(run(system, path).out).toContain(theirs);
  },
  slow,
);
