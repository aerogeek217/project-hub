import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { expect, test, vi } from "vitest";
import { type EndOptions, ending, endOptionsFrom, pace } from "../apps/service/endWait";
import type { Project } from "../packages/contracts";
import { agentEnvelope } from "../packages/contracts/clients";
import { commandClient } from "../packages/contracts/news";
import { workspace } from "../packages/core/work";
import { callOwner, unreached } from "../packages/platform/channel";
import { type Bench, bench, minute, newsIn, placeIn, uuid, wait } from "./waitBench";

/*
 * The command that says that what an issue waits for is over, as a queue for test runs would use it
 * (B186, ADR 0089). Made-up catalog, temporary profile and a real connection.
 */
const runs = "SECRET endurance run";
const second = 1000;
/** The command on a clock of its own, where `at` says what happens after so many milliseconds. */
async function end(
  b: Bench,
  grantFile: string,
  o: Partial<EndOptions> = {},
  at: Record<number, () => unknown> = {},
  answer: (reply: unknown, nth: number) => unknown = (reply) => reply,
) {
  let [now, asked] = [0, 0];
  const due = Object.entries(at).map(([ms, run]) => ({ ms: Number(ms), run }));
  const calls: Record<string, unknown>[] = [];
  const out = await ending(
    { project: b.project, issue: "DE-1", note: "SECRET passed", session: "queue", ...o },
    {
      grant: () => {
        try {
          return readFileSync(grantFile, "utf8").trim();
        } catch {
          return undefined;
        }
      },
      ask: async (secret, call) => {
        calls.push(call as Record<string, unknown>);
        return answer(await callOwner(secret, call, 5000), ++asked);
      },
      now: () => now,
      sleep: async (ms) => {
        const until = now + ms;
        while (due[0] && due[0].ms <= until) await due.shift()?.run();
        now = until;
      },
    },
  );
  // One line each time, with nothing of the access, of what was typed or of what others wrote.
  expect(out.text).not.toMatch(/\n|SECRET|Pump/);
  return { ...out, asked, waited: now, calls };
}
async function desk() {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  const other = (await b.app("Antigravity")).grantFile;
  b.owner({ type: "level", level: "delegated", coordinator: "Claude" });
  await b.call("Claude", "waits", "queue");
  const id = b.issue("Pump housing");
  const project = () => b.store.get(b.project) as Project;
  const item = (which = id) => workspace(project()).items.get(which);
  const over = () => {
    const found = item()?.wait;
    return found?.kind === "wake" ? found.over : undefined;
  };
  /** Someone lets go of it to wait, and has the name of that wait from the reply. */
  const letGo = async (who = "Antigravity", session = "a1", which = id) => {
    await b.call(who, session, "claim", { id: which });
    // Two that begin in the same millisecond would have one name, and no real agent is that quick.
    await new Promise((resolve) => setTimeout(resolve, 2));
    const { wait } = await b.call(who, session, "release", { id: which, wait: { for: runs } });
    return (wait as { since: string }).since;
  };
  return { b, id, file, other, project, item, over, letGo };
}

test("the command says that a wait is over and how it came out, in one line (B186)", async () => {
  const { b, file, other, over, letGo, project } = await desk();
  const since = await letGo();
  const out = await end(b, other, { since, outcome: "no-result", session: "a1" });
  expect(out).toMatchObject({
    code: 0,
    text: "DE-1: that wait is over. Nobody is working on this now. Claude sees that it can continue, and so does Antigravity (agent, a1).",
    ...{ asked: 1, waited: 0 },
  });
  expect(over()).toMatchObject({
    ...{ by: { kind: "Agent", name: "Antigravity" }, note: "SECRET passed" },
    ...{ outcome: "no-result", command: true },
  });
  expect(project().history.at(-1)).toMatchObject({ agent: "Antigravity", session: "a1" });
  // The same with the access of whoever hears of it, and without an outcome or a time.
  await letGo();
  expect(await end(b, file)).toMatchObject({
    code: 0,
    text: "DE-1: that wait is over. Nobody is working on this now. Claude sees that it can continue, and so does Antigravity (agent, a1).",
  });
  expect(over()).not.toHaveProperty("outcome");
});

test("a queue that is late never ends the next wait (B186)", async () => {
  const { b, file, over, letGo, project } = await desk();
  const first = await letGo();
  const next = await letGo();
  expect(next).not.toBe(first);
  const was = project();
  expect(await end(b, file, { since: first, outcome: "result" })).toMatchObject({
    code: 0,
    text: "Nothing changed on DE-1. That wait is over, and this is now waiting for something else.",
    asked: 1,
  });
  expect([over(), project()]).toEqual([undefined, was]);
  expect((await end(b, file, { since: next, outcome: "result" })).text).toContain("is over");
  expect(over()).toMatchObject({ outcome: "result" });
});

test("a time that names no wait there at all is wrong, and says so (B186)", async () => {
  const { b, id, file, over, letGo } = await desk();
  const since = await letGo();
  const wrong = { code: 2, text: expect.stringContaining("No wait here began at that time.") };
  expect(await end(b, file, { since: "2026-01-02T03:04:05.678Z" })).toMatchObject(wrong);
  // The time of another issue's wait, as when a queue mixes up two of its runs.
  const other = b.issue("Air data");
  const theirs = await letGo("Antigravity", "a1", other);
  expect(await end(b, file, { since: theirs })).toMatchObject(wrong);
  expect(over()).toBeUndefined();
  // A wait that was there is never taken for a mistake, also once the owner has closed the issue.
  await b.deliver("Antigravity", "a1", id);
  expect(await end(b, file, { since })).toMatchObject({
    code: 0,
    text: "Nothing changed on DE-1. This isn't waiting for a wake-up, so there's nothing to end.",
  });
});

test("when someone works on it again, or has said it already, nothing changes (B186)", async () => {
  const { b, id, file, other, letGo, project } = await desk();
  const since = await letGo();
  // Two runs of a queue that end at once.
  const both = await Promise.all([end(b, file, { since }), end(b, other, { since })]);
  expect(both.map(({ code }) => code)).toEqual([0, 0]);
  expect(
    both.map(({ text }) => text.replace("Claude already", "Antigravity already")).sort(),
  ).toEqual([
    "DE-1: that wait is over. Nobody is working on this now. Claude sees that it can continue, and so does Antigravity (agent, a1).",
    "Nothing changed on DE-1. Antigravity already said that this wait is over.",
  ]);
  expect(project().history.filter(({ work }) => work?.type === "endWait")).toHaveLength(1);
  await b.call("Claude", "c1", "claim", { id });
  const was = project();
  for (const o of [{ since }, {}])
    expect(await end(b, other, o)).toMatchObject({
      code: 0,
      text: "Nothing changed on DE-1. Claude is working on this, so there's no wait to end.",
    });
  // One that keeps the issue while it waits goes on by itself.
  const keeps = { id, note: "x", wait: { for: runs, minutes: 60 } };
  await b.call("Claude", "c1", "progress", keeps);
  expect(await end(b, other)).toMatchObject({
    code: 0,
    text: expect.stringContaining("Claude still has this and will continue"),
  });
  expect(project().history.length).toBe(was.history.length + 1);
});

test("over a restart of Hub it asks again, and Hub does it once (B186)", async () => {
  const { b, id, file, over, letGo, project } = await desk();
  const since = await letGo();
  const ends = () => project().history.filter(({ work }) => work?.type === "endWait").length;
  b.restart.stop();
  const start = { [20 * second]: () => b.restart.start() };
  const closed = await end(b, file, { since, outcome: "result" }, start);
  expect(closed).toMatchObject({ code: 0, asked: 4, waited: 30 * second });
  expect([over()?.outcome, ends()]).toEqual(["result", 1]);

  // Hub has it, and goes away before it says so. By the time it is back, someone goes on.
  await letGo();
  const lost = await end(
    b,
    file,
    { outcome: "no-result" },
    {
      [2 * second]: () => b.restart.stop(),
      [12 * second]: async () => {
        await b.restart.start();
        await b.call("Claude", "c1", "claim", { id });
      },
    },
    (reply, nth) => (nth === 1 ? unreached : reply),
  );
  expect(lost).toMatchObject({ code: 0, text: "DE-1: that wait is over." });
  expect([lost.asked, ends()]).toEqual([3, 2]);
  expect(new Set(lost.calls.map(({ requestId }) => requestId)).size).toBe(1);
  expect(over()).toBeUndefined();
  // The next wait, which began before it asked again, isn't ended by that.
  await b.call("Claude", "c1", "release", { id, wait: { for: runs } });
  const next = await end(
    b,
    file,
    {},
    {
      [2 * second]: () => letGo("Claude", "c1"),
    },
    (reply, nth) => (nth === 1 ? unreached : reply),
  );
  expect(next).toMatchObject({ code: 0, text: "DE-1: that wait is over." });
  expect(over()).toBeUndefined();
});

test("without an answer for two minutes it says so with a code of its own (B186)", async () => {
  const { b, file, letGo, over } = await desk();
  const since = await letGo();
  b.restart.stop();
  const all = pace.again.reduce((sum, ms) => sum + ms, 0);
  expect(all).toBe(2 * minute);
  const out = await end(b, file, { since });
  expect([out.code, out.waited, out.asked]).toEqual([4, all, pace.again.length + 1]);
  expect(out.text).toMatch(/hasn't answered since \d\d:\d\d\..*does no harm/);
  expect((await end(b, file)).text).toContain("look before you run it again");
  await b.restart.start();
  // What is wrong inside Hub, for as long as that lasts, and then not any more.
  const work = b.store.work.bind(b.store);
  b.store.work = () => {
    throw Error("SECRET");
  };
  const broken = await end(b, file, { since });
  expect([broken.code, broken.waited]).toEqual([5, all]);
  const back = () => {
    b.store.work = work;
  };
  expect(await end(b, file, { since }, { [6 * second]: back })).toMatchObject({
    code: 0,
    asked: 3,
  });
  expect(over()).toBeDefined();
});

test("a pause for all agents counts for it too, and it asks again meanwhile (B186)", async () => {
  const { b, file, letGo, over } = await desk();
  const since = await letGo();
  b.hub().pause(true);
  const out = await end(b, file, { since });
  expect([out.code, out.waited]).toEqual([4, 2 * minute]);
  expect(out.text).toContain("The owner has paused all agents");
  expect(over()).toBeUndefined();
  const on = { [40 * second]: () => b.hub().pause(false) };
  expect((await end(b, file, { since }, on)).code).toBe(0);
  expect(over()).toBeDefined();
});

test("it can do what its access can, and nothing more (B186)", async () => {
  const { b, file, letGo, over, project } = await desk();
  const since = await letGo();
  const by = async (write: boolean, projectId = b.project) => {
    const grant = { type: "grant" as const, name: uuid().slice(0, 8), projectId, write };
    const { secret } = await b.hub().open(grant);
    const said = { project: b.project, issue: "DE-1", note: "x", since };
    const world = { grant: () => secret, now: () => 0, sleep: async () => {} };
    return ending(said, { ...world, ask: (key, call) => callOwner(key, call, 5000) });
  };
  expect(await by(false)).toEqual({ code: 3, text: "This grant can read but not write." });
  const elsewhere = b.store.save({
    ...{ version: 2, requestId: uuid(), expectedRevision: 0 },
    fields: { title: "Elsewhere", key: "EL" },
  }).id;
  expect(await by(true, elsewhere)).toMatchObject({ code: 3 });
  // What isn't there, or no longer is.
  const nothing = { code: 5, text: expect.stringContaining("Hub has nothing by that name") };
  expect(await end(b, file, { issue: "DE-99" })).toMatchObject({ ...nothing, asked: 1 });
  expect(await end(b, file, { issue: "EL-1" })).toMatchObject({ ...nothing, asked: 1 });
  expect(await end(b, file, { project: uuid() })).toMatchObject({ code: 5, asked: 1 });
  expect(over()).toBeUndefined();
  // The owner takes the access away, before it asks and while it does.
  const was = project();
  b.restart.stop();
  const gone = await end(b, file, { since }, { [6 * second]: () => b.forget("Claude") });
  expect(gone).toMatchObject({
    code: 3,
    text: "Your access to Project Hub has ended, or its file isn't there.",
  });
  expect(gone.waited).toBeLessThan(minute);
  expect(project()).toEqual(was);
  await b.restart.start(["Antigravity"]);
  expect((await by(true)).code).toBe(0);
});

test("a project that the owner removed is no longer there for it (B186)", async () => {
  const { b, file, letGo } = await desk();
  const since = await letGo();
  b.store.remove(b.project);
  expect(await end(b, file, { since })).toMatchObject({ code: 5, asked: 1 });
  b.store.putBack(b.project);
  expect((await end(b, file, { since })).code).toBe(0);
});

test("work on hold can have its wait ended, and the line says why nobody goes on (B186)", async () => {
  const { b, id, file, item, over, letGo } = await desk();
  const since = await letGo();
  b.owner({ type: "hold", id, reason: "SECRET reason" });
  const held = b.revision();
  expect(await end(b, file, { since, outcome: "result" })).toMatchObject({
    code: 0,
    text: "DE-1: that wait is over. Nobody is working on this now, and nobody can yet, because it's on hold.",
  });
  // The owner lifts the hold, and what was said meanwhile stays.
  expect(() => b.owner({ type: "undo", event: held })).toThrow();
  b.owner({ type: "unhold", id });
  expect(item()).not.toHaveProperty("hold");
  expect(over()).toMatchObject({ outcome: "result" });
});

test("a Hub from before this says so, and the command says what else to do (B186)", async () => {
  const { b, file } = await desk();
  const old = (reason: string, why: string) => () => ({
    ...{ ok: false, reason, why, requestId: uuid() },
    ...{ outdated: true, hub: "0.1.0", connector: "command" },
  });
  const missing = await end(b, file, {}, {}, old("invalid", "expectedRevision is missing."));
  expect(missing).toMatchObject({ code: 2, asked: 1 });
  expect(missing.text).toContain("This Hub is older than this command");
  expect(await end(b, file, {}, {}, old("forbidden", "No."))).toMatchObject({
    code: 3,
    text: "No.",
  });
});

test("a connector from before this ends a wait as it always did (B186)", async () => {
  const { b, id, over, letGo } = await desk();
  await letGo();
  await b.call("Claude", "c1", "endWait", { id, note: "Passed" });
  expect(Object.keys(over() ?? {}).sort()).toEqual(["at", "by", "note"]);
  expect(b.store.get(b.project)?.history.at(-1)?.work).toMatchObject({ note: "Passed" });
});

test("what the command says is news for the agent whose access it has, and uses up nothing (B186)", async () => {
  const { b, id, file, other, letGo } = await desk();
  vi.useFakeTimers({ toFake: ["Date"] });
  await b.call("Claude", "waits", "queue");
  await letGo();
  const place = async (grant: string, session: string) =>
    placeIn((await wait(b, grant, { minutes: 1, session })).text);
  const since = async (at: object, grant: string, session: string) =>
    newsIn((await wait(b, grant, { ...at, session, minutes: 1 })).lines);
  const [lead, mine] = [await place(file, "waits"), await place(other, "a1")];
  const heard = () => b.hub().there();
  vi.setSystemTime(Date.now() + 5 * minute);
  const was = heard();
  // The queue has the environment of the agent that started it, so also its session.
  await end(b, other, { outcome: "no-result", session: "a1" });
  expect(heard()).toEqual(was);
  const line = (session: string) =>
    `- DE-1: the wait ended without a result, and nobody has worked on it since Antigravity (agent, a1) let go, by ${session}`;
  const by = line("Antigravity (agent, a1)");
  expect(await since(mine, other, "a1")).toEqual([by]);
  expect(await since(lead, file, "waits")).toEqual([by]);
  // So it is with the access and the session of the one that has to wake an agent, or without any.
  for (const session of ["waits", undefined]) {
    await letGo();
    const told = await place(file, "waits");
    await end(b, file, { session });
    const who = session ? "Claude (agent, waits)" : "Claude (agent)";
    expect(await since(told, file, "waits")).toEqual([
      `- DE-1: it can continue, and nobody has worked on it since Antigravity (agent, a1) let go, by ${who}`,
    ]);
  }
  // The same with the tool is what the agent did itself.
  await letGo();
  const at = await place(other, "a1");
  await b.call("Antigravity", "a1", "endWait", { id, note: "x", outcome: "result" });
  expect(await since(at, other, "a1")).toEqual([]);
});

test("the command line says what is wrong with it, and never repeats what was typed (B186)", () => {
  const secret = "f".repeat(64);
  const must = ["--issue", "DE-1", "--note", "Passed"];
  const wrong = (...args: string[]) => {
    const said = endOptionsFrom(args, {});
    expect(said).toEqual(expect.any(String));
    expect(said).not.toContain(secret);
    return String(said);
  };
  expect(wrong(secret)).toContain("Word 1");
  expect(wrong(...must, "--minutes", "5")).toContain("Word 5");
  expect(wrong(...must, "--project")).toContain("needs a value");
  expect(wrong(...must, "--issue", "DE-2")).toContain("twice");
  expect(wrong("--note", "x")).toContain("--issue takes");
  expect(wrong("--note", "x", "--issue", secret)).toContain("--issue takes");
  expect(wrong("--issue", "DE-1")).toContain("--note takes");
  expect(wrong("--issue", "DE-1", "--note", " ")).toContain("--note takes");
  expect(wrong("--issue", "DE-1", "--note", "--since")).toContain("needs a value");
  expect(wrong(...must, "--since", secret)).toContain("--since takes");
  expect(wrong(...must, "--since", "2026-12-26T14:05:09Z")).toContain("--since takes");
  expect(wrong(...must, "--outcome", secret)).toBe("--outcome takes result or no-result.");
  expect(endOptionsFrom(must, { PROJECT_HUB_SESSION: "q1" })).toEqual({
    ...{ issue: "DE-1", note: "Passed", session: "q1" },
  });
  const since = "2026-12-26T14:05:09.120Z";
  const all = ["--project", "p", "--session", "s", "--grant-file", "f", "--since", since];
  // A line from a log can begin like an option does.
  const note = ["--issue", "DE-1", "--outcome", "no-result", "--note", "-- 3 failed --"];
  expect(endOptionsFrom([...all, ...note], {})).toEqual({
    ...{ project: "p", session: "s", grantFile: "f", since, issue: "DE-1" },
    ...{ outcome: "no-result", note: "-- 3 failed --" },
  });
});

test("text that Hub can't take is refused with its words (B186)", async () => {
  const { b, file, letGo, over } = await desk();
  await letGo();
  const long = await end(b, file, { note: "x".repeat(1001) });
  expect(long).toMatchObject({ code: 2, asked: 1 });
  expect(long.text).toContain("1,000");
  expect((await end(b, file, { note: "a\u202eb" })).code).toBe(2);
  expect(over()).toBeUndefined();
});

test("standard gives this command as well, with the file and never the grant (B186)", async () => {
  const b = await bench();
  const { grantFile, secret } = await b.app("Claude");
  const reply = await b.call("Claude", "waits", "standard", { topic: "waiting" });
  const page = String(reply.standard);
  expect(page).toContain("'/Hub App/client.cjs' end-wait --grant-file ");
  expect(page).toContain(
    `--project ${b.project} --issue KEY --since SINCE --outcome 'result|no-result' --note 'HOW IT CAME OUT'`,
  );
  expect(page).toContain(grantFile.split(/[\\/]/).at(-1));
  expect(page).not.toContain(secret);
  // As it stands it says what is missing, and ends nothing.
  const [, words = ""] = /end-wait (.*)/.exec(page) ?? [];
  const typed = [...words.matchAll(/'([^']*)'|(\S+)/g)].map(([, a, z]) => a ?? z ?? "");
  expect(endOptionsFrom(typed, {})).toContain("--issue takes");
});

test("the built client ends a wait and shows no grant (B186)", async () => {
  const { b, file, over, letGo } = await desk();
  const since = await letGo();
  const client = join(file, "..", "client.cjs");
  const entryPoints = ["apps/service/client.ts"];
  buildSync({ entryPoints, bundle: true, platform: "node", outfile: client });
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CODE_SESSION_ID: "queue" };
  const secret = readFileSync(file, "utf8").trim();
  const run = (args: string[], more: NodeJS.ProcessEnv = {}) => {
    const child = spawn(process.execPath, [client, "end-wait", ...args], {
      env: { ...env, ...more },
    });
    let out = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (data) => {
        out += data;
      });
    return new Promise<{ code: number | null; out: string }>((resolve) =>
      child.on("close", (code) => resolve({ code, out })),
    );
  };
  const what = ["--project", b.project, "--issue", "DE-1", "--since", since, "--note", "Passed"];
  const first = await run(["--grant-file", file, ...what, "--outcome", "result"]);
  expect(first).toEqual({
    code: 0,
    out: "DE-1: that wait is over. Nobody is working on this now. Claude sees that it can continue, and so does Antigravity (agent, a1).\n",
  });
  expect(over()).toMatchObject({ outcome: "result", command: true });
  // The access can come with the environment as well.
  const second = await run(what, { PROJECT_HUB_GRANT: secret });
  expect(second).toEqual({
    code: 0,
    out: "Nothing changed on DE-1. Claude already said that this wait is over.\n",
  });
  const none = await run(what, { PROJECT_HUB_GRANT: "" });
  expect([none.code, none.out]).toEqual([2, expect.stringContaining("no access to ask Hub with")]);
  expect((await run(["--nonsense", secret])).out).not.toContain(secret);
}, 30_000);

test("a program that runs on without its agent doesn't make that agent count as there (B186)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  b.owner({ type: "level", level: "delegated", coordinator: "Claude" });
  const id = b.issue("Pump housing");
  await b.call("Antigravity", "a1", "claim", { id });
  await b.call("Antigravity", "a1", "release", { id, wait: { for: runs } });
  const was = b.hub().there();
  const { text } = await end(b, file);
  // Hub hasn't heard from Claude, so the owner has to wake an agent.
  expect(text).toContain("The owner sees that it can continue");
  expect(b.hub().there()).toEqual(was);
  // An older Hub takes what the command says it is, as that of a connector.
  const client = agentEnvelope.shape.client.safeParse(commandClient);
  expect(client.success).toBe(true);
});
