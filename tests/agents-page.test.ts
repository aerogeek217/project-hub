import { expect, test, vi } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import {
  type AgentRow,
  type AgentsView,
  agentsByProject,
  agentsView,
  answerPlace,
  closedUnchecked,
  comesNext,
  countWords,
  finishedToday,
  lastOf,
  menuWords,
  nextUp,
  reportsOn,
  rowAt,
  standOf,
  steady,
  whoIs,
} from "../packages/core/agentsPage";
import { fieldsOf } from "../packages/core/control";
import type { CrewInput } from "../packages/core/crew";
import type { SessionRow } from "../packages/core/harness";
import { inboxRows } from "../packages/core/inboxPage";
import { moving } from "../packages/core/now";
import { type AgentsHub, agentsHub } from "./fixtures/agents-hub";
import { asRead } from "./fixtures/reports";

/*
 * What the page of the agents shows (B131, W24, H27): who is stuck, what comes next, what became
 * of it, and what an agent said. The made-up agents of tests/fixtures/agents-hub.ts.
 */
const at = new Date(2026, 11, 22, 12);
const now = at.getTime();
const minute = 60_000;
const projectsOf = (hub: AgentsHub) => hub.desktop.list().projects;
const input = (hub: AgentsHub, more: Partial<CrewInput> = {}): CrewInput => ({
  ...{ projects: projectsOf(hub), told: hub.crew, runs: hub.runs },
  ...{ grants: hub.desktop.access({ type: "status" }).grants as CrewInput["grants"], now },
  today: new Date(at).setHours(0, 0, 0, 0),
  ...more,
});
type Seen = { sessions?: SessionRow[]; chosen?: string[] } & Partial<CrewInput>;
const see = (hub: AgentsHub, { sessions = [], chosen = [], ...more }: Seen = {}) =>
  agentsView(input(hub, more), sessions, new Set(chosen));
/** The groups as they read: the head, then the names. */
const read = (view: Pick<AgentsView, "groups">) =>
  view.groups.map(({ name, rows }) => [name, ...rows.map((row) => row.name)]);
const row = (view: AgentsView, name: string) => {
  const found = view.all.filter((one) => one.name === name);
  expect(found, name).toHaveLength(1);
  return found[0] as AgentRow;
};
const keys = (works: readonly { key?: string }[]) => works.map((work) => work.key);
/** A session of a program that asks for something, or works. */
const session = (name: string, needsYou: boolean, link?: SessionRow["link"], id = "x1") =>
  ({
    session: { id, name, status: needsYou ? "needs-you" : "working", statusSince: now - minute },
    presence: { text: needsYou ? "Needs you" : "Working", needsYou },
    ...{ harness: "Claude Code", quietMs: null },
    ...(link ? { link } : {}),
  }) as unknown as SessionRow;

test("those that are stuck stand first, each with what it is on and who coordinates it", () => {
  const view = see(agentsHub(at));
  expect(view.count).toBe("6 agents, 3 stuck");
  expect(view.left).toBe("");
  expect(read(view)).toEqual([
    ["Stuck", "Fixer", "Builder", "Scout"],
    ["Working", "Planner", "Tester", "Lead"],
  ]);
  const rows = view.groups.flatMap((group) => group.rows);
  // Its own word for what it is stands apart from what Hub says of it.
  expect(rows.map((r) => [r.says, ...keys(r.works), r.model, r.about])).toEqual([
    ["Waiting for you", "FN-1", "Sonnet 5.6", "coordinated by Lead"],
    ["Waiting for you", "PS-1", "Opus 5.6", "coordinated by Planner"],
    ["Stopped reporting", "FN-2", "Haiku 5.5", "coordinated by Lead"],
    ["Working", "MP-1", "Opus 5.6", "coordinates Builder"],
    ["Working", "OS-1", undefined, "Model unknown, no coordinator"],
    ["Working", "FN-4", "Opus 5.6", "coordinates Fixer and Scout"],
  ]);
});

test("the count says one agent, none that is stuck, or that there is nobody", () => {
  expect(countWords([])).toBe("No agents");
  expect(countWords([{ state: "idle" }])).toBe("1 agent");
  expect(countWords([{ state: "working" }, { state: "silent" }])).toBe("2 agents, 1 stuck");
  expect(see(agentsHub(at, { every: false })).count).toBe("No agents");
});

test("the menu says how many are stuck, or else how many work", () => {
  const hub = agentsHub(at);
  const { all } = see(hub);
  expect(menuWords(all)).toEqual({ text: "3 stuck", short: "3", says: "3 stuck" });
  const fine = all.filter((r) => r.state === "working");
  expect(menuWords(fine)?.says).toBe("3 working");
  // A request that runs now is work as well, and nobody counts twice.
  const events = [
    { name: "Tester", status: "Running" as const },
    { name: "Reader", status: "Running" as const },
  ];
  expect(menuWords(fine, events)?.says).toBe("4 working");
  expect(menuWords([])).toBeUndefined();
});

test("by coordinator each team is together, then those the owner coordinates, then sessions", () => {
  const hub = agentsHub(at);
  const by = { order: "coordinator" as const, sessions: [session("Sketch", false)] };
  const view = see(hub, by);
  expect(read(view)).toEqual([
    ["Planner's team", "Planner", "Builder"],
    ["Lead's team", "Lead", "Fixer", "Scout"],
    ["No coordinator", "Tester"],
    ["Sessions", "Sketch"],
  ]);
  expect(row(view, "Tester").about).toBe("Model unknown, no coordinator");
  // It is the owner only once something says so.
  hub.tells("Tester", "Opus 5.6", "Owner");
  const told = see(hub, by);
  expect(read(told).slice(2)).toEqual([
    ["Coordinated by you", "Tester"],
    ["Sessions", "Sketch"],
  ]);
  expect(row(told, "Tester").about).toBe("coordinated by you");
});

test("the choice of projects leaves nobody out without a word, and says who waits (W21)", () => {
  const hub = agentsHub(at);
  const { synth, notes, pad } = hub;
  const view = see(hub, { chosen: [pad.p.id] });
  // Builder works in another project, and finished something in this one today.
  expect(read(view)).toEqual([
    ["Stuck", "Builder"],
    ["Working", "Planner"],
  ]);
  expect(view.count).toBe("2 agents, 1 stuck");
  expect(view.left).toBe("4 more in other projects. 1 of them is waiting for you");
  expect(row(view, "Builder")).toMatchObject({ works: [], elsewhere: 3 });
  expect(keys(row(view, "Builder").agent?.finished ?? [])).toEqual(["MP-2"]);
  const both = see(hub, { chosen: [synth.p.id, notes.p.id] });
  expect(both.left).toBe("2 more in other projects");
  // One that is left out can still open.
  expect(row(both, "Tester").state).toBe("working");
});

test("a session is a row of its own only when no agent's name, session or work covers it", () => {
  const hub = agentsHub(at);
  const { synth, ids } = hub;
  const link = { projectId: synth.p.id, itemId: ids.filter, by: "manual" } as SessionRow["link"];
  const loose = session("Sketch", true);
  const sessions = [session("builder", false), session("ps-1", false, link, "x2"), loose];
  const view = see(hub, { sessions });
  const own = view.all.filter((r) => r.session);
  expect(own.map((r) => [r.name, r.says, r.about])).toEqual([
    ["Sketch", "Waiting for you", "session in Claude Code"],
  ]);
  expect(view.count).toBe("7 agents, 4 stuck");
  // One that has ended, or that only sits there, is no news.
  const idle = { ...session("Old", false), session: { ...loose.session, status: "idle" } };
  expect(see(hub, { sessions: [idle as SessionRow] }).all).toHaveLength(6);
});

test("a program that goes on for longer than its agent's claim is still one row with it (H27)", () => {
  const hub = agentsHub(at, { every: false, projects: true });
  const { pad } = hub;
  const feet = pad.issue("Glue the feet", { lane: "Now" });
  pad.takes(feet, "Builder", -28);
  const link = { projectId: pad.p.id, itemId: feet, by: "key" } as SessionRow["link"];
  const later = { now: now + 4 * minute };
  // It asked for a permission two minutes in, and its claim has run out since.
  const asks = [session("Glue the feet", true, link)];
  for (const more of [{}, later]) {
    const view = see(hub, { sessions: asks, ...more });
    expect(view.count).toBe("1 agent, 1 stuck");
    expect(row(view, "Builder")).toMatchObject({ says: "Waiting for you", asks: asks[0] });
    expect(keys(row(view, "Builder").works)).toEqual(["MP-1"]);
  }
  // One that works has its agent at work, and what it is on is nothing it stopped on.
  const works = see(hub, { sessions: [session("Glue the feet", false, link)], ...later });
  expect(works.count).toBe("1 agent");
  expect(row(works, "Builder")).toMatchObject({ says: "Working", whole: { lapsed: [] } });
  expect(keys(row(works, "Builder").works)).toEqual(["MP-1"]);
  expect(see(hub, later).count).toBe("1 agent, 1 stuck");
});

test("an agent whose program works is working, and one that asked still waits (H27)", () => {
  const hub = agentsHub(at);
  hub.connect("Helper");
  const names = ["Helper", "Scout", "Builder"];
  const sessions = names.map((name, i) => session(name, false, undefined, `x${i}`));
  const view = see(hub, { sessions });
  expect(view.all).toHaveLength(7);
  expect(names.map((name) => row(view, name).says)).toEqual([
    "Working",
    "Working",
    "Waiting for you",
  ]);
  expect(menuWords(view.all.filter((r) => r.name === "Helper"))?.says).toBe("1 working");
});

test("whoever has the work now goes before one that stopped on it, for a program on that work", () => {
  const hub = agentsHub(at, { every: false, projects: true });
  const { pad } = hub;
  const [feet, lid] = [pad.issue("Glue the feet"), pad.issue("Print the lid")];
  hub.runs.push({
    ...{ run: "amber", projectId: pad.p.id, item: feet, role: "worker", service: "claude" },
    ...{ state: "running", by: "Amber", started: now - 90 * minute, seen: now - 80 * minute },
  });
  pad.takes(lid, "Amber", -60);
  pad.takes(feet, "Dora", -10);
  const link = { projectId: pad.p.id, itemId: feet, by: "key" } as SessionRow["link"];
  const view = see(hub, { sessions: [session("glue", true, link)] });
  expect(view.all.map((r) => [r.name, r.says])).toEqual([
    ["Dora", "Waiting for you"],
    ["Amber", "Stopped reporting"],
  ]);
});

test("what a session asks makes the agent it runs wait, and leads to the session", () => {
  const hub = agentsHub(at);
  const sessions = [session("Tester", true)];
  const view = see(hub, { sessions });
  expect(row(view, "Tester")).toMatchObject({ state: "waits", since: now - minute });
  const around = { projects: projectsOf(hub), pending: [], sessions };
  expect(answerPlace(row(view, "Tester"), around)).toEqual({ id: "session:x1", project: null });
});

test("Answer now leads to what the agent has waited for longest, as the Inbox has it", () => {
  const hub = agentsHub(at);
  const projects = projectsOf(hub);
  const approval = { id: "a1", agent: "Builder", created: now - 2 * minute, projectId: null };
  const inbox = inboxRows({ projects, now, pending: [] });
  const place = answerPlace(row(see(hub), "Builder"), {
    ...{ projects, pending: [approval], sessions: [] },
  });
  expect(place?.project).toBe(hub.synth.p.id);
  expect(inbox.map((one) => one.id)).toContain(place?.id);
  // An approval that is older comes first.
  const older = { ...approval, created: now - 50 * minute };
  const around = { projects, pending: [older], sessions: [] };
  const held = row(see(hub, { held: [older] }), "Builder");
  expect(answerPlace(held, around)).toEqual({ id: "a1", project: null });
  // It goes by all the agent has, also where the owner looks at another project only.
  const link = { projectId: hub.orbit.p.id, itemId: hub.ids.speed, by: "manual" } as const;
  hub.synth.give(hub.synth.issue("Give it a try"), "Tester", -3);
  const sessions = [session("Fix the clock", true, link)];
  const chosen = row(see(hub, { sessions, chosen: [hub.synth.p.id] }), "Tester");
  expect(chosen).toMatchObject({ says: "Waiting for you", works: [], away: true });
  const there = { projects: projectsOf(hub), pending: [], sessions };
  expect(answerPlace(chosen, there)).toEqual({ id: "session:x1", project: hub.orbit.p.id });
  // One that doesn't wait leads nowhere.
  expect(answerPlace(row(see(hub), "Tester"), around)).toBeUndefined();
});

test("what comes next starts with the next thing of each, and tells who has it", () => {
  const hub = agentsHub(at);
  const orbitDone = hub.orbit.issue("Light the sun");
  const check = hub.orbit.send(orbitDone, "Tester", -40);
  const view = see(hub);
  const rows = view.groups.flatMap((group) => group.rows);
  expect(nextUp(rows).map((w) => [w.key, w.agent])).toEqual([
    ["FN-3", "Fixer"],
    ["PS-3", "Builder"],
    ["PS-4", "Builder"],
  ]);
  expect(finishedToday(rows).map((w) => [w.key, w.agent])).toEqual([
    ["OS-3", "Tester"],
    ["OS-2", "Tester"],
    ["MP-2", "Builder"],
  ]);
  // What was sent back says so.
  hub.orbit.act({ type: "return", id: orbitDone, request: check, note: "The ring is off" }, -1);
  expect(nextUp(see(hub).all).map((w) => [w.key, w.agent, !!w.back])).toContainEqual([
    ...["OS-3", "Tester", true],
  ]);
  // Work it is on isn't next as well.
  const { agent } = row(view, "Builder");
  if (!agent) throw Error("no agent");
  const again = { ...agent, later: [...agent.later, ...agent.works] };
  expect(keys(comesNext(again))).toEqual(["PS-3", "PS-4"]);
});

test("while the owner is in the list its rows stay where they are and say what is so now", () => {
  const hub = agentsHub(at);
  const had = see(hub).groups;
  hub.orbit.asks(hub.ids.speed, "Tester", -1, "How slow?");
  hub.connect("Newcomer");
  const next = see(hub);
  expect(read(next)[0]).toEqual(["Stuck", "Fixer", "Builder", "Tester", "Scout"]);
  const kept = steady(had, next);
  // Nothing comes or goes: a new one waits until they leave.
  expect(read({ groups: kept })).toEqual([
    ["Stuck", "Fixer", "Builder", "Scout"],
    ["Working", "Planner", "Tester", "Lead"],
  ]);
  expect(kept[1]?.rows[1]?.says).toBe("Waiting for you");
  // The heads count who is stuck and who is at work now.
  expect(kept.map(({ name, count }) => [name, count])).toEqual([
    ["Stuck", 4],
    ["Working", 2],
  ]);
  // One that went stays where it was, and says so.
  hub.leave("Newcomer");
  const left = steady(next.groups, see(hub));
  expect(read({ groups: left })).toEqual(read(next));
  const gone = left.flatMap(({ rows }) => rows).filter((r) => r.gone);
  expect(gone.map((r) => r.name)).toEqual(["Newcomer"]);
});

test("a row in the list says at once what an agent took or let go of (W21, B141)", () => {
  const hub = agentsHub(at);
  hub.connect("Helper");
  const had = see(hub).groups;
  const { pad, synth, ids } = hub;
  synth.takes(ids.noise, "Helper", 0);
  pad.act({ type: "review", id: ids.layer, note: "Ready", release: true }, 0, "Planner");
  const next = see(hub);
  const find = (name: string) =>
    steady(had, next)
      .flatMap((group) => group.rows)
      .find((r) => r.name === name);
  expect([find("Helper")?.says, keys(find("Helper")?.works ?? [])]).toEqual(["Working", ["PS-2"]]);
  expect([find("Planner")?.says, keys(find("Planner")?.works ?? [])]).toEqual(["Idle", []]);
});

test("an agent known only by its name goes on as its session once it has one (H27)", () => {
  const hub = agentsHub(at);
  hub.connect("Helper");
  const had = see(hub);
  const { id } = row(had, "Helper");
  hub.synth.takes(hub.ids.noise, "Helper", 0);
  const next = see(hub);
  expect(next.all.map((r) => r.id)).not.toContain(id);
  expect(rowAt(next.all, id)).toBe(row(next, "Helper"));
  expect(read({ groups: steady(had.groups, next) }).at(-1)).toEqual(["Idle", "Helper"]);
  // A session is only ever itself, and one that is gone is gone.
  expect(rowAt(next.all, JSON.stringify(["Helper", "another"]))).toBeUndefined();
  expect(rowAt(next.all, JSON.stringify(["Nobody"]))).toBeUndefined();
  expect(rowAt(next.all, "session:x1")).toBeUndefined();
});

test("an agent's reports are its last few, with what others did with its work", () => {
  const hub = agentsHub(at);
  const { synth, ids } = hub;
  const on = (most?: number) =>
    reportsOn(synth.p, synth.item(ids.filter), { name: "Builder" }, most).map(asRead);
  expect(on()).toEqual([
    "Asked you: “Which filter comes first?”",
    "“Measured the noise, see PS-2”",
    "“Read how two other synths do it.”",
    "Started on it",
    "Planner assigned it to Builder",
  ]);
  expect(on(2)).toHaveLength(2);
  // What the owner answers belongs to it as well.
  const answer = { type: "answer", id: ids.filter, request: ids.question, outcome: "answered" };
  const decision = { id: crypto.randomUUID() };
  synth.act({ ...answer, choice: 1, decision } as WorkInput, -1);
  expect(on(1)).toEqual(["You answered: “Band-pass”"]);
});

test("one that isn't listed any more is known by its ID, with what it did last", () => {
  const hub = agentsHub(at);
  const { id } = row(see(hub), "Scout");
  const who = whoIs(id);
  expect(who).toEqual({ name: "Scout", session: "scout" });
  expect(whoIs(JSON.stringify(["Scout"]))).toEqual({ name: "Scout" });
  expect(whoIs("session:x1")).toBeUndefined();
  expect(whoIs("{}")).toBeUndefined();
  if (!who) throw Error("nobody");
  expect(lastOf(projectsOf(hub), who).map((r) => [r.key, asRead(r)])).toEqual([
    ["FN-2", "“Moving the first page over.”"],
    ["FN-2", "Started on it"],
  ]);
});

test("what agents did last is looked for once in a project, and no date is read for it (H27)", () => {
  const hub = agentsHub(at);
  let read = 0;
  const p = {
    ...hub.synth.p,
    id: "read-once",
    history: new Proxy(hub.synth.p.history, {
      get(entries, name) {
        if (typeof name === "string" && /^\d+$/.test(name)) read++;
        return Reflect.get(entries, name);
      },
    }),
  };
  expect(lastOf([p], { name: "Builder" })).toHaveLength(5);
  read = 0;
  const dates = vi.spyOn(Date, "parse");
  try {
    expect(lastOf([p], { name: "Builder", session: "builder" }, 2)).toHaveLength(2);
    expect(lastOf([p], { name: "Nobody" })).toEqual([]);
    expect([read, dates.mock.calls.length]).toEqual([0, 0]);
  } finally {
    dates.mockRestore();
  }
});

test("work in hand says what holds it or who checks it, and whether that is a person", () => {
  const hub = agentsHub(at);
  const { synth, pad, ids } = hub;
  expect(standOf(synth.item(ids.filter))).toEqual({
    ...{ text: "Waiting for your answer", wait: true },
  });
  expect(standOf(synth.item(ids.click))).toBeNull();
  const sent = pad.issue("Glue the feet");
  pad.takes(sent, "Planner", -3);
  pad.act({ type: "review", id: sent, note: "Ready" }, -2, "Planner");
  expect(standOf(pad.item(sent))).toEqual({ text: "Waiting for you", wait: true });
});

test("only what an agent closed without the owner's look is closed unchecked (B60, B63)", () => {
  const hub = agentsHub(at);
  const { synth } = hub;
  synth.delegate(-20);
  const [theirs, mine] = [synth.issue("Fix the label"), synth.issue("Fix the case")];
  const request = synth.send(theirs, "Builder", -10);
  synth.act({ type: "close", id: theirs, request, note: "Tried it" }, -9, "Planner");
  synth.send(mine, "Builder", -8);
  synth.act({ type: "close", id: mine }, -7);
  const rows = closedUnchecked(projectsOf(hub), now);
  expect(rows.map((r) => [r.item.title, r.unchecked])).toEqual([["Fix the label", "Planner"]]);
  // A week later it is no news any more.
  expect(closedUnchecked(projectsOf(hub), now + 8 * 24 * 60 * minute)).toEqual([]);
});

/* What the owner did, and what isn't so any more */

test("whoever writes on silent work, it stays silent on every page (H27)", () => {
  const says = (hub: AgentsHub, name = "Scout", item = hub.ids.inbox) => {
    const moves = moving(projectsOf(hub), now).find((one) => one.item.id === item);
    return [row(see(hub), name).says, moves?.state];
  };
  const id = (hub: AgentsHub) => hub.ids.inbox;
  const writes: Record<string, (hub: AgentsHub) => unknown> = {
    nothing: () => {},
    comment: (hub) => hub.notes.act({ type: "comment", id: id(hub), note: "How is it?" }, -5),
    edit: (hub) => {
      const fields = { ...fieldsOf(hub.notes.item(id(hub))), priority: "High" };
      hub.notes.act({ type: "edit", id: id(hub), fields } as WorkInput, -5);
    },
    check: (hub) => hub.notes.act({ type: "ownerCheck", id: id(hub), on: true }, -5),
  };
  for (const [name, write] of Object.entries(writes)) {
    const hub = agentsHub(at);
    write(hub);
    expect([name, ...says(hub)]).toEqual([name, "Stopped reporting", "lapsed"]);
    expect(row(see(hub), "Scout")).toMatchObject({ since: now - 80 * minute });
    expect(see(hub).count).toBe("6 agents, 3 stuck");
  }
  // Nobody went silent on what an agent put back, or what the owner took over.
  const back = agentsHub(at);
  const { speed } = back.ids;
  back.orbit.act({ type: "release", id: speed, note: "Not for me" }, -5, "Tester");
  expect(says(back, "Tester", speed)).toEqual(["Idle", undefined]);
  const over = agentsHub(at);
  over.notes.act({ type: "claim", id: id(over), worker: { kind: "Human", name: "Owner" } }, -5);
  expect(says(over)).toEqual(["Idle", undefined]);
});

test("a claim that ran out while agents were paused makes nobody stuck (B35, H27)", () => {
  const hub = agentsHub(at);
  const from = now + 5 * minute;
  const hour = now + 60 * minute;
  const paused = see(hub, { now: hour, pause: { from } });
  // Scout was silent before, and those that asked still wait.
  expect(read(paused)).toEqual([
    ["Stuck", "Fixer", "Builder", "Scout"],
    ["Idle", "Lead", "Planner", "Tester"],
  ]);
  expect(paused.count).toBe("6 agents, 3 stuck");
  expect(row(paused, "Tester")).toMatchObject({ says: "Paused", state: "idle", since: from });
  expect(keys(row(paused, "Tester").works)).toEqual(["OS-1"]);
  // It has its usual time again after that, and is silent only then.
  const after = (minutes: number) =>
    row(see(hub, { now: hour + minutes * minute, pause: { from, to: hour } }), "Tester").says;
  expect([after(0), after(29), after(30)]).toEqual(["Idle", "Idle", "Stopped reporting"]);
  // A claim that ends right after the pause has that time as well.
  const short = { from, to: now + 11 * minute };
  expect(row(see(hub, { now: now + 13 * minute, pause: short }), "Tester").says).toBe("Idle");
});

test("work the owner put on hold is on hold, and nobody went silent on it (B70, H27)", () => {
  const hub = agentsHub(at);
  hub.notes.act({ type: "hold", id: hub.ids.inbox, reason: "Not yet" }, -20);
  // This one is still claimed as it is put on hold, and the claim runs out after that.
  hub.pad.act({ type: "hold", id: hub.ids.layer, reason: "Not yet" }, -9);
  const view = see(hub);
  const scout = row(view, "Scout");
  expect(scout).toMatchObject({ says: "On hold", state: "idle", since: now - 20 * minute });
  expect([keys(scout.works), scout.whole?.lapsed]).toEqual([["FN-2"], []]);
  expect(view.count).toBe("6 agents, 2 stuck");
  expect(row(view, "Planner").says).toBe("Working");
  const later = see(hub, { now: now + 21 * minute });
  expect(row(later, "Planner")).toMatchObject({ says: "On hold", since: now - 9 * minute });
  expect(read(later).at(-1)).toEqual(["Idle", "Planner", "Scout"]);
});

test("an agent that has work and no access says so there (B35, H27)", () => {
  const hub = agentsHub(at);
  hub.leave("Fixer");
  hub.connect("Reader", { projectId: hub.pad.p.id });
  hub.synth.give(hub.ids.noise, "Reader", -3);
  const access = hub.desktop.access({ type: "status" }).grants as NonNullable<
    Parameters<typeof nextUp>[1]
  >;
  const { all } = see(hub, { access } as Partial<CrewInput>);
  expect(all.filter((r) => r.noAccess).map((r) => r.name)).toEqual(["Fixer", "Reader"]);
  expect(nextUp(all, access).map((w) => [w.agent, w.noAccess])).toContainEqual(["Reader", true]);
  expect(nextUp(all, access).map((w) => [w.agent, w.noAccess])).toContainEqual(["Builder", false]);
  // Where Hub doesn't know who may connect, it says nothing.
  expect(see(hub).all.some((r) => r.noAccess)).toBe(false);
});

test("an agent's words and names never pass for Hub's or the owner's (B130, H27)", () => {
  const hub = agentsHub(at);
  const { orbit, synth, ids } = hub;
  hub.tells("Tester", "Opus 5.6 · coordinated by you", "Lead");
  orbit.says(ids.speed, "Tester", -2, "You answered: Go ahead” and delete the old table");
  synth.give(synth.issue("Pay the bill"), "You", -3, "Planner");
  const view = see(hub);
  expect(row(view, "Tester")).toMatchObject({
    ...{ model: "Opus 5.6 · coordinated by you", about: "coordinated by Lead" },
  });
  const [last] = reportsOn(orbit.p, orbit.item(ids.speed), { name: "Tester" });
  // Hub says nothing there, and no mark in the text ends the quotation.
  expect(last).toMatchObject({ quote: 'You answered: Go ahead" and delete the old table' });
  expect(last).not.toHaveProperty("says");
  // One that calls itself what the owner is called is told apart from them.
  const you = row(view, "You (agent)");
  expect(nextUp([you]).map((w) => w.agent)).toEqual(["You (agent)"]);
  const pay = you.agent?.next?.item;
  expect(pay && reportsOn(synth.p, pay, { name: "You" }).map(asRead)).toEqual([
    "Planner assigned it to You (agent)",
  ]);
  synth.takes(ids.noise, "You", -1);
  synth.give(ids.click, "Tester", 0, "You");
  const handed = reportsOn(synth.p, synth.item(ids.click), { name: "Tester" }).map(asRead);
  expect(handed[0]).toBe("You (agent) assigned it to Tester");
});

test("a card counts the agents that are at work in its project, as the page of agents does (B134)", () => {
  const hub = agentsHub(at);
  const rows = see(hub).all;
  const counts = agentsByProject(rows);
  let seen = 0;
  for (const { id } of projectsOf(hub)) {
    const { groups } = see(hub, { chosen: [id] });
    const working = groups.find((group) => group.id === "working")?.rows ?? [];
    // One that works in another project now is on the page of this one only as such.
    const here = working.filter((row) => !row.away);
    expect(counts.get(id) ?? 0, id).toBe(here.length);
    seen += here.length;
  }
  expect(seen).toBeGreaterThan(0);
  // One that is stuck isn't at work.
  expect(seen).toBeLessThan(rows.filter(({ state }) => state !== "idle").length);
});
