import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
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
import { type System, system } from "../../apps/runner/processes";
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
const refusal = (line: string) => {
  try {
    return `accepted: ${read(line)}`;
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
    ["--for 721h", "--for 721h is more than 30 days, so say --no-limit if you mean that."],
    ["--until", "--until needs a time after it, such as --until 23:30."],
    ["--until 25:00", `--until 25:00 isn't a time like 23:30 or "2026-12-26 07:00".`],
    ["--until 24:00", `--until 24:00 isn't a time like 23:30 or "2026-12-26 07:00".`],
    ["--until 23:60", `--until 23:60 isn't a time like 23:30 or "2026-12-26 07:00".`],
    ["--until -1:00", `--until -1:00 isn't a time like 23:30 or "2026-12-26 07:00".`],
    ["--until later", `--until later isn't a time like 23:30 or "2026-12-26 07:00".`],
    ["--until 11pm", `--until 11pm isn't a time like 23:30 or "2026-12-26 07:00".`],
    [
      "--until 2027-02-30T07:00",
      `--until 2027-02-30T07:00 isn't a time like 23:30 or "2026-12-26 07:00".`,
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
  const before = process.env.TZ;
  process.env.TZ = zone;
  try {
    return run();
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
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
const trial = (
  name: string,
  run: (w: World) => Promise<void>,
  more?: Parameters<typeof world>[0],
) =>
  test(
    name,
    async () => {
      const w = await world(more);
      try {
        await run(w);
      } finally {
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
  const outside = { ask: () => {}, look: () => {}, left: 0 };
  const over = drive(
    runner,
    {
      ...w.deps(),
      onAsk(ask) {
        outside.ask = ask;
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
const releases = (w: World, id: string) =>
  (w.db.get(w.id)?.history ?? []).flatMap(({ work }) =>
    work && "item" in work && work.item.id === id && work.type === "release" ? [work.note] : [],
  );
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
        stop: (force) => void stops.push(force),
      }),
      startedAt: async () => 5000,
      findRun: async () => undefined,
      stopTree: (_, force) => void stops.push(force),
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
    expect(w.lines.at(-1)).toBe(
      `${w.key(id)}: its program couldn't be ended, and still runs as process 4242. End it yourself. The next start of the runner tries again too.`,
    );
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
    expect(w.lines.at(-1)).toBe(
      `That program couldn't be ended. Nothing starts on ${w.key(id)} until you end process 4242 yourself.`,
    );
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
    expect(second.outside.left).toBe(1);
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
  await until(() => runner.running === 0, "the run to end");
  hold = false;
  go();
  await over;
  expect(releases(w, id)).toEqual([upNote]);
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
