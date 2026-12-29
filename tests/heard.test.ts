import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { Sessions } from "../apps/desktop/agents";
import { rememberedApps } from "../apps/desktop/remembered";
import { heardEvery, workflowStore } from "../apps/desktop/workflow";
import { queueFor } from "../packages/core/control";
import { ownersNow } from "../packages/core/coordinatorPage";
import { agentSays } from "../packages/core/coordinators";
import { lately, moment } from "../packages/core/dates";
import { awayWords, leadWords } from "../packages/core/levelPage";
import { ledWords } from "../packages/core/levels";
import { openOn } from "../packages/core/requests";
import { awayOf, presentIn, type There } from "../packages/core/trail";
import { decides } from "../packages/core/triage";
import { thereMs } from "../packages/core/waits";
import { backNext, cameWhy, ownersWhy } from "../packages/core/whatNext";
import { workspace } from "../packages/core/work";
import { callOwner } from "../packages/platform/channel";
import { openCatalog } from "../packages/sqlite";
import { back, choose, here, later, led, send, silent, third } from "./fixtures/led";
import { asBuilder, bench, issue } from "./fixtures/requirements";

/*
 * When Hub last heard from an agent outlasts Hub (B89, B129, B138), so what waits for that agent
 * still does after a restart, and what is said of one that isn't there is true. Synthetic agents, a
 * profile of the test's own and the channel agents really use.
 */
const minute = 60_000;
const hour = 60 * minute;
/** Hub on one profile, which can be closed and opened again, and a clock that anybody can set. */
async function hub() {
  const profile = mkdtempSync(join(tmpdir(), "hub-heard-"));
  onTestFinished(() => {
    running.close();
    db.close();
    rmSync(profile, { recursive: true, force: true });
  });
  const db = await openCatalog(":memory:");
  const start = Date.parse("2026-12-22T20:40:00Z");
  let clock = start;
  const now = () => clock;
  const apps = rememberedApps(profile);
  let writes = 0;
  function begin() {
    const store = workflowStore({ profile, now });
    const counted = {
      ...store,
      keepHeard: (times: Record<string, number>) => {
        writes++;
        store.keepHeard(times);
      },
    };
    const none = undefined;
    const agents = new Sessions(db, none as never, now, none, none, none, counted);
    return { store, agents, close: () => agents.close() };
  }
  let running = begin();
  const open = () =>
    Promise.all(
      apps.list().map((r) => running.agents.open({ type: "session", name: r.name }, apps.kept(r))),
    );
  const say = (secret: string, session?: string) =>
    callOwner(secret, {
      schemaVersion: 1,
      requestId: crypto.randomUUID(),
      // Any call that is let through is one Hub has heard, whatever comes of it.
      operation: "projects",
      payload: {},
      ...(session ? { session } : {}),
    });
  return {
    ...{ profile, apps, say, start, open },
    file: join(profile, "heard-v1.json"),
    kept: () => JSON.parse(readFileSync(join(profile, "heard-v1.json"), "utf8")) as object,
    writes: () => writes,
    agents: () => running.agents,
    store: () => running.store,
    names: () => presentIn(running.agents.there()).map(({ name }) => name),
    clock: (at: number) => {
      clock = at;
    },
    /** Hub quits, and is started again so much later. */
    async restart(ms: number, quits = true) {
      if (quits) running.close();
      const old = running;
      clock += ms;
      if (!quits) {
        // It crashed: nothing is written, and only its channels are gone.
        for (const { id } of old.agents.status().grants) old.agents.close(id);
      }
      running = begin();
      await open();
    },
  };
}

test("an agent that was heard ten minutes before Hub starts again is still there, and after a night it isn't", async () => {
  const h = await hub();
  const planner = h.apps.add("Planner");
  h.apps.add("Flight");
  await h.open();
  // Neither has called, so neither is there: since when is when Hub opened its access.
  expect(h.agents().there()).toEqual([
    { name: "Planner", since: h.start },
    { name: "Flight", since: h.start },
  ]);
  await h.say(planner.secret, "chat");
  expect(h.agents().there()[0]).toEqual({ name: "Planner", sessions: ["chat"] });
  await h.restart(10 * minute);
  // Hub keeps no session of it, so only the name tells what is its own.
  expect(h.agents().there()).toEqual([
    { name: "Planner", sessions: [] },
    { name: "Flight", since: h.start + 10 * minute },
  ]);
  expect(h.agents().status().grants[0]).toMatchObject({ heard: [], last: h.start });
  // The four hours go on from there, and starting Hub once more gives none of them back.
  await h.restart(thereMs - 11 * minute);
  expect(h.names()).toEqual(["Planner"]);
  h.clock(h.start + thereMs);
  expect(h.agents().there()[0]).toEqual({ name: "Planner", since: h.start });
  await h.restart(9 * hour);
  expect(h.agents().there()[0]).toEqual({ name: "Planner", since: h.start });
  await h.say(planner.secret);
  expect(h.names()).toEqual(["Planner"]);
});

test("what waits for an agent waits for it after a restart, uncounted, and after a night it's the owner's", async () => {
  const h = await hub();
  const app = h.apps.add("Planner");
  await h.open();
  const b = led();
  const id = b.act(issue("Trim the oscillator"));
  send(b, id);
  const idea = b.act(issue("Second voice", {}, { suggest: true, origin: "report" }), asBuilder);
  const counts = () => {
    const there = h.agents().there();
    const goes = { standard: undefined, there, now: +b.state.now };
    const { items } = workspace(b.state.p);
    const entry = decides(
      b.state.p,
      b.item(idea),
      items,
      { review: undefined, now: goes.now },
      there,
    );
    return [ownersNow([b.state.p], goes).length, entry];
  };
  await h.say(app.secret);
  expect(counts()).toEqual([0, "coordinator"]);
  await h.restart(10 * minute);
  expect(counts()).toEqual([0, "coordinator"]);
  await h.restart(9 * hour);
  expect(counts()).toEqual([1, "owner"]);
});

test("the time is kept by the access and with nothing else, once in a few minutes and as Hub closes", async () => {
  const h = await hub();
  const [planner, flight] = [h.apps.add("Planner"), h.apps.add("Flight")];
  await h.open();
  const once = await h.agents().open({ type: "session", name: "Scout" });
  const scope = { projectId: "p", write: true, name: "Builder" };
  const small = await h.agents().open({ type: "grant", ...scope });
  for (let i = 0; i < 20; i++) await h.say(planner.secret, `chat-${i}`);
  for (const { secret } of [once, small]) await h.say(secret);
  expect([h.writes(), h.kept()]).toEqual([1, { [planner.id]: h.start }]);
  if (process.platform !== "win32") expect(statSync(h.file).mode & 0o777).toBe(0o600);
  h.clock(h.start + heardEvery - 1);
  await h.say(planner.secret);
  await h.say(flight.secret);
  const second = { [planner.id]: h.start, [flight.id]: h.start + heardEvery - 1 };
  expect([h.writes(), h.kept()]).toEqual([2, second]);
  h.clock(h.start + heardEvery);
  await h.say(planner.secret);
  expect(h.writes()).toBe(3);
  // A crash costs a few minutes at most, and quitting nothing.
  h.clock(h.start + heardEvery + minute);
  await h.say(planner.secret);
  expect([h.writes(), h.kept()]).toMatchObject([3, { [planner.id]: h.start + heardEvery }]);
  await h.restart(0, false);
  expect(h.agents().status().grants[0]?.last).toBe(h.start + heardEvery);
  await h.say(planner.secret);
  await h.restart(minute);
  expect(h.agents().status().grants[0]?.last).toBe(h.start + heardEvery + minute);
  // The other accesses ended with Hub, so those agents aren't connected.
  expect(
    h
      .agents()
      .there()
      .map(({ name }) => name),
  ).toEqual(["Planner", "Flight"]);
  expect(awayOf(h.agents().there(), "Scout")).toBeUndefined();
  // Taken away, nothing of it is left, also not for another access by the same name.
  h.agents().close(planner.id);
  h.store().forgetHeard(h.apps.forget([planner.id]));
  expect(Object.keys(h.kept())).toEqual([flight.id]);
  h.apps.add("Planner");
  await h.restart(minute);
  expect(awayOf(h.agents().there(), "Planner")).toEqual({
    since: h.start + heardEvery + 3 * minute,
  });
  expect(readFileSync(h.file, "utf8")).not.toMatch(/Planner|Flight|chat/);
});

test("a clock that is set back or forward has nobody heard in the future", async () => {
  const h = await hub();
  const app = h.apps.add("Planner");
  await h.open();
  h.clock(h.start + 3 * hour);
  await h.say(app.secret);
  // Set back while Hub runs: what was heard a minute ago stays a minute ago, and lasts no longer.
  h.clock(h.start + 3 * hour + minute);
  expect(h.names()).toEqual(["Planner"]);
  h.clock(h.start);
  expect(h.agents().status().grants[0]).toMatchObject({ last: h.start - minute });
  h.clock(h.start - minute + thereMs);
  expect(h.agents().there()).toEqual([{ name: "Planner", since: h.start - minute }]);
  // Set forward it looks as if the hours had gone by, until the agent calls again.
  h.clock(h.start + 9 * hour);
  expect(h.names()).toEqual([]);
  await h.say(app.secret);
  expect(h.names()).toEqual(["Planner"]);
  // Set back while Hub was closed: nobody can tell when that was, so it is silent since the start.
  await h.restart(-5 * hour);
  expect(h.agents().there()).toEqual([{ name: "Planner", since: h.start + 4 * hour }]);
  await h.say(app.secret);
  expect(h.kept()).toEqual({ [app.id]: h.start + 4 * hour });
  // A clock that was only put right by seconds makes no difference, and nothing lies ahead.
  await h.restart(-2000);
  expect(h.agents().status().grants[0]).toMatchObject({
    heard: [],
    last: h.start + 4 * hour - 2000,
  });
});

test("a record that is damaged counts as none, and one that can't be written stops no agent", async () => {
  const h = await hub();
  const app = h.apps.add("Planner");
  await h.open();
  await h.say(app.secret);
  for (const text of ["{", "[]", '{"Planner":1}', `{"${app.id}":"now"}`, `{"${app.id}":-1}`]) {
    writeFileSync(h.file, text);
    expect(workflowStore({ profile: h.profile }).heardAt(app.id), text).toBeUndefined();
  }
  // A folder in its place, which no file can replace.
  rmSync(h.file);
  mkdirSync(join(h.file, "in the way"), { recursive: true });
  h.clock(h.start + hour);
  expect(await h.say(app.secret)).toMatchObject({ ok: true });
  expect(h.names()).toEqual(["Planner"]);
  // A smoke run writes nothing down and reads nothing.
  const smoke = workflowStore({ profile: h.profile, readOnly: true });
  smoke.keepHeard({ [app.id]: h.start });
  expect(statSync(h.file).isDirectory()).toBe(true);
});

test("one that has no access isn't connected, and one that is silent hasn't been heard from since then", () => {
  const b = led();
  b.state.now = later(9);
  const at = +later(4);
  const [now, clock] = [+b.state.now, lately(at, { now: +b.state.now })];
  const quiet = `Planner hasn't been heard from since ${clock}`;
  const small = "Planner doesn't have full access";
  // The day goes with it once that isn't today.
  const days = { since: at };
  expect(awayWords("Planner", days, +later(80))).toBe(
    `Planner hasn't been heard from since ${moment(at, { now: +later(80) })}`,
  );
  b.state.there = here("Planner", "Third");
  const waits = b.act(issue("Trim the oscillator"));
  send(b, waits);
  const { p } = b.state;
  for (const [away, says, told, comes] of [
    [[], "Planner isn't connected", "it isn't connected", "it's connected"],
    [
      silent(later(4), "Planner"),
      quiet,
      "Hub hasn't heard from it lately",
      "Hub has heard from it again",
    ],
    [
      [{ name: "Planner", limited: true }],
      small,
      "it doesn't have full access",
      "it has full access",
    ],
  ] as [There, string, string, string][]) {
    b.state.p = p;
    b.state.there = [...here("Third"), ...away];
    const { there } = b.state;
    const standard = { review: b.state.standard, now };
    // On its row in the Inbox and above its title, there and in the panel and on Agents.
    const [row] = ownersNow([p], { standard: undefined, there, now });
    if (!row) throw Error("It is nobody's");
    const why = ownersWhy(row, standard);
    expect([why.note, why.says.text]).toEqual([says, `It comes to you because ${says}.`]);
    // Where the owner chooses it, by the clock of this computer.
    expect(leadWords("Planner", there)?.startsWith(says.split(" since ")[0] ?? "")).toBe(true);
    // Under Send back, for the next time.
    expect(backNext(p, b.item(waits), false, { standard, there }).text).toContain(
      `Planner reviews it next time if ${comes} by then. If not, it comes to you.`,
    );
    // What the others read about their own work, and why it went to the owner once it is sent.
    const next = b.act(issue("Solder the board"));
    const { items } = workspace(b.state.p);
    const reader = { agent: "Third", client: "d/third", full: true, now, there };
    expect(agentSays(b.state.p, b.item(next), items, standard, reader)).toBe(
      ledWords.away("Planner", there),
    );
    expect(ledWords.away("Planner", there)).toContain(`but ${told}, so for now it goes`);
    send(b, next);
    const [check] = openOn(b.state.p, next);
    expect(check && cameWhy(b.state.p, b.item(next), check, { standard, there })?.note).toBe(says);
  }
});

test("an agent that takes a check in the place of others reads why each of them isn't there", () => {
  const b = bench();
  b.act(choose(undefined, "delegated"));
  const id = b.act(issue("Wire the jack", { reviewer: { kind: "Agent", name: "Flight" } }));
  send(b, id);
  const ask = (name: string) =>
    b.act({ type: "ask", id, kind: "review", for: name } as never, {
      ...{ client: "p/plan", agent: "Planner", full: true },
    });
  ask("Scout");
  const says = (there: There) => {
    const { p, now, standard } = b.state;
    const all = [...here("Third"), ...there];
    const rows = queueFor([p], "Third", third.client, standard, +now, { full: true, there: all });
    const review = rows.find((one) => one.id === id)?.review;
    return (review && "says" in review && review.says) || "";
  };
  const asked = "Flight and Scout were asked to review this, but ";
  const quiet = (...names: string[]) => silent(later(-5), ...names);
  expect(says([])).toContain(`${asked}they aren't connected.`);
  expect(says(quiet("Scout", "Flight"))).toContain(`${asked}Hub hasn't heard from them lately.`);
  expect(says(quiet("Scout"))).toContain(
    `${asked}Flight isn't connected and Hub hasn't heard from Scout lately.`,
  );
  expect(says([{ name: "Flight", limited: true }, ...quiet("Scout")])).toContain(
    `${asked}Hub hasn't heard from Scout lately and Flight doesn't have full access.`,
  );
  // Another agent may be there under a name that is silent elsewhere, and then it's that agent's.
  expect(says([...quiet("Flight"), ...here("Flight")])).toBe("");
  b.state.there = here("Third");
  back(b, id, third, { request: openOn(b.state.p, id)[0]?.id });
  expect(b.item(id).stage).toBe("Doing");
});
