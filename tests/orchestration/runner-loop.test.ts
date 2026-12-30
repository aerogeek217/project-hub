import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { preview } from "../../apps/runner/loop";
import { system } from "../../apps/runner/processes";
import { branchOf } from "../../apps/runner/programs";
import { emptyState, lockState } from "../../apps/runner/state";
import { WorktreeError, worktrees } from "../../apps/runner/worktrees";
import type { Item } from "../../packages/contracts/work";
import { dispatchAction, fieldsOf } from "../../packages/core/control";
import {
  evil,
  evilMark,
  git,
  unlisted,
  unseen,
  until,
  type World,
  world,
} from "./fixtures/runnerWorld";

/*
 * The runner's loop with made-up agents, a made-up repository, and Hub's real rules over its real
 * channel (B122, B123). The clock is the test's own, so nothing waits for minutes.
 */
const slow = 60_000;
const minute = 60_000;
/** A world that is always cleaned up. */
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
const notesOn = (w: World, id: string) =>
  (w.db.get(w.id)?.history ?? []).flatMap(({ work, agent }) =>
    work && "item" in work && work.item.id === id && work.note
      ? [{ type: work.type, note: work.note, agent }]
      : [],
  );
const states = (w: World) => w.reports.runs().map((r) => r.state);
const names = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: "utf8" }).filter(
    (n) => !/[\\/]?\.git[\\/]/.test(n),
  );
const alive = async (pid: number) => (await system.startedAt(pid)) !== undefined;
const sam = { kind: "Human", name: "Sam" } as const;

trial(
  "only ready work in a named project starts, and nothing of its text gets out (rules 3, 9)",
  async (w) => {
    const held = w.add({ worker: undefined });
    await w.claims("11111111-1111-4111-8111-111111111111", held, "Checker");
    const person = w.add({ assignee: sam });
    const agent = w.add({ assignee: { kind: "Agent", name: "Someone else" } });
    const onHold = w.add();
    w.work(w.id, { type: "hold", id: onHold, reason: evil.split("\n")[0] } as never);
    const elsewhere = w.add({}, w.other);
    const ready = w.add();
    const blocked = w.add({ dependencies: [ready] });
    // A dry run says so, and changes nothing.
    const revision = w.db.get(w.id)?.revision;
    const lines = await preview(w.deps(), emptyState());
    expect(lines[0]).toContain(`${w.key(ready)}: would start a worker (claude) on the branch hub/`);
    expect(lines.filter((line) => line.includes("would start"))).toHaveLength(1);
    const said = (id: string, project = w.id) =>
      lines.find((l) => l.startsWith(w.key(id, project)));
    expect(said(person)).toContain("assigned to someone else");
    expect(said(agent)).toContain("assigned to someone else");
    expect(said(onHold)).toContain("on hold");
    expect(said(blocked)).toContain(`is blocked by ${w.key(ready)}`);
    expect(said(elsewhere, w.other)).toContain("isn't in your settings");
    expect(w.db.get(w.id)?.revision).toBe(revision);
    expect(w.reports.runs()).toEqual([]);
    expect(readdirSync(w.state).sort()).toEqual(["logs", "worktrees"]);
    expect(readdirSync(join(w.state, "worktrees"))).toEqual([]);

    const runner = w.runner();
    await runner.pass();
    const [started] = await w.agents(1);
    await runner.pass();
    expect(w.reports.runs()).toMatchObject([
      { item: ready, role: "worker", state: "running", by: "Runner" },
    ]);
    expect(started?.cwd.endsWith(w.key(ready))).toBe(true);
    expect(git(started?.cwd ?? "", "branch", "--show-current")).toBe(
      `hub/${w.key(ready).toLowerCase()}`,
    );
    // The title is in no argument, file name, report, line or state, and none of it was run.
    const kept = readFileSync(join(w.state, "runner.json"), "utf8");
    const out = [started?.args, w.lines, lines, names(w.dir), w.reports.runs(), kept];
    expect(JSON.stringify(out)).not.toMatch(evilMark);
    // Nor did a hook of the repository run.
    expect(names(w.dir).filter((name) => name.endsWith("hooked"))).toEqual([]);
    expect(started?.env.PROJECT_HUB_SESSION).toBeUndefined();
    expect(started?.env.OPENAI_API_KEY).toBeUndefined();
  },
  { env: { ...process.env, OPENAI_API_KEY: "made up", PROJECT_HUB_SESSION: "x" } },
);

trial("a run that finishes, asks, or ends without a review ends as it should (B122)", async (w) => {
  const id = w.add();
  const runner = w.runner();
  await runner.pass();
  const [first] = await w.agents(1);
  if (!first) throw Error();
  // It ends without a review: its claim is released with a note, and that was one try.
  expect(await w.claims(first.run, id)).toMatchObject({ ok: true });
  w.does(first.run, { exit: 0 });
  await w.ended(runner);
  await runner.pass();
  expect(w.item(id)).toMatchObject({ stage: "Doing", lease: null });
  expect(notesOn(w, id).at(-1)).toMatchObject({ type: "release", agent: "Runner" });
  expect(notesOn(w, id).at(-1)?.note).toContain("without sending the work to review");
  expect(states(w)).toEqual(["failed"]);
  expect(runner.state.again).toMatchObject([{ id, tries: 1, name: "Runner" }]);
  // Not before ten seconds, and then in the same worktree, with what was left there.
  writeFileSync(join(first.cwd, "half.txt"), "half done");
  w.later(9000);
  await runner.pass();
  expect(runner.running).toBe(0);
  w.later(1500);
  await runner.pass();
  const [second] = await w.agents(2);
  if (!second) throw Error();
  expect(second.run).not.toBe(first.run);
  expect(existsSync(join(second.cwd, "half.txt"))).toBe(true);
  // It asks the owner something. That holds the item, and doesn't stop the run.
  await w.claims(second.run, id);
  const question = { question: "Which one?", default: "The first", blocks: true };
  const expectedRevision = w.db.get(w.id)?.revision;
  expect(
    await w.as("Runner", second.run, "decide", { id, expectedRevision, ...question }),
  ).toMatchObject({ ok: true });
  await runner.pass();
  expect(runner.state.runs[0]?.stopped).toBeUndefined();
  w.does(second.run, { exit: 0 });
  await w.ended(runner);
  await runner.pass();
  expect(states(w)).toEqual(["finished", "failed"]);
  // Nothing starts while the question waits. The answer brings the work back.
  await runner.pass();
  expect(runner.running).toBe(0);
  const request = w.item(id).heldFor;
  const decision = { id: crypto.randomUUID() };
  const answer = { type: "answer", id, request, outcome: "answered", note: "The first", decision };
  w.work(w.id, answer as never);
  await runner.pass();
  const [third] = await w.agents(3);
  if (!third) throw Error();
  await w.claims(third.run, id);
  git(third.cwd, "add", ".");
  git(third.cwd, "commit", "-q", "-m", "Work");
  expect(await w.reviews(third.run, id)).toMatchObject({ ok: true });
  w.does(third.run, { exit: 0 });
  await w.ended(runner);
  await runner.pass();
  expect(states(w)).toEqual(["finished", "finished", "failed"]);
  expect(runner.state).toMatchObject({ runs: [], again: [], reports: [] });
  // Its commit isn't in main, so its worktree stays. Once it is, only the branch does.
  expect(existsSync(third.cwd)).toBe(true);
  git(w.repo, "merge", "-q", `hub/${w.key(id).toLowerCase()}`);
  writeFileSync(join(third.cwd, "more.txt"), "not committed");
  w.later(11 * minute);
  await runner.pass();
  expect(existsSync(third.cwd)).toBe(true);
  git(third.cwd, "clean", "-fdq");
  w.later(11 * minute);
  await runner.pass();
  expect(existsSync(third.cwd)).toBe(false);
  expect(git(w.repo, "branch", "--list", "hub/*")).toContain(w.key(id).toLowerCase());
});

trial(
  "a silent run is stopped with all it started, and after the last try the owner is told (B122)",
  async (w) => {
    const id = w.add();
    const runner = w.runner();
    await runner.pass();
    const [first] = await w.agents(1);
    if (!first) throw Error();
    await w.claims(first.run, id);
    w.does(first.run, { print: ["not JSON", '{"type":"new"}'], stubborn: true, child: true });
    const log = join(w.state, "logs", `${first.run}.jsonl`);
    await until(() => existsSync(log) && readFileSync(log, "utf8").includes('"new"'));
    const child = Number(
      await until(
        () =>
          existsSync(join(w.plans, `${first.run}.child`)) &&
          readFileSync(join(w.plans, `${first.run}.child`), "utf8"),
      ),
    );
    // Each minute with a sign of life is told to Hub. Silence isn't.
    w.later(minute);
    await runner.pass();
    const seen = w.reports.runs()[0]?.seen;
    w.later(13 * minute);
    await runner.pass();
    expect(w.reports.runs()[0]?.seen).toBe(seen);
    expect(runner.state.runs[0]?.stopped).toBeUndefined();
    w.later(2 * minute);
    await runner.pass();
    expect(runner.state.runs[0]?.stopped).toBe("silent");
    // It doesn't stop by itself, so it is ended after 20 seconds, with the program it started.
    w.later(19_000);
    runner.tick();
    expect(runner.running).toBe(1);
    w.later(1000);
    runner.tick();
    await w.ended(runner);
    for (let i = 0; i < 40 && (await alive(child)); i++)
      await new Promise((done) => setTimeout(done, 25));
    expect(await alive(child)).toBe(false);
    await runner.pass();
    expect(states(w)).toEqual(["silent"]);
    expect(w.item(id).lease).toBeNull();
    expect(notesOn(w, id).at(-1)?.note).toContain("no sign of life for 15 minutes");
    // The next two crash.
    w.everyone({ exit: 1 });
    for (let i = 0; i < 2; i++) {
      w.later(5 * minute);
      await runner.pass();
      await w.ended(runner);
      await runner.pass();
    }
    expect(states(w)).toEqual(["failed", "failed", "silent"]);
    expect(notesOn(w, id).at(-1)).toMatchObject({ type: "comment", agent: "Runner" });
    expect(notesOn(w, id).at(-1)?.note).toContain("tried this 3 times");
    w.later(60 * minute);
    await runner.pass();
    await runner.pass();
    expect(w.reports.runs()).toHaveLength(3);
    // Something else in the project is no reason to try again. A word from the owner on it is.
    w.add({ assignee: sam });
    await runner.pass();
    expect(w.reports.runs()).toHaveLength(3);
    w.work(w.id, { type: "comment", id, note: "Try it with the small file" });
    await runner.pass();
    expect(w.reports.runs()).toHaveLength(4);
    expect(runner.state.runs[0]?.tries).toBe(0);
  },
);

test.skipIf(process.platform === "win32")(
  "a program that has ended doesn't count as running while the system still lists it (B122)",
  async () => {
    // The first one ends after a second, and what has taken its parent's place never clears it away.
    const parent = spawn("sh", ["-c", "sleep 1 & echo $!; exec sleep 60"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    try {
      const said = await new Promise((done) => parent.stdout.once("data", done));
      const ended = Number(String(said));
      const listed = () =>
        execFileSync("ps", ["-o", "stat=", "-p", String(ended)], { encoding: "utf8" }).trim();
      await until(() => listed().startsWith("Z"));
      expect(await system.startedAt(ended)).toBeUndefined();
      expect(listed()).toMatch(/^Z/);
      const began = await system.startedAt(parent.pid ?? 0);
      expect(Math.abs(Number(began) - Date.now())).toBeLessThan(60_000);
    } finally {
      parent.kill("SIGKILL");
    }
  },
);

trial(
  "a run stops when its item is taken over, held or closed, and nobody's work is touched (B122)",
  async (w) => {
    const ids = [w.add(), w.add(), w.add()];
    const [taken = "", held = "", closed = ""] = ids;
    const runner = w.runner();
    await runner.pass();
    const agents = await w.agents(3);
    const by = new Map(w.reports.runs().map((r) => [r.item, agents.find((a) => a.run === r.run)]));
    await w.claims("22222222-2222-4222-8222-222222222222", taken, "Checker");
    await w.claims(by.get(held)?.run ?? "", held);
    w.work(w.id, { type: "hold", id: held, reason: "Wait" } as never);
    const done = { ...fieldsOf(w.item(closed) as Item), stage: "Done" };
    w.work(w.id, { type: "edit", id: closed, fields: done } as never);
    await runner.pass();
    await w.ended(runner);
    await runner.pass();
    expect(states(w)).toEqual(["stopped", "stopped", "stopped"]);
    // The other agent's claim stands, and the held item was let go of with a note.
    expect(w.item(taken).worker).toMatchObject({ name: "Checker" });
    expect(w.item(taken).lease).not.toBeNull();
    expect(w.item(held).lease).toBeNull();
    expect(notesOn(w, held).at(-1)?.note).toContain("put on hold");
    // What the owner lets go on goes on. What someone else got meanwhile doesn't.
    expect(runner.state.again).toMatchObject([{ id: held, tries: 0 }]);
    await runner.pass();
    expect(runner.running).toBe(0);
    w.work(w.id, { type: "unhold", id: held } as never);
    w.work(w.id, dispatchAction({ ...(w.item(held) as Item) }, "Someone else"));
    await runner.pass();
    expect(runner.running).toBe(0);
    expect(runner.state.again).toEqual([]);
  },
  {
    settings: ({ command, grants }) => ({
      atOnce: 3,
      services: { claude: { command, grantFile: grants.Runner, atOnce: 3 } },
    }),
  },
);

trial(
  "paused or closed, Hub starts nothing, and what runs goes on and is settled later (rule 4)",
  async (w) => {
    const id = w.add();
    w.sessions.pause(true);
    const runner = w.runner();
    await runner.pass();
    w.sessions.pause(false);
    w.unplug(true);
    await runner.pass();
    expect(runner.running).toBe(0);
    expect(w.lines).toEqual([
      "Agents are paused in Hub. Nothing new starts.",
      "Hub can't be reached. Nothing new starts until it is open again.",
    ]);
    expect(existsSync(join(w.state, "worktrees", w.key(id)))).toBe(false);
    w.unplug(false);
    await runner.pass();
    const [agent] = await w.agents(1);
    if (!agent) throw Error();
    await w.claims(agent.run, id);
    w.unplug(true);
    await runner.pass();
    expect(runner.running).toBe(1);
    w.does(agent.run, { exit: 3 });
    await w.ended(runner);
    await runner.pass();
    // What came of it can't be read yet, so the run is kept.
    expect(runner.state.runs).toMatchObject([{ run: agent.run, over: { code: 3 } }]);
    w.unplug(false);
    w.sessions.pause(true);
    await runner.pass();
    // Hub takes no release while agents are paused. The runner owes it, and starts nothing on it.
    expect(states(w)).toEqual(["failed"]);
    expect(runner.state.again).toMatchObject([{ id, owes: agent.run }]);
    w.later(minute);
    w.sessions.pause(false);
    w.everyone({ exit: 1 });
    await runner.pass();
    expect(notesOn(w, id).some((n) => n.type === "release")).toBe(true);
    expect(w.reports.runs()).toHaveLength(2);
  },
);

trial(
  "stopping releases every claim, and the next start goes on with the work (rule 5)",
  async (w) => {
    const id = w.add();
    const runner = w.runner();
    await runner.pass();
    const [agent] = await w.agents(1);
    if (!agent) throw Error();
    await w.claims(agent.run, id);
    writeFileSync(join(agent.cwd, "half.txt"), "half done");
    await runner.stop();
    expect(runner.running).toBe(0);
    expect(states(w)).toEqual(["stopped"]);
    expect(w.item(id).lease).toBeNull();
    expect(notesOn(w, id).at(-1)?.note).toContain("The runner was stopped");
    await runner.pass();
    expect(runner.running).toBe(0);
    const next = w.runner();
    await next.recover();
    await next.pass();
    const again = (await w.agents(2))[0];
    expect(again?.run).not.toBe(agent.run);
    expect(existsSync(join(again?.cwd ?? "", "half.txt"))).toBe(true);
    expect(next.state.runs).toMatchObject([{ id, tries: 0 }]);
  },
);

trial(
  "ended at any point, the runner takes up the same run, and no item is held twice (B122)",
  async (w) => {
    const id = w.add();
    // Before the program was started. The state knows the run, and nothing runs.
    const first = w.runner({
      start: () => {
        throw Error("ended here");
      },
    });
    await expect(first.pass()).rejects.toThrow("ended here");
    const run = first.state.runs[0]?.run ?? "";
    // After it was started, and before its number was written down.
    const second = w.runner({
      start: (o) => {
        system.start(o);
        throw Error("ended here");
      },
    });
    await second.recover();
    await expect(second.pass()).rejects.toThrow("ended here");
    expect(second.state.runs).toMatchObject([{ run, tries: 1 }]);
    const lost = await until(() => w.shown(run), "the lost program");
    expect(await alive(lost.pid)).toBe(true);
    // It is found by the session on its command line, stopped, and started again as the same run.
    const third = w.runner();
    await third.recover();
    expect(await alive(lost.pid)).toBe(false);
    await third.pass();
    expect(third.state.runs).toMatchObject([{ run, tries: 2 }]);
    const now = await until(() => {
      const one = w.shown(run);
      return one && one.pid !== lost.pid && one;
    });
    // After the claim. The next one goes on under the same claim.
    await w.claims(run, id);
    const until1 = w.item(id).lease?.until;
    const fourth = w.runner();
    await fourth.recover();
    expect(await alive(now.pid)).toBe(false);
    await fourth.pass();
    expect(fourth.state.runs).toMatchObject([{ run, tries: 3 }]);
    expect(w.item(id).lease?.until).toBe(until1);
    // It can renew the claim, and nobody else can take it.
    const { args } = await until(() => w.shown(run));
    expect(args[1]).toContain("When inspect says that the claim is yours already");
    const expectedRevision = w.db.get(w.id)?.revision;
    const renewed = { id, expectedRevision, note: "Going on" };
    expect(await w.as("Runner", run, "progress", renewed)).toMatchObject({ ok: true });
    expect(await w.claims(crypto.randomUUID(), id, "Checker")).toMatchObject({ reason: "claimed" });
    // One run for all of it, and one claim.
    expect(w.reports.runs()).toMatchObject([{ run, state: "running" }]);
    expect(w.lines.filter((line) => line.includes("interrupted"))).toHaveLength(3);
    // A number that now belongs to another program is never signalled.
    const stops: number[] = [];
    const fifth = w.runner({
      startedAt: async () => 5,
      findRun: async () => undefined,
      mayBe: () => false,
      stopTree: async (pid) => void stops.push(pid),
    });
    await fifth.recover();
    expect(stops).toEqual([]);
    // Stopped before that run could go on, the runner still lets go of its claim.
    expect(w.item(id).lease).not.toBeNull();
    await fifth.stop();
    expect(w.item(id).lease).toBeNull();
    expect(states(w)).toEqual(["stopped"]);
    expect(fifth.state.again).toMatchObject([{ id, name: "Runner" }]);
    expect(fifth.state.again[0]?.owes).toBeUndefined();
  },
  { settings: () => ({ tries: 5 }) },
);

trial(
  "a check comes from another session, returned work goes first, and one limit stops one service (B123)",
  async (w) => {
    const id = w.add();
    const runner = w.runner();
    await runner.pass();
    const [worker] = await w.agents(1);
    if (!worker) throw Error();
    await w.claims(worker.run, id);
    writeFileSync(join(worker.cwd, "new.txt"), "new");
    git(worker.cwd, "add", ".");
    git(worker.cwd, "commit", "-q", "-m", "Work");
    const commit = git(worker.cwd, "rev-parse", "HEAD");
    await w.reviews(worker.run, id);
    const fresh = w.add();
    w.does(worker.run, { exit: 0 });
    await w.ended(runner);
    await runner.pass();
    // The check is first, in a session and a folder of its own, at the work's commit. Both run now.
    const [, reviewer] = await w.agents(3);
    const runs = () => w.reports.runs();
    const check = runs().find((r) => r.role === "reviewer");
    expect(check).toMatchObject({ item: id, service: "codex", by: "Checker" });
    expect(check?.run).not.toBe(worker.run);
    const seen = await until(() => w.shown(check?.run ?? ""));
    expect(reviewer).toBeDefined();
    expect(seen.cwd).not.toBe(worker.cwd);
    expect(git(seen.cwd, "rev-parse", "HEAD")).toBe(commit);
    expect(git(seen.cwd, "branch", "--show-current")).toBe("");
    expect(seen.args.slice(0, 2)).toEqual(["exec", "--json"]);
    // The new item's worker meets its limit. That is no failed try, and the other service goes on.
    const busy = runs().find((r) => r.item === fresh);
    await w.claims(busy?.run ?? "", fresh);
    const lifts = Math.round(w.now / 1000) + 7200;
    const limit = {
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", resetsAt: lifts },
    };
    w.does(busy?.run ?? "", { print: [JSON.stringify(limit)], exit: 1 });
    await w.ended(runner, 1);
    await runner.pass();
    expect(runs().find((r) => r.item === fresh)).toMatchObject({
      state: "limited",
      until: new Date(lifts * 1000).toISOString(),
    });
    expect(w.item(fresh).lease).toBeNull();
    expect(runner.state.again).toMatchObject([{ id: fresh, tries: 0 }]);
    expect(runner.running).toBe(1);
    // The check sends the work back. A reviewer is done when its row is gone from the queue.
    const request = w.item(id).check
      ? undefined
      : (
          (await w.as("Checker", seen.run, "inspect", { id })) as unknown as {
            request: { id: string };
          }
        ).request.id;
    const back = { type: "return", id, request, note: "Not yet" };
    const input = {
      projectId: w.id,
      requestId: crypto.randomUUID(),
      expectedRevision: w.db.get(w.id)?.revision,
      action: back,
    };
    expect(
      await w.as("Checker", seen.run, "desktop", { projectId: undefined, method: "work", input }),
    ).toMatchObject({ ok: true });
    w.does(seen.run, { exit: 0 });
    await w.ended(runner);
    await runner.pass();
    expect(runs().find((r) => r.role === "reviewer")?.state).toBe("finished");
    expect(existsSync(seen.cwd)).toBe(false);
    // While the worker's service rests nothing of it starts. After that, the returned work is first.
    expect(runner.running).toBe(0);
    w.later(7300 * 1000);
    await runner.pass();
    const last = runs()[0];
    expect(last).toMatchObject({ item: id, role: "worker", state: "running" });
    expect((await until(() => w.shown(last?.run ?? ""))).cwd).toBe(worker.cwd);
  },
  {
    level: "delegated",
    settings: ({ command, grants }) => ({
      services: {
        claude: { command, grantFile: grants.Runner },
        codex: { command, grantFile: grants.Checker },
      },
      roles: { worker: "claude", reviewer: { service: "codex" } },
    }),
  },
);

trial(
  "a check doesn't start among settings that the work brought along, and the owner reads why (B212)",
  async (w) => {
    const id = w.add();
    const runner = w.runner();
    await runner.pass();
    const [worker] = await w.agents(1);
    if (!worker) throw Error();
    await w.claims(worker.run, id);
    const settings = join(".claude", "settings.json");
    mkdirSync(join(worker.cwd, ".claude"));
    writeFileSync(join(worker.cwd, settings), '{ "hooks": {} }');
    git(worker.cwd, "add", "-f", ".");
    git(worker.cwd, "commit", "-q", "-m", "Work");
    await w.reviews(worker.run, id);
    w.does(worker.run, { exit: 0 });
    await w.ended(runner);
    await runner.pass();
    await runner.pass();
    expect(runner.running).toBe(0);
    expect(w.reports.runs().filter((r) => r.role === "reviewer")).toEqual([]);
    const said = w.lines.filter((line) => line.startsWith(`${w.key(id)}: not started.`));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("changed settings that agents start with: .claude/settings.json.");
    expect(readdirSync(join(w.state, "worktrees"))).toEqual([w.key(id)]);
    // Once the owner has the same on the main branch, it starts.
    mkdirSync(join(w.repo, ".claude"));
    writeFileSync(join(w.repo, settings), '{ "hooks": {} }');
    git(w.repo, "add", "-f", ".");
    git(w.repo, "commit", "-q", "-m", "The owner wants it");
    await runner.pass();
    await w.agents(2);
    expect(w.reports.runs()[0]).toMatchObject({ item: id, role: "reviewer", state: "running" });
  },
  {
    level: "delegated",
    settings: ({ command, grants }) => ({
      services: {
        claude: { command, grantFile: grants.Runner },
        codex: { command, grantFile: grants.Checker },
      },
      roles: { worker: "claude", reviewer: { service: "codex" } },
    }),
  },
);

trial("a folder that can't be listed holds up its own item and no other (B212)", async (w) => {
  const [bad, good] = [w.add(), w.add()];
  const project = { id: w.id, folder: w.repo, base: "main" };
  const closed = join(await worktrees(w.state).work(project, w.key(bad)), ".claude", "x");
  mkdirSync(closed, { recursive: true });
  const open = unlisted(closed);
  try {
    const runner = w.runner();
    await runner.pass();
    await w.agents(1);
    expect(w.reports.runs().map((r) => r.item)).toEqual([good]);
    const said = w.lines.filter((line) => line.startsWith(`${w.key(bad)}: not started.`));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("that agents start with: .claude/x.");
  } finally {
    open();
  }
});

trial("and so does a file that nobody may look at (B219)", async (w) => {
  const [bad, good] = [w.add(), w.add()];
  const project = { id: w.id, folder: w.repo, base: "main" };
  const path = await worktrees(w.state).work(project, w.key(bad));
  const file = join(path, "a", ".claude", "x.json");
  mkdirSync(join(path, "a", ".claude"), { recursive: true });
  writeFileSync(file, "{}");
  git(path, "add", "-f", "a/.claude/x.json");
  const open = unseen(file);
  try {
    expect(() => lstatSync(file)).toThrow();
    const runner = w.runner();
    await runner.pass();
    await w.agents(1);
    expect(w.reports.runs().map((r) => r.item)).toEqual([good]);
    const said = w.lines.filter((line) => line.startsWith(`${w.key(bad)}: not started.`));
    expect(said).toHaveLength(1);
    expect(said[0]).toContain("that agents start with: a/.claude/x.json.");
  } finally {
    open();
  }
});

trial(
  "a worktree that was refused isn't made again for an hour, unless something is another (PH-176)",
  async (w) => {
    const id = w.add();
    const settings = join(w.repo, ".claude", "settings.json");
    mkdirSync(join(w.repo, ".claude"));
    writeFileSync(settings, "{}\n");
    const commit = (message: string) => {
      git(w.repo, "add", "-f", ".");
      git(w.repo, "commit", "-q", "--allow-empty", "-m", message);
    };
    commit("Settings");
    // Git writes them in another way than they were committed, and the owner hasn't said so.
    const own = join(w.repo, ".git", "info", "attributes");
    mkdirSync(join(w.repo, ".git", "info"), { recursive: true });
    writeFileSync(own, ".claude/* working-tree-encoding=UTF-16LE-BOM\n");
    const trees = worktrees(w.state);
    let made = 0;
    const work: typeof trees.work = (...args) => {
      made++;
      return trees.work(...args);
    };
    const runner = w.runner({}, { trees: { ...trees, work } });
    for (let n = 0; n < 5; n++) {
      await runner.pass();
      w.later(30_000);
    }
    expect(made).toBe(1);
    expect(w.lines.filter((line) => line.startsWith(`${w.key(id)}: not started.`))).toHaveLength(1);
    w.later(56 * minute);
    await runner.pass();
    expect(made).toBe(1);
    // Another program can have been the reason, and nothing here shows when that is over.
    w.later(2 * minute);
    await runner.pass();
    await runner.pass();
    expect(made).toBe(2);
    expect(w.lines.filter((line) => line.startsWith(`${w.key(id)}: not started.`))).toHaveLength(1);
    // The owner may have changed what they wrote there.
    writeFileSync(own, "# Mine\n.claude/* working-tree-encoding=UTF-16LE-BOM\n");
    await runner.pass();
    await runner.pass();
    expect(made).toBe(3);
    // A new commit on the main branch or the item's can be the answer, so that isn't waited for.
    writeFileSync(settings, "{ }\n");
    commit("Other settings");
    await runner.pass();
    await runner.pass();
    expect(made).toBe(4);
    git(w.repo, "branch", "-f", branchOf(w.key(id)), "main");
    await runner.pass();
    await runner.pass();
    expect(made).toBe(5);
    rmSync(own);
    commit("Nothing else");
    await runner.pass();
    expect(runner.running).toBe(1);
    expect(made).toBe(6);
  },
);

trial(
  "a folder that was refused and couldn't be deleted goes later, and then the item starts (PH-176)",
  async (w) => {
    const trees = worktrees(w.state);
    // It cleans up in its first pass, and then every ten minutes.
    let path = "";
    let tries = 0;
    let open = true;
    const work: typeof trees.work = async (...args) => {
      tries++;
      if (!open) return trees.work(...args);
      // As Git leaves it when a program has something in there open.
      mkdirSync(path);
      writeFileSync(join(path, "readme.txt"), "made up\n");
      const why = new WorktreeError("The runner can't read it.");
      why.made = true;
      throw why;
    };
    const runner = w.runner({}, { trees: { ...trees, work } });
    await runner.pass();
    const id = w.add();
    path = trees.workPath(w.key(id));
    await runner.pass();
    expect(runner.state.worktrees).toMatchObject([{ path, kind: "work" }]);
    open = false;
    w.later(4 * minute);
    await runner.pass();
    expect([tries, existsSync(path)]).toEqual([1, true]);
    w.later(7 * minute);
    await runner.pass();
    // It was in the way once more, and then it went.
    expect([tries, existsSync(path)]).toEqual([2, false]);
    w.later(6 * minute);
    await runner.pass();
    expect(tries).toBe(3);
    await w.agents(1);
    expect(git(path, "branch", "--show-current")).toBe(branchOf(w.key(id)));
  },
);

trial(
  "a review's folder is noted down before it's made (PH-176)",
  async (w) => {
    const id = w.add();
    const trees = worktrees(w.state);
    const kept = join(w.state, "runner.json");
    let noted: unknown[] = [];
    const check: typeof trees.check = (project, key, run, making) =>
      trees.check(project, key, run, (at) => {
        making?.(at);
        const path = trees.checkPath(key, run);
        noted = [
          existsSync(path),
          JSON.parse(readFileSync(kept, "utf8")).worktrees.at(-1),
          path,
          at,
        ];
      });
    const runner = w.runner({}, { trees: { ...trees, check } });
    await runner.pass();
    const [worker] = await w.agents(1);
    if (!worker) throw Error();
    await w.claims(worker.run, id);
    await w.reviews(worker.run, id);
    w.does(worker.run, { exit: 0 });
    await w.ended(runner);
    await runner.pass();
    await w.agents(2);
    const [there, note, path, at] = noted;
    expect(there).toBe(false);
    expect(note).toMatchObject({ path, at, kind: "check", id });
    expect(runner.state.worktrees.filter((one) => one.path === path)).toHaveLength(1);
  },
  {
    level: "delegated",
    settings: ({ command, grants }) => ({
      services: {
        claude: { command, grantFile: grants.Runner },
        codex: { command, grantFile: grants.Checker },
      },
      roles: { worker: "claude", reviewer: { service: "codex" } },
    }),
  },
);

trial(
  "a coordinator runs when little is ready, one at a time, and not again without a change (B123)",
  async (w) => {
    const runner = w.runner();
    await runner.pass();
    const [agent] = await w.agents(1);
    expect(w.reports.runs()).toMatchObject([
      { role: "coordinator", by: "Groomer", state: "running" },
    ]);
    expect(w.reports.runs()[0]?.item).toBeUndefined();
    expect(readdirSync(agent?.cwd ?? "")).toEqual([]);
    await runner.pass();
    expect(runner.running).toBe(1);
    w.does(agent?.run ?? "", { exit: 0 });
    await w.ended(runner);
    await runner.pass();
    expect(states(w)).toEqual(["finished"]);
    expect(existsSync(agent?.cwd ?? "")).toBe(false);
    w.later(31 * minute);
    await runner.pass();
    expect(runner.running).toBe(0);
    w.add({ assignee: sam });
    await runner.pass();
    expect(runner.running).toBe(1);
  },
  {
    settings: ({ grants }) => ({
      roles: { worker: "claude", coordinator: { service: "claude", grantFile: grants.Groomer } },
    }),
  },
);

trial(
  "a coordinator runs for a report or an idea it could sort, and not again without a change (B129)",
  async (w) => {
    // Enough is ready, so only what waits for it is a reason to start one.
    for (let n = 0; n < 3; n++) w.add();
    const files = async (name: string, operation: string, more: object) => {
      const expectedRevision = w.db.get(w.id)?.revision;
      const says = { title: "It hums", expectedRevision, ...more };
      const reply = await w.as(name, "22222222-2222-4222-8222-222222222222", operation, says);
      expect(reply).toMatchObject({ ok: true });
      return (reply as { key?: string }).key ?? "";
    };
    const runner = w.runner();
    /** A pass some minutes on, and the coordinator it starts. */
    const pass = async () => {
      const before = w.reports.runs().length;
      w.later(6 * minute);
      await runner.pass();
      const [run] = w.reports.runs();
      if (!run || w.reports.runs().length === before) return undefined;
      await until(() => w.shown(run.run));
      return run;
    };
    const ends = async (run = "") => {
      w.does(run, { exit: 0 });
      await w.ended(runner, 1);
      await runner.pass();
    };
    expect(await pass()).toMatchObject({ role: "worker" });
    expect(await pass()).toBeUndefined();
    const idea = await files("Runner", "idea", { note: "It would help" });
    const first = await pass();
    expect(first).toMatchObject({ role: "coordinator", by: "Groomer", state: "running" });
    // It passes the idea on, which leaves nothing to sort.
    const passed = await w.as("Groomer", first?.run ?? "", "triage", {
      ...{ id: idea, leave: true, note: "People ask for it" },
      expectedRevision: w.db.get(w.id)?.revision,
    });
    expect(passed).toMatchObject({ ok: true, left: true });
    await ends(first?.run);
    w.add();
    expect(await pass()).toBeUndefined();
    // Another session of the coordinator is another agent, so what one of them reports waits too.
    const text = { scope: "The synth", acceptance: "It's quiet", dependencies: [] };
    await files("Groomer", "issue", text);
    const second = await pass();
    expect(second).toMatchObject({ role: "coordinator", state: "running" });
    // It left that as it was, and isn't started for the same again.
    await ends(second?.run);
    expect(await pass()).toBeUndefined();
  },
  {
    settings: ({ command, grants }) => ({
      services: {
        claude: { command, grantFile: grants.Runner },
        codex: { command, grantFile: grants.Groomer },
      },
      roles: { worker: "claude", coordinator: { service: "codex", below: 1, everyMinutes: 5 } },
      silentMinutes: 240,
    }),
  },
);

test(
  "one runner for each state folder",
  async () => {
    const w = await world();
    try {
      const lock = lockState(w.state);
      expect(lock).toBeDefined();
      expect(lockState(w.state)).toBeUndefined();
      lock?.free();
      const next = lockState(w.state);
      expect(next).toBeDefined();
      next?.free();
    } finally {
      await w.close();
    }
  },
  slow,
);

trial("a service that can't be used is not the item's fault (B123)", async (w) => {
  const id = w.add();
  const rested = { again: [{ id, tries: 0 }], rests: { claude: { why: "trouble" } } };
  // The program isn't there.
  const gone = w.runner({
    start: (o) => system.start({ ...o, command: join(w.dir, "not-there") }),
  });
  await gone.pass();
  await w.ended(gone);
  await gone.pass();
  expect(gone.state).toMatchObject(rested);
  expect(w.lines.some((line) => line.includes("claude can't be used now"))).toBe(true);
  await gone.pass();
  expect(gone.running).toBe(0);
  // The owner put it right and started the runner again. Now it isn't signed in.
  const signedOut = { type: "assistant", error: "authentication_failed" };
  w.everyone({ print: [JSON.stringify(signedOut)], exit: 1 });
  const next = w.runner();
  await next.recover();
  await next.pass();
  await w.ended(next);
  await next.pass();
  expect(next.state).toMatchObject(rested);
  expect(states(w)).toEqual(["failed", "failed"]);
});

trial(
  "work that somebody in the cloud changed waits until the owner allows it here (B106, B212)",
  async (w) => {
    const [changed, plain] = [w.add(), w.add()];
    const runner = w.runner();
    await runner.pass();
    const agents = await w.agents(2);
    const by = new Map(w.reports.runs().map((r) => [r.item, r.run]));
    for (const id of [changed, plain]) {
      const run = by.get(id) ?? "";
      expect(await w.claims(run, id)).toMatchObject({ ok: true });
      w.does(run, { exit: 1 });
    }
    await w.ended(runner);
    await runner.pass();
    expect(agents).toHaveLength(2);
    expect(runner.state.again).toMatchObject([{ tries: 1 }, { tries: 1 }]);
    // Someone there says something else is to be done, while nobody here has it.
    const fields = { ...fieldsOf(w.item(changed) as Item), description: "Do this instead" };
    const night = `key-${crypto.randomUUID()}/s1`;
    w.work(w.id, { type: "edit", id: changed, fields } as never, night, "Night shift");
    w.later(minute);
    await runner.pass();
    await w.agents(3);
    expect(runner.state.runs.map((r) => r.id)).toEqual([plain]);
    expect(runner.state.again).toMatchObject([{ id: changed, tries: 1 }]);
    const lines = await preview(w.deps(), runner.state);
    expect(lines.find((line) => line.startsWith(w.key(changed)))).toContain("would not start");
    // Once they allow it, it goes on where it was.
    w.db.sync.allowCloud(w.id, { item: changed });
    await runner.pass();
    await w.agents(4);
    expect(runner.state.runs.map((r) => r.id).sort()).toEqual([changed, plain].sort());
  },
  {
    settings: ({ command, grants }) => ({
      atOnce: 3,
      services: { claude: { command, grantFile: grants.Runner, atOnce: 3 } },
    }),
  },
);

trial("a dry run says that work from the cloud waits for the owner (B106, B212)", async (w) => {
  const id = w.add();
  const fields = { ...fieldsOf(w.item(id) as Item), description: "Do this instead" };
  const night = `key-${crypto.randomUUID()}/s1`;
  w.work(w.id, { type: "edit", id, fields } as never, night, "Night shift");
  const [first, second] = await preview(w.deps(), emptyState());
  expect(first).toBe("Nothing would start now.");
  expect(second).toBe(
    `${w.key(id)}: would not start, because it was handed out in the cloud, and you haven't allowed agents here to take it.`,
  );
});

trial("a folder or branch that isn't the runner's is left as it is (rule 10)", async (w) => {
  const [first, second] = [w.add(), w.add()];
  const [one, two] = [w.key(first), w.key(second)];
  // The owner has one item's branch open elsewhere, and a folder of theirs in the other's place.
  const mine = join(w.dir, "mine");
  git(w.repo, "worktree", "add", "-q", "-b", `hub/${one.toLowerCase()}`, mine);
  const place = join(w.state, "worktrees", two);
  mkdirSync(place, { recursive: true });
  writeFileSync(join(place, "notes.txt"), "the owner's");
  const runner = w.runner();
  await runner.pass();
  await runner.pass();
  expect(runner.running).toBe(0);
  expect(w.lines).toHaveLength(2);
  expect(w.lines[0]).toContain(`${one}: not started. hub/${one.toLowerCase()} is checked out`);
  expect(w.lines[1]).toContain(`${two}: not started. A folder that isn't a worktree`);
  // One the owner made in the right place is used, and never removed.
  rmSync(place, { recursive: true });
  git(w.repo, "worktree", "add", "-q", "-b", `hub/${two.toLowerCase()}`, place);
  await runner.pass();
  const [agent] = await w.agents(1);
  const run = agent?.run ?? "";
  expect(await w.claims(run, second)).toMatchObject({ ok: true });
  expect(await w.reviews(run, second)).toMatchObject({ ok: true });
  w.does(run, { exit: 0 });
  await w.ended(runner);
  w.later(11 * minute);
  await runner.pass();
  expect(existsSync(place)).toBe(true);
  expect(existsSync(mine)).toBe(true);
});

trial(
  "what is left of a deleted project, a settled check or a revoked name holds up nothing",
  async (w) => {
    const id = w.add();
    const runner = w.runner();
    const old = { key: "OLD-1", tries: 3, after: 0 };
    const gone = { ...old, projectId: crypto.randomUUID(), id: crypto.randomUUID(), left: 4 };
    const settled = { ...old, projectId: w.id, id: crypto.randomUUID(), tries: 1 };
    runner.state.again.push({ ...gone, role: "worker" }, { ...settled, role: "reviewer" });
    const about = { projectId: w.id, role: "worker", service: "claude" } as const;
    const report = (state: "failed" | "stopped") => ({ ...about, run: crypto.randomUUID(), state });
    runner.state.reports.push(
      { grant: join(w.dir, "revoked.grant"), at: w.now, report: report("failed") },
      { grant: w.grants.Runner ?? "", at: w.now, report: report("stopped") },
    );
    await runner.pass();
    expect(runner.state.runs).toMatchObject([{ id }]);
    expect(runner.state.again).toEqual([]);
    expect(states(w)).toEqual(["running", "stopped"]);
    // The one that can't be sent is dropped after a day.
    expect(runner.state.reports).toHaveLength(1);
    w.later(24 * 60 * minute);
    await runner.pass();
    expect(runner.state.reports.some((one) => one.grant.endsWith("revoked.grant"))).toBe(false);
  },
);

trial(
  "a run's sign of life names the model of the owner's settings, and no log has it (B130)",
  async (w) => {
    const id = w.add();
    const runner = w.runner();
    await runner.pass();
    const [first] = await w.agents(1);
    if (!first) throw Error();
    expect(w.reports.crew()).toMatchObject([
      { by: "Runner", session: first.run, model: "opus", from: "run" },
    ]);
    // What the runner keeps for itself stays as the build before reads it.
    expect(JSON.stringify(runner.state)).not.toContain('"model"');
    expect(w.item(id).lease).toBeNull();
  },
  {
    settings: ({ command, grants }) => ({
      services: { claude: { command, grantFile: grants.Runner, model: "opus" } },
    }),
  },
);
