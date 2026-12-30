import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, uptime } from "node:os";
import { delimiter, join } from "node:path";
import { expect, test, vi } from "vitest";
import { drive } from "../../apps/runner/drive";
import type { Hub } from "../../apps/runner/hub";
import {
  joinLimits,
  LimitError,
  limitExamples,
  limitLine,
  readLimit,
  timeKeeper,
} from "../../apps/runner/limit";
import type { Deps } from "../../apps/runner/loop";
import { endCommand, type System, sameStart, system } from "../../apps/runner/processes";
import type { State } from "../../apps/runner/state";
import { worktrees } from "../../apps/runner/worktrees";
import { pause, until, type World, world } from "./fixtures/runnerWorld";

/*
 * The runner starts only with a time limit, and ends when it is up (B165, PH-74). The clock is the
 * test's own: a computer that slept is a clock that has jumped. The agents are made up.
 */
const minute = 60_000;
const hour = 60 * minute;
/** Eight in the evening on a day without a change of the clocks. */
const evening = new Date(2026, 11, 25, 20).getTime();
const local = (...at: [number, number, number, number, number]) => new Date(...at).getTime();

/** What the owner typed after the settings, as the program reads it. */
function read(line: string, now = evening) {
  const words = joinLimits(line.match(/"[^"]*"|\S+/g)?.map((w) => w.replaceAll('"', "")) ?? []);
  const values = (flag: string) =>
    words.flatMap((w) => (w.startsWith(`${flag}=`) ? [w.slice(flag.length + 1)] : []));
  const given = { for: values("--for"), until: values("--until") };
  return readLimit({ ...given, "no-limit": words.includes("--no-limit") }, now);
}
const refusal = (line: string, now = evening) => {
  try {
    return `accepted: ${read(line, now)}`;
  } catch (error) {
    if (error instanceof LimitError) return error.message;
    throw error;
  }
};

test("a start says for how long, until when, or that there is no limit (B165)", () => {
  expect(read("--for 3h")).toBe(evening + 3 * hour);
  expect(read("--for 45m")).toBe(evening + 45 * minute);
  expect(read("--for 1h30m")).toBe(evening + 90 * minute);
  expect(read('--for "2H 5m"')).toBe(evening + 125 * minute);
  expect(read("--until 23:30")).toBe(local(2026, 11, 25, 23, 30));
  // The next time the clock says it: seven in the evening means tomorrow by now, and so does 07:00.
  expect(read("--until 07:00")).toBe(local(2026, 11, 26, 7, 0));
  expect(read("--until 7:00")).toBe(local(2026, 11, 26, 7, 0));
  expect(read("--until 20:00")).toBe(local(2026, 11, 26, 20, 0));
  expect(read("--until 20:00", evening - 1)).toBe(evening);
  expect(read('--until "2026-12-27 07:00"')).toBe(local(2026, 11, 27, 7, 0));
  expect(read("--until 2026-12-25T23:59")).toBe(local(2026, 11, 25, 23, 59));
  // Without quotes, and with a space, as people type it.
  expect(read("--until 2026-12-27 07:00 --once")).toBe(local(2026, 11, 27, 7, 0));
  expect(read("--until=2026-12-27 07:00")).toBe(local(2026, 11, 27, 7, 0));
  expect(read("--for 3 h --once")).toBe(evening + 3 * hour);
  expect(read("--for 1h 30m")).toBe(evening + 90 * minute);
  expect(read("--for 1 h 30 m")).toBe(evening + 90 * minute);
  expect(read("--no-limit")).toBe(Number.POSITIVE_INFINITY);
  expect(read("--once")).toBeUndefined();
});

test("anything else is refused in one sentence, and the examples it shows are taken (B165)", () => {
  const two = "Give only one of --for, --until and --no-limit, and only once.";
  for (const [line, says] of [
    ["--for 3h --no-limit", two],
    ["--for 3h --until 23:30", two],
    ["--for 3h --for 5h", two],
    ["--for 0h", "--for 0h is no time at all."],
    ["--for 0h0m", "--for 0h0m is no time at all."],
    ["--for -3h", "--for -3h isn't a length of time like 3h, 45m or 1h30m."],
    ["--for soon", "--for soon isn't a length of time like 3h, 45m or 1h30m."],
    ["--for 1.5h", "--for 1.5h isn't a length of time like 3h, 45m or 1h30m."],
    ["--for 30s", "--for 30s isn't a length of time like 3h, 45m or 1h30m."],
    ["--for 3", "--for 3 doesn't say if that is hours (h) or minutes (m)."],
    ["--for", "--for needs a length of time after it, such as --for 3h."],
    ["--for --once", "--for needs a length of time after it, such as --for 3h."],
    ["--for 3 hours", "--for 3 hours isn't a length of time like 3h, 45m or 1h30m."],
    ["--for 3h please", "--for 3h please isn't a length of time like 3h, 45m or 1h30m."],
    ["--no-limit 3h", "--no-limit takes nothing after it, and here it has 3h."],
    ["--no-limit=3h", "--no-limit takes nothing after it, and here it has 3h."],
    ["--for 721h", "--for 721h is more than 30 days, so say --no-limit if you mean that."],
    ["--until", "--until needs a time after it, such as --until 23:30."],
    ["--until 23:30 07:00", `--until 23:30 07:00 isn't a time like 23:30 or 2026-12-26 07:00.`],
    ["--until 25:00", `--until 25:00 isn't a time like 23:30 or 2026-12-26 07:00.`],
    ["--until 24:00", `--until 24:00 isn't a time like 23:30 or 2026-12-26 07:00.`],
    ["--until 23:60", `--until 23:60 isn't a time like 23:30 or 2026-12-26 07:00.`],
    ["--until -1:00", `--until -1:00 isn't a time like 23:30 or 2026-12-26 07:00.`],
    ["--until later", `--until later isn't a time like 23:30 or 2026-12-26 07:00.`],
    ["--until 11pm", `--until 11pm isn't a time like 23:30 or 2026-12-26 07:00.`],
    [
      "--until 2027-02-30T07:00",
      `--until 2027-02-30T07:00 isn't a time like 23:30 or 2026-12-26 07:00.`,
    ],
    ["--until 2026-12-25T07:00", "--until 2026-12-25T07:00 is over already."],
    ["--until 2026-12-25T20:00", "--until 2026-12-25T20:00 is over already."],
    [
      "--until 2062-12-26T07:00",
      "--until 2062-12-26T07:00 is more than 30 days, so say --no-limit if you mean that.",
    ],
  ] as const)
    expect(refusal(line)).toBe(says);
  expect(refusal(`--for ${"9".repeat(400)}h`)).toMatch(/^--for 9{40}… is more than 30 days/);
  const shown = limitExamples.match(/--\S+(?: \S+)?(?= {2})/g);
  expect(shown).toEqual(["--for 3h", "--until 23:30", "--no-limit"]);
  for (const line of shown ?? []) expect(refusal(line)).toMatch(/^accepted/);
});

test("it says until when it runs, with the date when that isn't today (B165)", () => {
  const says = (line: string, now = evening, dry = false) =>
    limitLine(read(line, now) ?? 0, now, dry);
  expect(says("--for 3h")).toBe("The runner stops at 23:00, in 3 hours.");
  expect(says("--for 1m")).toBe("The runner stops at 20:01, in 1 minute.");
  expect(says("--until 23:30", evening + 9 * minute + 20_000)).toBe(
    "The runner stops at 23:30, in 3 hours and 21 minutes.",
  );
  expect(says("--until 07:00")).toMatch(
    /^The runner stops at 07:00 on Saturday,? 26 December, in 11 hours\.$/,
  );
  expect(says("--for 49h1m", evening, true)).toMatch(
    /^The runner would stop at 21:01 on Sunday,? 27 December, in 2 days, 1 hour and 1 minute\.$/,
  );
  expect(says("--no-limit")).toBe("The runner goes on until you stop it with Ctrl-C.");
  expect(limitLine(evening + 5000, evening)).toContain("in less than a minute");
});

/** Runs something as if this computer were elsewhere. */
function inZone<T>(zone: string, run: () => T): T {
  // By its name also where none was set, because Windows stays in the last zone when it is deleted.
  const before = process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  process.env.TZ = zone;
  try {
    return run();
  } finally {
    process.env.TZ = before;
  }
}
const takesZones = inZone(
  "Europe/Berlin",
  () => new Date(Date.UTC(2026, 6, 1)).getTimezoneOffset() === -120,
);
test.skipIf(!takesZones)(
  "on the nights the clocks change it ends at the first moment that fits (B165)",
  () => {
    inZone("Europe/Berlin", () => {
      // In March the clock jumps from 02:00 to 03:00, so 02:30 never comes.
      const spring = Date.UTC(2027, 2, 27, 21);
      expect(new Date(spring).getHours()).toBe(22);
      expect(read("--until 02:30", spring)).toBe(Date.UTC(2027, 2, 28, 1));
      expect(read("--until 2027-03-28T02:30", spring)).toBe(Date.UTC(2027, 2, 28, 1));
      expect(limitLine(read("--until 02:30", spring) ?? 0, spring)).toMatch(
        /at 03:00 on Sunday,? 28 March, in 4 hours\./,
      );
      expect(read("--until 03:00", spring)).toBe(Date.UTC(2027, 2, 28, 1));
      // Nine hours stay nine hours, whatever the clock says then.
      expect(read("--for 9h", spring)).toBe(spring + 9 * hour);
      // In October it goes from 03:00 back to 02:00, so 02:30 comes twice. The first one counts,
      // and between the two the second.
      const autumn = Date.UTC(2026, 9, 24, 20);
      expect(new Date(autumn).getHours()).toBe(22);
      const first = Date.UTC(2026, 9, 25, 0, 30);
      expect(read("--until 02:30", autumn)).toBe(first);
      expect(read("--until 2026-10-25T02:30", autumn)).toBe(first);
      expect(read("--until 02:30", first + minute)).toBe(first + hour);
      // Also the moment itself at which the clock is put back, and with the date before it.
      const back = Date.UTC(2026, 9, 25, 1);
      expect(read("--until 02:00", autumn)).toBe(back - hour);
      expect(read("--until 02:00", first)).toBe(back);
      expect(read("--until 2026-10-25T02:00", first)).toBe(back);
      expect(read("--until 02:01", first)).toBe(back + minute);
      expect(refusal("--until 2026-10-25T02:00", back)).toMatch(/is over already\.$/);
      expect(read("--until 03:00", autumn)).toBe(Date.UTC(2026, 9, 25, 2));
    });
    inZone("America/Santiago", () => {
      // Here midnight itself is left out, on 6 September 2026.
      const night = local(2026, 8, 5, 22, 0);
      expect(read("--until 00:30", night)).toBe(night + 2 * hour);
      expect(read("--until 2026-09-06T00:30", night)).toBe(night + 2 * hour);
    });
  },
);

test("time goes by the computer's clock, and setting it back gives no more of it (B165)", () => {
  /** Two clocks: one that can be set, and one that only goes on, and may stand still in sleep. */
  const clocks = { wall: evening, steady: 5000 };
  const moved: number[] = [];
  const keeper = (end = evening + 3 * hour) => {
    clocks.wall = evening;
    moved.length = 0;
    return timeKeeper(
      end,
      () => clocks.wall,
      () => clocks.steady,
      (at) => moved.push(at),
    );
  };
  const goes = (ms: number) => {
    clocks.wall += ms;
    clocks.steady += ms;
  };
  let up = keeper();
  goes(3 * hour - 1);
  expect(up()).toBe(false);
  goes(1);
  expect(up()).toBe(true);
  // It stays up, whatever happens to the clock then.
  clocks.wall -= 9 * hour;
  expect(up()).toBe(true);
  expect(moved).toEqual([]);

  up = keeper();
  goes(hour);
  // Asleep, the steady clock may stand still.
  clocks.wall += 2 * hour;
  expect(up()).toBe(true);

  up = keeper();
  goes(hour);
  expect(up()).toBe(false);
  clocks.wall -= 24 * hour;
  expect(up()).toBe(false);
  expect(moved).toEqual([evening - 21 * hour]);
  goes(2 * hour - 1);
  expect(up()).toBe(false);
  goes(1);
  expect(up()).toBe(true);
  // Set back again and again, it still ends.
  up = keeper();
  for (let i = 0; i < 180; i++) {
    expect(up()).toBe(false);
    goes(minute);
    clocks.wall -= 50_000;
  }
  goes(2 * minute);
  expect(up()).toBe(true);

  // Forward, it ends sooner, and never later.
  up = keeper();
  clocks.wall += 3 * hour;
  expect(up()).toBe(true);
  // Two clocks that don't run quite alike are no reason to say anything.
  up = keeper();
  for (let i = 0; i < 100; i++) {
    goes(minute);
    clocks.wall -= 20;
    expect(up()).toBe(false);
  }
  expect(moved).toEqual([]);
  up = keeper(Number.POSITIVE_INFINITY);
  clocks.wall -= 9 * hour;
  goes(9999 * hour);
  expect(up()).toBe(false);
  expect(moved).toEqual([]);
});

const slow = 30_000;
const posix = process.platform !== "win32";
/** Programs that never were, which only a test can end. */
type StandIn = { end: () => void; stops: boolean[]; pid: number };
const standIns: StandIn[] = [];
const trial = (
  name: string,
  run: (w: World) => Promise<void>,
  more?: Parameters<typeof world>[0] & { here?: boolean },
) =>
  test.skipIf(more?.here === false)(
    name,
    async () => {
      const w = await world(more);
      try {
        await run(w);
      } finally {
        for (const { end } of standIns.splice(0)) end();
        await w.close();
      }
    },
    slow,
  );
/** A start as the program makes it, on the test's clock. `ask` is the owner's Ctrl-C. */
function start(
  w: World,
  given: { once?: boolean; forget?: boolean } = {},
  change: Partial<System> = {},
  more: Partial<Deps> = {},
) {
  const runner = w.runner(change, more);
  const outside = { ask: (_closed = false) => {}, look: () => {}, left: 0 };
  const over = drive(
    runner,
    {
      ...w.deps(),
      onAsk(ask) {
        outside.ask = (closed = false) => ask(closed);
        return () => {};
      },
      every(_, look) {
        outside.look = look;
        return () => {};
      },
      leave() {
        outside.left++;
      },
    },
    given,
  );
  return { runner, over, outside };
}
const notesOf = (w: World, id: string, type: "release" | "comment") =>
  (w.db.get(w.id)?.history ?? []).flatMap(({ work }) =>
    work && "item" in work && work.item.id === id && work.type === type ? [work.note] : [],
  );
const releases = (w: World, id: string) => notesOf(w, id, "release");
const alive = async (pid: number) => (await system.startedAt(pid)) !== undefined;
const upNote =
  "The runner was stopped because its time was up. What this session did so far is in the worktree and on the branch of this item.";
/** One agent that has claimed its item, under a runner that has an hour. */
async function working(w: World, ...more: [given?: object, change?: object, more?: object]) {
  const id = w.add();
  w.endsAt(w.now + hour);
  const before = w.reports.runs().length;
  const one = start(w, ...more);
  const [agent] = await w.agents(before + 1);
  if (!agent) throw Error();
  expect(await w.claims(agent.run, id)).toMatchObject({ ok: true });
  return { ...one, id, key: w.key(id), agent };
}

trial(
  "when the time is up it ends its runs, releases their claims with a note, and goes (B165)",
  async (w) => {
    const { runner, over, id, key, agent } = await working(w);
    writeFileSync(join(agent.cwd, "half.txt"), "half done");
    // The computer sleeps past the end of the time.
    w.later(9 * hour);
    await over;
    expect(runner.running).toBe(0);
    expect(await alive(agent.pid)).toBe(false);
    expect(releases(w, id)).toEqual([upNote]);
    expect(w.item(id).lease).toBeNull();
    expect(w.reports.runs()).toMatchObject([{ run: agent.run, state: "stopped" }]);
    expect(w.lines).toEqual([
      `${key}: started a worker (claude).`,
      "The time is up. Stopping the runs and releasing their claims.",
      `${key}: stopping, because the time is up.`,
      `${key}: a worker was stopped.`,
    ]);
    // Nothing of the limit is kept, so the build before reads the state too.
    const kept = JSON.parse(readFileSync(join(w.state, "runner.json"), "utf8"));
    expect(kept).toMatchObject({ runs: [], again: [{ id, tries: 0 }] });
    expect(JSON.stringify(kept)).not.toContain("time");
    // The next start goes on with the work, in the same folder.
    w.endsAt(w.now + hour);
    const next = start(w);
    const [again] = await w.agents(2);
    expect(again?.run).not.toBe(agent.run);
    expect(existsSync(join(again?.cwd ?? "", "half.txt"))).toBe(true);
    next.outside.ask();
    await next.over;
  },
);

trial(
  "waking after its time it starts nothing, wherever in a pass the computer slept (B165)",
  async (w) => {
    const id = w.add();
    const trees = worktrees(w.state);
    const starts: string[] = [];
    const empties: string[] = [];
    /** It slept before anything was started. */
    let early = false;
    /** The computer sleeps during the nth question to Hub or work in Git. */
    const at = (n: number) => {
      early = false;
      let count = 0;
      const step = () => {
        if (++count !== n) return;
        early = !starts.length;
        w.later(9 * hour);
      };
      const { hub } = w.deps();
      const sleepy: Hub = {
        async ask(...asked) {
          const reply = await hub.ask(...asked);
          step();
          return reply;
        },
      };
      const work: typeof trees.work = async (...about) => {
        const path = await trees.work(...about);
        step();
        return path;
      };
      const empty: typeof trees.empty = async (...about) => {
        const path = await trees.empty(...about);
        empties.push(path);
        step();
        return path;
      };
      w.endsAt(w.now + hour);
      return { hub: sleepy, trees: { ...trees, work, empty } };
    };
    const watched = {
      start: (o: Parameters<System["start"]>[0]) => {
        starts.push(o.cwd);
        return system.start(o);
      },
    };
    // First for a worker, and once nothing is ready, for a coordinator.
    for (const steps of [5, 4]) {
      let n = 0;
      do {
        const { runner, over, outside } = start(w, {}, watched, at(++n));
        if (n > 40) throw Error("too many steps");
        await until(() => early || starts.length, "a sleep or a start");
        if (!early) outside.ask();
        await over;
        expect(runner.running).toBe(0);
        if (early) expect(starts).toEqual([]);
      } while (early);
      expect(n).toBeGreaterThan(steps);
      expect(starts).toHaveLength(1);
      starts.length = 0;
      w.work(w.id, { type: "hold", id, reason: "Wait" } as never);
    }
    const roles = w.reports.runs().map((r) => r.role);
    expect(roles).toEqual(["coordinator", "worker"]);
    // The empty folder that was made for a coordinator that didn't start is gone again.
    expect(empties.length).toBeGreaterThan(1);
    expect(empties.filter((path) => existsSync(path))).toEqual([]);
  },
  {
    settings: ({ grants }) => ({
      roles: { worker: "claude", coordinator: { service: "claude", grantFile: grants.Groomer } },
    }),
  },
);

trial(
  "a claim of an interrupted run is released too, when the time is up before it goes on (B165)",
  async (w) => {
    const { runner, id, agent, over, outside } = await working(w);
    // The first runner is gone without a word, and the second has no time left.
    const state = structuredClone(runner.state);
    outside.ask();
    outside.ask();
    await over;
    await until(() => !runner.running);
    writeFileSync(join(w.state, "runner.json"), JSON.stringify(state));
    await w.claims(agent.run, id);
    expect(w.item(id).lease).not.toBeNull();
    const before = releases(w, id).length;
    w.endsAt(w.now);
    const second = start(w);
    await second.over;
    expect(w.reports.runs()).toHaveLength(1);
    expect(w.item(id).lease).toBeNull();
    expect(releases(w, id).slice(before)).toEqual([upNote]);
    expect(second.runner.state).toMatchObject({ runs: [], again: [{ id }] });
    // The same when the computer sleeps after the start was written down and before it is made.
    writeFileSync(join(w.state, "runner.json"), JSON.stringify(state));
    await w.claims(agent.run, id);
    let asleep = false;
    const third = start(
      w,
      {},
      {
        start: () => {
          throw Error("started");
        },
      },
      {
        timeUp() {
          const written = JSON.parse(readFileSync(join(w.state, "runner.json"), "utf8"));
          asleep ||= !!written.runs.length;
          return asleep;
        },
      },
    );
    await third.over;
    expect(asleep).toBe(true);
    expect(w.item(id).lease).toBeNull();
    expect(releases(w, id)).toHaveLength(before + 2);
    expect(third.runner.state).toMatchObject({ runs: [], again: [{ id }] });
  },
);

trial("Hub may need a moment after the computer woke (B165)", async (w) => {
  let away = 0;
  const { hub } = w.deps();
  const shaky: Hub = {
    ask: (...asked) =>
      away-- > 0 ? Promise.resolve({ ok: false, reason: "unavailable" }) : hub.ask(...asked),
  };
  const { over, id, key } = await working(w, {}, {}, { hub: shaky });
  away = 2;
  w.later(9 * hour);
  await over;
  expect(releases(w, id)).toEqual([upNote]);
  expect(w.lines.at(-1)).toBe(`${key}: a worker was stopped.`);
});

trial(
  "what a closed Hub can't take when the time is up is said, and the next start clears it up (B165)",
  async (w) => {
    const { over, runner, id, key, agent } = await working(w);
    w.unplug(true);
    w.later(9 * hour);
    await over;
    expect(w.lines.at(-1)).toBe(
      `${key} may still be claimed, because Hub can't be reached. The next start of the runner releases the claim, or it runs out by itself.`,
    );
    expect(runner.state.runs).toMatchObject([{ run: agent.run, over: {} }]);
    expect(w.item(id).lease).not.toBeNull();
    w.unplug(false);
    w.work(w.id, { type: "hold", id, reason: "Wait" } as never);
    w.endsAt(w.now + hour);
    const next = start(w);
    await until(() => !w.item(id).lease, "the release");
    next.outside.ask();
    await next.over;
    expect(releases(w, id)).toHaveLength(1);
    expect(next.runner.state.runs).toEqual([]);
  },
);

trial(
  "a claim that Hub takes back from nobody while agents are paused is named (B165)",
  async (w) => {
    const { over, runner, id, key, agent } = await working(w);
    w.sessions.pause(true);
    w.later(9 * hour);
    await over;
    expect(w.lines.at(-1)).toContain(
      `${key} may still be claimed, because agents are paused in Hub. The next start`,
    );
    expect(runner.state).toMatchObject({ runs: [], again: [{ id, owes: agent.run }] });
    w.sessions.pause(false);
    const next = start(w);
    await next.over;
    expect(w.item(id).lease).toBeNull();
    expect(next.runner.state.again[0]?.owes).toBeUndefined();
  },
);

trial(
  "a program that can't be ended is named, and nothing else is started on its item (B165)",
  async (w) => {
    const id = w.add();
    const stops: boolean[] = [];
    let gone = () => {};
    const deaf: Partial<System> = {
      start: () => ({
        pid: 4242,
        over: new Promise((done) => {
          gone = () => done({ code: null });
        }),
        stop: async (force) => void stops.push(force),
      }),
      startedAt: async () => 5000,
      findRun: async () => undefined,
      stopTree: async (_, force) => void stops.push(force),
    };
    w.endsAt(w.now + hour);
    // Almost a minute of waiting in vain.
    const wait = async (ms: number) => {
      w.later(ms);
      await pause(1);
    };
    const { runner, over } = start(w, {}, deaf, { wait });
    await until(() => runner.state.runs[0]?.began);
    w.later(9 * hour);
    await over;
    expect(stops).toEqual([false, true]);
    expect(runner.running).toBe(1);
    expect(runner.trouble).toBe(true);
    const undead = `${w.key(id)}: its agent couldn't be ended and may still be working, so `;
    const toEnd = `To end it yourself, type: ${endCommand(4242)}`;
    expect(w.lines.at(-1)).toBe(`${undead}its claim stays. ${toEnd}`);
    const run = runner.state.runs[0]?.run;
    // Beside it, a second program for the same run would work in the same folder.
    let started = 0;
    const next = w.runner(
      {
        ...deaf,
        start: () => {
          started++;
          throw Error("started");
        },
      },
      { wait },
    );
    w.endsAt(w.now + hour);
    await next.recover();
    await next.pass();
    expect(started).toBe(0);
    expect(next.state.runs).toMatchObject([{ run, pid: 4242 }]);
    expect(w.lines.at(-1)).toBe(`${undead}nothing starts on it. ${toEnd}`);
    gone();
  },
);

trial("work that was handed in, or asks the owner, stays as it is (B165)", async (w) => {
  const handed = await working(w);
  expect(await w.reviews(handed.agent.run, handed.id)).toMatchObject({ ok: true });
  w.later(9 * hour);
  await handed.over;
  expect(w.item(handed.id)).toMatchObject({ stage: "Review", lease: null });
  expect(releases(w, handed.id)).toEqual([]);
  expect(handed.runner.state.again).toEqual([]);
  expect(w.lines.at(-1)).toBe(`${handed.key}: a worker was stopped, after it had done its part.`);

  const asks = await working(w);
  const question = { question: "Which one?", default: "The first", blocks: true };
  const expectedRevision = w.db.get(w.id)?.revision;
  expect(
    await w.as("Runner", asks.agent.run, "decide", {
      ...{ id: asks.id, expectedRevision },
      ...question,
    }),
  ).toMatchObject({ ok: true });
  w.later(9 * hour);
  await asks.over;
  expect(w.item(asks.id)).toMatchObject({ lease: null });
  expect(w.item(asks.id).heldFor).toBeTruthy();
  expect(asks.runner.state.again).toEqual([]);
  expect(w.lines.at(-1)).toBe(
    `${asks.key}: a worker was stopped, after it had asked you something.`,
  );
});

trial("one look ends at its time too, or before it when its runs have ended (B165)", async (w) => {
  const { over, id } = await working(w, { once: true });
  w.later(2 * hour);
  await over;
  expect(releases(w, id)).toEqual([upNote]);
  w.everyone({ exit: 1 });
  w.endsAt(w.now + 99 * hour);
  const { runner, over: ended } = start(w, { once: true });
  await ended;
  expect(runner.running).toBe(0);
  expect(w.lines.at(-1)).toContain("a worker ended with an error");
  expect(w.lines.filter((line) => line.includes("The time is up"))).toHaveLength(1);
});

trial(
  "Ctrl-C takes the same way, and a second one ends everything at once (B122, B165)",
  async (w) => {
    const first = await working(w);
    first.outside.ask();
    await first.over;
    expect(first.outside.left).toBe(0);
    expect(releases(w, first.id)[0]).toMatch(/^The runner was stopped\. What this session/);
    expect(w.lines.slice(1)).toEqual([
      "Stopping the runs and releasing their claims.",
      `${first.key}: stopping, because you are stopping the runner.`,
      `${first.key}: a worker was stopped.`,
    ]);
    w.work(w.id, { type: "hold", id: first.id, reason: "Wait" } as never);
    // The time is up first, and the owner doesn't want to wait for an agent that goes on.
    const second = await working(w);
    w.does(second.agent.run, { stubborn: true });
    await until(() => !existsSync(join(w.plans, `${second.agent.run}.do`)));
    w.later(9 * hour);
    await until(() => w.lines.some((line) => line.startsWith("The time is up")));
    second.outside.ask();
    expect(w.lines.at(-1)).toBe("It is stopping already. Another Ctrl-C ends the runs at once.");
    expect(second.outside.left).toBe(0);
    second.outside.ask();
    await until(() => second.outside.left === 1, "the end at once");
    await second.over;
  },
);

trial(
  "a clock set back or a sleep while it stops makes it neither wait nor give up (B165)",
  async (w) => {
    const { over, agent } = await working(w);
    w.does(agent.run, { stubborn: true });
    await until(() => !existsSync(join(w.plans, `${agent.run}.do`)));
    w.later(9 * hour);
    await until(() => w.lines.some((line) => line.startsWith("The time is up")));
    w.later(-20 * hour);
    await until(() => w.lines.some((line) => line.includes("because the time is up")));
    w.later(3 * hour);
    await over;
    expect(await alive(agent.pid)).toBe(false);
    expect(w.lines.some((line) => line.includes("couldn't be ended"))).toBe(false);
  },
);

trial("a pass that waits for Hub doesn't keep the runs going (B165)", async (w) => {
  let hold = false;
  let go = () => {};
  const held = new Promise<void>((done) => {
    go = done;
  });
  const { hub } = w.deps();
  let waits = false;
  const hangs: Hub = {
    async ask(...asked) {
      if (hold) {
        waits = true;
        await held;
      }
      return hub.ask(...asked);
    },
  };
  const { over, runner, outside, id } = await working(w, {}, {}, { hub: hangs });
  hold = true;
  w.later(minute);
  await until(() => waits);
  w.later(9 * hour);
  // The look that comes about once a second, whatever else goes on.
  outside.look();
  await w.ended(runner);
  hold = false;
  go();
  await over;
  expect(releases(w, id)).toEqual([upNote]);
});

/** Made-up programs, whose end the test decides, and what the runner asked of each. */
function madeUp() {
  const programs: StandIn[] = [];
  const there = new Set<number>();
  /** What else the runner asked of the system, and whether that says anything about a process. */
  const asks = { rests: [] as number[], mute: false };
  const change: Partial<System> = {
    start: () => {
      const pid = 4242 + programs.length;
      const stops: boolean[] = [];
      let end = () => {};
      const over = new Promise<{ code: number | null }>((done) => {
        end = () => {
          there.delete(pid);
          done({ code: null });
        };
      });
      there.add(pid);
      const one = { end, stops, pid };
      programs.push(one);
      standIns.push(one);
      return { pid, over, stop: async (force) => void stops.push(force) };
    },
    // That no program has a number is always known.
    startedAt: async (pid) =>
      there.has(pid) ? (asks.mute ? ("unknown" as const) : 5000) : undefined,
    findRun: async () => (asks.mute ? "unknown" : undefined),
    mayBe: () => false,
    restarted: () => false,
    endRest: (pid) => void asks.rests.push(pid),
    hasRest: async () => false,
    stopTree: async (pid, force) => void programs[pid - 4242]?.stops.push(force),
  };
  return { programs, there, change, asks };
}
/** What the runner says when nobody can say whether the last agent of an item has ended. */
const unsure = (key: string, pid: number, so: string) =>
  `${key}: it isn't certain that its last agent has ended, so ${so}. To make sure, restart the computer. Or, if process ${pid} is still that agent, type: ${endCommand(pid)}`;
/** Leaves the state of a runner that was killed while these items were being worked on. */
function crashed(w: World, ...left: { id: string; pid: number; began?: number }[]) {
  const runs = left.map(({ id, pid, began }) => ({
    ...{ run: crypto.randomUUID(), role: "worker", service: "claude", projectId: w.id },
    ...{ id, key: w.key(id), tries: 0, at: w.now, pid, began },
  }));
  writeFileSync(join(w.state, "runner.json"), JSON.stringify({ version: 1, runs }));
  return runs.map(({ run }) => run);
}

for (const [when, sleeps] of [
  ["at its time", 9 * hour],
  ["in a pass long before that", minute],
] as const)
  trial(`a full disk keeps no agent going ${when} (B165)`, async (w) => {
    const { runner, over, id, key, agent } = await working(w);
    await until(() => runner.state.runs[0]?.began);
    // This one has to be ended by force too.
    w.does(agent.run, { stubborn: true });
    await until(() => !existsSync(join(w.plans, `${agent.run}.do`)));
    // From now on nothing of the state can be written, as on a full disk.
    mkdirSync(join(w.state, "runner.json.tmp"));
    w.later(sleeps);
    await over;
    expect(runner.running).toBe(0);
    expect(await alive(agent.pid)).toBe(false);
    expect(w.item(id).lease).toBeNull();
    expect(releases(w, id)).toHaveLength(1);
    expect(runner.trouble).toBe(true);
    const file = join(w.state, "runner.json");
    const wrong = `The runner can't write its file ${file}, because of an error (ERR_FS_EISDIR).`;
    const ends = "Stopping the runs and releasing their claims.";
    expect(w.lines.slice(1)).toEqual(
      sleeps > hour
        ? [
            `The time is up. ${ends}`,
            `${key}: stopping, because the time is up.`,
            wrong,
            `${key}: a worker was stopped.`,
          ]
        : [
            `${wrong} ${ends}`,
            `${key}: stopping, because the runner can't write its file.`,
            `${key}: a worker was stopped.`,
          ],
    );
  });

trial("when it can't write its file it starts nothing (B165)", async (w) => {
  const id = w.add();
  mkdirSync(join(w.state, "runner.json.tmp"));
  const first = start(w);
  await first.over;
  expect(w.lines).toHaveLength(1);
  expect(w.lines[0]).toMatch(/^The runner can't write its file .*\. Stopping\.$/);
  expect(first.runner.state.runs).toEqual([]);
  expect(first.runner.trouble).toBe(true);
  expect(w.reports.runs()).toEqual([]);
  // Once it can be written again, the next start takes the item as if nothing had been.
  rmdirSync(join(w.state, "runner.json.tmp"));
  const second = start(w);
  await w.agents(1);
  expect(second.runner.state.runs).toMatchObject([{ id, tries: 0 }]);
  second.outside.ask();
  await second.over;
});

trial(
  "an error of its own ends its runs too, and shows (B165)",
  async (w) => {
    let broken = false;
    const trees = worktrees(w.state);
    const work: typeof trees.work = (...about) =>
      broken ? Promise.reject(Error("broken")) : trees.work(...about);
    const { over, id, key, agent } = await working(w, {}, {}, { trees: { ...trees, work } });
    broken = true;
    w.add();
    w.later(minute);
    await expect(over).rejects.toThrow("broken");
    expect(await alive(agent.pid)).toBe(false);
    expect(w.item(id).lease).toBeNull();
    expect(w.lines.slice(1)).toEqual([
      "Stopping the runs and releasing their claims.",
      `${key}: stopping, because the runner met an error.`,
      `${key}: a worker was stopped.`,
    ]);
  },
  {
    settings: ({ command, grants }) => ({
      services: { claude: { command, grantFile: grants.Runner, atOnce: 2 } },
    }),
  },
);

trial("words that nobody can read now hold up no stop (B165)", async (w) => {
  let closed = false;
  const say = () => {
    if (closed) throw Error("EIO");
  };
  const { over, id, agent, outside, runner } = await working(w, {}, {}, { say });
  closed = true;
  // The window is closed, which a runner may hear more than once.
  outside.ask(true);
  outside.ask(true);
  await over;
  expect(outside.left).toBe(0);
  expect(runner.running).toBe(0);
  expect(await alive(agent.pid)).toBe(false);
  expect(w.item(id).lease).toBeNull();
});

trial("with little time left, programs get less of it to end by themselves (B165)", async (w) => {
  w.add();
  const { programs, change } = madeUp();
  const { over, outside, runner } = start(w, {}, change);
  await until(() => runner.state.runs[0]?.began);
  runner.hurry(3000);
  const asked = w.now;
  outside.ask(true);
  await until(() => programs[0]?.stops.length === 2, "the end by force");
  expect(w.now - asked).toBeLessThan(5000);
  programs[0]?.end();
  await over;
});

trial("Ctrl-C while it ends what a crash left waits for that, and is right (B165)", async (w) => {
  const [slow, gone] = [w.add(), w.add()];
  const { programs, there, change, asks } = madeUp();
  // One of the two goes on for a while, and the other had ended with the computer.
  change.start?.({} as never);
  const runs = crashed(w, { id: slow, pid: 4242, began: 5000 }, { id: gone, pid: 77, began: 1 });
  await w.claims(runs[0] ?? "", slow);
  await w.claims(runs[1] ?? "", gone);
  const times: number[] = [];
  const stopTree: System["stopTree"] = async (...one) => {
    times.push(w.now);
    await change.stopTree?.(...one);
  };
  const { over, outside, runner } = start(w, {}, { ...change, stopTree });
  await until(() => programs[0]?.stops.length, "the first word to stop");
  outside.ask();
  await until(() => programs[0]?.stops.length === 2, "the end by force");
  // The same 20 seconds as for any other, however seldom it looks.
  const [first = 0, last = 0] = times;
  expect(last - first).toBeGreaterThan(18_000);
  expect(last - first).toBeLessThan(21_000);
  programs[0]?.end();
  await over;
  // What it had started is ended with it. Of the other one that isn't certain.
  expect(asks.rests).toEqual([4242]);
  expect(there.size).toBe(0);
  expect(runner.trouble).toBe(false);
  expect(runner.state).toMatchObject({ runs: [] });
  expect([w.item(slow).lease, w.item(gone).lease]).toEqual([null, null]);
  expect(w.lines.join("\n")).not.toMatch(/couldn't be ended|may still be claimed/);
  expect(w.lines).toContain(
    "Stopping. An agent of an earlier runner gets up to 20 seconds to end.",
  );
});

trial(
  "when the system doesn't say whether an agent has ended, it isn't taken for gone (B165)",
  async (w) => {
    const [first, second] = [w.add(), w.add()];
    const { programs, change, asks } = madeUp();
    change.start?.({} as never);
    const [run] = crashed(w, { id: first, pid: 4242, began: 5000 });
    await w.claims(run ?? "", first);
    const key = w.key(first);
    const named = `${key}: its agent couldn't be ended and may still be working, so its claim stays. To end it yourself, type: ${endCommand(4242)}`;
    /** Nothing was started beside it, and nothing of it was forgotten. */
    const stays = ({ state }: { state: State }, started = 1) => {
      expect(programs).toHaveLength(started);
      expect(state.runs[0]).toMatchObject({ run, pid: 4242 });
      expect(state.again.filter((a) => a.id === first)).toEqual([]);
      expect(w.item(first).lease).not.toBeNull();
      expect(w.lines.join("\n")).not.toContain("put back in line");
    };
    // The answers stop while it is being ended, as when Ctrl-C ends the program that looks too.
    const one = start(w, {}, change);
    await until(() => programs[0]?.stops.length, "the first word to stop");
    asks.mute = true;
    one.outside.ask();
    await one.over;
    expect(w.lines.at(-1)).toBe(named);
    expect(one.runner.trouble).toBe(true);
    // Nobody could say that it was still that one, so it wasn't ended by force.
    expect(programs[0]?.stops).toEqual([false]);
    stays(one.runner);

    // From the start of the next runner there is no answer, so it doesn't touch that process. Only
    // one may run at once, but what nobody has seen to run takes no place from the other item.
    w.lines.length = 0;
    const next = start(w, {}, change);
    for (let i = 0; i < 3; i++) {
      w.later(5 * minute);
      await next.runner.pass();
    }
    expect(w.lines).toEqual([
      unsure(key, 4242, "nothing starts on it"),
      `${w.key(second)}: started a worker (claude).`,
    ]);
    // docs/runner.md says the same, for this system too.
    expect(readFileSync("docs/runner.md", "utf8")).toContain(`\`${endCommand(4242)}\``);
    stays(next.runner, 2);
    expect(next.runner.state.runs[1]).toMatchObject({ id: second });
    next.outside.ask();
    programs[1]?.end();
    await next.over;
    expect(w.lines.at(-1)).toBe(unsure(key, 4242, "its claim stays"));
    expect(next.runner.trouble).toBe(true);
    expect(programs[0]?.stops).toEqual([false]);
    stays(next.runner, 2);

    // Now the answers come and go. Once it is seen again it is ended by force, and only once. It
    // was seen to run, so it does take the one place there is.
    asks.mute = false;
    const last = start(w, {}, change);
    await until(() => programs[0]?.stops.length === 2, "the first word to stop");
    asks.mute = true;
    await until(() => last.runner.due > w.now, "the first pass");
    expect(programs[0]?.stops).toEqual([false, false]);
    for (const mute of [false, false, true]) {
      asks.mute = mute;
      w.later(5 * minute);
      await last.runner.pass();
      expect(programs[0]?.stops).toEqual([false, false, true]);
      stays(last.runner, 2);
    }
    // It has ended, and the item is free.
    asks.mute = false;
    programs[0]?.end();
    await until(() => programs.length > 2, "a start");
    expect(w.lines).toContain(`${key}: a worker was interrupted. It is put back in line.`);
    last.outside.ask();
    programs[2]?.end();
    await last.over;
  },
  { settings: () => ({ atOnce: 1 }) },
);

trial(
  "an agent is known to be gone without an answer when its number is, or after a restart (B165)",
  async (w) => {
    const id = w.add();
    const { programs, change, asks } = madeUp();
    asks.mute = true;
    // The runner was killed before it had written down when the agent started.
    let at = 0;
    const starts = async (left: number, more: Partial<System> = {}) => {
      at = w.now;
      crashed(w, { id, pid: left });
      const before = programs.length;
      const { over, outside } = start(w, {}, { ...change, ...more });
      await until(() => programs.length > before, "a start");
      outside.ask();
      programs.at(-1)?.end();
      await over;
    };
    await starts(77);
    // Now a program has the number, but no agent outlives a restart of the computer.
    change.start?.({} as never);
    const since: number[] = [];
    await starts(programs.at(-1)?.pid ?? 0, { restarted: (then) => since.push(then) > 0 });
    expect(new Set(since)).toEqual(new Set([at]));
    expect(w.lines.join("\n")).not.toMatch(/certain|couldn't/);
    // As the system itself says it.
    expect(system.restarted(Date.now())).toBe(false);
    expect(system.restarted(Date.now() - uptime() * 1000 - minute)).toBe(true);
  },
);

trial("when an agent started is asked again until the system says it (B165)", async (w) => {
  w.add();
  const { programs, change, asks } = madeUp();
  asks.mute = true;
  const { over, outside, runner } = start(w, {}, change);
  const began = () =>
    JSON.parse(readFileSync(join(w.state, "runner.json"), "utf8")).runs.map(
      (r: { began?: number }) => r.began,
    );
  await until(() => runner.due > w.now, "the first pass");
  expect(began()).toEqual([undefined]);
  asks.mute = false;
  w.later(5 * minute);
  await runner.pass();
  expect(began()).toEqual([5000]);
  outside.ask();
  programs[0]?.end();
  await over;
});

trial(
  "nothing starts beside an agent that gave its process another name (B165)",
  async (w) => {
    const id = w.add();
    const key = w.key(id);
    const { programs, change } = madeUp();
    const { mayBe } = system;
    const named = `process.title = "made-up"; setInterval(() => {}, 60_000)`;
    const agent = spawn(process.execPath, ["-e", named], { detached: true, stdio: "ignore" });
    const beside = spawn(process.execPath, ["-e", named], { stdio: "ignore" });
    const ended = once(agent, "exit");
    const { pid = 0 } = agent;
    try {
      crashed(w, { id, pid });
      const { startedAt, findRun } = system;
      const { over, outside, runner } = start(
        w,
        {},
        { ...change, startedAt, findRun, mayBe, restarted: () => false },
      );
      for (let i = 0; i < 2; i++) {
        w.later(5 * minute);
        await runner.pass();
      }
      expect(w.lines).toEqual([unsure(key, pid, "nothing starts on it")]);
      expect(programs).toEqual([]);
      expect(await alive(pid)).toBe(true);
      // A start that doesn't fit shows that it is another one, except where setting the clock moves it.
      const began = Number(await startedAt(pid));
      expect(mayBe(pid, began - hour)).toBe(process.platform === "linux");
      expect(sameStart(began, began - 4000)).toBe(process.platform === "linux");
      expect(sameStart(began, began - 9000)).toBe(false);
      // No agent of a runner is in the group of another program.
      expect(mayBe(beside.pid ?? 0, undefined)).toBe(false);
      // The owner types what they were told.
      expect(spawnSync("sh", ["-c", endCommand(pid)]).status).toBe(0);
      // It keeps its number until this program has heard of its end, which `ps` can say before that.
      await ended;
      expect(await alive(pid)).toBe(false);
      expect(mayBe(pid, undefined)).toBe(false);
      w.later(5 * minute);
      await until(() => programs.length, "a start");
      outside.ask();
      programs[0]?.end();
      await over;
    } finally {
      agent.kill("SIGKILL");
      beside.kill("SIGKILL");
    }
  },
  { here: posix },
);

trial(
  "a second Ctrl-C ends an agent of a crash only while it is still that one (B165)",
  async (w) => {
    const id = w.add();
    let began: number | "unknown" | "slow" | "moved" = 5000;
    const answers: (() => void)[] = [];
    let told = () => {};
    const stops: boolean[] = [];
    const change: Partial<System> = {
      startedAt: async () =>
        began === "slow"
          ? new Promise((done) => answers.push(() => done(undefined)))
          : began === "moved"
            ? 9_000_000
            : began,
      findRun: async () => undefined,
      // Where the clock was set, a start that doesn't fit shows nothing.
      mayBe: () => began === "moved",
      endRest: () => {},
      hasRest: async () => false,
      stopTree(_, force) {
        stops.push(force);
        // The system may need a moment for it, as on Windows.
        return new Promise((done) => {
          told = done;
        });
      },
    };
    for (const [now, kills] of [
      [9_000_000, false],
      ["unknown", false],
      ["slow", false],
      ["moved", false],
      [5000, true],
    ] as const) {
      crashed(w, { id, pid: 4242, began: 5000 });
      began = 5000;
      stops.length = 0;
      const { wait } = w.deps();
      const { runner, over, outside } = start(w, {}, change, {
        // The moment that it waits for the system is over only once the system has answered.
        wait: (ms) => (kills && ms === 3000 ? new Promise(() => {}) : wait(ms)),
      });
      await until(() => runner.due > w.now, "the first pass");
      expect(stops).toEqual([false, true]);
      began = now;
      outside.ask();
      outside.ask();
      if (kills) {
        await until(() => stops.length === 3);
        expect(outside.left).toBe(0);
        told();
      }
      await until(() => outside.left === 1, "the end at once");
      expect(stops).toHaveLength(kills ? 3 : 2);
      // Before it leaves, it names the one that it can't tell about.
      const line = `${w.key(id)}: its agent couldn't be ended and may still be working, so its claim stays. To end it yourself, type: ${endCommand(4242)}`;
      if (!kills) expect(w.lines.includes(line)).toBe(typeof now === "string");
      w.lines.length = 0;
      began = 9_000_000;
      for (const answer of answers) answer();
      await over;
    }
  },
);

trial("a second Ctrl-C during the first look names only what isn't certain (B165)", async (w) => {
  const [ours, gone, mute] = [w.add(), w.add(), w.add()];
  const { programs, change } = madeUp();
  change.start?.({} as never);
  crashed(w, { id: ours, pid: 4242 }, { id: gone, pid: 77 }, { id: mute, pid: 78 });
  let answer = (_at: undefined) => {};
  let looks = 0;
  const { over, outside } = start(
    w,
    {},
    {
      ...change,
      startedAt: async (pid) => {
        if (pid === 77) return undefined;
        // The first look at it goes on and on.
        if (pid === 4242 && ++looks === 1)
          return new Promise((done) => {
            answer = done;
          });
        return pid === 78 ? "unknown" : 5000;
      },
      findRun: async () => ({ pid: 4242, began: 5000 }),
    },
  );
  outside.ask();
  outside.ask();
  await until(() => outside.left, "the end at once");
  expect(programs[0]?.stops).toEqual([true]);
  expect(w.lines).toEqual(["Stopping.", unsure(w.key(mute), 78, "its claim stays")]);
  answer(undefined);
  await over;
});

trial(
  "what an ended agent may have left running is named before a new one starts there (B165)",
  async (w) => {
    const id = w.add();
    const { programs, change, asks } = madeUp();
    const asked: number[][] = [];
    crashed(w, { id, pid: 77, began: 6000 });
    const { over, outside } = start(
      w,
      { once: true },
      {
        ...change,
        async hasRest(...about) {
          asked.push(about);
          return true;
        },
      },
    );
    await until(() => programs.length, "a start");
    expect(asked).toEqual([[77, 6000]]);
    expect(asks.rests).toEqual([]);
    expect(w.lines).toEqual([
      `${w.key(id)}: something its last agent started may still be running. To end it, type: ${endCommand(77)}`,
      `${w.key(id)}: a worker was interrupted. It is put back in line.`,
      `${w.key(id)}: started a worker (claude).`,
    ]);
    outside.ask();
    programs[0]?.end();
    await over;
  },
);

trial(
  "what couldn't be ended counts as running, and its item is free once it is gone (B165)",
  async (w) => {
    const [first, second] = [w.add(), w.add()];
    const { programs, change } = madeUp();
    change.start?.({} as never);
    const [run] = crashed(w, { id: first, pid: 4242, began: 5000 });
    const { over, outside, runner } = start(w, {}, change);
    const named = () => w.lines.filter((line) => line.includes("couldn't be ended"));
    await until(() => named().length, "the word about it");
    expect(named()).toEqual([
      `${w.key(first)}: its agent couldn't be ended and may still be working, so nothing starts on it. To end it yourself, type: ${endCommand(4242)}`,
    ]);
    // Only one may run at once, so nothing starts on the other item either.
    for (let i = 0; i < 3; i++) {
      w.later(5 * minute);
      await runner.pass();
    }
    expect(programs).toHaveLength(1);
    expect(runner.state.runs).toMatchObject([{ run }]);
    expect(named()).toHaveLength(1);
    // The owner ends it, as they were told.
    programs[0]?.end();
    w.later(5 * minute);
    await until(() => programs.length > 1, "a start");
    expect(w.lines).toContain(`${w.key(first)}: a worker was interrupted. It is put back in line.`);
    expect(runner.state.runs).toMatchObject([{ run, id: first }]);
    expect(second).not.toBe(first);
    outside.ask();
    programs[1]?.end();
    await over;
    // Nothing is said to go on that has ended.
    expect(named()).toHaveLength(1);
    expect(runner.trouble).toBe(false);
  },
  { settings: () => ({ atOnce: 1 }) },
);

/** Puts a shell script in the place of a program of the system, which it can still call as `$real`. */
async function instead(dir: string, name: string, lines: string, run: () => Promise<void>) {
  const before = process.env.PATH ?? "";
  const real = before.split(delimiter).find((folder) => existsSync(join(folder, name))) ?? "";
  const bin = mkdtempSync(join(dir, "bin-"));
  writeFileSync(join(bin, name), `#!/bin/sh\nreal='${join(real, name)}'\n${lines}\n`, {
    mode: 0o755,
  });
  process.env.PATH = `${bin}${delimiter}${before}`;
  try {
    await run();
  } finally {
    process.env.PATH = before;
  }
}
test.skipIf(!posix)(
  "a look at a process that fails says so, and Ctrl-C in the terminal doesn't reach it (B165)",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-runner-"));
    const run = crypto.randomUUID();
    // One that has ended for certain.
    const { pid: gone = 0 } = spawnSync("true");
    const looks = async () => [
      await system.startedAt(process.pid),
      await system.startedAt(gone),
      await system.findRun(run),
    ];
    try {
      const [here, ...none] = await looks();
      expect(here).toBeTypeOf("number");
      expect(none).toEqual([undefined, undefined]);
      for (const broken of ["exit 1", "echo nonsense; exit 2", "kill -9 $$", "exec sleep 30"])
        await instead(dir, "ps", broken, async () => {
          expect(await looks(), broken).toEqual(["unknown", undefined, "unknown"]);
        });
      // A terminal sends its signals to the runner's group, and this is in one of its own.
      const file = join(dir, "group");
      await instead(
        dir,
        "ps",
        `"$real" -o pid=,pgid= -p $$ > '${file}'; exec "$real" "$@"`,
        async () => {
          expect(await system.startedAt(process.pid)).toBe(here);
        },
      );
      const [pid, group] = readFileSync(file, "utf8").trim().split(/\s+/);
      expect(Number(pid)).toBeGreaterThan(1);
      expect(group).toBe(pid);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  slow,
);

trial(
  "Git that hangs holds up the end only for a moment, and a half made folder isn't used (B165)",
  async (w) => {
    const id = w.add();
    const key = w.key(id);
    const pidFile = join(w.dir, "git.pid");
    const [run] = crashed(w, { id, pid: 77, began: 5000 });
    await w.claims(run ?? "", id);
    const hangs = `case "$*" in *"worktree add"*) echo $$ > '${pidFile}'; exec sleep 60;; esac\nexec "$real" "$@"`;
    await instead(w.dir, "git", hangs, async () => {
      const { over, runner } = start(w);
      w.endsAt(w.now + hour);
      await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim(), "Git");
      const began = Date.now();
      w.later(2 * hour);
      runner.look();
      await over;
      expect(Date.now() - began).toBeLessThan(5000);
      expect(await alive(Number(readFileSync(pidFile, "utf8")))).toBe(false);
      expect(w.item(id).lease).toBeNull();
      expect(w.reports.runs().filter((r) => r.state === "running")).toEqual([]);
      expect(w.lines.at(-1)).toBe("The time is up. Stopping.");
    });
    // Git says itself which one it is still making, or was ended in.
    const trees = worktrees(w.state);
    const [project] = w.settings.projects;
    if (!project) throw Error();
    const path = await trees.work(project, key);
    expect(await trees.work(project, key)).toBe(path);
    const mark = join(w.repo, ".git", "worktrees", key, "locked");
    writeFileSync(mark, "initializing");
    const half = `${key} is only half made. docs/runner.md says how to remove it.`;
    await expect(trees.work(project, key)).rejects.toThrow(half);
    // The same when the owner has deleted its folder, and then the command from there helps.
    rmSync(path, { recursive: true });
    await expect(trees.work(project, key)).rejects.toThrow(half);
    expect(readFileSync("docs/runner.md", "utf8")).toContain("with `-f -f` after `remove`");
    const remove = ["-C", w.repo, "worktree", "remove", "-f", "-f", path];
    expect(spawnSync("git", remove).status).toBe(0);
    expect(await trees.work(project, key)).toBe(path);
  },
  { here: posix },
);

trial("a claim that ran out in Hub during the sleep still gets its note (B165)", async (w) => {
  const { over, runner, id, key } = await working(w);
  // The runner has seen the claim.
  w.later(minute);
  await until(() => runner.state.runs[0]?.name, "the name of the claim");
  try {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 9 * hour });
    w.later(9 * hour);
    await over;
  } finally {
    vi.useRealTimers();
  }
  expect(releases(w, id)).toEqual([]);
  expect(notesOf(w, id, "comment")).toEqual([upNote]);
  expect(w.lines.at(-1)).toBe(`${key}: a worker was stopped.`);
});

trial("the time is up during a start, and the words come in their order (B165)", async (w) => {
  const id = w.add();
  w.endsAt(w.now + hour);
  let first = true;
  const { over, outside } = start(
    w,
    {},
    {
      async startedAt(pid) {
        if (first) {
          first = false;
          w.later(2 * hour);
          outside.look();
          await pause(100);
        }
        return system.startedAt(pid);
      },
    },
  );
  await over;
  expect(w.lines).toEqual([
    `${w.key(id)}: started a worker (claude).`,
    "The time is up. Stopping the runs and releasing their claims.",
    `${w.key(id)}: stopping, because the time is up.`,
    `${w.key(id)}: a worker was stopped.`,
  ]);
});

trial("a claim that Hub refuses to release is named (B165)", async (w) => {
  const { hub } = w.deps();
  const strict: Hub = {
    ask: (who, operation, payload) =>
      operation === "release"
        ? Promise.resolve({ ok: false, reason: "conflict" })
        : hub.ask(who, operation, payload),
  };
  const { over, runner, id, key, agent } = await working(w, {}, {}, { hub: strict });
  w.later(9 * hour);
  await over;
  expect(w.lines.at(-1)).toBe(
    `${key} may still be claimed, because Hub refused to release it. The next start of the runner releases the claim, or it runs out by itself.`,
  );
  expect(runner.state).toMatchObject({ runs: [], again: [{ id, owes: agent.run }] });
});

trial("a sleep before its time is no silence of its agents (B165)", async (w) => {
  const id = w.add();
  w.endsAt(w.now + 24 * hour);
  const { over, outside, runner } = start(w);
  const [agent] = await w.agents(1);
  await until(() => runner.state.runs[0]?.began);
  // It really is silent for a while, and then the computer sleeps for much longer than allowed.
  w.later(9 * hour);
  outside.look();
  await runner.pass();
  w.later(minute);
  await runner.pass();
  expect(runner.running).toBe(1);
  expect(await alive(agent?.pid ?? 0)).toBe(true);
  expect(w.lines).toEqual([`${w.key(id)}: started a worker (claude).`]);
  outside.ask();
  await over;
});

trial("a sleep while it stops takes nothing from the time to end in (B165)", async (w) => {
  w.add();
  const { programs, change } = madeUp();
  let awake = 0;
  const wait = async (ms: number) => {
    w.later(ms);
    awake += ms;
    await pause(1);
  };
  const { over, outside, runner } = start(w, {}, change, { wait });
  await until(() => runner.state.runs[0]?.began);
  outside.ask();
  const asked = awake;
  await pause(20);
  w.later(9 * hour);
  await until(() => programs[0]?.stops.length === 2, "the end by force");
  expect(awake - asked).toBeGreaterThan(17_000);
  // Asleep again, right after it was ended by force. The system needs a moment for that.
  w.later(9 * hour);
  const forced = awake;
  await until(() => awake - forced > 5000);
  programs[0]?.end();
  await over;
  expect(runner.running).toBe(0);
  expect(runner.trouble).toBe(false);
});

test("the starts that docs/runner.md shows say how long (B165)", () => {
  const page = readFileSync("docs/runner.md", "utf8");
  const lines = [...page.matchAll(/```sh\n([\s\S]*?)```/g)]
    .flatMap(([, block = ""]) => block.trim().split("\n"))
    .filter((line) => line.startsWith("hub-runner"));
  const starts = lines.filter((line) => !line.includes("--dry-run"));
  expect(starts.length).toBeGreaterThan(0);
  for (const line of starts) expect(read(line), line).toBeDefined();
});
