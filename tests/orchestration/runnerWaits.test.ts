import { afterEach, expect, test, vi } from "vitest";
import { startOf } from "../../packages/core/notes";
import { type World, world } from "./fixtures/runnerWorld";

/* What the runner does with a run that waits, or that let go of its work to wait (B182). */
const minute = 60_000;
afterEach(() => vi.useRealTimers());
const trial = (name: string, run: (w: World) => Promise<void>) =>
  test(name, async () => {
    const w = await world();
    try {
      await run(w);
    } finally {
      await w.close();
    }
  }, 30_000);
const revision = (w: World) => w.db.get(w.id)?.revision;
const states = (w: World) => w.reports.runs().map((r) => r.state);
const notes = (w: World, id: string) =>
  (w.db.get(w.id)?.history ?? []).flatMap(({ work }) =>
    work && "item" in work && work.item.id === id && work.note ? [work.note] : [],
  );

trial(
  "a run that said it waits for an hour isn't stopped as silent after 15 minutes (B182)",
  async (w) => {
    const id = w.add();
    const runner = w.runner();
    await runner.pass();
    const [first] = await w.agents(1);
    if (!first) throw Error();
    await w.claims(first.run, id);
    const wait = { for: "the long test in the background", minutes: 60 };
    expect(
      await w.as("Runner", first.run, "progress", {
        ...{ id, expectedRevision: revision(w), note: "It runs", wait },
      }),
    ).toMatchObject({ ok: true, wait: { for: wait.for } });
    w.later(minute);
    await runner.pass();
    w.later(16 * minute);
    await runner.pass();
    expect.soft(runner.state.runs[0]?.stopped).toBeUndefined();
    await w.ended(runner).catch(() => {});
    await runner.pass();
    expect.soft(states(w)).toEqual(["running"]);
    expect.soft(w.item(id).wait).toBeDefined();
  },
);

trial(
  "a run that let go of its work to wait did as Hub says, and hasn't failed (B182)",
  async (w) => {
    const id = w.add();
    const runner = w.runner();
    const seen = new Set<string>();
    for (let i = 1; i <= 3; i++) {
      await runner.pass();
      const run = (await w.agents(i)).find((one) => !seen.has(one.run));
      if (!run) throw Error();
      seen.add(run.run);
      await w.claims(run.run, id);
      const wait = { for: `run ${i} on the bench` };
      expect(
        await w.as("Runner", run.run, "release", { id, expectedRevision: revision(w), wait }),
      ).toMatchObject({ ok: true });
      w.does(run.run, { exit: 0 });
      await w.ended(runner);
      await runner.pass();
      if (i === 1) {
        expect.soft(states(w)).not.toContain("failed");
        expect.soft(runner.state.again[0]?.tries ?? 0).toBe(0);
      }
      w.work(w.id, { type: "endWait", id } as never);
      w.later(10 * minute);
    }
    await runner.pass();
    expect(notes(w, id).filter((note) => startOf(note)?.includes("tried this 3 times"))).toEqual(
      [],
    );
  },
);

/** The first run claims the item and says or does something with it. */
async function begin(w: World, operation: string, payload: object) {
  const id = w.add();
  const runner = w.runner();
  await runner.pass();
  const [first] = await w.agents(1);
  if (!first) throw Error();
  await w.claims(first.run, id);
  expect(
    await w.as("Runner", first.run, operation, { id, expectedRevision: revision(w), ...payload }),
  ).toMatchObject({ ok: true });
  return { id, runner, first };
}

trial("a run has its fifteen silent minutes once its wait is over (B182)", async (w) => {
  const wait = { for: "the long test", minutes: 60 };
  const { runner } = await begin(w, "progress", { note: "It runs", wait });
  // Hub's clock goes with the runner's, as on one computer, and there is a pass each half minute.
  vi.useFakeTimers({ toFake: ["Date"] });
  let stopped: number | undefined;
  for (let half = 1; half <= 2 * 80 && stopped === undefined; half++) {
    w.later(minute / 2);
    vi.setSystemTime(Date.now() + minute / 2);
    await runner.pass();
    if (runner.state.runs[0]?.stopped) stopped = half / 2;
  }
  expect(stopped).toBeGreaterThanOrEqual(74);
});

/** How many runs start on an item when each of them ends with an error before it claims it. */
async function crashes(w: World, runner: ReturnType<World["runner"]>, apart = 10) {
  const before = w.reports.runs().length;
  w.everyone({ exit: 1 });
  for (let i = 0; i < 8; i++) {
    w.later(apart * minute);
    await runner.pass();
    await w.ended(runner);
    await runner.pass();
  }
  return w.reports.runs().length - before;
}
trial("runs that crash before they claim their work are three at the most (B182)", async (w) => {
  w.add();
  expect(await crashes(w, w.runner())).toBe(3);
});
for (const apart of [10, 0])
  trial(
    `the same on work whose wait is over, with ${apart} minutes between the passes (B182)`,
    async (w) => {
      const { id, runner, first } = await begin(w, "release", { wait: { for: "the bench" } });
      w.does(first.run, { exit: 0 });
      await w.ended(runner);
      await runner.pass();
      w.work(w.id, { type: "endWait", id } as never);
      expect(await crashes(w, runner, apart)).toBeLessThanOrEqual(3);
    },
  );
