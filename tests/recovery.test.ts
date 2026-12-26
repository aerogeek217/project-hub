import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { buildSync } from "esbuild";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type Remembered, rememberedApps } from "../apps/desktop/remembered";
import type { Project } from "../packages/contracts";
import { boardLines, sessionBoard } from "../packages/core/sessionBoard";
import { restoreBackup } from "../packages/sqlite/recovery";
import { iso, nine, type Reply, uuid } from "./timed";

/*
 * Work sessions through crashes, sleep and a restored backup (PH-6). Hub and
 * each agent's connector are processes of their own, on a clock from a file,
 * so that either can be killed at a chosen moment. All data is made up.
 */
const root = mkdtempSync(join(tmpdir(), "hub-recovery-"));
const built = { hub: join(root, "hub.cjs"), client: join(root, "client.cjs") };
beforeAll(() => {
  for (const [from, outfile] of [
    ["tests/fixtures/recoveryHub.ts", built.hub],
    ["apps/service/client.ts", built.client],
  ] as const)
    buildSync({ entryPoints: [from], bundle: true, platform: "node", outfile });
});
const running = new Set<() => Promise<void>>();
afterAll(async () => {
  await Promise.all([...running].map((stop) => stop()));
  rmSync(root, { recursive: true, force: true });
});

const report = { evidence: "Commit abc1234", verification: "Parser tests pass", remaining: "None" };
type Point = "before" | "during" | "after";

function launch(file: string, args: string[], env: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, [file, ...args], {
    env: {
      ...process.env,
      PROJECT_HUB_GRANT: "",
      CLAUDE_CODE_SESSION_ID: "",
      PROJECT_HUB_SESSION: "",
      ...env,
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const waiting: ((line: string | null) => void)[] = [];
  const dead = new Promise<void>((resolve) => {
    child.on("close", () => {
      running.delete(kill);
      for (const give of waiting.splice(0)) give(null);
      resolve();
    });
  });
  child.stdin.on("error", () => {});
  createInterface({ input: child.stdout }).on("line", (line) => waiting.shift()?.(line));
  const next = () => new Promise<string | null>((resolve) => waiting.push(resolve));
  /** Killed as by a crash: nothing of its own runs any more. */
  const kill = () => {
    child.kill("SIGKILL");
    return dead;
  };
  running.add(kill);
  return { child, next, dead, kill };
}

/** Hub, its owner and its agents, in a folder of their own. */
async function world(names = ["Lead", "Builder", "Helper", "Checker"]) {
  const base = mkdtempSync(join(root, "w-"));
  const clock = join(base, "clock");
  const at = (minutes: number) => writeFileSync(clock, String(nine + minutes * 60_000));
  at(0);
  let profile = join(base, "profile");
  mkdirSync(profile);
  const grants = new Map<string, Remembered>();
  for (const name of names) grants.set(name, rememberedApps(profile).add(name));

  let hub = launch(built.hub, [profile, clock]);
  await hub.next();
  const start = async () => {
    hub = launch(built.hub, [profile, clock]);
    expect(await hub.next()).toBe('"ready"');
  };
  const tell = async (type: string, value?: unknown) => {
    const line = hub.next();
    hub.child.stdin.write(`${JSON.stringify({ type, value })}\n`);
    return JSON.parse((await line) ?? "null");
  };

  const p: string = await tell("new");
  const get = (): Promise<Project> => tell("get", p);
  const owner = async (action: object, id = uuid()): Promise<string> => {
    const { revision } = await get();
    const value = { projectId: p, requestId: id, expectedRevision: revision, action };
    const said = await tell("work", value);
    if (said !== true) throw Error(said.reason ?? said.refused);
    return id;
  };

  /** One session of an agent, over a connector of its own that stays open. */
  const agent = async (name: string, session: string) => {
    const file = join(profile, "agents", grants.get(name)?.file ?? "");
    const at = launch(built.client, ["mcp", "--grant-file", file], {
      PROJECT_HUB_SESSION: session,
    });
    let n = 0;
    const send = (method: string, params: object) => {
      const line = at.next();
      at.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params })}\n`);
      return line;
    };
    await send("initialize", { protocolVersion: "2025-06-18" });
    at.child.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
    );
    const call = async (tool: string, args: object): Promise<Reply> => {
      const line = await send("tools/call", {
        name: tool,
        arguments: tool === "desktop" ? args : { projectId: p, ...args },
      });
      return line === null ? { gone: true } : JSON.parse(JSON.parse(line).result.content[0].text);
    };
    /** A write at the project as it is now. `args` in full, so that it can be sent again. */
    const write = async (args: object) => ({
      requestId: uuid(),
      expectedRevision: (await get()).revision,
      ...args,
    });
    const ask = async (tool: string, args: object = {}) => call(tool, await write(args));
    return { call, write, ask, kill: at.kill };
  };
  const issue = (title: string, fields: object = {}) =>
    owner({ type: "create", fields: { kind: "Issue", title, lane: "Now", ...fields } });
  const begin = (minutes: number) =>
    owner({
      type: "session",
      action: {
        type: "start",
        objectives: ["Ship the importer"],
        coordinator: { kind: "Agent", name: "Lead" },
        timeZone: "UTC",
        length: { type: "minutes", minutes },
      },
    });
  const change = (id: string, type: string, more: object = {}) =>
    owner({ type: "session", action: { type, id, ...more } });
  /** What `desktop` takes to give an item out. */
  const given = async (id: string, to: string, session: string, terms: object = {}) => ({
    requestId: uuid(),
    method: "work",
    input: {
      projectId: p,
      requestId: uuid(),
      expectedRevision: (await get()).revision,
      action: {
        type: "assign",
        id,
        to: { kind: "Agent", name: to },
        was: null,
        terms: {
          session,
          objective: "Check the parser",
          verification: "The parser tests pass",
          minutes: 120,
          ...terms,
        },
      },
    },
  });
  return {
    p,
    at,
    get,
    owner,
    agent,
    issue,
    begin,
    change,
    given,
    start,
    crash: (point: Point) => tell("crash", point),
    backup: (): Promise<string> => tell("backup"),
    dead: () => hub.dead,
    kill: () => hub.kill(),
    /** The catalog from a backup in a new profile, beside the grants of the old one. */
    async restore(from: string) {
      await hub.kill();
      const next = mkdtempSync(join(base, "restored-"));
      rmSync(next, { recursive: true });
      restoreBackup(from, next);
      cpSync(join(profile, "agents"), join(next, "agents"), { recursive: true });
      profile = next;
      await start();
    },
  };
}
type World = Awaited<ReturnType<typeof world>>;
/** What an agent reads about an item's time. */
const time = async (by: Reply, id: string) => (await by.call("inspect", { id })).assignment;
/** The owner's panel, as words. */
const shown = async ({ get }: World, minutes: number) => {
  const p = await get();
  const now = new Date(nine + minutes * 60_000);
  const board = sessionBoard(p, now, undefined);
  return (
    board && {
      phase: board.phase,
      rows: new Map(
        board.rows.map((row) => [
          row.item.id,
          {
            group: row.group,
            words: boardLines(p, row, now, {
              time: (at: string) => at.slice(11, 16),
              at: (at: string) => `at ${at.slice(11, 16)}`,
              key: (id: string) => id,
            })
              .map(({ text }) => text)
              .join(". "),
          },
        ]),
      ),
    }
  );
};

/** Sends the same request again, twice, and gives the first of the two replies. */
async function again(by: Reply, tool: string, request: object) {
  const first = await by.call(tool, request);
  expect(first).toMatchObject({ ok: true });
  // The reply is the one that was kept, and says nothing of the time since.
  expect(await by.call(tool, request)).toEqual(first);
  return first;
}
/** What a connector says while Hub is closed. */
const noAnswer = {
  ...{ ok: false, reason: "unavailable" },
  why: "Hub didn't answer. It may be closed, or your access may have ended. What you sent may have gone through all the same.",
};
const entries = async ({ get }: World, type: string, id: string) =>
  (await get()).history.filter(
    ({ work }) => work?.type === type && "item" in work && work.item.id === id,
  );

test.concurrent("Hub dies ahead of, inside and just after each write, and sending it again counts once (PH-6)", async () => {
  const w = await world();
  const [lead, builder, helper] = [
    await w.agent("Lead", "one"),
    await w.agent("Builder", "one"),
    await w.agent("Helper", "one"),
  ];
  const session = await w.begin(240);
  let minute = 0;
  for (const point of ["before", "during", "after"] as const) {
    const id = await w.issue(`Work ${point}`, { resources: [`src/${point}`] });
    /** Hub goes at the point, the agent is told nothing, and Hub comes back two minutes later. */
    const lose = async (by: Reply, tool: string, request: object) => {
      const { revision } = await w.get();
      await w.crash(point);
      expect(await by.call(tool, request)).toEqual(noAnswer);
      await w.dead();
      // Closed: every call says so, and nothing is kept for later.
      expect(await by.call(tool, request)).toEqual(noAnswer);
      minute += 2;
      w.at(minute);
      await w.start();
      expect((await w.get()).revision).toBe(revision + (point === "after" ? 1 : 0));
      const reply = await again(by, tool, request);
      expect((await w.get()).revision).toBe(revision + 1);
      return reply;
    };

    // Given out once, whoever asks twice.
    await lose(lead, "desktop", await w.given(id, "Builder", session, { checkpoint: 30 }));
    expect(await entries(w, "assign", id)).toHaveLength(1);

    const asked = minute;
    const claimed = await lose(builder, "claim", await builder.write({ id }));
    // The time began when the claim was written: at first, or when it was sent again.
    const began = point === "after" ? asked : minute;
    expect(claimed).toMatchObject({ stage: "Doing", claimedUntil: iso(began + 30) });
    expect(await time(builder, id)).toMatchObject({
      started: iso(began),
      cutoff: iso(began + 120),
    });
    expect(await helper.ask("claim", { id })).toMatchObject({ ok: false, reason: "claimed" });

    const note = `Half of it, ${point}`;
    await lose(builder, "progress", await builder.write({ id, note }));
    const reported = await entries(w, "progress", id);
    expect(reported.map(({ work }) => work && "note" in work && work.note)).toEqual([note]);
    expect(await time(builder, id)).toMatchObject({
      started: iso(began),
      cutoff: iso(began + 120),
    });

    const review = { id, ...report, note: "It parses", candidate: "abc1234", release: true };
    await lose(builder, "review", await builder.write(review));
    const inspected = await lead.call("inspect", { id });
    expect(inspected).toMatchObject({
      stage: "Review",
      candidate: "abc1234",
      reserved: true,
      claimedUntil: null,
      assignment: { started: iso(began), cutoff: iso(began + 120), state: "review" },
    });
    expect(inspected.requests).toHaveLength(1);
    const [kept] = await entries(w, "review", id);
    expect(JSON.stringify(kept)).toContain(report.evidence);
    const holders = (await w.get()).history.flatMap(({ work }) =>
      work?.type === "claim" && work.item.id === id ? [work.item.lease?.client] : [],
    );
    expect(holders).toHaveLength(1);
  }
  await w.kill();
}, 60_000);

test.concurrent("an agent dies before it hears the reply, and no other session gets its claim or its time (PH-6)", async () => {
  const w = await world();
  let lead = await w.agent("Lead", "one");
  let builder = await w.agent("Builder", "one");
  const session = await w.begin(240);
  const id = await w.issue("Parser");
  const from = (await lead.call("feed", {})).cursor;
  /** Hub keeps the write, and the agent's program is gone before it can read the reply. */
  const lose = async (by: Reply, tool: string, request: object) => {
    const { revision } = await w.get();
    void by.call(tool, request);
    while ((await w.get()).revision === revision) {}
    await by.kill();
  };

  const giving = await w.given(id, "Builder", session, { checkpoint: 30 });
  await lose(lead, "desktop", giving);
  lead = await w.agent("Lead", "one");
  await again(lead, "desktop", giving);
  expect(await entries(w, "assign", id)).toHaveLength(1);

  const claiming = await builder.write({ id });
  await lose(builder, "claim", claiming);
  w.at(3);
  builder = await w.agent("Builder", "one");
  expect(await again(builder, "claim", claiming)).toMatchObject({ claimedUntil: iso(30) });
  // A program that comes back under another session ID is somebody else.
  const other = await w.agent("Builder", "two");
  const past = { ok: false, reason: "claimed", why: expect.stringContaining("not yours now") };
  expect(await other.call("claim", claiming)).toMatchObject(past);
  expect(await other.ask("claim", { id })).toMatchObject({ ok: false, reason: "claimed" });

  w.at(10);
  const reporting = await builder.write({ id, note: "Half of it" });
  await lose(builder, "progress", reporting);
  w.at(12);
  builder = await w.agent("Builder", "one");
  expect(await again(builder, "progress", reporting)).toMatchObject({ claimedUntil: iso(40) });
  expect(await entries(w, "progress", id)).toHaveLength(1);

  // Then it is silent. Its claim runs out, and the other session takes over what time is left.
  w.at(45);
  expect(await builder.call("claim", claiming)).toMatchObject({ ...past, reason: "expired" });
  expect(await other.ask("claim", { id })).toMatchObject({ ok: true, claimedUntil: iso(75) });
  expect(await time(other, id)).toMatchObject({ started: iso(0), cutoff: iso(120) });
  w.at(46);
  // The first one wakes up. Sending its old claim again does not say that it has the item.
  expect(await builder.call("claim", claiming)).toMatchObject(past);
  // Its note was written, and the time it was given then is not promised again.
  expect(await builder.call("progress", reporting)).toMatchObject({ ok: true, claimedUntil: null });
  expect(await other.call("progress", reporting)).toMatchObject({ ok: true });
  const { revision } = await w.get();
  for (const [tool, args] of [
    ["claim", {}],
    ["progress", { note: "Still here" }],
    ["review", { ...report, note: "It parses" }],
    ["handoff", { note: "Yours", recipient: "Helper", kind: "Agent" }],
    ["release", { note: "Not mine" }],
  ] as const)
    expect(await builder.ask(tool, { id, ...args }), tool).toMatchObject({
      ok: false,
      reason: "claimed",
    });
  expect((await w.get()).revision).toBe(revision);
  expect(await other.call("inspect", { id })).toMatchObject({ mine: true });

  // Its evidence is stored once too, though it has to be sent twice.
  const review = { id, ...report, note: "It parses", candidate: "abc1234", release: true };
  const delivering = await other.write(review);
  await lose(other, "review", delivering);
  const back = await w.agent("Builder", "two");
  await again(back, "review", delivering);
  expect(await entries(w, "review", id)).toHaveLength(1);

  // A coordinator that comes back reads on from its cursor, and gets each event once.
  await lead.kill();
  lead = await w.agent("Lead", "one");
  const page = await lead.call("feed", { after: from });
  expect(page.events.map((e: Reply) => e.type)).toEqual(["assign", "review"]);
  expect((await lead.call("feed", { after: page.cursor })).events).toEqual([]);
  await w.kill();
}, 60_000);

test.concurrent.each([
  ["Hub stays open", false],
  ["Hub is closed", true],
])(
  "a short session sleeps through its deadline, and nothing starts again (PH-6): %s",
  async (_, closed) => {
    const w = await world();
    const builder = await w.agent("Builder", "one");
    const helper = await w.agent("Helper", "one");
    const lead = await w.agent("Lead", "one");
    const [id, unstarted, same] = [
      await w.issue("Parser", { resources: ["src/parser"] }),
      await w.issue("Docs"),
      await w.issue("Lexer", { resources: ["src/parser/lexer"] }),
    ];
    const session = await w.begin(60);
    expect(
      await lead.call("desktop", await w.given(id, "Builder", session, { checkpoint: 15 })),
    ).toMatchObject({ ok: true });
    expect(await lead.call("desktop", await w.given(unstarted, "Helper", session))).toMatchObject({
      ok: true,
    });
    expect(await builder.ask("claim", { id })).toMatchObject({ ok: true });
    w.at(20);
    await builder.ask("progress", { id, note: "Half of it" });
    w.at(25);
    expect((await shown(w, 25))?.rows.get(id)?.group).toBe("working");

    // The lid closes at 25 and opens at 70.
    if (closed) await w.kill();
    w.at(70);
    if (closed) await w.start();
    const over = { ok: false, reason: "over", timeGate: { cutoff: iso(60), cutoffBy: "session" } };
    expect(await helper.ask("claim", { id: unstarted })).toMatchObject(over);
    expect(await builder.ask("claim", { id })).toMatchObject(over);
    expect(await shown(w, 70)).toBeNull();
    for (const [type, more] of [
      ["resume", {}],
      ["pause", {}],
      ["extend", { was: iso(60), end: iso(200) }],
    ] as const)
      await expect(w.change(session, type, more), type).rejects.toThrow();
    // The one who had it can still hand in what it made, and gets no more time by that.
    expect(await builder.ask("progress", { id, note: "Was asleep" })).toMatchObject({ ok: true });
    expect(await builder.call("inspect", { id })).toMatchObject({ mine: false, stage: "Doing" });
    const review = { id, ...report, note: "It parses", candidate: "abc1234", release: true };
    expect(await builder.ask("review", review)).toMatchObject({ ok: true, stage: "Review" });
    const closing = await lead.call("closing", { session });
    expect(closing.workSession).toMatchObject({ state: "over", ended: iso(60) });
    expect(closing.items).toMatchObject([
      {
        id,
        outcome: "delivered",
        delivered: { candidate: "abc1234", evidence: report.evidence, late: true },
      },
      { id: unstarted, outcome: "notStarted" },
    ]);

    // The same after another start, and in a new session until the work is given out again.
    await w.kill();
    w.at(80);
    await w.start();
    const { requestId: _one, ...before } = closing;
    const { requestId: _two, ...after } = await lead.call("closing", { session });
    expect(after).toEqual(before);
    expect(await lead.call("inspect", { id })).toMatchObject({ stage: "Review", reserved: true });
    expect(await helper.ask("claim", { id: same })).toMatchObject({ reason: "reserved" });
    await w.begin(60);
    expect(await helper.ask("claim", { id: unstarted })).toMatchObject({ reason: "over" });
    await w.kill();
  },
  60_000,
);

test.concurrent("a backup taken in a pause comes back paused, with the same deadline (PH-6)", async () => {
  const w = await world();
  const builder = await w.agent("Builder", "one");
  const helper = await w.agent("Helper", "one");
  const lead = await w.agent("Lead", "one");
  const [id, next, handed] = [
    await w.issue("Parser", { resources: ["src/parser"] }),
    await w.issue("Docs"),
    await w.issue("Lexer", { resources: ["src/lexer"] }),
  ];
  const session = await w.begin(120);
  for (const [one, to] of [
    [id, "Builder"],
    [next, "Helper"],
    [handed, "Helper"],
  ] as const)
    await lead.call("desktop", await w.given(one, to, session, { checkpoint: 15, minutes: 90 }));
  await builder.ask("claim", { id });
  await helper.ask("claim", { id: handed });
  w.at(10);
  const review = { ...report, note: "It lexes", candidate: "abc1234", release: true };
  expect(await helper.ask("review", { id: handed, ...review })).toMatchObject({ ok: true });
  w.at(20);
  await w.change(session, "pause");
  const backup = await w.backup();
  const { revision } = await w.get();

  // What follows is lost: a report, the end of the pause, and a new claim.
  w.at(25);
  const lost = await builder.write({ id, note: "Three quarters" });
  expect(await builder.call("progress", lost)).toMatchObject({ ok: true });
  await w.change(session, "resume");
  expect(await helper.ask("claim", { id: next })).toMatchObject({ ok: true });
  const { cursor } = await lead.call("feed", {});
  w.at(40);
  await w.restore(backup);
  expect((await w.get()).revision).toBe(revision);

  // A new profile has new places for the grant files, so the apps connect again.
  const [builder2, helper2, lead2] = [
    await w.agent("Builder", "one"),
    await w.agent("Helper", "one"),
    await w.agent("Lead", "one"),
  ];
  expect((await lead2.call("list", {})).workSession).toMatchObject({
    id: session,
    state: "paused",
    end: iso(120),
    minutesLeft: 80,
  });
  expect((await shown(w, 40))?.phase).toBe("paused");
  // The coordinator is told that its place is gone, instead of missing what is written next.
  const rewound = { ok: false, cause: "rewound" };
  expect(await lead2.call("feed", { after: cursor })).toMatchObject(rewound);
  expect(await helper2.ask("claim", { id: next })).toMatchObject({ reason: "sessionPaused" });
  expect(await builder2.ask("claim", { id })).toMatchObject({ reason: "sessionPaused" });
  expect(await lead2.call("inspect", { id: handed })).toMatchObject({
    stage: "Review",
    candidate: "abc1234",
    reserved: true,
  });
  // The report that was lost can be sent again as it was. In the pause it renews nothing.
  expect(await builder2.call("progress", lost)).toMatchObject({ ok: true });
  expect(await entries(w, "progress", id)).toHaveLength(1);
  await w.change(session, "resume");
  expect(await builder2.ask("claim", { id })).toMatchObject({ ok: true });
  expect(await time(builder2, id)).toMatchObject({ started: iso(0), cutoff: iso(90) });
  // Also once there are as many entries again as it had read.
  expect((await w.get()).revision).toBeGreaterThanOrEqual(Number(cursor.split(":")[0]));
  expect(await lead2.call("feed", { after: cursor })).toMatchObject(rewound);

  // The same backup, restored once the deadline has gone by, opens nothing.
  w.at(130);
  await w.restore(backup);
  expect(await shown(w, 130)).toBeNull();
  await expect(w.change(session, "resume")).rejects.toThrow();
  const late = await w.agent("Helper", "one");
  expect(await late.ask("claim", { id: next })).toMatchObject({ reason: "over" });
  await w.kill();
}, 60_000);

test.concurrent("a twelve-hour night: Hub and its coordinator die, work comes back changed, and the owner ends it early (PH-6)", async () => {
  const w = await world();
  let lead = await w.agent("Lead", "one");
  const one = await w.agent("Builder", "one");
  const two = await w.agent("Builder", "two");
  const helper = await w.agent("Helper", "one");
  const checker = await w.agent("Checker", "one");
  const parser = await w.issue("Parser", { resources: ["src/parser"] });
  const lexer = await w.issue("Lexer", { resources: ["src/parser/lexer"] });
  const docs = await w.issue("Docs");
  const units = await w.issue("Units");
  const retest = await w.issue("Check the parser", {
    dependencies: [parser],
    retests: [{ dependency: parser, candidate: "aaa1111" }],
  });
  const session = await w.begin(720);
  for (const [id, to, minutes, checkpoint] of [
    [parser, "Builder", 240, 60],
    [docs, "Helper", 600, 90],
    [units, "Builder", 900, 120],
    [retest, "Checker", 60, null],
  ] as const)
    expect(
      await lead.call("desktop", await w.given(id, to, session, { minutes, checkpoint })),
    ).toMatchObject({ ok: true });
  for (const [by, id] of [
    [one, parser],
    [helper, docs],
    [two, units],
  ] as const)
    expect(await by.ask("claim", { id })).toMatchObject({ ok: true });
  w.at(25);
  await one.ask("progress", { id: parser, note: "Reads numbers" });
  const { cursor } = await lead.call("feed", {});

  // The computer with Hub and the coordinator on it loses power, and is back two and a half hours later.
  await Promise.all([w.kill(), lead.kill()]);
  w.at(180);
  await w.start();
  lead = await w.agent("Lead", "one");
  const woke = await lead.call("feed", { after: cursor });
  expect(woke.events).toEqual([]);
  expect(woke.workSession).toMatchObject({ state: "running", end: iso(720), minutesLeft: 540 });
  // It is told of every report that did not come, since no entry says so.
  const late = (reply: Reply) =>
    reply.alerts.filter((a: Reply) => a.kind === "late").map((a: Reply) => [a.id, a.at]);
  expect(late(woke)).toEqual([
    [parser, iso(85)],
    [docs, iso(90)],
    [units, iso(120)],
  ]);
  expect((await shown(w, 180))?.rows.get(docs)).toEqual({
    group: "lapsed",
    words: "Helper hasn't reported since 14:00. A report has been due since 15:30",
  });

  // The workers take their own work up again, in the time that was theirs from the start.
  for (const [by, id, cutoff] of [
    [one, parser, 240],
    [helper, docs, 600],
    [two, units, 720],
  ] as const) {
    expect(await by.ask("claim", { id })).toMatchObject({ ok: true, claimedUntil: iso(210) });
    expect(await time(by, id)).toMatchObject({ started: iso(0), cutoff: iso(cutoff) });
  }
  const deliver = (candidate: string) =>
    one.ask("review", { id: parser, ...report, note: "It parses", candidate, release: true });
  w.at(200);
  const first = await deliver("aaa1111");
  expect(first).toMatchObject({ ok: true, request: { kind: "verify" } });
  // Nobody holds it now, and what it wrote stays reserved, also after Hub starts again.
  await w.kill();
  await w.start();
  expect(await helper.ask("claim", { id: lexer })).toMatchObject({ reason: "reserved" });

  // The owner sends it back, so what comes next is another candidate and needs its own check.
  await w.owner({ type: "return", id: parser, request: first.request.id, note: "Wrong unit" });
  expect(await checker.ask("claim", { id: retest })).toMatchObject({ reason: "blocked" });
  expect(await one.ask("claim", { id: parser })).toMatchObject({ ok: true });
  w.at(225);
  const second = await deliver("bbb2222");
  expect(second.request.id).not.toBe(first.request.id);
  await expect(w.owner({ type: "close", id: parser, request: first.request.id })).rejects.toThrow();
  expect(await checker.ask("claim", { id: retest })).toMatchObject({ reason: "blocked" });
  expect(await lead.call("inspect", { id: retest })).toMatchObject({
    recheck: [{ candidate: "aaa1111", delivered: "bbb2222" }],
  });
  const { revision } = await w.get();
  expect(
    await lead.call("desktop", {
      method: "work",
      input: {
        projectId: w.p,
        requestId: uuid(),
        expectedRevision: revision,
        action: {
          type: "retest",
          id: retest,
          dependency: parser,
          was: "aaa1111",
          candidate: "bbb2222",
        },
      },
    }),
  ).toMatchObject({ ok: true });
  expect(await checker.ask("claim", { id: retest })).toMatchObject({ ok: true });
  expect(
    await checker.ask("review", { id: retest, ...report, note: "It holds", release: true }),
  ).toMatchObject({ ok: true });

  // The owner gives the night one more hour. Only what the session's end cut off gets it.
  w.at(480);
  await w.change(session, "extend", { was: iso(720), end: iso(780) });
  for (const [by, id, cutoff] of [
    [helper, docs, 600],
    [two, units, 780],
  ] as const) {
    expect(await by.ask("claim", { id })).toMatchObject({ ok: true });
    expect(await by.ask("progress", { id, note: "Going on" })).toMatchObject({ ok: true });
    expect(await time(by, id)).toMatchObject({ started: iso(0), cutoff: iso(cutoff) });
  }
  // Hub stops again in the middle of a question, which is asked once.
  w.at(505);
  const question = await two.write({
    id: units,
    question: "Knots or metres?",
    default: "Knots",
    blocks: true,
  });
  await w.crash("after");
  expect(await two.call("decide", question)).toMatchObject({ reason: "unavailable" });
  await w.dead();
  await w.start();
  const asked = await again(two, "decide", question);

  // An hour and a half later one worker waits for the owner, and another has said nothing.
  w.at(590);
  const board = await shown(w, 590);
  expect(board?.rows.get(units)?.words).toContain("Waiting for your answer");
  expect(board?.rows.get(docs)).toEqual({
    group: "lapsed",
    words: "Helper hasn't reported since 22:00. A report has been due since 23:30",
  });
  expect(late(await lead.call("feed", {}))).toEqual([[docs, iso(570)]]);

  // The owner has enough and ends it, three hours early.
  await w.change(session, "finish");
  const { requestId: _one, ...closing } = await lead.call("closing", {});
  expect(closing.workSession).toMatchObject({
    state: "finished",
    start: iso(0),
    end: iso(780),
    ended: iso(590),
  });
  expect(closing.items).toMatchObject([
    { id: parser, outcome: "delivered", delivered: { candidate: "bbb2222" } },
    { id: docs, outcome: "unconfirmed", owed: iso(570) },
    { id: units, outcome: "unconfirmed", waits: [{ id: asked.request.id }] },
    { id: retest, outcome: "delivered" },
  ]);
  await w.kill();
  w.at(600);
  await w.start();
  const { requestId: _two, ...same } = await lead.call("closing", {});
  expect(same).toEqual(closing);

  // It stays over: no claim, no more time. What a worker still has can be said.
  for (const [by, id] of [
    [helper, docs],
    [two, units],
  ] as const) {
    const { reason } = await by.ask("claim", { id });
    expect(["over", "held"]).toContain(reason);
  }
  await expect(w.change(session, "extend", { was: iso(780), end: iso(900) })).rejects.toThrow();
  expect(await helper.ask("release", { id: docs, note: "Two chapters are left" })).toMatchObject({
    ok: true,
  });
  expect((await lead.call("closing", {})).items[1]).toMatchObject({
    id: docs,
    outcome: "released",
  });

  // Through five starts, every write is there once and in order.
  const { history, revision: last } = await w.get();
  expect(history.map((h) => h.revision)).toEqual(Array.from({ length: last }, (_, i) => i + 1));
  const acts = history.flatMap(({ work }) => (work?.type === "session" ? [work.act] : []));
  expect(acts).toEqual(["start", "extend", "finish"]);
  await w.kill();
}, 60_000);
