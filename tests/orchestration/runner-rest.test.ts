import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { endCommand, type System, system } from "../../apps/runner/processes";
import { type Listed, noteStarted, type Ran, stillRuns } from "../../apps/runner/rest";
import { pause, until, type World, world } from "./fixtures/runnerWorld";

/** What the runner says at its end about what its agents started (B219, PH-120). */
const minute = 60_000;
const slow = 60_000;
const windows = process.platform === "win32";

const one = (pid: number, parent: number, at: number, more: Partial<Listed> = {}): Listed => ({
  ...{ pid, parent, began: at * minute, name: `p${pid}.exe` },
  ...more,
});
/** An agent with the number 100, which ran from minute 10 to 20. */
const agent = (more: Partial<Ran> = {}): Ran => ({
  ...{ key: "PS-1", pid: 100, from: 10 * minute, to: 10 * minute, ended: 20 * minute },
  seen: new Map(),
  ...more,
});
const found = (all: Listed[], ...ran: Ran[]) => {
  const { ours, maybe } = stillRuns(all, ran.length ? ran : [agent()]);
  return { ours: ours.map(({ pid }) => pid), maybe: maybe.map(({ pid }) => pid) };
};
const none = { ours: [], maybe: [] };
/** The runner, and a desktop that has been there all the time. */
const always = [one(1, 0, 0, { others: true }), one(50, 1, 0), one(60, 50, 9)];

test("a program is an agent's when its parent's number and the times fit", () => {
  expect(found(always)).toEqual(none);
  const child = one(200, 100, 15);
  expect(found([...always, child])).toEqual({ ours: [200], maybe: [] });
  expect(stillRuns([child], [agent()]).ours).toEqual([{ ...child, key: "PS-1" }]);
  // Only the first of those that belong together, whoever is asked first.
  const more = [one(202, 201, 17), one(201, 200, 16), child];
  expect(found([...always, ...more])).toEqual({ ours: [200], maybe: [] });
  // The number is another program's by now, and that has started this one.
  const later = one(100, 50, 21);
  expect(found([...always, later, one(200, 100, 22)])).toEqual(none);
  expect(found([...always, one(200, 100, 22)])).toEqual(none);
  expect(found([...always, later, child])).toEqual({ ours: [200], maybe: [] });
  // One from before has nothing to do with it, although its parent had that number.
  expect(found([...always, one(200, 100, 5)])).toEqual(none);
});

test("what only its time speaks for is never called an agent's", () => {
  expect(found([...always, one(200, 150, 15)])).toEqual({ ours: [], maybe: [200] });
  expect(found([...always, one(200, 150, 9)])).toEqual(none);
  expect(found([...always, one(200, 150, 21)])).toEqual(none);
  expect(found([...always, one(200, 150, 15, { others: true })])).toEqual(none);
  // Its parent still runs, so it is known where it comes from.
  expect(found([...always, one(200, 50, 15)])).toEqual(none);
  // The first program of a system and that of a user take in what has lost its parent.
  const user = one(70, 1, 0, { name: "systemd" });
  expect(found([...always, one(200, 1, 15)])).toEqual({ ours: [], maybe: [200] });
  expect(found([...always, user, one(200, 70, 15)])).toEqual({ ours: [], maybe: [200] });
  // Nobody saw when an agent of an earlier runner ended.
  const child = one(200, 100, 15);
  expect(found([...always, child], agent({ earlier: true }))).toEqual({ ours: [], maybe: [200] });
  expect(found([...always, one(200, 150, 15)], agent({ earlier: true }))).toEqual(none);
});

test("a program with the name of a console is left out only beside the one that started it", () => {
  const host = (pid: number, parent: number, at = 15) =>
    one(pid, parent, at, { name: "conhost.exe" });
  const child = one(200, 100, 15);
  expect(found([...always, child, host(201, 200)])).toEqual({ ours: [200], maybe: [] });
  expect(found([...always, host(201, 60)])).toEqual(none);
  // What started it has ended, so it may be any program that calls itself that.
  expect(found([...always, host(200, 100)])).toEqual({ ours: [200], maybe: [] });
  expect(found([...always, host(200, 150)])).toEqual({ ours: [], maybe: [200] });
  // It can have started others, and with it the first of them would be left out too.
  const more = [host(200, 100), one(201, 200, 16), host(202, 201, 16)];
  expect(found([...always, ...more])).toEqual({ ours: [200], maybe: [] });
  const ran = agent();
  for (const pid of [200, 201]) ran.seen.set(pid, 15 * minute);
  expect(found([...always, host(200, 60), one(201, 200, 15)], ran)).toEqual({
    ...{ ours: [201], maybe: [] },
  });
});

test("what was seen while the agent ran is still known when nothing shows it any more", () => {
  const ran = agent({ ended: undefined });
  const start = one(100, 50, 10);
  noteStarted([...always, start, one(200, 100, 11), one(201, 200, 12), one(300, 150, 12)], ran);
  expect([...ran.seen.keys()]).toEqual([200, 201]);
  ran.ended = 20 * minute;
  // Both parents have ended.
  expect(found([...always, one(201, 200, 12)], ran)).toEqual({ ours: [201], maybe: [] });
  // Another program has the number.
  expect(found([...always, one(201, 200, 21)], ran)).toEqual(none);
  expect(found([...always, one(201, 200, 19)], ran)).toEqual({ ours: [], maybe: [201] });
  // Another program that got the agent's number isn't the agent.
  const other = agent();
  noteStarted([...always, one(100, 50, 12), one(200, 100, 13)], other);
  expect(other.seen.size).toBe(0);
});

test("on Linux the session says whose a program is", () => {
  const child = one(200, 1, 15, { session: 100, leads: true });
  expect(found([...always, child])).toEqual({ ours: [200], maybe: [] });
  expect(found([...always, { ...child, session: 100, began: 5 * minute }])).toEqual(none);
  expect(found([...always, { ...child, session: 200 }])).toEqual({ ours: [], maybe: [200] });
});

test("an agent that couldn't be ended is named by the runner, so what it started isn't", () => {
  const all = [...always, one(100, 50, 10), one(200, 100, 15), one(201, 200, 16)];
  expect(found(all, agent({ ended: undefined }))).toEqual(none);
  // Numbers that lead round in a circle don't hold it up.
  expect(found([one(200, 201, 15), one(201, 200, 15)])).toEqual(none);
});

/** With this computer's own clock and list of programs. Those of nobody here count as another's. */
async function real(w: World, change: Partial<System> = {}, now = Date.now) {
  const itemId = w.add();
  const mine = new Set<number>();
  const list = async () => {
    const all = await system.list();
    if (all === "unknown") throw Error("This computer didn't say what runs");
    return all.map((p) => (mine.has(p.pid) ? p : { ...p, others: true }));
  };
  const lines: string[] = [];
  const say = (line: string) => void lines.push(line);
  const runner = w.runner({ list, ...change }, { now, wait: pause, say });
  await runner.pass();
  const [agent] = await w.agents(1);
  if (!agent) throw Error("No agent");
  return { runner, agent, key: w.key(itemId), mine, lines };
}
const runs = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function apart(w: World, run: string) {
  const file = join(w.plans, `${run}.apart`);
  await until(() => existsSync(file) && readFileSync(file, "utf8").endsWith("]"), "its programs");
  return JSON.parse(readFileSync(file, "utf8")) as [number, number];
}
const nothing = "The runner found nothing still running that its agents started.";
const clear = (pids: number[]) => {
  for (const pid of pids) if (runs(pid)) process.kill(pid, "SIGKILL");
};

for (const [how, steps] of [
  ["in time", { apart: true, exit: 0 }],
  ["by force", { apart: true, stubborn: true }],
] as const)
  test(
    `what an agent that ended ${how} left running is named, and goes on (PH-120)`,
    async () => {
      const w = await world();
      const all: number[] = [];
      try {
        const { runner, agent, key, mine, lines } = await real(w);
        w.does(agent.run, steps);
        const [own, lost] = await apart(w, agent.run);
        // By force the first ends before the test does, and then its number may be another program's.
        all.push(...(how === "in time" ? [own] : []), lost);
        // Somebody else's program, which also lost what started it.
        const start = `const { pid } = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore", detached: true, windowsHide: true }); console.log(pid); process.exit()`;
        const other = Number(
          spawnSync(process.execPath, ["-e", start], { encoding: "utf8" }).stdout,
        );
        all.push(other);
        for (const pid of [own, ...all]) mine.add(pid);
        if (how === "in time") await until(() => !runner.running, "its end");
        else runner.hurry(1500);
        await runner.stop("owner");
        const says = lines.filter((line) => /still running/.test(line)).join("\n");
        if (windows) {
          const its = `${key}: node.exe (${own}), which its agent started, is still running. To end it, type: ${endCommand(own)}`;
          // By force Windows ends all that it knows the agent has started.
          expect(says.includes(its)).toBe(how === "in time");
          expect(runs(own)).toBe(how === "in time");
          expect(runner.trouble).toBe(how === "in time");
        } else expect(says).toContain(`(${own})`);
        const unsure = says.split("\n").find((line) => line.startsWith("The runner can't tell"));
        for (const pid of [lost, other]) {
          expect(unsure).toContain(`(${pid})`);
          expect(says).not.toContain(endCommand(pid));
          expect(runs(pid)).toBe(true);
        }
        expect(says).not.toContain(nothing);
      } finally {
        clear(all);
        await w.close();
      }
    },
    slow,
  );

test("when nothing is left the runner says so, and when it can't know it says that", async () => {
  for (const [change, back, line] of [
    [{}, false, nothing],
    [
      { list: async () => "unknown" as const },
      false,
      "The runner can't tell whether anything that its agents started is still running, because the computer didn't answer. To make sure, restart the computer.",
    ],
    [
      { list: async () => [] },
      true,
      "The runner can't tell whether anything that its agents started is still running, because its clock was set back. To make sure, restart the computer.",
    ],
  ] as const) {
    const w = await world();
    try {
      let set = 0;
      const { runner, agent, lines } = await real(w, change, () => Date.now() - set);
      w.does(agent.run, { child: true, exit: 0 });
      await until(() => !runner.running, "its end");
      const child = Number(readFileSync(join(w.plans, `${agent.run}.child`), "utf8"));
      // Windows has ended it with its agent, and its number may be another program's by now.
      if (!windows) clear([child]);
      await until(() => !runs(child), "the end of what it started");
      if (back) set = 10 * minute;
      runner.look();
      await runner.stop("owner");
      expect(lines.at(-1)).toBe(line);
      // Once it has looked, an end by force adds nothing.
      await runner.kill();
      expect(lines.at(-1)).toBe(line);
      expect(runner.trouble).toBe(false);
    } finally {
      await w.close();
    }
  }
}, 120_000);

test("names that an agent made up don't get into what the runner says", async () => {
  const w = await world();
  try {
    const name = "node.exe (1). To end it, type: del .exe";
    let began = 0;
    const list = async () => [{ pid: 4321, parent: 77, began, name }];
    const { runner, agent, lines } = await real(w, { list });
    began = Date.now();
    w.does(agent.run, { exit: 0 });
    await until(() => !runner.running, "its end");
    await runner.stop("owner");
    expect(lines.at(-1)).toContain("still running: a program (4321). They began");
    expect(lines.join("\n")).not.toContain("del ");
  } finally {
    await w.close();
  }
});

test("a second Ctrl-C ends it at once, so it says that it didn't look", async () => {
  const w = await world();
  try {
    const { runner, lines } = await real(w);
    const stops = runner.stop("owner");
    await runner.kill();
    const line =
      "The runner didn't look whether anything else that its agents started is still running.";
    expect(lines.at(-1)).toBe(line);
    await stops;
    expect(lines.filter((one) => /still running/.test(one))).toEqual([line]);
  } finally {
    await w.close();
  }
});
