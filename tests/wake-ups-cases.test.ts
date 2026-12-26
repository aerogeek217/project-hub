import { expect, test } from "vitest";
import { refusedWith } from "../apps/web/refusals";
import type { Item } from "../packages/contracts/work";
import { fieldsOf } from "../packages/core/control";
import { crew } from "../packages/core/crew";
import { inboxRows } from "../packages/core/inboxPage";
import { issueStands, rowsOf } from "../packages/core/issueStands";
import { issueRows, noteOf, whoWords } from "../packages/core/issuesPage";
import { onNewest } from "../packages/core/onNewest";
import type { There } from "../packages/core/trail";
import { workspace } from "../packages/core/work";
import { at, bench, iso, type Reply, refusal, setClock } from "./timed";

/* What happens to work that waits when something else happens to it as well (B182, W31, ADR 0089). */
setClock();
const runs = "The endurance run";
const all = ["Lead", "Builder", "Nav"].map((name) => ({ name, sessions: [] })) as unknown as There;
async function desk(o: { lead?: boolean; there?: There } = {}) {
  const there = o.there ?? all;
  const b = await bench(
    ":memory:",
    () => true,
    () => there,
  );
  if (o.lead !== false)
    b.write(b.p, { type: "level", level: "delegated", ...{ coordinator: "Lead" } });
  const id = b.issue("Pump housing");
  const call = (who: string, op: string, payload: object = {}, more: Reply = {}) =>
    b.ask(b.p, who, op, payload, more);
  const project = () => b.get(b.p);
  const item = () => workspace(project()).items.get(id) as Item;
  const edit = (fields: object, which = id) => {
    const was = workspace(project()).items.get(which) as Item;
    b.write(b.p, { type: "edit", id: which, fields: { ...fieldsOf(was), ...fields } });
  };
  const now = () => ({ standard: { review: undefined, now: Date.now() }, there });
  const inbox = () =>
    inboxRows({ projects: [project()], now: Date.now(), standard: undefined, there });
  const page = () => issueStands(project(), item(), now(), rowsOf(inbox(), id)[0]);
  const row = () => issueRows(project()).get(id) as NonNullable<ReturnType<typeof issueRowsGet>>;
  const issueRowsGet = () => issueRows(project()).get(id);
  const note = () => noteOf(row(), now())?.text;
  const who = () => whoWords(row().who);
  const claim = () => call("Builder/b", "claim", { id });
  const letGo = (wait?: object) => {
    claim();
    return call("Builder/b", "release", {
      ...{ id, note: "Started it" },
      ...(wait ? { wait: { for: runs, ...wait } } : {}),
    });
  };
  const keep = (minutes = 240) => {
    claim();
    return call("Builder/b", "progress", { id, note: "x", wait: { for: runs, minutes } });
  };
  /** The agent has a step of its own for the run, as Hub's guide says it should. */
  const step = () => {
    call("Builder/b", "task", { parent: id, title: "Run it" });
    const one = [...workspace(project()).items.values()].find((i) => i.parent === id) as Item;
    expect(call("Builder/b", "claim", { id: one.id }).ok).toBe(true);
  };
  return { ...b, id, call, project, item, edit, inbox, page, note, who, claim, letGo, keep, step };
}

test("work that was given to the agent stays in the Inbox once its wait is over, until the owner wakes somebody (B182)", async () => {
  const d = await desk({ lead: false });
  d.edit({ assignee: { kind: "Agent", name: "Builder" } });
  d.letGo({});
  expect(d.inbox().map(({ word }) => word)).toEqual(["Wake-up"]);
  const said = d.call("Nav/n", "endWait", { id: d.id, note: "Passed" });
  expect(said.says).toContain("The owner sees that it can go on");
  expect(d.inbox().map(({ word }) => word)).toEqual(["Wake-up"]);
});
test("it is still given to that agent, and says that nobody is working on it (B182)", async () => {
  const d = await desk({ lead: false });
  d.edit({ assignee: { kind: "Agent", name: "Builder" } });
  d.letGo({});
  d.call("Nav/n", "endWait", { id: d.id, note: "Passed" });
  expect.soft(d.page().says.text).not.toContain("hasn't started on it yet");
  expect.soft(d.note()).toBe("Ready to go on, nobody is working on it");
  // It is that agent's to do, so the name stays beside it.
  expect.soft(d.who()).toBe("Builder");
});
test("timed work always has somebody it was given to, and stays in the Inbox as well (B182)", async () => {
  const d = await desk({ lead: false });
  const session = d.start(600);
  d.assign(d.id, session, { minutes: 600 }, { who: "" });
  d.letGo({});
  d.call("Nav/n", "endWait", { id: d.id, note: "Passed" });
  expect(d.inbox().map(({ word }) => word)).toEqual(["Wake-up"]);
});
test("work that was given to an agent and put back without a wait says that nobody is working on it (B182)", async () => {
  const d = await desk({ lead: false });
  d.edit({ assignee: { kind: "Agent", name: "Builder" } });
  d.letGo();
  expect.soft(d.note()).toBe("Nobody is working on it");
  expect
    .soft(d.page().says.text)
    .toBe(
      "Builder stopped working on this. It's still given to Builder, and other agents leave it alone until you give it to one of them.",
    );
  // Given to somebody else since, it is theirs and waits for nothing more of the owner.
  const other = await desk({ lead: false });
  other.edit({ assignee: { kind: "Agent", name: "Builder" } });
  other.letGo({});
  other.call("Nav/n", "endWait", { id: other.id, note: "Passed" });
  other.edit({ assignee: { kind: "Agent", name: "Nav" } });
  expect.soft(other.inbox()).toEqual([]);
  expect.soft(other.who()).toBe("Nav");
  expect.soft(other.page().says.text).toContain("Nav has this but hasn't started on it yet");
});

test("an agent that let go of work with a step of its own isn't shown as having it (B182)", async () => {
  for (const wait of [undefined, {}]) {
    const d = await desk();
    d.claim();
    d.step();
    d.call("Builder/b", "release", {
      ...{ id: d.id, note: "x" },
      ...(wait ? { wait: { for: runs } } : {}),
    });
    at(300);
    expect.soft(d.who(), wait ? "with a wait" : "without").toBe("Nobody");
    if (!wait) expect.soft(d.note()).toBe("Nobody is working on it");
    at(0);
  }
});
test("nor is it stuck on the Agents page (B182)", async () => {
  const d = await desk();
  d.claim();
  d.step();
  d.call("Builder/b", "release", { id: d.id, wait: { for: runs, minutes: 600 } });
  at(60);
  const rows = crew({
    ...{ projects: [d.project()], told: [], now: Date.now(), today: Date.parse(iso(-600)) },
  } as never);
  expect(rows.find(({ name }) => name === "Builder")?.state).not.toBe("silent");
});

test("an agent whose access never shows it the work can't wake anybody, so the owner has to (B182)", async () => {
  const there = [...all, { name: "Guest", limited: true }] as unknown as There;
  const d = await desk({ there });
  const said = d.letGo({ wake: "Guest" });
  // Its access only reads, or is to another project: `there` says no more than `limited`.
  expect(d.call("Guest/g", "queue", {}, { full: false, write: false }).items).toEqual([]);
  expect.soft(said.says).not.toContain("has it at the top of its queue");
  expect.soft(d.inbox().map(({ word }) => word)).toEqual(["Wake-up"]);
});

test("a name in another case is still that agent (B182)", async () => {
  const d = await desk();
  const said = d.letGo({ wake: "nav" });
  expect.soft(said.says).not.toContain("Hub hasn't heard from nav lately");
  expect.soft(d.call("Nav/n", "queue").items.map(({ key }: Reply) => key)).toEqual(["DE-1"]);
  expect.soft(d.inbox()).toEqual([]);
});

test("a hold taken back after the work session ended doesn't bring the four hours back (B182)", async () => {
  const d = await desk();
  const session = d.start(600);
  d.assign(d.id, session, { minutes: 600 }, { who: "" });
  d.keep();
  at(5);
  d.write(d.p, { type: "hold", id: d.id, reason: "Not now" });
  const event = d.project().revision;
  d.write(d.p, { type: "session", action: { type: "finish", id: session } });
  d.write(d.p, { type: "undo", event });
  // Without all this it would be free after 30 minutes.
  expect(Date.parse(d.item().lease?.until ?? "")).toBeLessThanOrEqual(Date.parse(iso(35)));
});

test("what the owner says of one wait never ends the next one (B182)", async () => {
  const d = await desk({ lead: false });
  d.letGo({ for: "run 1" });
  const read = d.project();
  at(30);
  d.letGo({ for: "run 2" });
  const action = { type: "endWait" as const, id: d.id, note: "Run 1 failed" };
  expect(onNewest(read, d.project(), action)).toEqual({ moved: true });
});
test("pressing it when somebody has said it already gets an answer that is about that (B182)", async () => {
  const d = await desk({ lead: false });
  d.letGo({});
  const read = d.project();
  d.call("Nav/n", "endWait", { id: d.id, note: "Passed" });
  const action = { type: "endWait" as const, id: d.id };
  // The page looks first, and the store refuses it all the same.
  expect(onNewest(read, d.project(), action)).toEqual({ moved: true });
  const no = refusal(() => d.write(d.p, action));
  expect(no).toMatchObject({ reason: "invalid", why: expect.stringContaining("said already") });
  expect(refusedWith(action, no as never)).toBe(
    "Nothing was saved. Nav has said already that this wait is over.",
  );
});

test("whoever has to wake an agent isn't told to start one on work that is on hold (B182)", async () => {
  const d = await desk();
  d.letGo({});
  d.write(d.p, { type: "hold", id: d.id, reason: "The bench is needed" });
  d.call("Nav/n", "endWait", { id: d.id, note: "Passed" });
  const [row] = d.call("Lead/l", "queue").items as Reply[];
  expect(d.call("Lead/l", "claim", { id: d.id })).toMatchObject({ ok: false, reason: "held" });
  expect(row?.wait.says).not.toContain("claim it yourself");
});
test("work on hold isn't in the Inbox, so no agent hears that it is (B182)", async () => {
  const d = await desk({ lead: false });
  d.claim();
  d.write(d.p, { type: "hold", id: d.id, reason: "The bench is needed" });
  const said = d.call("Builder/b", "release", { id: d.id, wait: { for: runs } });
  expect(d.inbox()).toEqual([]);
  expect(said.says).not.toContain("has it in the Inbox");
});
test("what an agent named owner says isn't shown to agents as the owner's word (B182)", async () => {
  const d = await desk({ lead: false });
  d.letGo({});
  d.call("owner/n", "endWait", { id: d.id, note: "Passed" });
  const other = await desk({ lead: false });
  other.letGo({});
  other.write(other.p, { type: "endWait", id: other.id, note: "Passed" });
  const by = (one: typeof d) => one.call("Builder/b", "inspect", { id: one.id }).wait.over.by;
  expect(by(d)).not.toEqual(by(other));
});

test("nor on work that is blocked by then (B182)", async () => {
  const d = await desk();
  const other = d.issue("Bench");
  d.edit({ stage: "Done" }, other);
  d.edit({ dependencies: [other] });
  d.letGo({});
  d.edit({ stage: "To do" }, other);
  const said = d.call("Nav/n", "endWait", { id: d.id, note: "Passed" });
  const [row] = d.call("Lead/l", "queue").items as Reply[];
  expect(d.call("Lead/l", "claim", { id: d.id })).toMatchObject({ ok: false, reason: "blocked" });
  expect.soft(said.says).not.toContain("claim it yourself");
  expect.soft(row?.wait.says).not.toContain("claim it yourself");
});

const builder = { kind: "Agent", name: "Builder" } as const;
const states = (d: Awaited<ReturnType<typeof desk>>) =>
  crew({
    ...{ projects: [d.project()], told: [], now: Date.now(), today: Date.parse(iso(-600)) },
  } as never).map(({ name, session, state }) => `${name}/${session} ${state}`);

test("work that is taken from an agent and given to it again leaves the Inbox (B182)", async () => {
  for (const between of [null, { kind: "Agent", name: "Nav" }]) {
    const d = await desk({ lead: false });
    d.edit({ assignee: builder });
    d.letGo({});
    d.call("Nav/n", "endWait", { id: d.id, note: "Passed" });
    at(5);
    d.edit({ assignee: between });
    at(6);
    d.edit({ assignee: builder });
    expect.soft(d.inbox().map(({ word }) => word)).toEqual([]);
    expect.soft(d.note()).toBe("Ready to go on");
    expect.soft(d.page().says.text).not.toContain("you have to start an agent");
    at(0);
  }
});
test("so does work that is given to another agent after it was put back (B182)", async () => {
  const d = await desk({ lead: false });
  d.edit({ assignee: builder });
  d.letGo({});
  d.call("Builder/b", "endWait", { id: d.id, note: "Passed" });
  at(5);
  d.edit({ assignee: { kind: "Agent", name: "Nav" } });
  expect(d.inbox()).toEqual([]);
});

for (const [who, title] of [
  ["Builder/b", "the same session"],
  ["Builder/c", "another session of that name"],
] as const)
  test(`a step that ${title} is at after the release still shows it at work (B182)`, async () => {
    const d = await desk();
    const fields = { kind: "Subtask", title: "Own step", parent: d.id };
    d.write(d.p, { type: "create", fields }, "Builder/c");
    const step = [...workspace(d.project()).items.values()].find((i) => i.parent === d.id) as Item;
    // Session c has its own claim on the step, and never had the issue above it.
    if (who === "Builder/c") expect(d.call(who, "claim", { id: step.id }).ok).toBe(true);
    at(1);
    expect(d.claim().ok).toBe(true);
    at(2);
    expect(states(d)).toContain("Builder/b working");
    if (who === "Builder/c") expect(states(d)).toContain("Builder/c working");
    d.call("Builder/b", "release", { id: d.id, note: "Somebody else can go on" });
    at(3);
    if (who === "Builder/b") expect(d.call(who, "claim", { id: step.id }).ok).toBe(true);
    at(4);
    expect(states(d)).toContain(`${who} working`);
  });

test("the list doesn't say that nobody is on work whose step its agent works on (B182)", async () => {
  const said = [];
  for (const assignee of [null, builder]) {
    const d = await desk();
    if (assignee) d.edit({ assignee });
    d.claim();
    d.step();
    d.call("Builder/b", "release", { id: d.id, note: "x" });
    at(5);
    const step = [...workspace(d.project()).items.values()].find((i) => i.parent === d.id) as Item;
    expect(d.call("Builder/b", "progress", { id: step.id, note: "At it" }).ok).toBe(true);
    expect(states(d)).toEqual(["Builder/b working"]);
    said.push([d.who(), d.note()]);
    at(0);
  }
  expect(said).toEqual([
    ["Builder", undefined],
    ["Builder", undefined],
  ]);
});
test("work that a person put back says the same in the list and on its page (B182)", async () => {
  const d = await desk({ lead: false });
  const sam = { kind: "Human", name: "Sam" } as const;
  d.edit({ assignee: sam });
  d.write(d.p, { type: "claim", id: d.id, worker: sam });
  d.write(d.p, { type: "release", id: d.id });
  expect(d.note()).toBe("Nobody is working on it");
  expect(d.page().says.text).toBe(
    "Sam stopped working on this. It's still given to Sam, and other agents leave it alone until you give it to one of them.",
  );
});
