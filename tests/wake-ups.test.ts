import { expect, test } from "vitest";
import type { There } from "../packages/core/trail";
import { whyNot } from "../packages/core/waitSays";
import { workspace } from "../packages/core/work";
import { at, bench, iso, type Reply, refusal, setClock } from "./timed";

/*
 * What work waits for, as the agent that had it says (B182, ADR 0089): it lets go of it and someone
 * has to wake an agent, or it keeps it while a long test runs. Synthetic projects in memory only.
 */
setClock();
const runs = "The endurance run on the test bench";
/** Two agents with full access that Hub hears from, and one it doesn't hear from any more. */
async function desk(o: { lead?: boolean; silent?: string[] } = {}) {
  const names = ["Lead", "Builder", "Nav"].filter((name) => !o.silent?.includes(name));
  const there = (): There => names.map((name) => ({ name, client: `g-${name}`, sessions: [] }));
  const b = await bench(":memory:", () => true, there);
  if (o.lead !== false)
    b.write(b.p, {
      ...{ type: "level", level: "delegated" },
      coordinator: "Lead",
    });
  const id = b.issue("Pump housing");
  const call = (who: string, operation: string, payload: object = {}, more: Reply = {}) =>
    b.ask(b.p, who, operation, payload, more);
  const queue = (who: string) => call(who, "queue").items as Reply[];
  const inspect = (who = "Nav/n") => call(who, "inspect", { id });
  const held = () => call("Builder/b", "claim", { id });
  /** Builder lets go of it, and someone has to wake an agent. */
  const let_go = (wait: object = {}, note = "Started the run, 6 hours") => {
    held();
    return call("Builder/b", "release", { id, note, wait: { for: runs, ...wait } });
  };
  return { ...b, id, call, queue, inspect, held, letGo: let_go };
}

test("a wait says which session let go, since many can have one name (B187)", async () => {
  const d = await desk();
  const sessions = ["0b7c1e52-4d1f-4a57-9a30-6f1f0f7a2c11", "5e91ad03-77b2-4c0e-8f6d-0d2f4be1a9c4"];
  for (const [i, session] of sessions.entries()) {
    const who = `Builder/${session}`;
    const from = `Builder (agent, ${session.slice(0, 8)})`;
    at(i * 10 + 1);
    d.call(who, "claim", { id: d.id });
    d.call(who, "release", { id: d.id, wait: { for: runs } });
    expect(d.inspect().wait).toMatchObject({ from });
    expect(d.queue("Lead/l")[0]?.wait).toMatchObject({ from });
    expect(d.call("Nav/n", "list").items[0].wait).toMatchObject({ from });
    // The one that ends it isn't the one that let go, so the event names both.
    at(i * 10 + 2);
    expect(d.call("Nav/n", "endWait", { id: d.id, note: "Passed" }).says).toContain(
      `and so does ${from}.`,
    );
    const last = d.call("Nav/n", "feed").events.at(-1);
    expect(last).toMatchObject({ type: "endWait", by: "Nav (agent, n)", wait: { from } });
    expect(d.queue("Lead/l")[0]?.wait).toMatchObject({ from, over: { by: "Nav" } });
  }
  // Access without a session, such as a script's, has only its name.
  at(30);
  d.call("Builder", "claim", { id: d.id });
  d.call("Builder", "release", { id: d.id, wait: { for: runs } });
  expect(d.inspect().wait).toMatchObject({ from: "Builder (agent)" });
  d.store.close();
});

test("work that waits for a wake-up stays in Doing and says what, who and since when (B182)", async () => {
  const d = await desk();
  at(5);
  expect(d.letGo({ minutes: 360 })).toMatchObject({
    ...{ ok: true, claimedUntil: null },
    says: "Lead has to wake an agent for this, and has it at the top of its queue. Hub wakes nobody itself.",
  });
  expect(d.item(d.id)).toMatchObject({
    ...{ stage: "Doing", lease: null },
    wait: { kind: "wake", for: runs, at: iso(5), from: { name: "Builder" }, look: iso(365) },
  });
  const wait = { for: runs, since: iso(5), from: "Builder (agent, b)", by: "Lead", look: iso(365) };
  expect(d.inspect().wait).toMatchObject(wait);
  expect(d.call("Nav/n", "list").items[0].wait).toMatchObject(wait);
  expect(d.call("Nav/n", "list", { short: true }).items).toEqual([
    expect.objectContaining({ key: "DE-1", waits: "wake-up", free: true }),
  ]);
  expect(d.queue("Lead/l")[0]?.wait).toMatchObject({
    ...wait,
    says: "You have to wake an agent for this when that is over. Say so with endWait, and start an agent on this or claim it yourself.",
  });
  // Nobody else has it in the queue.
  expect(d.queue("Nav/n")).toEqual([]);
  d.store.close();
});

test("it's at the top of the queue of whoever has to wake someone, before older work (B182)", async () => {
  const d = await desk();
  d.issue("Old work", { assignee: { kind: "Agent", name: "Lead" } });
  at(60);
  d.letGo();
  expect(d.queue("Lead/l").map((row) => row.key)).toEqual(["DE-1", "DE-2"]);
  d.store.close();
});

for (const [wake, by] of [
  ["Nav", "Nav"],
  ["owner", "owner"],
  ["OWNER", "owner"],
  [undefined, "Lead"],
] as const)
  test(`${wake ?? "nobody"} named, ${by} has to wake an agent (B182)`, async () => {
    const d = await desk();
    d.letGo(wake ? { wake } : {});
    expect(d.inspect().wait.by).toBe(by);
    for (const name of ["Lead", "Nav"])
      expect(d.queue(`${name}/x`).map((row) => row.key)).toEqual(name === by ? ["DE-1"] : []);
    const [event] = d.call("Lead/l", "feed", { waiting: true }).events;
    expect(event).toMatchObject({ kind: "blocker", type: "release", to: by, wait: { for: runs } });
    d.store.close();
  });

test("without a coordinator, or with one that isn't there, the owner has to (B182)", async () => {
  const none = await desk({ lead: false });
  expect(none.letGo().says).toBe(
    "The owner has to wake an agent for this and has it in the Inbox. Hub wakes nobody itself.",
  );
  expect(none.inspect().wait.by).toBe("owner");
  none.store.close();
  const silent = await desk({ silent: ["Lead"] });
  expect(silent.letGo().says).toBe(
    "No agent named Lead is connected, so the owner has to wake an agent for this and has it in the Inbox. It goes to Lead once that can hear it. Hub wakes nobody itself.",
  );
  expect(whyNot({ name: "Lead", away: { since: 0 } })).toBe("Hub hasn't heard from Lead lately");
  expect(whyNot({ name: "Lead", away: { limited: true } })).toBe(
    "Lead can't change anything in this project",
  );
  expect(silent.inspect().wait.by).toBe("owner");
  silent.store.close();
});

test("anybody who can write says that it's over, and then whoever waits hears it (B182)", async () => {
  const d = await desk();
  d.letGo();
  at(30);
  const note = "All 6 hours passed, the log is in results/run-7";
  expect(d.call("Nav/n", "endWait", { id: d.id, note })).toMatchObject({
    ok: true,
    says: "Nobody is working on this now. Lead sees that it can continue, and so does Builder (agent, b). You can also claim it yourself.",
  });
  const over = { by: "Nav", at: iso(30), note };
  expect(d.inspect().wait).toMatchObject({ for: runs, over });
  expect(d.call("Nav/n", "list", { short: true }).items[0]).toMatchObject({ waits: "over" });
  for (const who of ["Lead/l", "Builder/b"])
    expect(d.queue(who)[0]?.wait).toMatchObject({
      over,
      says: expect.stringContaining("The wait is over and nobody is working on this."),
    });
  // It is in the feed until someone goes on with it.
  const feed = () => d.call("Lead/l", "feed", { waiting: true }).events as Reply[];
  expect(feed()).toEqual([
    expect.objectContaining({ kind: "blocker", type: "endWait", to: "Lead", note }),
  ]);
  const before = d.get(d.p).revision;
  expect(d.call("Nav/n", "endWait", { id: d.id, note })).toMatchObject({
    ...{ ok: false, reason: "invalid" },
    why: "Nav already said that this wait is over.",
  });
  expect(d.get(d.p).revision).toBe(before);
  d.call("Nav/n", "claim", { id: d.id });
  expect(feed()).toEqual([]);
  expect(d.item(d.id)).not.toHaveProperty("wait");
  expect(d.queue("Lead/l")).toEqual([]);
  d.store.close();
});

test("an access to one project says it as well, and one that only reads doesn't (B182)", async () => {
  const d = await desk();
  d.letGo();
  const say = { id: d.id, note: "Done" };
  expect(d.call("Nav/n", "endWait", say, { full: false, write: false }).ok).toBe(false);
  expect(d.call("Nav/n", "endWait", say, { full: false }).ok).toBe(true);
  d.store.close();
});

test("it's gone once someone claims the issue, or once that leaves Doing (B182)", async () => {
  const ways: [string, (d: Awaited<ReturnType<typeof desk>>) => unknown][] = [
    ["claimed", (d) => d.call("Nav/n", "claim", { id: d.id })],
    ["finished", (d) => d.write(d.p, moved(d, "Done"))],
    ["back to To do", (d) => d.write(d.p, moved(d, "To do"))],
  ];
  for (const [how, run] of ways) {
    const d = await desk();
    d.letGo();
    run(d);
    expect(d.item(d.id), how).not.toHaveProperty("wait");
    expect(d.queue("Lead/l"), how).toEqual([]);
    d.store.close();
  }
  // A comment, someone new it is given to or a hold changes nothing about it.
  const d = await desk();
  d.letGo();
  d.write(d.p, { type: "comment", id: d.id, note: "Good luck" });
  d.write(d.p, moved(d, "Doing", { assignee: { kind: "Agent", name: "Nav" } }));
  d.write(d.p, { type: "hold", id: d.id, reason: "The bench is needed" });
  expect(d.item(d.id)?.wait).toMatchObject({ kind: "wake", for: runs });
  d.store.close();
});
function moved(
  d: { item: (id: string) => object | undefined; id: string },
  stage: string,
  more = {},
) {
  const { kind, title, description, parent, dependencies } = d.item(d.id) as Reply;
  return {
    ...{ type: "edit", id: d.id },
    fields: { kind, title, description, stage, parent, dependencies, ...more },
  };
}

test("a release without a wait is what it was, and no other tool ends or starts one (B182)", async () => {
  const d = await desk();
  d.held();
  const reply = d.call("Builder/b", "release", { id: d.id, note: "Halfway" });
  expect(reply).toMatchObject({ ok: true });
  expect(reply).not.toHaveProperty("says");
  expect(d.inspect()).not.toHaveProperty("wait");
  expect(d.call("Nav/n", "endWait", { id: d.id, note: "x" })).toMatchObject({
    ...{ ok: false, reason: "invalid" },
    why: "This isn't waiting for a wake-up, so there's nothing to end.",
  });
  d.store.close();
});

test("only work in Doing waits for a wake-up, and only a claim lets go of it (B182)", async () => {
  const d = await desk();
  const wait = { for: runs };
  expect(d.call("Nav/n", "release", { id: d.id, wait }).ok).toBe(false);
  d.held();
  const review = { note: "x", evidence: "x", verification: "x", remaining: "x" };
  d.call("Builder/b", "review", { id: d.id, ...review });
  expect(d.call("Builder/b", "release", { id: d.id, wait })).toMatchObject({
    ...{ ok: false, reason: "invalid" },
    why: "Only work in Doing waits for a wake-up. Release this without wait, and whoever has it next goes on.",
  });
  expect(d.call("Builder/b", "release", { id: d.id }).ok).toBe(true);
  d.store.close();
});

test("a step of an agent's work waits with the issue above it (B182)", async () => {
  const d = await desk();
  d.held();
  const step = (d.call("Builder/b", "task", { parent: d.id, title: "Seal it" }) as Reply).item;
  const id = step?.id ?? workspace(d.get(d.p)).items.size;
  const steps = [...workspace(d.get(d.p)).items.values()].filter((i) => i.parent === d.id);
  expect(steps).toHaveLength(1);
  expect(id).toBeDefined();
  const [{ id: under } = { id: "" }] = steps;
  d.call("Builder/b", "claim", { id: under });
  const why = "This is a step of an agent's work. Say what you wait for on the issue above it";
  const wait = { for: runs, minutes: 60 };
  for (const [operation, more] of [
    ["progress", { note: "x" }],
    ["release", {}],
  ] as const)
    expect(d.call("Builder/b", operation, { id: under, wait, ...more })).toMatchObject({
      ...{ ok: false, why: expect.stringContaining(why) },
    });
  // Whoever has the issue keeps its steps, and nobody else takes one.
  d.call("Builder/b", "progress", { id: d.id, note: "Waiting", wait: { for: runs, minutes: 240 } });
  at(100);
  expect(d.call("Nav/n", "claim", { id: under }).ok).toBe(false);
  expect(d.call("Builder/b", "claim", { id: under }).ok).toBe(true);
  d.store.close();
});

test("an agent keeps its work while it waits, without a word in between (B182)", async () => {
  const d = await desk();
  d.held();
  at(10);
  expect(
    d.call("Builder/b", "progress", {
      ...{ id: d.id, note: "The run is going" },
      wait: { for: runs, minutes: 180 },
    }),
  ).toMatchObject({ ok: true, claimedUntil: iso(190), wait: { for: runs, until: iso(190) } });
  at(180);
  const wait = { for: runs, since: iso(10), until: iso(190) };
  expect(d.inspect()).toMatchObject({ wait, claimedUntil: iso(190) });
  expect(d.call("Nav/n", "claim", { id: d.id })).toMatchObject({ ok: false, reason: "claimed" });
  // Nobody ends it for the one that has it.
  expect(d.call("Nav/n", "endWait", { id: d.id, note: "x" })).toMatchObject({
    ...{ ok: false, reason: "invalid" },
    why: "Builder still has this and will continue once the wait is over. Only whoever has it can end the wait sooner, with progress.",
  });
  // Without a sign of life it is free again once that time is over.
  at(191);
  expect(d.inspect()).not.toHaveProperty("wait");
  expect(d.call("Nav/n", "claim", { id: d.id }).ok).toBe(true);
  d.store.close();
});

test("it goes on earlier with a word, and waits again if it says so (B182)", async () => {
  const d = await desk();
  d.held();
  const wait = { for: runs, minutes: 240 };
  d.call("Builder/b", "progress", { id: d.id, note: "Started", wait });
  at(20);
  expect(d.call("Builder/b", "progress", { id: d.id, note: "It's over" })).toMatchObject({
    claimedUntil: iso(50),
  });
  expect(d.item(d.id)).not.toHaveProperty("wait");
  at(40);
  d.call("Builder/b", "progress", { id: d.id, note: "Again", wait: { ...wait, minutes: 5 } });
  // A short wait takes nothing from the 30 minutes that any word gives.
  expect(d.item(d.id)).toMatchObject({ wait: { until: iso(45) }, lease: { until: iso(70) } });
  d.store.close();
});

test("four hours are the most, each time (B182)", async () => {
  const d = await desk();
  d.held();
  const tries = (minutes: number) =>
    d.call("Builder/b", "progress", { id: d.id, note: "x", wait: { for: runs, minutes } });
  expect(tries(241)).toMatchObject({
    ...{ ok: false, reason: "invalid" },
    why: "wait.minutes can be 240 at most.",
  });
  expect(tries(240).claimedUntil).toBe(iso(240));
  d.store.close();
});

test("a hold counts at once, also while it waits (B182)", async () => {
  const d = await desk();
  d.held();
  const wait = { for: runs, minutes: 240 };
  d.call("Builder/b", "progress", { id: d.id, note: "x", wait });
  at(10);
  const event = d.write(d.p, { type: "hold", id: d.id, reason: "Not now" });
  expect(event).toBeDefined();
  expect(d.item(d.id)).not.toHaveProperty("wait");
  expect(d.item(d.id)?.lease?.until).toBe(iso(30));
  expect(d.call("Builder/b", "progress", { id: d.id, note: "x", wait })).toMatchObject({
    ...{ ok: false, reason: "held" },
  });
  // The owner takes the hold back within the time, and the agent has its wait again.
  d.write(d.p, { type: "undo", event: d.get(d.p).revision });
  expect(d.item(d.id)?.lease?.until).toBe(iso(240));
  d.store.close();
});

test("a hold that comes after 30 minutes leaves the agent nothing (B182)", async () => {
  const d = await desk();
  d.held();
  d.call("Builder/b", "progress", { id: d.id, note: "x", wait: { for: runs, minutes: 240 } });
  at(90);
  d.write(d.p, { type: "hold", id: d.id, reason: "Not now" });
  expect(d.item(d.id)?.lease?.until).toBe(iso(90));
  d.store.close();
});

test("timed work never waits for longer than its time, and its pause and end count at once (B182)", async () => {
  const start = async (minutes: number) => {
    const d = await desk();
    const session = d.start(minutes);
    d.assign(d.id, session, { minutes }, { who: "" });
    expect(d.held()).toMatchObject({ ok: true });
    d.call("Builder/b", "progress", { id: d.id, note: "x", wait: { for: runs, minutes: 240 } });
    return { ...d, session };
  };
  const short = await start(120);
  const until = short.item(short.id)?.wait as Reply;
  expect(Date.parse(until.until)).toBeLessThanOrEqual(Date.parse(iso(120)));
  short.store.close();
  for (const act of ["pause", "finish"]) {
    const d = await start(600);
    expect(d.item(d.id)?.lease?.until).toBe(iso(240));
    at(100);
    const revision = d.get(d.p).revision;
    d.write(d.p, { type: "session", action: { type: act, id: d.session } });
    expect(d.item(d.id), act).not.toHaveProperty("wait");
    expect(d.item(d.id)?.lease?.until, act).toBe(iso(100));
    // One entry for the end of the wait, and the session's as the last.
    expect(
      d
        .get(d.p)
        .history.slice(revision)
        .map(({ work }) => work?.type),
    ).toEqual(["endWait", "session"]);
    d.store.close();
    at(0);
  }
});

test("agents that are paused or lose their access keep nothing longer than others (B182)", async () => {
  const d = await desk();
  d.held();
  d.call("Builder/b", "progress", { id: d.id, note: "x", wait: { for: runs, minutes: 240 } });
  const { revision } = d.get(d.p);
  d.store.endWaits((client) => client.startsWith("g-Nav"));
  expect(d.get(d.p).revision).toBe(revision);
  at(10);
  d.store.endWaits(() => true);
  expect(d.item(d.id)).not.toHaveProperty("wait");
  expect(d.item(d.id)?.lease?.until).toBe(iso(30));
  const last = d.get(d.p).history.at(-1);
  expect(last).toMatchObject({ actor: "Migration", work: { type: "endWait" } });
  // Once is enough.
  d.store.endWaits(() => true);
  expect(d.get(d.p).revision).toBe(revision + 1);
  // It has its work for the rest of the 30 minutes, and goes on as after any other claim.
  expect(d.call("Builder/b", "progress", { id: d.id, note: "Back" }).ok).toBe(true);
  // What waits for a wake-up isn't held by anybody, so there is nothing to end.
  d.letGo();
  const waits = d.get(d.p).revision;
  d.store.endWaits(() => true);
  expect(d.get(d.p).revision).toBe(waits);
  d.store.close();
});

test("it's in the feed when it is time to look, for whoever has to and until it is over (B182)", async () => {
  const d = await desk();
  d.letGo({ minutes: 60 });
  const alerts = (who = "Lead/l") => d.call(who, "feed").alerts as Reply[];
  expect(alerts()).toEqual([]);
  at(61);
  const [look] = alerts();
  expect(look).toMatchObject({ kind: "look", key: "DE-1", event: `look@${iso(60)}` });
  expect(alerts("Nav/n")).toEqual([]);
  expect(d.queue("Lead/l")[0]?.wait.says).toContain("Look now whether that is over.");
  expect(d.call("Lead/l", "acknowledge", { id: d.id, event: look?.event }).ok).toBe(true);
  expect(alerts()).toEqual([]);
  d.store.close();
  const over = await desk();
  at(0);
  over.letGo({ minutes: 60 });
  at(61);
  over.call("Nav/n", "endWait", { id: over.id, note: "Passed" });
  expect(over.call("Lead/l", "feed").alerts).not.toContainEqual(
    expect.objectContaining({ kind: "look" }),
  );
  over.store.close();
});

test("the owner says that it's over, and takes that back until an agent goes on (B182)", async () => {
  const d = await desk();
  d.letGo({ wake: "owner" });
  d.write(d.p, { type: "endWait", id: d.id });
  expect(d.item(d.id)?.wait).toMatchObject({ over: { by: { kind: "Owner" } } });
  const event = d.get(d.p).revision;
  d.write(d.p, { type: "undo", event });
  expect(d.item(d.id)?.wait).not.toHaveProperty("over");
  d.write(d.p, { type: "endWait", id: d.id, note: "The log looks fine" });
  const again = d.get(d.p).revision;
  d.call("Builder/b", "claim", { id: d.id });
  expect(refusal(() => d.write(d.p, { type: "undo", event: again }))).toMatchObject({
    why: "Builder has already started on DE-1.",
  });
  d.store.close();
});

test("text that hides something is refused, as everywhere else (B182)", async () => {
  const d = await desk();
  d.held();
  const hidden = "Run\u202e over";
  for (const [operation, payload] of [
    ["progress", { note: "x", wait: { for: hidden, minutes: 5 } }],
    ["release", { wait: { for: hidden } }],
    ["release", { wait: { for: runs, wake: "Na\u200bv" } }],
  ] as const)
    expect(d.call("Builder/b", operation, { id: d.id, ...payload }).ok).toBe(false);
  expect(d.item(d.id)?.lease).toBeTruthy();
  d.store.close();
});
