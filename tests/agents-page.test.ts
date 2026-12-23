import { expect, test } from "vitest";
import type { WorkInput } from "../packages/contracts/work";
import {
  type AgentRow,
  type AgentsView,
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
  standOf,
  steady,
  whoIs,
} from "../packages/core/agentsPage";
import type { CrewInput } from "../packages/core/crew";
import type { SessionRow } from "../packages/core/harness";
import { inboxRows } from "../packages/core/inboxPage";
import { type AgentsHub, agentsHub } from "./fixtures/agents-hub";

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
  expect(rows.map((r) => [r.says, ...keys(r.works), r.about])).toEqual([
    ["Waits for you", "FN-1", "Sonnet 5.6 · coordinated by Lead"],
    ["Waits for you", "PS-1", "Opus 5.6 · coordinated by Planner"],
    ["No sign of life", "FN-2", "Haiku 5.5 · coordinated by Lead"],
    ["Working", "MP-1", "Opus 5.6 · coordinates Builder"],
    ["Working", "OS-1", "model not said · coordinated by you"],
    ["Working", "FN-4", "Opus 5.6 · coordinates Fixer and Scout"],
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
  const view = see(agentsHub(at), {
    order: "coordinator",
    sessions: [session("Sketch", false)],
  });
  expect(read(view)).toEqual([
    ["Planner's team", "Planner", "Builder"],
    ["Lead's team", "Lead", "Fixer", "Scout"],
    ["Coordinated by you", "Tester"],
    ["Sessions", "Sketch"],
  ]);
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
  expect(view.left).toBe("4 more in other projects. 1 of them waits for you");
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
    ["Sketch", "Waits for you", "session in Claude Code"],
  ]);
  expect(view.count).toBe("7 agents, 4 stuck");
  // One that has ended, or that only sits there, is no news.
  const idle = { ...session("Old", false), session: { ...loose.session, status: "idle" } };
  expect(see(hub, { sessions: [idle as SessionRow] }).all).toHaveLength(6);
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
  // One that doesn't wait leads nowhere.
  expect(answerPlace(row(see(hub), "Tester"), around)).toBeUndefined();
});

test("what comes next starts with the next thing of each, and tells who has it", () => {
  const hub = agentsHub(at);
  const view = see(hub);
  const rows = view.groups.flatMap((group) => group.rows);
  expect(nextUp(rows).map((w) => [w.key, w.agent])).toEqual([
    ["FN-3", "Fixer"],
    ["PS-3", "Builder"],
    ["PS-4", "Builder"],
  ]);
  expect(finishedToday(rows).map((w) => [w.key, w.agent])).toEqual([
    ["OS-2", "Tester"],
    ["MP-2", "Builder"],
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
  const kept = steady(had, next.groups);
  expect(read({ groups: kept })).toEqual([
    ["Stuck", "Fixer", "Builder", "Scout"],
    ["Working", "Planner", "Tester", "Lead"],
    ["New", "Newcomer"],
  ]);
  expect(kept[1]?.rows[1]?.says).toBe("Waits for you");
  // The next one joins it, and one that went stays until the owner leaves.
  hub.connect("Another");
  hub.leave("Newcomer");
  const last = read({ groups: steady(kept, see(hub).groups) }).at(-1);
  expect(last).toEqual(["New", "Newcomer", "Another"]);
  expect(steady(had, had)).toEqual(had);
});

test("an agent's reports are its last few, with what others did with its work", () => {
  const hub = agentsHub(at);
  const { synth, ids } = hub;
  const on = (most?: number) =>
    reportsOn(synth.p, synth.item(ids.filter), { name: "Builder" }, most).map((r) => r.text);
  expect(on()).toEqual([
    "Asked you: Which filter comes first?",
    "Measured the noise, see PS-2",
    "Read how two other synths do it.",
    "Took it",
    "Planner gave it to Builder",
  ]);
  expect(on(2)).toHaveLength(2);
  // What the owner answers belongs to it as well.
  const answer = { type: "answer", id: ids.filter, request: ids.question, outcome: "answered" };
  const decision = { id: crypto.randomUUID() };
  synth.act({ ...answer, choice: 1, decision } as WorkInput, -1);
  expect(on(1)).toEqual(["You answered: Band-pass"]);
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
  expect(lastOf(projectsOf(hub), who).map((r) => [r.key, r.text])).toEqual([
    ["FN-2", "Moving the first page over."],
    ["FN-2", "Took it"],
  ]);
});

test("work in hand says what holds it or who checks it, and whether that is a person", () => {
  const hub = agentsHub(at);
  const { synth, pad, ids } = hub;
  expect(standOf(synth.item(ids.filter))).toEqual({
    ...{ text: "Waiting on you · decision", wait: true },
  });
  expect(standOf(synth.item(ids.click))).toBeNull();
  const sent = pad.issue("Glue the feet");
  pad.takes(sent, "Planner", -3);
  pad.act({ type: "review", id: sent, note: "Ready" }, -2, "Planner");
  expect(standOf(pad.item(sent))).toEqual({ text: "Waiting on you", wait: true });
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
  expect(rows.map((r) => [r.title, r.unchecked])).toEqual([["Fix the label", "Planner"]]);
  // A week later it is no news any more.
  expect(closedUnchecked(projectsOf(hub), now + 8 * 24 * 60 * minute)).toEqual([]);
});
