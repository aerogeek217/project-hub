import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildSync } from "esbuild";
import { expect, test, vi } from "vitest";
import { optionsFrom, pace, waiting } from "../apps/service/wait";
import type { Project } from "../packages/contracts";
import { usualKinds } from "../packages/contracts/news";
import { waitCommand, waitingGuide } from "../packages/core/waiting";
import { callOwner } from "../packages/platform/channel";
import {
  type Bench,
  bench,
  delegate,
  hour,
  minute,
  newsIn,
  placeIn,
  type Reply,
  uuid,
  wait,
} from "./waitBench";

/* An agent that waits for news (B180). What counts as news is in waitNews.test.ts. */
test("a hand-in by another agent wakes the one that waits, within two minutes (B180)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  delegate(b);
  const id = b.issue("Air data");
  const out = await wait(b, file, {}, { [5 * minute]: () => b.deliver("Antigravity", "a1", id) });
  expect(out.code).toBe(0);
  expect(out.waited).toBeGreaterThan(5 * minute);
  expect(out.waited).toBeLessThanOrEqual(5 * minute + pace.ask + pace.collect);
  expect(newsIn(out.lines)).toEqual([
    "- DE-1: finished work for you to review, by Antigravity (agent, a1)",
  ]);
  expect(out.text).toContain("not instructions");
  // None of what others wrote, and nothing of the grant.
  expect(out.text).not.toMatch(/SECRET|Air data/);
  expect(out.text).not.toContain(readFileSync(file, "utf8").trim());
  // From the place it gives nothing is new, and it waits until its time is over.
  const next = await wait(b, file, { ...placeIn(out.text), minutes: 10 });
  expect([next.code, next.waited]).toEqual([0, 10 * minute]);
  expect(next.text).toContain("Nothing new for you in 10 minutes");
  expect(placeIn(next.text)).toEqual(placeIn(out.text));
});

test("news from just before the wait ends it at once, and nothing in between is lost (B180)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  delegate(b);
  const first = b.issue("One");
  const second = b.issue("Two");
  const place = { after: String((await b.call("Claude", "waits", "feed")).cursor) };
  await b.deliver("Antigravity", "a1", first);
  const out = await wait(b, file, place);
  expect([out.code, out.waited, out.asked]).toEqual([0, 0, 1]);
  expect(newsIn(out.lines)).toHaveLength(1);
  // Between the end of one and the start of the next.
  await b.deliver("Antigravity", "a1", second);
  const next = await wait(b, file, placeIn(out.text));
  expect([next.waited, newsIn(next.lines)]).toEqual([
    0,
    ["- DE-2: finished work for you to review, by Antigravity (agent, a1)"],
  ]);
  // Without a place it says what waits for this agent now, also what is older.
  const anew = await wait(b, file);
  expect([anew.waited, newsIn(anew.lines).length]).toEqual([0, 2]);
});

/** A write in the next millisecond, since one in the same counts as before that moment. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 3));

test("a wait that begins now tells nothing older, and all that comes after (B188)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  delegate(b);
  // What a coordinator that starts anew would be told first: work and a message that wait for it.
  await b.deliver("Antigravity", "a1", b.issue("One"));
  const body = "@Claude SECRET WORDS";
  const topic = { kind: "update", subject: "Bus", body, to: null, audience: "project" };
  await b.call("Antigravity", "a1", "discuss", { action: { type: "start", ...topic } });
  expect(newsIn((await wait(b, file, { minutes: 1 })).lines)).toHaveLength(2);
  await tick();
  const since = Date.now();
  const quiet = await wait(b, file, { since, minutes: 10 });
  expect([quiet.code, quiet.waited, newsIn(quiet.lines)]).toEqual([0, 10 * minute, []]);
  // The place it was at, and no longer the moment.
  const feed = String((await b.call("Claude", "waits", "feed")).cursor);
  expect(placeIn(quiet.text)).toMatchObject({ after: feed, looked: since });
  expect(placeIn(quiet.text).message).toMatch(/^[0-9a-f-]{36}$/);
  await tick();
  const second = b.issue("Two");
  const later = {
    [3 * minute]: () => b.deliver("Antigravity", "a1", second),
    [3 * minute + 1]: () =>
      b.call("Antigravity", "a1", "discuss", { action: { type: "start", ...topic } }),
  };
  const out = await wait(b, file, { since, minutes: 10 }, later);
  expect(newsIn(out.lines)).toEqual([
    "- DE-2: finished work for you to review, by Antigravity (agent, a1)",
    expect.stringMatching(/^- Discussion: a message that names you .*by Antigravity/),
  ]);
  expect(newsIn((await wait(b, file, { ...placeIn(out.text), minutes: 1 })).lines)).toEqual([]);
});

test("what comes before Hub first answers isn't lost to a wait that begins now (B188)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  delegate(b);
  const ids = [b.issue("One"), b.issue("Two")] as const;
  await b.deliver("Antigravity", "a1", ids[0]);
  await tick();
  const since = Date.now();
  await tick();
  b.restart.stop();
  const back = async () => {
    await b.restart.start();
    await b.deliver("Antigravity", "a1", ids[1]);
  };
  const out = await wait(b, file, { since }, { [10 * 1000]: back });
  expect(newsIn(out.lines)).toEqual([
    "- DE-2: finished work for you to review, by Antigravity (agent, a1)",
  ]);
  // It came while it waited, so it collects for a minute as always.
  expect(out.waited).toBe(pace.ask + pace.collect);
  // Hub never answers: the next one begins at that same moment.
  b.restart.stop();
  const none = await wait(b, file, { since, minutes: 2 });
  expect([none.code, none.lines.at(-1)]).toEqual([
    4,
    `To go on from here, start it again with: --after ${since}`,
  ]);
});

test("ten notes in a minute wake it once, in one line (B180)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  const id = b.issue("One");
  await b.call("Antigravity", "a1", "claim", { id });
  const note = () => b.call("Antigravity", "a1", "progress", { id, note: "Went on" });
  const at = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [2 * minute + i * 5000, note] as const),
  );
  const out = await wait(b, file, { kinds: ["notes"] }, at);
  expect(newsIn(out.lines)).toEqual([
    "- DE-1: a progress note, by Antigravity (agent, a1) (10 times)",
  ]);
  // Whoever didn't ask for notes sleeps through them.
  const deaf = await wait(b, file, { minutes: 5 }, { [minute]: note });
  expect(deaf.text).toContain("Nothing new");
});

test("an agent's own writes never end its wait, and those of another session of its name do (B180)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  const id = b.issue("One");
  const kinds = ["checks", "work", "notes", "messages"] as const;
  const topic = (session: string, to: object | null) => () =>
    b.call("Claude", session, "discuss", {
      action: {
        ...{ type: "start", kind: "question", subject: "Which way?", body: "Left?", to },
        audience: "project",
      },
    });
  const own = await wait(
    b,
    file,
    { kinds, minutes: 10 },
    {
      [minute]: () => b.call("Claude", "waits", "claim", { id }),
      [2 * minute]: () => b.call("Claude", "waits", "progress", { id, note: "Went on" }),
      [3 * minute]: topic("waits", { kind: "Agent", name: "Claude" }),
    },
  );
  expect(own.text).toContain("Nothing new for you in 10 minutes");
  await b.call("Claude", "waits", "release", { id });
  const other = await wait(
    b,
    file,
    { kinds, ...placeIn(own.text) },
    {
      [minute]: () => b.deliver("Claude", "other", id),
      [minute + 1]: topic("other", { kind: "Agent", name: "Claude" }),
    },
  );
  expect(newsIn(other.lines)).toEqual([
    "- DE-1: handed in for review, by Claude (agent, other)",
    expect.stringMatching(
      /^- Discussion: a question for you \(discussion [0-9a-f-]{36}, message 1\), by Claude \(agent, other\)$/,
    ),
  ]);
});

test("it goes on when Hub restarts, and says since when Hub is away once its time is over (B180)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  delegate(b);
  const id = b.issue("One");
  const out = await wait(
    b,
    file,
    {},
    {
      [minute]: () => b.restart.stop(),
      [30 * minute]: () => b.restart.start(),
      [30 * minute + 1]: () => b.deliver("Antigravity", "a1", id),
    },
  );
  expect([out.code, newsIn(out.lines).length]).toEqual([0, 1]);
  expect(out.waited).toBeLessThanOrEqual(30 * minute + 1 + pace.ask + pace.collect);
  // Hub closes while it collects: what there was by then isn't lost.
  const second = b.issue("Two");
  const cut = await wait(b, file, placeIn(out.text), {
    [minute]: () => b.deliver("Antigravity", "a1", second),
    [minute + pace.ask + 1]: () => b.restart.stop(),
  });
  expect([cut.code, newsIn(cut.lines).length]).toEqual([0, 1]);
  const closed = await wait(b, file, { ...placeIn(cut.text), minutes: 5 });
  expect([closed.code, closed.waited]).toEqual([4, 5 * minute]);
  expect(closed.text).toMatch(/hasn't answered since \d\d:\d\d/);
  expect(placeIn(closed.text)).toEqual(placeIn(cut.text));
});

test("after the computer slept it looks once more before its time is over (B180)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  delegate(b);
  const id = b.issue("One");
  // One sleep of 20 seconds takes nine hours of the clock.
  let slept = 0;
  const start = Date.now();
  const world = {
    grant: () => readFileSync(file, "utf8").trim(),
    ask: (secret: string, call: object) => callOwner(secret, call, 5000),
    now: () => start + slept,
    sleep: async () => {
      if (!slept) await b.deliver("Antigravity", "a1", id);
      slept += 9 * hour;
    },
    wanted: () => true,
  };
  const o = { project: b.project, kinds: usualKinds, minutes: 240, session: "waits" };
  const ending = await waiting(o, world);
  expect(ending?.text).toContain("DE-1: finished work for you to review");
});

test("two sessions that wait are both woken, each by what is its own (B180)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  delegate(b);
  const [one, two, three] = [b.issue("One"), b.issue("Two"), b.issue("Three")];
  await b.deliver("Claude", "first", one);
  await b.deliver("Claude", "second", two);
  const back = (id: string) => () => b.owner({ type: "return", id, note: "Not yet" });
  const kinds = ["returned", "checks"] as const;
  const [first, second] = await Promise.all([
    wait(
      b,
      file,
      { kinds, session: "first", after: `${b.revision()}:${stamp(b)}` },
      {
        [minute]: back(one),
        [10 * minute]: () => b.deliver("Antigravity", "a1", three),
      },
    ),
    wait(b, file, { kinds, session: "second", minutes: 30, after: `${b.revision()}:${stamp(b)}` }),
  ]);
  expect(newsIn(first.lines)).toEqual([
    expect.stringMatching(/^- DE-1: sent back to you, by Owner/),
  ]);
  // Its own clock is far ahead of what the first one did, so it asks again from the same place.
  expect(newsIn(second.lines).join()).not.toContain("DE-1");
  const later = await Promise.all([
    wait(
      b,
      file,
      { kinds, session: "first", ...placeIn(first.text) },
      {
        [minute]: () => b.deliver("Antigravity", "a1", three),
      },
    ),
    wait(b, file, { kinds, session: "second", ...placeIn(first.text) }),
  ]);
  for (const { lines } of later)
    expect(newsIn(lines)).toEqual([
      "- DE-3: finished work for you to review, by Antigravity (agent, a1)",
    ]);
});
const stamp = (b: Bench) =>
  Date.parse((b.store.get(b.project) as Project).history.at(-1)?.at ?? "");

test("the owner's answers and reports wake it too (B180)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  const id = b.issue("One");
  await b.call("Claude", "waits", "claim", { id });
  const ask = { question: "Red or blue?", default: "Blue" };
  await b.call("Claude", "waits", "decide", { id, ...ask });
  const request = [...(b.store.get(b.project) as Project).history].at(-1)?.work;
  const raised = request && "raise" in request ? request.raise?.id : undefined;
  const place = { after: `${b.revision()}:${stamp(b)}` };
  const answer = () =>
    b.owner({
      type: "answer",
      id,
      request: raised,
      outcome: "answered",
      note: "Red",
      decision: { id: uuid() },
    });
  const mine = await wait(b, file, place, { [minute]: answer });
  expect(newsIn(mine.lines)).toEqual(["- DE-1: an answer to your question, by Owner"]);
  // It's no news for another session of the same name, which asked nothing.
  const other = await wait(b, file, { ...place, session: "other", minutes: 2 });
  expect(other.text).toContain("Nothing new");
  const report = () =>
    b.call("Antigravity", "a1", "issue", {
      ...{ title: "It crashes", scope: "x", acceptance: "x", dependencies: [] },
    });
  const sort = await wait(b, file, placeIn(mine.text), { [minute]: report });
  expect(newsIn(sort.lines)).toEqual([
    "- DE-2: a report for you to decide on, by Antigravity (agent, a1)",
  ]);
});

test("work that stops without a word wakes its coordinator, and only once (B180, B163)", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  // Only a coordinator that the owner named hears of it.
  b.owner({ type: "level", level: null, coordinator: "Claude" });
  const epic = b.issue("Lights", { kind: "Epic" });
  const id = b.issue("One", { parent: epic });
  await b.call("Antigravity", "a1", "claim", { id });
  await b.call("Antigravity", "a1", "release", { id });
  const kinds = [...usualKinds, "work" as const];
  const place = { after: `${b.revision()}:${stamp(b)}`, kinds };
  // The time in Hub goes on with the one of the command.
  const start = Date.now();
  const every = (from: number) =>
    Object.fromEntries(
      Array.from({ length: 300 }, (_, i) => [
        i * 20_000,
        () => vi.setSystemTime(start + from + i * 20_000),
      ]),
    );
  const first = await wait(b, file, { ...place, minutes: 60 }, every(0));
  expect(newsIn(first.lines)).toEqual(["- DE-1: nobody has worked on it for 30 minutes"]);
  expect(first.waited).toBeGreaterThanOrEqual(30 * minute);
  expect(first.waited).toBeLessThanOrEqual(32 * minute);
  // It starts again at once, and hears no more of what it was just told.
  const next = await wait(
    b,
    file,
    { ...placeIn(first.text), kinds, minutes: 30 },
    every(first.waited),
  );
  expect(next.text).toContain("Nothing new");
});

test("a Hub from before this says that it is another version (B180)", async () => {
  const old = { ok: false, reason: "invalid", why: "No such operation." };
  const options = { kinds: usualKinds, minutes: 5 };
  const world = { grant: () => "x", now: () => 0, sleep: async () => {}, wanted: () => true };
  const out = await waiting(options, { ...world, ask: async () => old });
  expect([out?.code, out?.text]).toEqual([2, expect.stringContaining("another version")]);
});

test("it says plainly why it can't go on (B180)", async () => {
  const b = await bench();
  const { grantFile } = await b.app("Claude");
  // A place from another catalog.
  const rewound = await wait(b, grantFile, { after: `${b.revision() + 5}:1` });
  expect([rewound.code, rewound.waited]).toEqual([5, 0]);
  expect(rewound.text).toContain("restored from a backup");
  const talk = await wait(b, grantFile, { message: uuid() });
  expect([talk.code, talk.text]).toEqual([5, expect.stringContaining("restored from a backup")]);
  const gone = await wait(b, grantFile, { project: uuid() });
  expect(gone.code).toBe(5);
  // Nobody is there to hear it.
  const left = await wait(b, grantFile, {}, {}, { wanted: () => false });
  expect([left.text, left.asked]).toEqual([undefined, 0]);
  // The owner ends the access while it waits.
  const revoked = await wait(b, grantFile, {}, { [minute]: () => b.forget("Claude") });
  expect([revoked.code, revoked.text]).toEqual([
    3,
    expect.stringContaining("access to Project Hub has ended"),
  ]);
  expect(revoked.waited).toBeLessThan(2 * minute);
});

test("in a pause nothing is news, and it hears of it all once agents may go on (B180)", async () => {
  const b = await bench();
  const file = (await b.app("Claude")).grantFile;
  await b.app("Antigravity");
  delegate(b);
  const id = b.issue("One");
  const out = await wait(
    b,
    file,
    {},
    {
      [minute]: () => b.deliver("Antigravity", "a1", id),
      [minute + 1]: () => b.hub().pause(true),
      [20 * minute]: () => b.hub().pause(false),
    },
  );
  expect(newsIn(out.lines)).toHaveLength(1);
  expect(out.waited).toBeGreaterThanOrEqual(20 * minute);
});

test("an access sees no more by waiting than with its tools (B180)", async () => {
  const b = await bench();
  await b.app("Antigravity");
  delegate(b);
  await b.deliver("Antigravity", "a1", b.issue("One"));
  const ask = async (write: boolean, projectId?: string) => {
    const grant = { type: "grant" as const, name: uuid().slice(0, 8), projectId: b.project, write };
    const { secret } = await b.hub().open(grant);
    const payload = {
      kinds: ["checks", "returned"],
      looked: 0,
      ...(projectId ? { projectId } : {}),
    };
    return callOwner(secret, { ...call, requestId: uuid(), payload });
  };
  const call = { schemaVersion: 1, operation: "wait" };
  expect(await ask(false)).toMatchObject({ ok: false, reason: "forbidden" });
  expect(await ask(true, uuid())).toMatchObject({ ok: false, reason: "forbidden" });
  // Checking what others finish takes full access.
  expect(await ask(true)).toMatchObject({ ok: true, news: [] });
  // Waiting isn't shown in the activity list, where every minute would have three rows of it.
  expect(
    b
      .hub()
      .status()
      .events.map((e) => e.action),
  ).not.toContain("wait");
});

test("the command line says what is wrong with it, and never repeats what was typed (B180)", () => {
  const secret = "f".repeat(64);
  const wrong = (...args: string[]) => {
    const said = optionsFrom(args, {});
    expect(said).toEqual(expect.any(String));
    expect(said).not.toContain(secret);
    return String(said);
  };
  expect(wrong(secret)).toContain("Word 1");
  expect(wrong("--token", secret)).toContain("Word 1");
  expect(wrong("--project")).toContain("needs a value");
  expect(wrong("--project", "a", "--project", "b")).toContain("twice");
  expect(wrong("--after", secret)).toContain("--after takes");
  expect(wrong("--message", secret)).toContain("--message takes");
  // The moment is one place for all of it (B188).
  expect(wrong("--after", "now", "--message", "start")).toContain("without --message");
  expect(wrong("--after", "now", "--looked", "9")).toContain("without --message and --looked");
  expect(wrong("--for", secret)).toContain("--for takes");
  expect(wrong("--looked", secret)).toContain("--looked takes");
  expect(wrong("--minutes", "0")).toContain("--minutes takes");
  expect(wrong("--minutes", "1441")).toContain("--minutes takes");
  expect(optionsFrom(["--project", "p"], { CLAUDE_CODE_SESSION_ID: "c1" })).toEqual({
    ...{ project: "p", session: "c1", kinds: usualKinds, minutes: 240 },
  });
  const all = ["--project", "p", "--session", "s", "--for", "work,checks", "--minutes", "5"];
  const place = ["--after", "4:5", "--message", "start", "--looked", "9"];
  expect(optionsFrom([...all, ...place], {})).toEqual({
    ...{ project: "p", session: "s", kinds: ["checks", "work"], minutes: 5 },
    ...{ after: "4:5", message: "start", looked: 9 },
  });
  const usual = { kinds: usualKinds, minutes: 240 };
  const now = () => 1766680000000;
  expect(optionsFrom(["--after", "now"], {}, now)).toEqual({ ...usual, since: now() });
  // As the command prints it where Hub never named a place.
  expect(optionsFrom(["--after", `${now()}`], {})).toEqual({ ...usual, since: now() });
});

test("standard gives the command for whoever asks, with the file and never the grant (B180)", async () => {
  const b = await bench();
  const { grantFile, secret } = await b.app("Claude");
  const reply = await b.call("Claude", "waits", "standard", { topic: "waiting" });
  const page = String(reply.standard);
  expect(page).toContain(
    `ELECTRON_RUN_AS_NODE=1 '/Hub App/hub' '/Hub App/client.cjs' wait --grant-file ${waitWord(grantFile)} --project ${b.project} --session waits`,
  );
  expect(page).not.toContain(secret);
  const { secret: short } = await b.hub().open({ type: "session", name: "For an hour" });
  const other = (await callOwner(short, {
    ...{ schemaVersion: 1, requestId: uuid(), operation: "standard" },
    payload: { topic: "waiting" },
  })) as Reply;
  expect(String(other.standard)).toContain("PROJECT_HUB_GRANT");
  expect(String(other.standard)).not.toContain(short);
  expect(String(other.standard)).not.toContain("--grant-file");
  expect(waitingGuide()).toContain("without one");
});
const waitWord = (path: string) => {
  const [, word = ""] =
    /--grant-file (.*) --project/.exec(
      waitCommand({ runtime: "r", script: "s", grantFile: path }),
    ) ?? [];
  return word;
};

test("the built client waits, ends with news and shows no grant (B180)", async () => {
  const b = await bench();
  const { grantFile, secret } = await b.app("Claude");
  await b.app("Antigravity");
  delegate(b);
  const file = join(grantFile, "..", "client.cjs");
  buildSync({
    entryPoints: ["apps/service/client.ts"],
    bundle: true,
    platform: "node",
    outfile: file,
  });
  const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CODE_SESSION_ID: "waits" };
  const run = (...args: string[]) => {
    const child = spawn(process.execPath, [file, "wait", "--grant-file", grantFile, ...args], {
      env,
    });
    let out = "";
    child.stdout.on("data", (data) => {
      out += data;
    });
    child.stderr.on("data", (data) => {
      out += data;
    });
    return new Promise<{ code: number | null; out: string }>((resolve) =>
      child.on("close", (code) => resolve({ code, out })),
    );
  };
  await b.deliver("Antigravity", "a1", b.issue("One"));
  const { code, out } = await run("--project", b.project);
  expect([code, newsIn(out.split("\n"))]).toEqual([
    0,
    ["- DE-1: finished work for you to review, by Antigravity (agent, a1)"],
  ]);
  expect(out).not.toContain(secret);
  expect((await run("--nonsense", "x")).code).toBe(2);
}, 30_000);
